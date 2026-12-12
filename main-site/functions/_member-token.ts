/**
 * Who is calling, verified at the edge.
 *
 * Every endpoint under `/api/` that writes something needs to know the member
 * behind the request, and the Pages runtime cannot use `firebase-admin`. This
 * module does the same job with Web Crypto: it checks an ID token's signature
 * against Google's published secure-token certificates, then its issuer,
 * audience and expiry, and hands back the uid the token was issued to.
 *
 * It is deliberately separate from the verification inside
 * `api/auth/claims.ts`, which also has to choose between two Firebase projects
 * and sign a service-account assertion. An endpoint that only needs "which
 * member is this" should not carry that machinery, and the machinery should not
 * be copied a third time when the next endpoint needs it.
 *
 * Nothing here trusts a claim it has not verified: the uid is only returned
 * after the signature check passes, so a forged token cannot name a member.
 */

import { verifyFirebaseJwt } from './_jwt';
import { fetchWithTimeout } from './_rpc';

/** Canonical member Firebase project when no runtime override is bound. */
const DEFAULT_MEMBER_PROJECT_ID = 'bsdc-bd';

/** Canonical corporate staff Firebase project for the admin consoles. */
const DEFAULT_CORPORATE_PROJECT_ID = 'bsdc-second';

const STAFF_ROLES: ReadonlySet<string> = new Set(['moderator', 'manager', 'admin', 'owner']);

export interface MemberEnv {
  /** The Firebase project whose members this deployment serves. */
  FB_PROJECT_ID?: string;
  VITE_FB_PROJECT_ID?: string;
  /** The corporate staff Firebase project (used by sibling consoles like admin-site). */
  FB2_PROJECT_ID?: string;
  VITE_FB2_PROJECT_ID?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

export interface VerifiedMember {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  /** The application role the token carries, when one has been minted. */
  appRole: string;
  claims: Record<string, unknown>;
}

export interface VerifiedMediaCaller extends VerifiedMember {
  project: 'main' | 'second';
  isStaff: boolean;
}

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '='));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeSegment(segment: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as Record<string, unknown>;
}

/** Reads the `Authorization: Bearer …` header (case-insensitive), or an empty string. */
export function bearerToken(request: Request): string {
  const authorization = (request.headers.get('authorization') ?? '').trim();
  const match = /^bearer\s+(.+)$/i.exec(authorization);
  return match?.[1]?.trim() ?? '';
}

/** The project a token claims, read without trusting it. Verification follows. */
export function peekAudience(token: string): string {
  const parts = token.split('.');
  if (parts.length !== 3) return '';
  try {
    const payload = decodeSegment(parts[1] as string);
    return typeof payload['aud'] === 'string' ? payload['aud'] : '';
  } catch {
    return '';
  }
}

/**
 * Verifies an ID token and returns the member it names via the unified
 * hardened `_jwt.ts` verifier (SEC-05).
 *
 * Returns null rather than throwing: an endpoint answers 401 the same way
 * whatever was wrong with the token, so a malformed token, an expired one and a
 * token for another project are not distinguishable from the outside.
 */
export async function verifyMember(
  token: string,
  projectId: string,
): Promise<VerifiedMember | null> {
  if (token.length === 0 || projectId.length === 0) return null;
  try {
    const verified = await verifyFirebaseJwt(token, [projectId]);
    const rawRole = verified.claims['bsdc_role'];
    return {
      uid: verified.uid,
      email: verified.email,
      emailVerified: verified.emailVerified,
      appRole: typeof rawRole === 'string' ? rawRole : 'member',
      claims: verified.claims,
    };
  } catch {
    return null;
  }
}

/** The member behind a request, or null when the caller is not signed in. */
export async function memberOf(request: Request, env: MemberEnv): Promise<VerifiedMember | null> {
  const configuredProjectId = (env.FB_PROJECT_ID ?? env.VITE_FB_PROJECT_ID ?? '').trim();
  const projectId =
    configuredProjectId.length > 0 ? configuredProjectId : DEFAULT_MEMBER_PROJECT_ID;
  const token = bearerToken(request);
  if (token.length === 0) return null;
  return verifyMember(token, projectId);
}

