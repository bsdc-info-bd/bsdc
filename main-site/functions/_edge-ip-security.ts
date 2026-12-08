import { bearerToken, memberOf, type MemberEnv } from './_member-token';
import { fetchWithTimeout, resolveSupabasePublic, supabaseAnonHeaders } from './_rpc';

export interface EdgeIpEnv extends MemberEnv {
  EDGE_IP_SIGNING_SECRET?: string;
  CF_PAGES_BRANCH?: string;
}

export interface SecurityNotice {
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly legal_notice: string | null;
}

export interface EdgeIpDecision {
  readonly banned: boolean;
  readonly reason: string | null;
  readonly legalNotice: string | null;
}

export type EdgeIpCheckResult =
  | { readonly status: 'ok'; readonly decision: EdgeIpDecision; readonly stale: boolean }
  | {
      readonly status: 'unconfigured';
      readonly reason: 'missing-secret' | 'missing-supabase';
    }
  | { readonly status: 'invalid-ip' }
  | { readonly status: 'unavailable' };

export type AccountObservationOutcome =
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'unconfigured' }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'ok';
      readonly memberUid: string;
      readonly allowed: boolean;
      readonly reason: string | null;
      readonly legalNotice: string | null;
      readonly ipRecorded: boolean;
    };

const TRANSIENT_RPC_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504, 520, 522, 524]);
const RPC_TIMEOUT_MS = 5_000;
const RPC_RETRY_DELAY_MS = 200;

const IP_CACHE_MAX = 4096;
const IP_ALLOW_TTL_MS = 30_000;
const IP_BAN_TTL_MS = 15_000;
/**
 * Bounded stale-on-error window: when an IP has already been verified inside
 * this Worker isolate within the last 5 minutes and Supabase has a brief blip,
 * reuse the last known decision (keeping confirmed bans BLOCKED and verified
 * clean visitors online instead of flashing HTTP 503 across the whole site).
 * Unseen IPs on production hosts still fail closed with HTTP 503.
 */
const IP_STALE_ON_ERROR_MS = 5 * 60_000;

interface CachedDecision {
  readonly decision: EdgeIpDecision;
  readonly expiresAt: number;
  readonly staleUntil: number;
}

const ipDecisionCache = new Map<string, CachedDecision>();

/** Clears the in-isolate IP decision cache (deterministic unit tests only). */
export function resetEdgeIpCacheForTests(): void {
  ipDecisionCache.clear();
}

/**
 * Canonical public production hostnames where permanent IP bans MUST fail
 * closed whenever edge verification cannot complete. Derived strictly from
 * `new URL(request.url).hostname`, never from spoofable forwarding headers.
 */
export function isCanonicalProductionHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return host === 'bsdc.info.bd' || host.endsWith('.bsdc.info.bd') || host === 'bsdc.pages.dev';
}

/**
 * Non-production preview or local loopback hosts. Cloudflare Pages isolates
 * Preview encrypted environment variables from Production (so branch previews
 * like `*.bsdc.pages.dev` often do not hold `EDGE_IP_SIGNING_SECRET`), and
 * local dev servers omit `cf-connecting-ip`.
 *
 * Security invariants:
 *   1. Canonical production hosts (`bsdc.info.bd`, `*.bsdc.info.bd`, `bsdc.pages.dev`)
 *      and arbitrary unknown custom domains ALWAYS return `false` (strict fail-closed).
 *   2. Even when this returns `true`, if `EDGE_IP_SIGNING_SECRET` and Supabase
 *      bindings ARE present, the real `edge_check_ip` RPC still runs and returns
 *      HTTP 403 for permanently banned IPs.
 */
export function isPreviewOrLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1') {
    return true;
  }
  if (isCanonicalProductionHost(host)) return false;
  if (host.endsWith('.bsdc.pages.dev')) {
    const prefix = host.slice(0, -'.bsdc.pages.dev'.length);
    return prefix.length > 0 && !prefix.includes('.') && /^[a-z0-9-]+$/.test(prefix);
  }
  return false;
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function signEdgePayload(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postRpcOnce<T>(
  base: string,
  key: string,
  name: string,
  args: Record<string, unknown>,
  idToken?: string,
): Promise<{ readonly ok: true; readonly data: T } | { readonly ok: false; readonly retryable: boolean }> {
  try {
    const response = await fetchWithTimeout(
      `${base}/rest/v1/rpc/${name}`,
      {
        method: 'POST',
        headers: {
          ...supabaseAnonHeaders(key),
          ...(idToken ? { authorization: `Bearer ${idToken}` } : {}),
          'content-type': 'application/json',
        },
        body: JSON.stringify(args),
      },
      RPC_TIMEOUT_MS,
    );
    if (!response.ok) {
      const retryable = TRANSIENT_RPC_STATUSES.has(response.status);
      void response.body?.cancel().catch(() => undefined);
      return { ok: false, retryable };
    }
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return { ok: false, retryable: true };
  }
}

async function postRpc<T>(
  env: EdgeIpEnv,
  name: string,
  args: Record<string, unknown>,
  idToken?: string,
  retries = 1,
): Promise<T | null> {
  const target = resolveSupabasePublic(env);
  if (!target) return null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const result = await postRpcOnce<T>(target.base, target.key, name, args, idToken);
    if (result.ok) return result.data;
    if (!result.retryable || attempt === retries) return null;
    await sleep(RPC_RETRY_DELAY_MS);
  }
  return null;
}

