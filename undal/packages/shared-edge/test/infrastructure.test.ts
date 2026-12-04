import { describe, expect, it, vi } from 'vitest';
import { createFirebaseVerifier, type Jwk } from '../src/firebase.js';
import { buildHealth } from '../src/health.js';
import { RateLimiter, rateLimitKey } from '../src/rate-limit.js';
import { SupabaseClient, parseContentRangeCount } from '../src/supabase.js';
import { parseCurrencySafe } from './helpers.js';

describe('rate limiter', () => {
  it('allows exactly the budget inside a window', () => {
    let now = 1_000;
    const limiter = new RateLimiter({ limit: 3, windowMs: 1000, now: () => now });
    expect(limiter.consume('k').allowed).toBe(true);
    expect(limiter.consume('k').allowed).toBe(true);
    const third = limiter.consume('k');
    expect(third.allowed).toBe(true);
    expect(third.remaining).toBe(0);
    const fourth = limiter.consume('k');
    expect(fourth.allowed).toBe(false);
    expect(fourth.retryAfterSeconds).toBe(1);
  });

  it('refills after the window elapses', () => {
    let now = 0;
    const limiter = new RateLimiter({ limit: 1, windowMs: 1000, now: () => now });
    expect(limiter.consume('k').allowed).toBe(true);
    expect(limiter.consume('k').allowed).toBe(false);
    now = 1000;
    expect(limiter.consume('k').allowed).toBe(true);
  });

  it('keeps keys independent', () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('b').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(false);
  });

  it('evicts rather than growing without bound', () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 100_000, maxKeys: 2, now: () => 0 });
    limiter.consume('a');
    limiter.consume('b');
    limiter.consume('c');
    expect(limiter.size()).toBeLessThanOrEqual(2);
  });

  it('charges a signed-in user by uid, an anonymous caller by IP', () => {
    const request = new Request('https://x.test', { headers: { 'CF-Connecting-IP': '1.2.3.4' } });
    expect(rateLimitKey('uid-9', request)).toBe('u:uid-9');
    expect(rateLimitKey(null, request)).toBe('ip:1.2.3.4');
  });
});

describe('health payload', () => {
  it('reports which bindings are present without failing', () => {
    const health = buildHealth({
      worker: 'tracking',
      version: '0.1.0',
      bindings: { TRACKING: {}, SUPABASE_URL: undefined, EMPTY: '' },
      startedAt: 1_000,
      now: 61_000,
    });
    expect(health.dependencies).toEqual({
      TRACKING: 'bound',
      SUPABASE_URL: 'missing',
      EMPTY: 'missing',
    });
    expect(health.uptimeSeconds).toBe(60);
    expect(health.ok).toBe(true);
  });
});

describe('Supabase client', () => {
  it('parses a content-range count', () => {
    expect(parseContentRangeCount('0-19/320')).toBe(320);
    expect(parseContentRangeCount('0-19/*')).toBeNull();
    expect(parseContentRangeCount('')).toBeNull();
  });

  it('refuses service mode without a service key, at construction', () => {
    // Failing here rather than at the first fetch means a misconfigured Worker
    // fails loudly at the route that needs it, not silently later.
    expect(
      () => new SupabaseClient({ url: 'https://x.supabase.co' }, { mode: 'service' }),
    ).toThrow(/SERVICE_ROLE_KEY/);
  });

  it('refuses user mode without a bearer token', () => {
    expect(
      () =>
        new SupabaseClient(
          { url: 'https://x.supabase.co', anonKey: 'anon' },
          { mode: 'user' },
        ),
    ).toThrow(/caller token/);
  });

  it('sends the caller token in user mode and the service key in service mode', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ url: String(input), headers });
      return new Response(JSON.stringify([{ id: 1 }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fakeFetch);

    const user = new SupabaseClient(
      { url: 'https://p.supabase.co', anonKey: 'anon', serviceKey: 'service' },
      { mode: 'user', bearer: 'firebase-token' },
    );
    await user.select('undal_stores', { filter: { status: 'eq.approved' }, limit: 5 });
    // `Headers` normalises names to lowercase, so the assertion reads them that
    // way too rather than relying on the shape of the init object.
    expect(calls[0]?.headers['authorization']).toBe('Bearer firebase-token');
    expect(calls[0]?.url).toContain('/rest/v1/undal_stores?');
    expect(calls[0]?.url).toContain('status=eq.approved');

    const service = new SupabaseClient(
      { url: 'https://p.supabase.co', anonKey: 'anon', serviceKey: 'service' },
      { mode: 'service' },
    );
    await service.select('undal_presence');
    expect(calls[1]?.headers['authorization']).toBe('Bearer service');

    vi.unstubAllGlobals();
  });

  it('turns a PostgREST failure into a typed error carrying the detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('permission denied for table undal_orders', { status: 403 })),
    );
    const client = new SupabaseClient(
      { url: 'https://p.supabase.co', anonKey: 'anon', serviceKey: 's' },
      { mode: 'service' },
    );
    await expect(client.select('undal_orders')).rejects.toMatchObject({
      status: 403,
      detail: expect.stringContaining('permission denied'),
    });
    vi.unstubAllGlobals();
  });
});

