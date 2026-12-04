/**
 * The one place `jose` is called.
 *
 * Keeping the JWT library behind this function means `@undal/shared-edge` stays
 * testable with a fake verifier, and the Workers never touch crypto directly.
 * RS256 only: Firebase ID tokens are RS256, and accepting `none` or HS256 here
 * would be the classic JWT mistake.
 */
import { importJWK, jwtVerify, type JWK } from 'jose';
import type { Jwk } from './firebase.js';

/**
 * Verify a Firebase ID token against a JWKS and return its payload.
 *
 * `clockTolerance` is 60 s: a tablet whose clock drifted by a minute should not
 * be told its session expired, and a token cannot be replayed within a minute
 * to any meaningful advantage.
 */
export async function verifyWithJose(
  token: string,
  jwks: Jwk[],
): Promise<Record<string, unknown>> {
  const header = decodeHeader(token);
  const kid = typeof header['kid'] === 'string' ? header['kid'] : null;

  const candidate =
    jwks.find((key) => key.kid === kid) ?? (jwks.length === 1 ? jwks[0] : undefined);
  if (!candidate) {
    throw new Error('no matching signing key for this token');
  }

  const key = await importJWK(candidate as unknown as JWK, 'RS256');
  const { payload } = await jwtVerify(token, key, {
    algorithms: ['RS256'],
    clockTolerance: 60,
  });

  return payload as Record<string, unknown>;
}

/** Read the JOSE header without verifying it (safe: used only to pick a key). */
export function decodeHeader(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('not a JWT');
  const encoded = parts[0];
  if (!encoded) throw new Error('not a JWT');

  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  // `atob` is part of the Workers runtime; there is no Buffer on the edge, and
  // a Node-only fallback would be dead code that TypeScript cannot verify.
  const json = atob(padded);

  return JSON.parse(json) as Record<string, unknown>;
}