/**
 * Evaluates a Cloudflare edge client IP against `public.edge_check_ip` with
 * detailed outcome classification, bounded TTL caching, one fast retry on
 * transient RPC errors, and stale-on-error protection during short DB blips.
 *
 * Only the edge-provided `cf-connecting-ip` header is authoritative; never
 * pass browser-supplied IP fields.
 */
export async function evaluateEdgeIp(
  ip: string,
  env: EdgeIpEnv,
  nowMs = Date.now(),
): Promise<EdgeIpCheckResult> {
  const secret = (env.EDGE_IP_SIGNING_SECRET ?? '').trim();
  if (!secret) return { status: 'unconfigured', reason: 'missing-secret' };

  const target = resolveSupabasePublic(env);
  if (!target) return { status: 'unconfigured', reason: 'missing-supabase' };

  if (ip.length < 3 || ip.length > 64) return { status: 'invalid-ip' };

  const cacheKey = `${target.base}|${ip}`;
  const cached = ipDecisionCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return { status: 'ok', decision: cached.decision, stale: false };
  }

  const timestamp = Math.floor(nowMs / 1000);
  const payload = `check\n${ip}\n${timestamp}`;
  const signature = await signEdgePayload(secret, payload);
  const rows = await postRpc<
    { banned: boolean; reason: string | null; legal_notice: string | null }[]
  >(env, 'edge_check_ip', { p_ip: ip, p_timestamp: timestamp, p_signature: signature });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row) {
    if (cached && cached.staleUntil > nowMs) {
      return { status: 'ok', decision: cached.decision, stale: true };
    }
    return { status: 'unavailable' };
  }

  const decision: EdgeIpDecision = {
    banned: row.banned === true,
    reason: row.reason,
    legalNotice: row.legal_notice,
  };
  if (ipDecisionCache.size >= IP_CACHE_MAX) {
    for (const [entryKey, entry] of ipDecisionCache) {
      if (entry.staleUntil <= nowMs) ipDecisionCache.delete(entryKey);
    }
    if (ipDecisionCache.size >= IP_CACHE_MAX) {
      const oldest = ipDecisionCache.keys().next().value;
      if (oldest !== undefined) ipDecisionCache.delete(oldest);
    }
  }
  const ttlMs = decision.banned ? IP_BAN_TTL_MS : IP_ALLOW_TTL_MS;
  ipDecisionCache.set(cacheKey, {
    decision,
    expiresAt: nowMs + ttlMs,
    staleUntil: nowMs + IP_STALE_ON_ERROR_MS,
  });
  return { status: 'ok', decision, stale: false };
}

/** Backward-compatible convenience wrapper returning `null` on any non-ok check. */
export async function checkEdgeIp(ip: string, env: EdgeIpEnv): Promise<EdgeIpDecision | null> {
  const result = await evaluateEdgeIp(ip, env);
  return result.status === 'ok' ? result.decision : null;
}

/**
 * Verifies the signed-in caller's Firebase ID token, checks database account
 * standing via `my_security_access`, and optionally records the trusted edge IP.
 * Distinguishes invalid tokens (`unauthenticated` → 401) from missing runtime
 * bindings (`unconfigured`) and transient backend outages (`unavailable` → 503).
 */
export async function observeVerifiedAccountDetailed(
  request: Request,
  env: EdgeIpEnv,
  recordIp = true,
): Promise<AccountObservationOutcome> {
  const member = await memberOf(request, env);
  const token = bearerToken(request);
  if (!member || !token) return { status: 'unauthenticated' };

  if (!resolveSupabasePublic(env)) {
    return { status: 'unconfigured' };
  }

  const accessRows = await postRpc<SecurityNotice[]>(env, 'my_security_access', {}, token);
  const access = Array.isArray(accessRows) ? accessRows[0] : undefined;
  if (!access) return { status: 'unavailable' };
  if (!access.allowed) {
    return {
      status: 'ok',
      memberUid: member.uid,
      allowed: false,
      reason: access.reason,
      legalNotice: access.legal_notice,
      ipRecorded: false,
    };
  }

  const ip = request.headers.get('cf-connecting-ip')?.trim() ?? '';
  const secret = (env.EDGE_IP_SIGNING_SECRET ?? '').trim();
  let ipRecorded = false;
  if (recordIp && ip.length >= 3 && ip.length <= 64 && secret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const email = member.email?.trim().toLowerCase() ?? '';
    const payload = `record\n${member.uid}\n${email}\n${ip}\n${timestamp}`;
    const signature = await signEdgePayload(secret, payload);
    const result = await postRpc<boolean>(
      env,
      'edge_record_account_ip',
      {
        p_uid: member.uid,
        p_email: email || null,
        p_ip: ip,
        p_timestamp: timestamp,
        p_signature: signature,
      },
      token,
      0,
    );
    ipRecorded = result === true;
  }

  return {
    status: 'ok',
    memberUid: member.uid,
    allowed: true,
    reason: null,
    legalNotice: null,
    ipRecorded,
  };
}

export async function observeVerifiedAccount(
  request: Request,
  env: EdgeIpEnv,
  recordIp = true,
): Promise<{
  memberUid: string;
  allowed: boolean;
  reason: string | null;
  legalNotice: string | null;
  ipRecorded: boolean;
} | null> {
  const outcome = await observeVerifiedAccountDetailed(request, env, recordIp);
  if (outcome.status !== 'ok') return null;
  return {
    memberUid: outcome.memberUid,
    allowed: outcome.allowed,
    reason: outcome.reason,
    legalNotice: outcome.legalNotice,
    ipRecorded: outcome.ipRecorded,
  };
}
