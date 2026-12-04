/**
 * Web Crypto RS256 Firebase ID Token Verifier for Cloudflare Workers.
 */

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkCache {
  keys: JsonWebKey[];
  expiresAtMs: number;
}

let cachedJwks: JwkCache | null = null;

function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function fetchFirebaseJwks(): Promise<JsonWebKey[]> {
  if (cachedJwks && Date.now() < cachedJwks.expiresAtMs) {
    return cachedJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) throw new Error(`Failed to fetch Firebase JWKS: ${res.status}`);
  const body = (await res.json()) as { keys: JsonWebKey[] };
  cachedJwks = { keys: body.keys, expiresAtMs: Date.now() + 3600_000 };
  return body.keys;
}

export interface FirebaseTokenClaims {
  sub: string;
  email?: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
}

export async function verifyFirebaseIdToken(
  idToken: string,
  projectId: string
): Promise<FirebaseTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerB64))) as {
    alg: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const keys = await fetchFirebaseJwks();
  const jwk = keys.find((k) => (k as { kid?: string }).kid === header.kid);
  if (!jwk) throw new Error('Matching Firebase JWK not found');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlDecode(sigB64);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signedData);
  if (!valid) throw new Error('Invalid Firebase JWT signature');

  const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64))) as FirebaseTokenClaims;
  const nowSec = Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId) throw new Error('Invalid JWT audience');
  if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid JWT issuer');
  if (claims.exp <= nowSec) throw new Error('Firebase ID token expired');
  if (!claims.sub) throw new Error('Missing subject claim');

  return claims;
}
