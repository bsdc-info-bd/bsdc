/**
 * Unified, hardened Firebase ID token (RS256) verifier for Cloudflare Pages Functions.
 *
 * Replaces three divergent copies (`_member-token.ts`, `api/auth/claims.ts`, `_fcm.ts`).
 * Underscore-prefixed so Cloudflare Pages never exposes it as a public route.
 *
 * Hardening invariants (SEC-05):
 *   - Rejects tokens longer than 16 KiB before base64/JSON parsing.
 *   - Requires strict 3-segment base64url JWT with `alg === 'RS256'` and optional `typ === 'JWT'`.
 *   - Requires non-empty `kid` (<= 128 chars), matching `aud` in `allowedProjects`,
 *     matching `iss === https://securetoken.google.com/<aud>`, and `sub` (1..128 chars).
 *   - Enforces clock-skew-bounded `exp`, `iat`, and optional `auth_time`.
 *   - Caches Google's JWKS respecting `Cache-Control: max-age` (clamped 60s..6h) with
 *     an `AbortSignal.timeout(5_000)` bound AND a 15s negative-miss cooldown to stop
 *     random-`kid` outbound fetch amplification DoS.
 */

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const MAX_TOKEN_BYTES = 16 * 1024;
const MAX_KID_LENGTH = 128;
const MAX_SUB_LENGTH = 128;
const CLOCK_SKEW_SECONDS = 60;
const MIN_JWKS_TTL_MS = 60 * 1000;
const DEFAULT_JWKS_TTL_MS = 10 * 60 * 1000;
const MAX_JWKS_TTL_MS = 6 * 60 * 60 * 1000;
const MISS_REFETCH_COOLDOWN_MS = 15 * 1000;
const JWKS_TIMEOUT_MS = 5 * 1000;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const textEncoder = new TextEncoder();

interface JwksCacheEntry {
  readonly keys: readonly JsonWebKey[];
  readonly expiresAt: number;
  readonly fetcher: typeof fetch;
}

let cachedJwks: JwksCacheEntry | null = null;
let lastMissRefreshAt = 0;
let lastMissFetcher: typeof fetch | null = null;

export type JwtErrorCode =
  | 'token-too-large'
  | 'malformed-token'
  | 'bad-algorithm'
  | 'bad-type'
  | 'missing-kid'
  | 'bad-audience'
  | 'bad-issuer'
  | 'bad-sub'
  | 'expired'
  | 'bad-iat'
  | 'bad-auth-time'
  | 'jwks-fetch-failed'
  | 'unknown-key'
  | 'bad-signature';

export class JwtVerificationError extends Error {
  constructor(public readonly code: JwtErrorCode) {
    super(code);
    this.name = 'JwtVerificationError';
  }
}

export interface VerifyJwtOptions {
  /** Override outbound fetch (primarily for deterministic unit tests). */
  readonly fetcher?: typeof fetch;
  /** Override current epoch ms (primarily for deterministic unit tests). */
  readonly nowMs?: number;
}

export interface VerifiedFirebaseToken {
  readonly uid: string;
  readonly audience: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly claims: Record<string, unknown>;
}

/** Clears the in-isolate JWKS cache and miss-cooldown window (tests only). */
export function resetJwksCacheForTests(): void {
  cachedJwks = null;
  lastMissRefreshAt = 0;
  lastMissFetcher = null;
}

export function base64UrlToBytes(segment: string): Uint8Array {
  if (!BASE64URL_RE.test(segment)) {
    throw new JwtVerificationError('malformed-token');
  }
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const rem = padded.length % 4;
  if (rem === 1) throw new JwtVerificationError('malformed-token');
  const withPadding = rem === 0 ? padded : padded.padEnd(padded.length + (4 - rem), '=');
  let binary: string;
  try {
    binary = atob(withPadding);
  } catch {
    throw new JwtVerificationError('malformed-token');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeJsonSegment(segment: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(textDecoder.decode(base64UrlToBytes(segment)));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new JwtVerificationError('malformed-token');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof JwtVerificationError) throw error;
    throw new JwtVerificationError('malformed-token');
  }
}

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_JWKS_TTL_MS;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_JWKS_TTL_MS;
  const ms = Number(match[1]) * 1000;
  if (!Number.isFinite(ms)) return DEFAULT_JWKS_TTL_MS;
  return Math.max(MIN_JWKS_TTL_MS, Math.min(ms, MAX_JWKS_TTL_MS));
}

/**
 * Google answers its JWKS endpoint with a redirect from some networks and
 * regions. `redirect: 'error'` turned every such answer into a thrown fetch —
 * and because this module is the only verifier both the session and the claims
 * endpoints use, that single strictness rejected every real member token with
 * 401 while the rest of the platform (Supabase, static pages) stayed healthy.
 * Following one https redirect that stays on `www.googleapis.com` keeps the
 * SSRF posture the strict option was chosen for without failing closed against
 * Google's own infrastructure.
 */
