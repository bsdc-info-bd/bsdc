import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from '../src/app.js';
import { HttpError, businessRule, notFound, rateLimited } from '../src/errors.js';
import { json } from '../src/http.js';
import { Router } from '../src/router.js';
import type { Role } from '@undal/shared-types';
import type { TokenClaims, VerifyIdToken } from '../src/auth.js';

const PUBLIC = 'https://undal.bsdc.info.bd';
const ADMIN = 'https://admin.undal.bsdc.info.bd';

function verifyToken(uid: string): VerifyIdToken {
  return async (token: string): Promise<TokenClaims> => {
    if (token !== 'good') throw new Error('bad signature');
    return { sub: uid, iss: 'https://securetoken.google.com/bsdc-bd', aud: 'bsdc-bd', exp: 9_999_999_999, iat: 1 };
  };
}

/** Typed JSON reader for assertions; `Response.json()` is `unknown` by design. */
async function bodyOf<T = Record<string, any>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

function app(options: { role?: string | null; readLimit?: number; writeLimit?: number } = {}) {
  const router = new Router()
    .get('/health', () => json({ ok: true, worker: 'core', version: '0.1.0' }), { authenticated: false })
    .get('/public/personalised', ({ auth }) => json({ uid: auth?.uid ?? null }), { authenticated: false })
    .get('/me', ({ auth }) => json({ uid: auth?.uid, role: auth?.role }))
    .post('/orders', () => json({ created: true }, { status: 201 }))
    .get('/boom', () => {
      throw new Error('database exploded at postgres://user:pw@host/db');
    })
    .get('/conflict', () => {
      throw new HttpError('STATE_CONFLICT', 'the order is already delivered');
    })
    .get('/rule', () => {
      throw businessRule('another rider must be available before you can decline');
    })
    .get('/missing', () => {
      throw notFound('no such order');
    })
    .get('/limit', () => {
      throw rateLimited(30);
    });

  return createWorker({
    name: 'core',
    version: '0.1.0',
    router,
    auth: {
      verify: verifyToken('uid-1'),
      loadRole: async () => (options.role ?? 'customer') as Role,
    },
    ...(options.readLimit !== undefined || options.writeLimit !== undefined
      ? {
          readLimit: { limit: options.readLimit ?? 120, windowMs: 60_000 },
          writeLimit: { limit: options.writeLimit ?? 30, windowMs: 60_000 },
        }
      : { readLimit: { limit: 1000, windowMs: 60_000 }, writeLimit: { limit: 1000, windowMs: 60_000 } }),
  });
}