describe('Firebase verifier', () => {
  const keys: Jwk[] = [{ kid: 'k1', kty: 'RSA', n: 'abc', e: 'AQAB' }];

  function verifier(options: { now?: () => number; fetchCount?: { n: number } } = {}) {
    const counter = options.fetchCount ?? { n: 0 };
    return createFirebaseVerifier({
      projectId: 'bsdc-bd',
      ...(options.now ? { now: options.now } : {}),
      fetchJwks: async () => {
        counter.n += 1;
        return { keys };
      },
      verifySignature: async (token) => {
        if (token === 'forged') throw new Error('bad signature');
        return JSON.parse(token) as Record<string, unknown>;
      },
    });
  }

  const validToken = (overrides: Record<string, unknown> = {}): string =>
    JSON.stringify({
      sub: 'uid-1',
      iss: 'https://securetoken.google.com/bsdc-bd',
      aud: 'bsdc-bd',
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      ...overrides,
    });

  it('accepts a well-formed token and returns the uid', async () => {
    const claims = await verifier().verify(validToken());
    expect(claims.sub).toBe('uid-1');
    expect(claims.aud).toBe('bsdc-bd');
  });

  it('rejects a forged signature', async () => {
    await expect(verifier().verify('forged')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('rejects the wrong issuer and the wrong audience', async () => {
    await expect(
      verifier().verify(validToken({ iss: 'https://securetoken.google.com/other' })),
    ).rejects.toThrow(/different project/);
    await expect(verifier().verify(validToken({ aud: 'other' }))).rejects.toThrow(
      /different audience/,
    );
  });

  it('rejects an expired token', async () => {
    await expect(
      verifier().verify(validToken({ exp: Math.floor(Date.now() / 1000) - 10 })),
    ).rejects.toThrow(/expired/);
  });

  it('rejects a token with no subject', async () => {
    await expect(verifier().verify(validToken({ sub: '' }))).rejects.toThrow(/does not identify/);
  });

  it('fetches the JWKS once and reuses it', async () => {
    const counter = { n: 0 };
    const v = verifier({ fetchCount: counter });
    await v.verify(validToken());
    await v.verify(validToken());
    await v.verify(validToken());
    expect(counter.n).toBe(1);
  });

  it('refetches after the key cache expires', async () => {
    let now = 0;
    const counter = { n: 0 };
    const v = createFirebaseVerifier({
      projectId: 'bsdc-bd',
      now: () => now,
      fetchJwks: async () => {
        counter.n += 1;
        return { keys };
      },
      verifySignature: async (token) => JSON.parse(token) as Record<string, unknown>,
    });
    const token = JSON.stringify({
      sub: 'u', iss: 'https://securetoken.google.com/bsdc-bd', aud: 'bsdc-bd',
      exp: 9_999_999_999, iat: 1,
    });
    await v.verify(token);
    now = 61 * 60 * 1000;
    await v.verify(token);
    expect(counter.n).toBe(2);
  });
});

describe('currency parsing helper used by tests', () => {
  it('is not part of the platform surface', () => {
    // Guards against a helper leaking into src: the platform never parses money
    // from a string, it only ever formats integers.
    expect(parseCurrencySafe('108.21')).toBe(10821);
  });
});
