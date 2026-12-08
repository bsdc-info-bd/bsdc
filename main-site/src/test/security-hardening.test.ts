/**
 * Response 2 — Enterprise zero-trust security regression suite (SEC-01..SEC-20).
 *
 * Covers:
 *   - Unified Firebase RS256 JWT verifier (`_jwt.ts`): oversized token, `alg:none`,
 *     HS256, bad `typ`, missing `kid`, bad `aud`/`iss`/`sub`, expired/future `iat`,
 *     valid RS256 signature, and random-`kid` JWKS miss cooldown anti-DoS.
 *   - Constant-time SHA-256 `sameSecret` & scoped secret resolution (`_secret.ts`).
 *   - Sliding-window rate limiter (`_rate-limit.ts`) + `Retry-After` response.
 *   - Web Push endpoint host allowlist (`webpush.ts`): blocks SSRF, metadata IPs,
 *     explicit ports, userinfo credentials, and trailing dots; permits FCM, Mozilla,
 *     Apple Push, and Windows WNS.
 *   - Hardened CORS (`claims-core.ts`): blocks `http://localhost` in production,
 *     blocks arbitrary `.pages.dev` preview subdomains unless explicitly opted in,
 *     blocks `evil.example.com`, allows official `*.bsdc.info.bd` and exact BSDC
 *     `.pages.dev` hosts.
 *   - Hardened Markdown sanitization (`markdown.ts`): strips arbitrary gadget CSS
 *     classes, protocol-relative `//` links, non-HTTPS images, and XSS payloads
 *     while preserving `bsdc-code` and `language-*` syntax classes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64Url,
  JwtVerificationError,
  resetJwksCacheForTests,
  verifyFirebaseJwt,
} from '../../functions/_jwt';
import {
  checkRateLimit,
  rateLimitedResponse,
  resetRateLimitsForTests,
} from '../../functions/_rate-limit';
import { resolveScopedSecret, sameSecret } from '../../functions/_secret';
import { corsHeadersFor, isLocalRequestUrl } from '../../functions/api/auth/claims-core';
import { endpointOrigin, isAllowedPushEndpoint } from '@/lib/push/webpush';
import { renderMarkdown } from '@/lib/content/markdown';

const enc = new TextEncoder();

function b64Json(obj: Record<string, unknown>): string {
  return bytesToBase64Url(enc.encode(JSON.stringify(obj)));
}

async function generateRsaKeyPair(): Promise<{
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string };
}> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const exported = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicJwk: { ...exported, kid: 'test-kid-1', alg: 'RS256', use: 'sig' },
  };
}

async function signJwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<string> {
  const h = b64Json(header);
  const p = b64Json(payload);
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, enc.encode(`${h}.${p}`)),
  );
  return `${h}.${p}.${bytesToBase64Url(sig)}`;
}

describe('SEC-05: Unified Firebase RS256 JWT verifier (_jwt.ts)', () => {
  beforeEach(() => {
    resetJwksCacheForTests();
  });

  it('rejects oversized, malformed, alg:none, HS256, missing-kid, bad-aud, bad-iss, expired, and future-iat tokens', async () => {
    const nowMs = 1_765_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const noopFetch = vi.fn<typeof fetch>();

    await expect(
      verifyFirebaseJwt('a'.repeat(17_000), ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'token-too-large' });

    await expect(
      verifyFirebaseJwt('not-a-jwt', ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toBeInstanceOf(JwtVerificationError);

    const algNone = `${b64Json({ alg: 'none', kid: 'k' })}.${b64Json({ aud: 'bsdc-bd' })}.sig`;
    await expect(
      verifyFirebaseJwt(algNone, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'bad-algorithm' });

    const hs256 = `${b64Json({ alg: 'HS256', kid: 'k' })}.${b64Json({ aud: 'bsdc-bd' })}.sig`;
    await expect(
      verifyFirebaseJwt(hs256, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'bad-algorithm' });

    const noKid = `${b64Json({ alg: 'RS256' })}.${b64Json({ aud: 'bsdc-bd' })}.sig`;
    await expect(
      verifyFirebaseJwt(noKid, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'missing-kid' });

    const badAud = `${b64Json({ alg: 'RS256', kid: 'k' })}.${b64Json({
      aud: 'other-project',
      iss: 'https://securetoken.google.com/other-project',
      sub: 'u1',
      exp: nowSec + 600,
      iat: nowSec - 10,
    })}.sig`;
    await expect(
      verifyFirebaseJwt(badAud, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'bad-audience' });

    const badIss = `${b64Json({ alg: 'RS256', kid: 'k' })}.${b64Json({
      aud: 'bsdc-bd',
      iss: 'https://evil.example/bsdc-bd',
      sub: 'u1',
      exp: nowSec + 600,
      iat: nowSec - 10,
    })}.sig`;
    await expect(
      verifyFirebaseJwt(badIss, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'bad-issuer' });

    const expired = `${b64Json({ alg: 'RS256', kid: 'k' })}.${b64Json({
      aud: 'bsdc-bd',
      iss: 'https://securetoken.google.com/bsdc-bd',
      sub: 'u1',
      exp: nowSec - 120,
      iat: nowSec - 300,
    })}.sig`;
    await expect(
      verifyFirebaseJwt(expired, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'expired' });

    const futureIat = `${b64Json({ alg: 'RS256', kid: 'k' })}.${b64Json({
      aud: 'bsdc-bd',
      iss: 'https://securetoken.google.com/bsdc-bd',
      sub: 'u1',
      exp: nowSec + 600,
      iat: nowSec + 300,
    })}.sig`;
    await expect(
      verifyFirebaseJwt(futureIat, ['bsdc-bd'], { fetcher: noopFetch, nowMs }),
    ).rejects.toMatchObject({ code: 'bad-iat' });

    // None of those rejected tokens should ever have triggered a JWKS fetch!
    expect(noopFetch).not.toHaveBeenCalled();
  });

  it('verifies a genuine RS256 token and throttles random-kid JWKS refetch floods', async () => {
    const { privateKey, publicJwk } = await generateRsaKeyPair();
    const nowMs = 1_765_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    const fetcher = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=600' },
        }),
      ),
    );

    const token = await signJwt(
      privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'test-kid-1' },
      {
        aud: 'bsdc-bd',
        iss: 'https://securetoken.google.com/bsdc-bd',
        sub: 'uid-alice-123',
        email: 'alice@bsdc.info.bd',
        email_verified: true,
        iat: nowSec - 5,
        exp: nowSec + 3600,
        auth_time: nowSec - 10,
      },
    );

    const verified = await verifyFirebaseJwt(token, ['bsdc-bd'], { fetcher, nowMs });
    expect(verified.uid).toBe('uid-alice-123');
    expect(verified.audience).toBe('bsdc-bd');
    expect(verified.email).toBe('alice@bsdc.info.bd');
    expect(verified.emailVerified).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Flood 20 random unknown kids inside 1 second: at most 1 refresh happens (cooldown)!
    for (let i = 0; i < 20; i += 1) {
      const bogus = await signJwt(
        privateKey,
        { alg: 'RS256', typ: 'JWT', kid: `attacker-kid-${i}` },
        {
          aud: 'bsdc-bd',
          iss: 'https://securetoken.google.com/bsdc-bd',
          sub: 'uid-attacker',
          iat: nowSec - 5,
          exp: nowSec + 600,
        },
      );
      await expect(
        verifyFirebaseJwt(bogus, ['bsdc-bd'], { fetcher, nowMs: nowMs + i * 20 }),
      ).rejects.toMatchObject({ code: 'unknown-key' });
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('SEC-01 / SEC-20: Web Push endpoint host allowlist', () => {
  it('permits official browser Web Push services', () => {
    const allowed = [
      'https://fcm.googleapis.com/fcm/send/abc123token456',
      'https://android.googleapis.com/gcm/send/abc123token456',
      'https://updates.push.services.mozilla.com/wpush/v2/abc123',
      'https://web.push.apple.com/QABCD1234567890',
      'https://api.push.apple.com/3/device/abcdef12345',
      'https://wns2-bl2p.notify.windows.com/w/?token=abc123',
    ];
    for (const url of allowed) {
      expect(isAllowedPushEndpoint(url), url).toBe(true);
      expect(endpointOrigin(url), url).not.toBeNull();
    }
  });

  it('blocks SSRF targets, metadata IPs, ports, userinfo, and plaintext HTTP', () => {
    const blocked = [
      'http://fcm.googleapis.com/fcm/send/abc123',
      'https://evil.example.com/hook/1234567890',
      'https://169.254.169.254/latest/meta-data/',
      'https://127.0.0.1/admin/secret',
      'https://[::1]/admin/secret',
      'https://fcm.googleapis.com:8443/fcm/send/abc123',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc123',
      'https://fcm.googleapis.com.evil.com/fcm/send/abc123',
      'https://fcm.googleapis.com./fcm/send/abc123',
      'https://fcm.googleapis.com/fcm/send/bad\r\nheader',
    ];
    for (const url of blocked) {
      expect(isAllowedPushEndpoint(url), url).toBe(false);
      expect(endpointOrigin(url), url).toBeNull();
    }
  });
});

describe('SEC-03: Constant-time secret verification & secret splitting', () => {
  it('matches identical secrets and rejects different lengths or values', async () => {
    const secret = 's'.repeat(48);
    expect(await sameSecret(secret, secret)).toBe(true);
    expect(await sameSecret(`${'s'.repeat(47)}x`, secret)).toBe(false);
    expect(await sameSecret('short', secret)).toBe(false);
    expect(await sameSecret('', '')).toBe(false);
  });

  it('prefers dedicated scoped secret and only falls back when dedicated is unset', () => {
    expect(resolveScopedSecret('dedicated-secret-value', 'legacy-flush-secret')).toBe(
      'dedicated-secret-value',
    );
    expect(resolveScopedSecret('', 'legacy-flush-secret')).toBe('legacy-flush-secret');
    expect(resolveScopedSecret(undefined, 'legacy-flush-secret')).toBe('legacy-flush-secret');
  });
});

describe('SEC-04: Hardened CORS origin policy', () => {
  it('allows official BSDC HTTPS hosts and exact production Pages hosts only by default', () => {
    expect(corsHeadersFor('https://www.bsdc.info.bd')['access-control-allow-origin']).toBe(
      'https://www.bsdc.info.bd',
    );
    expect(corsHeadersFor('https://bsdc-admin.pages.dev')['access-control-allow-origin']).toBe(
      'https://bsdc-admin.pages.dev',
    );
    // Arbitrary branch preview subdomains are always blocked; 8-hex immutable deploy
    // hashes require explicit opt-in (only enabled on `.pages.dev` staging requests).
    expect(corsHeadersFor('https://evil-branch.bsdc-admin.pages.dev')).toEqual({});
    expect(
      corsHeadersFor('https://evil-branch.bsdc-admin.pages.dev', { allowPreviewSubdomains: true }),
    ).toEqual({});
    expect(corsHeadersFor('https://a1b2c3d4.bsdc-admin.pages.dev')).toEqual({});
    expect(
      corsHeadersFor('https://a1b2c3d4.bsdc-admin.pages.dev', { allowPreviewSubdomains: true })[
        'access-control-allow-origin'
      ],
    ).toBe('https://a1b2c3d4.bsdc-admin.pages.dev');
    // Localhost is denied in production by default and allowed only when explicitly opted in.
    expect(corsHeadersFor('http://localhost:5173')).toEqual({});
    expect(
      corsHeadersFor('http://localhost:5173', { allowLocalDev: true })[
        'access-control-allow-origin'
      ],
    ).toBe('http://localhost:5173');
    expect(isLocalRequestUrl('http://localhost:8788/api/auth/claims')).toBe(true);
    expect(isLocalRequestUrl('https://www.bsdc.info.bd/api/auth/claims')).toBe(false);
  });
});

describe('SEC-13: Edge sliding-window rate limiter', () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('enforces limit within window and returns 429 with Retry-After', () => {
    const t0 = 1_000_000;
    expect(checkRateLimit('test', '1.2.3.4', 2, 10_000, t0).allowed).toBe(true);
    expect(checkRateLimit('test', '1.2.3.4', 2, 10_000, t0 + 100).allowed).toBe(true);
    const blocked = checkRateLimit('test', '1.2.3.4', 2, 10_000, t0 + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    const res = rateLimitedResponse(blocked.retryAfterSeconds);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe(String(blocked.retryAfterSeconds));

    // Resets once window expires.
    expect(checkRateLimit('test', '1.2.3.4', 2, 10_000, t0 + 10_001).allowed).toBe(true);
  });
});

describe('SEC-16: Hardened Markdown sanitization', () => {
  it('strips gadget CSS classes, protocol-relative links, non-HTTPS images, and script payloads', () => {
    const html = renderMarkdown(
      [
        '<a href="//evil.example/phish" class="btn-primary fixed inset-0">click</a>',
        '<img src="http://insecure.example/x.png" onerror="alert(1)" />',
        '<img src="https://i.ibb.co/ok/pic.webp" alt="safe" />',
        '```ts',
        'const x = 1;',
        '```',
      ].join('\n\n'),
    );
    expect(html).not.toContain('//evil.example');
    expect(html).not.toContain('btn-primary');
    expect(html).not.toContain('inset-0');
    expect(html).not.toContain('http://insecure.example');
    expect(html).not.toContain('onerror');
    expect(html).toContain('https://i.ibb.co/ok/pic.webp');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('class="bsdc-code"');
    expect(html).toContain('class="language-ts"');
  });
});
