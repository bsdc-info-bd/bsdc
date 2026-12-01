import type { IdTokenResult, User } from 'firebase/auth';
import { readClaims } from './session-claims';

const DATA_ROLE = 'authenticated';

/**
 * A Firebase ID token is valid identity, but PostgREST also needs its reserved
 * `role` claim to select the database's authenticated role. New Firebase
 * accounts do not have custom claims yet, so mint the least-privileged member
 * claim before the first profile/database request.
 */
export class DataAccessBootstrapError extends Error {
  constructor(
    readonly status: number,
    readonly restricted = false,
  ) {
    super('auth/data-access-bootstrap-failed');
    this.name = 'DataAccessBootstrapError';
  }
}

/** Checks account standing before any profile/bootstrap database writes. */
async function checkAccountAccess(user: User): Promise<void> {
  const token = await user.getIdToken();
  let response: Response;
  try {
    response = await fetch('/api/security/session', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ checkOnly: true }),
    });
  } catch {
    // Access cannot be established without the edge decision. The middleware
    // and database both enforce standing, so an unavailable check must not let
    // profile bootstrap or subsequent database reads continue.
    throw new DataAccessBootstrapError(503);
  }
  if (response.status === 451 || response.status === 403) {
    const body = (await response.json().catch(() => ({}))) as {
      blocked?: unknown;
      legalNotice?: unknown;
      reason?: unknown;
    };
    if (response.status === 451 || body.blocked === true) {
      try {
        sessionStorage.setItem(
          'bsdc-access-restriction',
          JSON.stringify({
            notice: typeof body.legalNotice === 'string' ? body.legalNotice : '',
            reason: typeof body.reason === 'string' ? body.reason : '',
          }),
        );
      } catch {
        // The destination shows a safe generic notice if storage is unavailable.
      }
      if (typeof window !== 'undefined' && window.location.pathname !== '/access-restricted') {
        window.location.replace('/access-restricted');
      }
      throw new DataAccessBootstrapError(response.status, true);
    }
  }
  if (!response.ok) throw new DataAccessBootstrapError(response.status || 503);
}

/** Capture a trusted Cloudflare edge address after the member profile exists. */
export async function recordCurrentAccess(user: User): Promise<void> {
  const token = await user.getIdToken();
  try {
    await fetch('/api/security/session', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}',
    });
  } catch {
    // Observation is best-effort; account access must remain available offline.
  }
}

function hasDataRole(token: IdTokenResult): boolean {
  return token.claims['role'] === DATA_ROLE;
}

function isExpiringSoon(token: IdTokenResult): boolean {
  const expMs = Date.parse(token.expirationTime);
  return Number.isFinite(expMs) && expMs <= Date.now() + 60_000;
}

/**
 * Uses the role already present in a signed Firebase token when repairing a
 * legacy token. The server verifies the request but uses current database
 * authority, not that cached role, when issuing application privileges.
 */
export function bootstrapRole(claims: Record<string, unknown>) {
  return readClaims(claims).role;
}

/**
 * Ensures subsequent Supabase calls run as Postgres `authenticated`. The
 * endpoint permits only a caller's own least-privileged bootstrap/repair and
 * refreshes the Firebase token before the caller continues to the data layer.
 */
async function bootstrapDataAccess(user: User): Promise<IdTokenResult> {
  await checkAccountAccess(user);
  let current = await user.getIdTokenResult();
  if (hasDataRole(current) && isExpiringSoon(current)) {
    current = await user.getIdTokenResult(true);
  }
  if (hasDataRole(current)) return current;

  const idToken = await user.getIdToken();
  const response = await fetch('/api/auth/claims', {
    method: 'POST',
    headers: { authorization: `Bearer ${idToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      uid: user.uid,
      role: bootstrapRole(current.claims),
      // The endpoint derives vendor/staff from verified database authority,
      // never from browser-supplied privilege flags or a stale signed role.
      vendor: false,
      staff: false,
    }),
  });
  if (!response.ok) throw new DataAccessBootstrapError(response.status);

  const refreshed = await user.getIdTokenResult(true);
  if (!hasDataRole(refreshed)) throw new DataAccessBootstrapError(502);
  return refreshed;
}

// Token refresh emits another auth event and many queries can start together.
// Share only in-flight work, not a resolved token (which can expire/change).
const pending = new WeakMap<User, Promise<IdTokenResult>>();

export function ensureDataAccess(user: User): Promise<IdTokenResult> {
  const existing = pending.get(user);
  if (existing) return existing;
  const request = bootstrapDataAccess(user).finally(() => pending.delete(user));
  pending.set(user, request);
  return request;
}
