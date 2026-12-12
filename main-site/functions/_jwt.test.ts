import { afterEach, describe, expect, it } from 'vitest';
import { JwtVerificationError, resetJwksCacheForTests, verifyFirebaseJwt } from './_jwt';

/**
 * The verifier's outbound behaviour, pinned with real Web Crypto signatures:
 * Google's JWKS endpoint answers with a redirect from some networks, and the
 * strict `redirect: 'error'` fetch that shipped before turned every such
 * answer into a rejected member token (HTTP 401 on both the session and the
 * claims endpoints while the rest of the platform stayed healthy). One https
 * redirect staying on www.googleapis.com must be followed; anything else must
 * still fail closed.
 */
const PROJECT = 'bsdc-bd';

function base64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function mintRealToken(
  kid: string,
): Promise<{ token: string; jwk: Record<string, unknown> }> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlJson({ alg: 'RS256', typ: 'JWT', kid });
  const payload = base64UrlJson({
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: 'diagnostic-uid',
    exp: now + 600,
    iat: now,
    auth_time: now,
  });
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    pair.privateKey,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as unknown as Record<
    string,
    unknown
  >;
  return { token: `${header}.${payload}.${base64Url(signature)}`, jwk: { ...jwk, kid } };
}

function jwksResponse(keys: readonly Record<string, unknown>[]): Response {
  return new Response(JSON.stringify({ keys }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'max-age=120' },
  });
}

afterEach(() => {
  resetJwksCacheForTests();
});

describe('verifyFirebaseJwt outbound JWKS behaviour', () => {
  it('follows one https redirect that stays on www.googleapis.com', async () => {
    const { token, jwk } = await mintRealToken('kid-redirect');
    const redirected = 'https://www.googleapis.com/service_accounts/v1/jwk/canonical';
    const calls: string[] = [];
    const fetcher = (async (url: string | URL | Request) => {
      const target = String(url);
      calls.push(target);
      if (target.startsWith(redirected)) return jwksResponse([jwk]);
      return new Response(null, { status: 302, headers: { location: redirected } });
    }) as unknown as typeof fetch;

    const verified = await verifyFirebaseJwt(token, [PROJECT], { fetcher });
    expect(verified.uid).toBe('diagnostic-uid');
    expect(calls.length).toBe(2);
  });

  it('fails closed on a redirect to any other host', async () => {
    const { token, jwk } = await mintRealToken('kid-evil');
    void jwk;
    const fetcher = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example.com/jwks' },
      })) as unknown as typeof fetch;

    await expect(verifyFirebaseJwt(token, [PROJECT], { fetcher })).rejects.toMatchObject({
      code: 'jwks-fetch-failed',
    });
  });

  it('fails closed on a plain http redirect', async () => {
    const { token } = await mintRealToken('kid-http');
    const fetcher = (async () =>
      new Response(null, {
        status: 301,
        headers: { location: 'http://www.googleapis.com/downgraded' },
      })) as unknown as typeof fetch;

    await expect(verifyFirebaseJwt(token, [PROJECT], { fetcher })).rejects.toBeInstanceOf(
      JwtVerificationError,
    );
  });

  it('verifies a direct 200 answer without any redirect', async () => {
    const { token, jwk } = await mintRealToken('kid-direct');
    const fetcher = (async () => jwksResponse([jwk])) as unknown as typeof fetch;

    const verified = await verifyFirebaseJwt(token, [PROJECT], { fetcher });
    expect(verified.uid).toBe('diagnostic-uid');
  });

  it('still rejects a token signed by a key Google does not publish', async () => {
    // Same published kid, different key underneath: the lookup succeeds and
    // the signature check itself must refuse the impostor.
    const signed = await mintRealToken('kid-published');
    const impostor = await mintRealToken('kid-published');
    const fetcher = (async () => jwksResponse([impostor.jwk])) as unknown as typeof fetch;

    await expect(verifyFirebaseJwt(signed.token, [PROJECT], { fetcher })).rejects.toMatchObject({
      code: 'bad-signature',
    });
  });
});
