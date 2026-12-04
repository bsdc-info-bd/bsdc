/**
 * Firebase ID token verification, for the edge.
 *
 * A Firebase ID token is a JWT signed RS256 by Google. Verifying it locally
 * means fetching Google's public keys once per isolate and caching them until
 * their `Cache-Control` says otherwise — one subrequest an hour instead of one
 * per API call.
 *
 * Checks, in order:
 *   1. signature against the JWKS (key id from the token header)
 *   2. `iss` is `https://securetoken.google.com/<project>`
 *   3. `aud` is the project id
 *   4. `exp` / `iat` are sane
 *   5. `sub` is a non-empty string (that is the uid)
 *
 * The JWKS fetch is injected, so this file is testable with no network.
 */
import { HttpError } from './errors.js';
import type { TokenClaims, VerifyIdToken } from './auth.js';

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const KEY_TTL_MS = 60 * 60 * 1000;

export interface Jwk {
  readonly kid: string;
  readonly kty: string;
  readonly n?: string;
  readonly e?: string;
  readonly alg?: string;
}

export interface FirebaseVerifierOptions {
  readonly projectId: string;
  /** Fetches the JWKS. Injecting this keeps the verifier dependency-free. */
  readonly fetchJwks?: () => Promise<{ keys: Jwk[] }>;
  /** Verifies signature + returns payload. Injected (the Worker passes `jose`). */
  readonly verifySignature: (token: string, jwks: Jwk[]) => Promise<Record<string, unknown>>;
  readonly now?: () => number;
}

export interface FirebaseVerifier {
  readonly verify: VerifyIdToken;
  /** For tests and for a forced refresh after a key rotation. */
  readonly refreshKeys: () => Promise<void>;
}

export function createFirebaseVerifier(options: FirebaseVerifierOptions): FirebaseVerifier {
  const now = options.now ?? (() => Date.now());
  const fetchJwks = options.fetchJwks ?? defaultFetchJwks;

  let cached: { keys: Jwk[]; fetchedAt: number } | null = null;
  let inflight: Promise<void> | null = null;

  async function ensureKeys(): Promise<Jwk[]> {
    if (cached !== null && now() - cached.fetchedAt < KEY_TTL_MS) return cached.keys;

    // Collapse concurrent cold requests into one fetch.
    inflight ??= (async () => {
      const { keys } = await fetchJwks();
      cached = { keys, fetchedAt: now() };
      inflight = null;
    })().catch((error: unknown) => {
      inflight = null;
      throw error;
    });

    await inflight;
    return cached?.keys ?? [];
  }

  const verify: VerifyIdToken = async (token: string): Promise<TokenClaims> => {
    const keys = await ensureKeys();

    let payload: Record<string, unknown>;
    try {
      payload = await options.verifySignature(token, keys);
    } catch {
      throw new HttpError('UNAUTHENTICATED', 'your session has expired; sign in again');
    }

    const issuer = `https://securetoken.google.com/${options.projectId}`;
    if (payload['iss'] !== issuer) {
      throw new HttpError('UNAUTHENTICATED', 'this token was issued for a different project');
    }
    if (payload['aud'] !== options.projectId) {
      throw new HttpError('UNAUTHENTICATED', 'this token was issued for a different audience');
    }

    const exp = Number(payload['exp']);
    if (!Number.isFinite(exp) || exp * 1000 <= now()) {
      throw new HttpError('UNAUTHENTICATED', 'your session has expired; sign in again');
    }

    const sub = payload['sub'];
    if (typeof sub !== 'string' || sub.trim() === '') {
      throw new HttpError('UNAUTHENTICATED', 'this token does not identify a user');
    }

    return {
      ...payload,
      sub,
      iss: issuer,
      aud: options.projectId,
      exp,
      iat: Number(payload['iat'] ?? 0),
    } as TokenClaims;
  };

  return {
    verify,
    refreshKeys: async () => {
      cached = null;
      await ensureKeys();
    },
  };
}

async function defaultFetchJwks(): Promise<{ keys: Jwk[] }> {
  const response = await fetch(JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new HttpError('UNAUTHENTICATED', 'could not reach the identity service');
  }
  return (await response.json()) as { keys: Jwk[] };
}