async function hasDatabaseStaffRole(env: MemberEnv, idToken: string): Promise<boolean> {
  const base = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (
    env.SUPABASE_ANON_KEY ??
    env.SUPABASE_PUBLISHABLE_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    ''
  ).trim();
  if (base === '' || key === '') return false;
  try {
    const response = await fetchWithTimeout(
      `${base}/rest/v1/rpc/my_role`,
      {
        method: 'POST',
        headers: {
          apikey: key,
          authorization: `Bearer ${idToken}`,
          'content-type': 'application/json',
        },
        body: '{}',
      },
      6_000,
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return false;
    }
    const rows = (await response.json()) as
      | { role?: unknown; staff?: unknown }[]
      | { role?: unknown; staff?: unknown }
      | null;
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) return false;
    return row.staff === true || (typeof row.role === 'string' && STAFF_ROLES.has(row.role));
  } catch {
    return false;
  }
}

function hasStaffTokenClaim(verified: VerifiedMember): boolean {
  return verified.claims['staff'] === true || STAFF_ROLES.has(verified.appRole);
}

function hasSupabaseConfig(env: MemberEnv): boolean {
  const base = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim();
  const key = (
    env.SUPABASE_ANON_KEY ??
    env.SUPABASE_PUBLISHABLE_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    ''
  ).trim();
  return base.length > 0 && key.length > 0;
}

/**
 * Resolves live staff authority (SEC-04): when Supabase credentials are bound
 * and the token carries `role: 'authenticated'`, consults Postgres `my_role()`
 * instead of trusting a potentially stale cached JWT `staff` claim from before
 * a demotion. Falls back to the signed token claim only when Supabase env is
 * absent (e.g. isolated edge unit tests).
 */
async function resolveLiveStaffAuthority(
  env: MemberEnv,
  token: string,
  verified: VerifiedMember,
): Promise<boolean> {
  if (verified.claims['role'] === 'authenticated' && hasSupabaseConfig(env)) {
    return hasDatabaseStaffRole(env, token);
  }
  return hasStaffTokenClaim(verified);
}

export interface MediaUploaderOptions {
  /**
   * Whether to query live Postgres `my_role()` right now for `bsdc-bd` callers.
   * Member uploads (`post-image`, `avatar`, `chat-image`, etc.) only need a
   * valid Firebase ID token; skipping the extra round-trip cuts latency &
   * eliminates transient DB hiccups while `ad-creative` & `bsdc-second` ALWAYS
   * perform live staff verification (SEC-04).
   */
  checkStaff?: boolean;
}

/** Verifies live Postgres staff authority for an already-verified Firebase caller. */
export async function verifyLiveStaffCaller(
  request: Request,
  env: MemberEnv,
  caller: VerifiedMediaCaller,
): Promise<boolean> {
  if (caller.isStaff) return true;
  const token = bearerToken(request);
  if (token.length === 0) return false;
  return resolveLiveStaffAuthority(env, token, caller);
}

/**
 * Verifies an uploader for `/api/media/upload`: accepts either signed-in
 * `bsdc-bd` members (all member media purposes) or verified `bsdc-second`
 * corporate staff (ad creative uploads from `admin-site`).
 */
export async function mediaUploaderOf(
  request: Request,
  env: MemberEnv,
  verifiedMember?: VerifiedMember | null,
  options: MediaUploaderOptions = {},
): Promise<VerifiedMediaCaller | null> {
  const token = bearerToken(request);
  if (token.length === 0) return null;
  const shouldCheckStaff = options.checkStaff !== false;

  const memberProjectId =
    (env.FB_PROJECT_ID ?? env.VITE_FB_PROJECT_ID ?? '').trim() || DEFAULT_MEMBER_PROJECT_ID;
  const corporateProjectId =
    (env.FB2_PROJECT_ID ?? env.VITE_FB2_PROJECT_ID ?? '').trim() || DEFAULT_CORPORATE_PROJECT_ID;

  if (verifiedMember !== undefined && verifiedMember !== null) {
    const isStaff = shouldCheckStaff
      ? await resolveLiveStaffAuthority(env, token, verifiedMember)
      : false;
    return { ...verifiedMember, project: 'main', isStaff };
  }

  const audience = peekAudience(token);
  if (audience === memberProjectId) {
    const verified = await verifyMember(token, memberProjectId);
    if (verified === null) return null;
    const isStaff = shouldCheckStaff
      ? await resolveLiveStaffAuthority(env, token, verified)
      : false;
    return { ...verified, project: 'main', isStaff };
  }

  if (audience === corporateProjectId) {
    const verified = await verifyMember(token, corporateProjectId);
    if (verified === null) return null;
    const isStaff = await resolveLiveStaffAuthority(env, token, verified);
    if (!isStaff) return null;
    return { ...verified, project: 'second', isStaff: true };
  }

  return null;
}
