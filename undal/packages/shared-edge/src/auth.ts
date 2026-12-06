/**
 * Firebase ID token verification.
 *
 * Firebase signs ID tokens with RS256 and publishes the public keys as a JWKS.
 * We verify the signature locally against that JWKS (cached in the isolate),
 * then read `sub` as the uid. We do **not** call Google's token-info endpoint
 * per request: that is one subrequest and ~80 ms on every call, and the free
 * tier is a budget.
 *
 * The verifier is injected, so the whole auth path is testable without a
 * network and without a Firebase project.
 */
import { RoleSchema, type Role } from '@undal/shared-types';
import { HttpError, unauthenticated } from './errors.js';
import type { AuthContext } from './router.js';

export interface TokenClaims {
  readonly sub: string;
  readonly iss: string;
  readonly aud: string | readonly string[];
  readonly exp: number;
  readonly iat: number;
  /** Present on email/phone accounts; absent on some OAuth providers. */
  readonly email?: string;
  readonly phone_number?: string;
  readonly name?: string;
  /** Present only when the client asked Firebase to include it. */
  readonly firebase?: {
    readonly sign_in_provider?: string;
    readonly identities?: Record<string, unknown>;
  };
  readonly [claim: string]: unknown;
}

/** Verifies a raw token and returns its claims, or throws. */
export type VerifyIdToken = (token: string) => Promise<TokenClaims>;

/** Reads a user's platform role. Returned by the caller's own DB access. */
export type LoadRole = (uid: string) => Promise<Role | null>;

export interface AuthOptions {
  readonly verify: VerifyIdToken;
  /** When false, a token is still verified but no role is looked up. */
  readonly loadRole?: LoadRole;
}

/** Bearer token from the Authorization header, or null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

/**
 * Authenticate a request. Throws `HttpError` 401 when there is no valid token,
 * and returns null when the route is public and no token was sent.
 *
 * A public route *with* a token gets an `AuthContext` — the catalog uses it to
 * personalise ranking without requiring a sign-in.
 */
export async function authenticate(
  request: Request,
  options: AuthOptions,
  required: boolean,
): Promise<AuthContext | null> {
  const token = bearerToken(request);
  if (!token) {
    if (required) throw unauthenticated();
    return null;
  }

  let claims: TokenClaims;
  try {
    claims = await options.verify(token);
  } catch (error) {
    // The reason a token failed is a detail an attacker can use (expired vs
    // wrong audience vs bad signature). The client is told one thing.
    throw unauthenticated(
      error instanceof HttpError ? error.message : 'your session has expired; sign in again',
    );
  }

  const uid = claims.sub;
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw unauthenticated('your token does not identify a user');
  }

  // A role the database cannot have stored is treated as "no role": a
  // hand-edited row must not become a capability, so the schema is the filter.
  const raw = options.loadRole ? await options.loadRole(uid) : null;
  const parsedRole = RoleSchema.safeParse(raw);
  const role: Role | null = parsedRole.success ? parsedRole.data : null;

  return { uid, role, token, claims: claims as unknown as Record<string, unknown> };
}

/**
 * Split a JWKS into a verifier.
 *
 * `createVerifier` is supplied by the Worker (it wraps `jose`), so this module
 * stays dependency-free and unit-testable; the Worker passes the real
 * implementation and the tests pass a fake.
 */
export function requireAuth(auth: AuthContext | null): AuthContext {
  if (!auth) throw unauthenticated();
  return auth;
}

export function requireRole(auth: AuthContext | null, allowed: readonly string[]): AuthContext {
  const context = requireAuth(auth);
  if (context.role === null) {
    throw new HttpError('PROFILE_REQUIRED', 'finish setting up your Undal profile first');
  }
  if (!allowed.includes(context.role)) {
    throw new HttpError('FORBIDDEN', 'your account does not have access to this');
  }
  return context;
}
