import { bearerToken, memberOf, type MemberEnv } from './_member-token';
import { fetchWithTimeout, resolveSupabasePublic, supabaseAnonHeaders } from './_rpc';

export interface EdgeIpEnv extends MemberEnv {
  EDGE_IP_SIGNING_SECRET?: string;
}

export interface SecurityNotice {
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly legal_notice: string | null;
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

async function postRpc<T>(
  env: EdgeIpEnv,
  name: string,
  args: Record<string, unknown>,
  idToken?: string,
): Promise<T | null> {
  const target = resolveSupabasePublic(env);
  if (!target) return null;
  try {
    const response = await fetchWithTimeout(
      `${target.base}/rest/v1/rpc/${name}`,
      {
        method: 'POST',
        headers: {
          ...supabaseAnonHeaders(target.key),
          ...(idToken ? { authorization: `Bearer ${idToken}` } : {}),
          'content-type': 'application/json',
        },
        body: JSON.stringify(args),
      },
      6_000,
    );
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** Only the edge-provided Cloudflare header is authoritative; never trust browser-supplied IP fields. */
interface EdgeIpDecision {
  readonly banned: boolean;
  readonly reason: string | null;
  readonly legalNotice: string | null;
}

const IP_CACHE_MAX = 4096;
const IP_ALLOW_TTL_MS = 30_000;
const IP_BAN_TTL_MS = 15_000;
const ipDecisionCache = new Map<string, { decision: EdgeIpDecision; expiresAt: number }>();

export async function checkEdgeIp(ip: string, env: EdgeIpEnv): Promise<EdgeIpDecision | null> {
  const secret = (env.EDGE_IP_SIGNING_SECRET ?? '').trim();
  if (!secret || ip.length < 3 || ip.length > 64) return null;

  const nowMs = Date.now();
  const cacheKey = `${env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? ''}|${ip}`;
  const cached = ipDecisionCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return cached.decision;
  }

  const timestamp = Math.floor(nowMs / 1000);
  const payload = `check\n${ip}\n${timestamp}`;
  const signature = await signEdgePayload(secret, payload);
  const rows = await postRpc<
    { banned: boolean; reason: string | null; legal_notice: string | null }[]
  >(env, 'edge_check_ip', { p_ip: ip, p_timestamp: timestamp, p_signature: signature });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row) return null;

  const decision: EdgeIpDecision = {
    banned: row.banned === true,
    reason: row.reason,
    legalNotice: row.legal_notice,
  };
  if (ipDecisionCache.size >= IP_CACHE_MAX) {
    const oldest = ipDecisionCache.keys().next().value;
    if (oldest !== undefined) ipDecisionCache.delete(oldest);
  }
  ipDecisionCache.set(cacheKey, {
    decision,
    expiresAt: nowMs + (decision.banned ? IP_BAN_TTL_MS : IP_ALLOW_TTL_MS),
  });
  return decision;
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
  const member = await memberOf(request, env);
  const token = bearerToken(request);
  if (!member || !token) return null;

  const accessRows = await postRpc<SecurityNotice[]>(env, 'my_security_access', {}, token);
  const access = Array.isArray(accessRows) ? accessRows[0] : undefined;
  if (!access) return null;
  if (!access.allowed) {
    return {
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
    );
    ipRecorded = result === true;
  }

  return { memberUid: member.uid, allowed: true, reason: null, legalNotice: null, ipRecorded };
}