const get = (path: string, init: RequestInit = {}): Request =>
  new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`, { method: 'GET', ...init });

afterEach(() => {
  vi.useRealTimers();
});

describe('the happy path', () => {
  it('serves a public route without a token', async () => {
    const response = await app().fetch(get('/health'));
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toMatchObject({ ok: true, worker: 'core' });
  });

  it('returns 201 for a create', async () => {
    const response = await app().fetch(
      get('/orders', { method: 'POST', headers: { Authorization: 'Bearer good' } }),
    );
    expect(response.status).toBe(201);
  });

  it('serves both the versioned and the unversioned path to the same route', async () => {
    // Route tables are written without a version, so /v1/me and /me land on the
    // same handler. When v2 arrives it registers under its own prefix and the
    // unversioned path can keep serving the current one.
    const headers = { Authorization: 'Bearer good' };
    const versioned = await app().fetch(get('/me', { headers }));
    const bare = await app().fetch(
      new Request('https://core.api.undal.bsdc.info.bd/me', { headers }),
    );
    expect(versioned.status).toBe(200);
    expect(bare.status).toBe(200);
    expect(await bodyOf(versioned)).toEqual(await bodyOf(bare));
  });
});

describe('anonymous routes', () => {
  /**
   * The gateway's routes. A redirector that verified a token would be a second
   * authentication implementation, and its `401` would be indistinguishable from an
   * expired session — so `anonymous` skips the lookup entirely rather than making it
   * optional.
   */
  const gateway = () => {
    let verifications = 0;
    const router = new Router()
      .get(
        '/route/*',
        ({ params }) => json({ rest: params['*'] ?? '', auth: null }),
        { authenticated: false, anonymous: true },
      )
      .get(
        '/maybe',
        ({ auth }) => json({ uid: auth?.uid ?? null }),
        { authenticated: false, anonymous: true },
      );

    const app = createWorker({
      name: 'hybrid',
      version: '0.1.0',
      router,
      auth: {
        verify: async (token: string) => {
          verifications += 1;
          return verifyToken('uid-1')(token);
        },
      },
    });
    return { app, verifications: () => verifications };
  };

  it('never calls the verifier, even when a valid token is present', async () => {
    const built = gateway();
    const response = await built.app.fetch(
      new Request('https://hybrid.api.undal.bsdc.info.bd/v1/route/v1/orders', {
        headers: { Authorization: 'Bearer good' },
      }),
    );
    expect(response.status).toBe(200);
    expect(built.verifications()).toBe(0);
  });

  it('hands the handler a null auth instead of a resolved one', async () => {
    const response = await gateway().app.fetch(
      new Request('https://hybrid.api.undal.bsdc.info.bd/maybe', {
        headers: { Authorization: 'Bearer good' },
      }),
    );
    expect(await bodyOf(response)).toEqual({ uid: null });
  });

  it('refuses to build a route that is both anonymous and authenticated', () => {
    // The contradiction has no correct resolution: one says the token is never read,
    // the other that one is required. Throwing at registration turns it into a test
    // failure instead of an endpoint silently left open or silently unusable.
    expect(
      () =>
        new Router().get('/both', () => json({}), {
          authenticated: true,
          anonymous: true,
        }),
    ).toThrow(/anonymous and authenticated/);
  });
});

describe('authentication', () => {
  it('rejects a protected route with no token', async () => {
    const response = await app().fetch(get('/me'));
    expect(response.status).toBe(401);
    const body = await bodyOf(response);
    expect(body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a token that fails verification', async () => {
    const response = await app().fetch(get('/me', { headers: { Authorization: 'Bearer bad' } }));
    expect(response.status).toBe(401);
  });

  it('accepts a verified token and exposes uid and role to the handler', async () => {
    const response = await app({ role: 'vendor' }).fetch(
      get('/me', { headers: { Authorization: 'Bearer good' } }),
    );
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ uid: 'uid-1', role: 'vendor' });
  });

  it('a public route still personalises when a token is present', async () => {
    const anonymous = await app().fetch(get('/public/personalised'));
    expect(await bodyOf(anonymous)).toEqual({ uid: null });
    const signedIn = await app().fetch(
      get('/public/personalised', { headers: { Authorization: 'Bearer good' } }),
    );
    expect(await bodyOf(signedIn)).toEqual({ uid: 'uid-1' });
  });
});

describe('the error envelope', () => {
  it('never leaks an internal error message', async () => {
    // /boom is a protected route, so the token is required; the point of the
    // test is what happens *after* the handler throws.
    const response = await app().fetch(get('/boom', { headers: { Authorization: 'Bearer good' } }));
    expect(response.status).toBe(500);
    const body = await bodyOf(response);
    expect(body.error.code).toBe('INTERNAL');
    // The thrown message contained a database URL with a password.
    expect(JSON.stringify(body)).not.toContain('postgres://');
    expect(JSON.stringify(body)).not.toContain('pw@host');
    expect(body.error.requestId).toBeTruthy();
  });

  it('maps codes to statuses', async () => {
    const cases: Array<[string, number, string]> = [
      ['/conflict', 409, 'STATE_CONFLICT'],
      ['/rule', 422, 'BUSINESS_RULE'],
      ['/missing', 404, 'NOT_FOUND'],
      ['/limit', 429, 'RATE_LIMITED'],
    ];
    for (const [path, status, code] of cases) {
      const response = await app().fetch(get(path, { headers: { Authorization: 'Bearer good' } }));
      expect(response.status).toBe(status);
      expect((await bodyOf(response)).error.code).toBe(code);
    }
  });

  it('sends Retry-After with a 429', async () => {
    const response = await app().fetch(get('/limit', { headers: { Authorization: 'Bearer good' } }));
    expect(response.headers.get('Retry-After')).toBe('30');
  });

  it('404s an unknown path with the envelope, not a bare string', async () => {
    const response = await app().fetch(get('/nope'));
    expect(response.status).toBe(404);
    expect((await bodyOf(response)).error.code).toBe('NOT_FOUND');
  });

  it('405s a known path under the wrong verb, with Allow', async () => {
    const response = await app().fetch(get('/orders'));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
  });
});

describe('CORS', () => {
  it('answers a preflight only for a first-party origin', async () => {
    const allowed = await app().fetch(
      new Request('https://core.api.undal.bsdc.info.bd/v1/health', {
        method: 'OPTIONS',
        headers: { Origin: PUBLIC },
      }),
    );
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(PUBLIC);

    const admin = await app().fetch(
      new Request('https://core.api.undal.bsdc.info.bd/v1/health', {
        method: 'OPTIONS',
        headers: { Origin: ADMIN },
      }),
    );
    expect(admin.headers.get('Access-Control-Allow-Origin')).toBe(ADMIN);
  });

  it('never reflects an unknown origin', async () => {
    const response = await app().fetch(
      new Request('https://core.api.undal.bsdc.info.bd/v1/health', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
    );
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('request ids', () => {
  it('echoes a well-formed client request id', async () => {
    const response = await app().fetch(
      get('/health', { headers: { 'X-Request-Id': 'trace-abc-123' } }),
    );
    expect(response.headers.get('X-Request-Id')).toBe('trace-abc-123');
  });

  it('replaces a malformed one rather than trusting it', async () => {
    const response = await app().fetch(
      get('/health', { headers: { 'X-Request-Id': 'not a valid id!' } }),
    );
    const id = response.headers.get('X-Request-Id');
    expect(id).not.toBe('not a valid id!');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('rate limiting', () => {
  it('allows the budget then returns 429 with Retry-After', async () => {
    const limited = app({ readLimit: 2 });
    const first = await limited.fetch(get('/health'));
    const second = await limited.fetch(get('/health'));
    const third = await limited.fetch(get('/health'));

    expect(first.status).toBe(200);
    expect(second.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(third.status).toBe(429);
    expect(third.headers.get('Retry-After')).toBeTruthy();
  });

  it('counts reads and writes against separate budgets', async () => {
    const limited = app({ readLimit: 1, writeLimit: 5 });
    await limited.fetch(get('/health'));
    expect((await limited.fetch(get('/health'))).status).toBe(429);
    // The write budget is untouched by the read burst.
    const write = await limited.fetch(
      get('/orders', { method: 'POST', headers: { Authorization: 'Bearer good' } }),
    );
    expect(write.status).toBe(201);
  });
});

describe('security headers', () => {
  it('sets them on success and on failure alike', async () => {
    const authenticated = { headers: { Authorization: 'Bearer good' } };
    for (const response of [
      await app().fetch(get('/health')),
      await app().fetch(get('/boom', authenticated)),
      await app().fetch(get('/me')),
    ]) {
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('X-Frame-Options')).toBe('DENY');
      expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    }
  });

  it('marks authenticated responses no-store', async () => {
    const response = await app().fetch(get('/me', { headers: { Authorization: 'Bearer good' } }));
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('the request body ceiling', () => {
  /** A route that echoes how much body it managed to read. */
  function sizedApp(maxBodyBytes?: number) {
    const router = new Router()
      .post('/echo', async ({ request }) => json({ read: (await request.text()).length }))
      .post(
        '/kyc',
        async ({ request }) => json({ read: (await request.text()).length }),
        ...(maxBodyBytes === undefined ? [] : [{ maxBodyBytes }]),
      );
    return createWorker({
      name: 'core',
      version: '0.1.0',
      router,
      auth: { verify: verifyToken('uid-1'), loadRole: async () => 'customer' as Role },
    });
  }

  const post = (path: string, body: string, headers: Record<string, string> = {}) =>
    new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`, {
      method: 'POST',
      body,
      headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json', ...headers },
    });

  it('refuses a declared length above the route default, before reading anything', async () => {
    const response = await sizedApp().fetch(post('/echo', '{"a":1}', { 'Content-Length': '300000' }));
    expect(response.status).toBe(400);
    const body = await bodyOf(response);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.fields[0].path).toBe('body');
    expect(body.error.message).toContain('262144');
  });

  it('honours a route that raises its own ceiling', async () => {
    const app300 = sizedApp(2048);
    expect((await app300.fetch(post('/kyc', 'x'.repeat(1000)))).status).toBe(200);
    // Same size, default route: refused by the 256 KB default only above it, so a
    // 300 KB body proves the per-route number is the one in force.
    expect((await app300.fetch(post('/echo', 'x'.repeat(300 * 1024)))).status).toBe(400);
  });

  it('stops a chunked body that declares no length, mid-stream', async () => {
    // No `Content-Length`: a streaming body has none, and the header check cannot see
    // it. The counted stream is the only thing that can.
    const payload = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(400 * 1024)));
        controller.close();
      },
    });
    const request = new Request('https://core.api.undal.bsdc.info.bd/v1/echo', {
      method: 'POST',
      body: payload,
      headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' },
      duplex: 'half',
    } as RequestInit);

    const response = await sizedApp().fetch(request);
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).error.message).toContain('262144');
  });

  it('lets a body exactly at the ceiling through', async () => {
    const exact = 'x'.repeat(256 * 1024);
    const response = await sizedApp().fetch(post('/echo', exact));
    expect(response.status).toBe(200);
    expect((await bodyOf(response)).read).toBe(256 * 1024);
  });
});