function allowedJwksRedirect(location: string | null): string | null {
  if (location === null) return null;
  try {
    const url = new URL(location, GOOGLE_JWKS_URL);
    return url.protocol === 'https:' && url.hostname === 'www.googleapis.com'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

async function loadJwks(
  forceRefresh: boolean,
  fetcher: typeof fetch,
  nowMs: number,
): Promise<readonly JsonWebKey[]> {
  if (
    !forceRefresh &&
    cachedJwks !== null &&
    cachedJwks.fetcher === fetcher &&
    cachedJwks.expiresAt > nowMs
  ) {
    return cachedJwks.keys;
  }

  const targetUrl = forceRefresh ? `${GOOGLE_JWKS_URL}?t=${nowMs}` : GOOGLE_JWKS_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JWKS_TIMEOUT_MS);
  try {
    let response = await fetcher(targetUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      const follow = allowedJwksRedirect(response.headers.get('location'));
      void response.body?.cancel().catch(() => undefined);
      if (follow === null) throw new JwtVerificationError('jwks-fetch-failed');
      response = await fetcher(follow, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
      });
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new JwtVerificationError('jwks-fetch-failed');
    }
    const body = (await response.json()) as { keys?: unknown };
    const keys = Array.isArray(body.keys) ? (body.keys as JsonWebKey[]) : [];
    const ttlMs = parseMaxAgeMs(response.headers.get('cache-control'));
    cachedJwks = { keys, expiresAt: nowMs + ttlMs, fetcher };
    return keys;
  } catch (error) {
    if (error instanceof JwtVerificationError) throw error;
    throw new JwtVerificationError('jwks-fetch-failed');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies a Firebase ID token against Google's secure-token RS256 JWKS.
 * Throws `JwtVerificationError` with a stable, non-sensitive code on failure.
 */
export async function verifyFirebaseJwt(
  token: string,
  allowedProjects: readonly string[],
  options: VerifyJwtOptions = {},
): Promise<VerifiedFirebaseToken> {
  if (typeof token !== 'string' || token.length === 0) {
    throw new JwtVerificationError('malformed-token');
  }
  if (token.length > MAX_TOKEN_BYTES) {
    throw new JwtVerificationError('token-too-large');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new JwtVerificationError('malformed-token');
  }
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  if (headerPart.length === 0 || payloadPart.length === 0 || signaturePart.length === 0) {
    throw new JwtVerificationError('malformed-token');
  }

  const header = decodeJsonSegment(headerPart);
  if (header['alg'] !== 'RS256') {
    throw new JwtVerificationError('bad-algorithm');
  }
  if (header['typ'] !== undefined && header['typ'] !== 'JWT') {
    throw new JwtVerificationError('bad-type');
  }
  const kid = header['kid'];
  if (typeof kid !== 'string' || kid.length === 0 || kid.length > MAX_KID_LENGTH) {
    throw new JwtVerificationError('missing-kid');
  }

  const claims = decodeJsonSegment(payloadPart);
  const aud = claims['aud'];
  if (typeof aud !== 'string' || aud.length === 0 || !allowedProjects.includes(aud)) {
    throw new JwtVerificationError('bad-audience');
  }
  if (claims['iss'] !== `https://securetoken.google.com/${aud}`) {
    throw new JwtVerificationError('bad-issuer');
  }

  const sub = claims['sub'];
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > MAX_SUB_LENGTH) {
    throw new JwtVerificationError('bad-sub');
  }

  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  const exp = claims['exp'];
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSec - CLOCK_SKEW_SECONDS) {
    throw new JwtVerificationError('expired');
  }
  const iat = claims['iat'];
  if (
    iat !== undefined &&
    (typeof iat !== 'number' || !Number.isFinite(iat) || iat > nowSec + CLOCK_SKEW_SECONDS)
  ) {
    throw new JwtVerificationError('bad-iat');
  }
  const authTime = claims['auth_time'];
  if (
    authTime !== undefined &&
    (typeof authTime !== 'number' ||
      !Number.isFinite(authTime) ||
      authTime > nowSec + CLOCK_SKEW_SECONDS)
  ) {
    throw new JwtVerificationError('bad-auth-time');
  }

  const fetcher = options.fetcher ?? fetch;
  let keys = await loadJwks(false, fetcher, nowMs);
  let jwk = keys.find((candidate) => (candidate as { kid?: unknown }).kid === kid);

  // Allow one forced refresh on an unseen `kid` (Google key rotation), throttled
  // by `MISS_REFETCH_COOLDOWN_MS` so random-`kid` floods cannot amplify traffic.
  const canRefresh =
    lastMissFetcher !== fetcher || nowMs - lastMissRefreshAt >= MISS_REFETCH_COOLDOWN_MS;
  if (!jwk && canRefresh) {
    lastMissFetcher = fetcher;
    lastMissRefreshAt = nowMs;
    keys = await loadJwks(true, fetcher, nowMs);
    jwk = keys.find((candidate) => (candidate as { kid?: unknown }).kid === kid);
  }
  if (!jwk) {
    throw new JwtVerificationError('unknown-key');
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  const signature = base64UrlToBytes(signaturePart);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signature as BufferSource,
    textEncoder.encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) {
    throw new JwtVerificationError('bad-signature');
  }

  const rawEmail = claims['email'];
  const email = typeof rawEmail === 'string' && rawEmail.trim().length > 0 ? rawEmail.trim() : null;

  return {
    uid: sub,
    audience: aud,
    email,
    emailVerified: claims['email_verified'] === true,
    claims,
  };
}
