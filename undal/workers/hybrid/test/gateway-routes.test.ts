/**
 * The gateway as a client sees it.
 *
 * Four promises, and each is a client-visible mistake if it breaks: a `307` that
 * keeps the method and the query, a proxy that does not eat a body, a legacy client
 * that gets a string error, and a dead target that answers `503` with a retry rather
 * than a `500` a client will retry immediately.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env.js';
import worker from '../src/index.js';

const env = (overrides: Partial<Env> = {}): Env => ({
  UNDAL_WORKER: 'hybrid',
  UNDAL_VERSION: '0.1.0',
  ...overrides,
});

interface Forwarded {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
}

let forwarded: Forwarded[] = [];

function stubFetch(handler: (entry: Forwarded) => Response) {
  forwarded = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      // The proxy forwards the body as a **stream**, never buffered, so the test
      // reads it the way a target Worker would rather than peeking at a string.
      const body =
        init?.body === undefined || init.body === null
          ? null
          : typeof init.body === 'string'
            ? init.body
            : await new Response(init.body as ReadableStream).text();
      const entry: Forwarded = {
        url: String(input),
        method: init?.method ?? 'GET',
        headers: new Headers(init?.headers),
        body,
      };
      forwarded.push(entry);
      return handler(entry);
    }),
  );
}

const call = (path: string, init: RequestInit = {}) =>
  worker.fetch(new Request(`https://hybrid.api.undal.bsdc.info.bd${path}`, init), env());

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/health and /version', () => {
  it('answers itself and never redirects its own health check', async () => {
    stubFetch(() => new Response('{}'));
    const response = await call('/health');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { worker: string; ok: boolean };
    expect(body.worker).toBe('hybrid');
    expect(body.ok).toBe(true);
    expect(forwarded).toHaveLength(0);
  });

  it('reports a malformed override map as a missing dependency rather than failing', async () => {
    const response = await worker.fetch(
      new Request('https://hybrid.api.undal.bsdc.info.bd/health'),
      env({ UNDAL_ROUTE_OVERRIDES: '{' }),
    );
    const body = (await response.json()) as { ok: boolean; dependencies: Record<string, string> };
    expect(body.ok).toBe(true);
    expect(body.dependencies.UNDAL_ROUTE_OVERRIDES).toBe('missing');
  });
});

describe('/route/*', () => {
  it('answers 307 with the target origin and keeps the method unprobed', async () => {
    stubFetch(() => new Response('never'));
    const response = await call('/route/v1/vendor/orders?status=ready', { method: 'POST' });
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe(
      'https://core.api.undal.bsdc.info.bd/v1/vendor/orders?status=ready',
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Undal-Routed-To')).toBe('core');
    // A redirector that called the target would double every request's latency.
    expect(forwarded).toHaveLength(0);
  });

  it('adds the version prefix for a legacy unversioned path', async () => {
    const response = await call('/route/orders/9f2c');
    expect(response.headers.get('Location')).toBe(
      'https://core.api.undal.bsdc.info.bd/v1/orders/9f2c',
    );
  });

  it('routes admin to the admin Worker and does not capture a neighbour', async () => {
    expect((await call('/route/v1/admin/invoices')).headers.get('Location')).toBe(
      'https://admin.api.undal.bsdc.info.bd/v1/admin/invoices',
    );
    expect((await call('/route/v1/orders-archive')).status).toBe(404);
  });

  it('is a 404 in the one envelope for an unrouted path', async () => {
    const response = await call('/route/nope');
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string; requestId: string } };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('honours a routing override without a rebuild', async () => {
    const response = await worker.fetch(
      new Request('https://hybrid.api.undal.bsdc.info.bd/route/v1/stores'),
      env({ UNDAL_ROUTE_OVERRIDES: '{"core":"https://core.preview.test"}' }),
    );
    expect(response.headers.get('Location')).toBe('https://core.preview.test/v1/stores');
  });
});

describe('/compat/*', () => {
  it('forwards the body and the query to the target Worker', async () => {
    stubFetch(() => new Response(JSON.stringify({ placed: true }), { status: 201 }));
    const response = await call('/compat/v1/orders?dry=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'a' }),
    });
    expect(response.status).toBe(201);
    expect(forwarded[0]?.url).toBe('https://core.api.undal.bsdc.info.bd/v1/orders?dry=1');
    expect(forwarded[0]?.method).toBe('POST');
    expect(forwarded[0]?.body).toBe('{"storeId":"a"}');
  });

  it('turns a bare legacy token into Bearer, and leaves a modern one alone', async () => {
    stubFetch(() => new Response('{}'));
    await call('/compat/v1/me', { headers: { 'X-BSDC-Compat': '1', Authorization: 'eyJidG9rZW4' } });
    expect(forwarded[0]?.headers.get('authorization')).toBe('Bearer eyJidG9rZW4');

    await call('/compat/v1/me', { headers: { 'X-BSDC-Compat': '1', Authorization: 'Bearer keep-me' } });
    expect(forwarded[1]?.headers.get('authorization')).toBe('Bearer keep-me');

    await call('/compat/v1/me', { headers: { 'X-BSDC-Compat': '1', 'X-Access-Token': 'legacy-tok' } });
    expect(forwarded[2]?.headers.get('authorization')).toBe('Bearer legacy-tok');
    expect(forwarded[2]?.headers.get('x-access-token')).toBeNull();
  });

  it('does not forward the caller Origin, so the target answers CORS itself', async () => {
    stubFetch(() => new Response('{}'));
    await call('/compat/v1/stores', { headers: { Origin: 'https://undal.bsdc.info.bd' } });
    expect(forwarded[0]?.headers.get('origin')).toBeNull();
    expect(forwarded[0]?.headers.get('cf-connecting-ip')).toBeNull();
  });

  it('rewrites a modern error envelope into the legacy string for a compat client', async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            error: { code: 'UNAUTHENTICATED', message: 'sign in to continue', requestId: 'r1' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const response = await call('/compat/v1/me', { headers: { 'X-BSDC-Compat': '1' } });
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: string; message?: string; status: number };
    expect(body.error).toBe('unauthorized');
    expect(body.message).toBe('sign in to continue');
    expect(body.status).toBe(401);
    expect(response.headers.get('X-Undal-Compat')).toBe('1');
  });

  it('leaves a modern client’s error envelope exactly as the target sent it', async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'no', requestId: 'r' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const response = await call('/compat/v1/admin/users');
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('FORBIDDEN');
    expect(response.headers.get('X-Undal-Compat')).toBeNull();
  });

  it('does not try to translate a success body — the target’s JSON is the contract', async () => {
    stubFetch(
      () => new Response(JSON.stringify({ stores: [], nextPage: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const response = await call('/compat/v1/stores', { headers: { 'X-BSDC-Compat': '1' } });
    expect(await response.json()).toEqual({ stores: [], nextPage: null });
  });

  it('answers 503 with Retry-After when the target cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    const response = await call('/compat/v1/stores');
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('5');
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('UPSTREAM_DOWN');
    expect(body.error.message).toContain('core');
  });

  it('passes a redirect straight through instead of following it', async () => {
    stubFetch(() => new Response(null, { status: 307, headers: { Location: 'https://x.test/y' } }));
    const response = await call('/compat/v1/stores');
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe('https://x.test/y');
  });
});

describe('/compat/verify', () => {
  it('is off unless the deployment turns it on', async () => {
    const response = await call('/compat/verify', { method: 'POST', body: '{"path":"/v1/orders"}' });
    expect(response.status).toBe(404);
  });

  it('describes routing without forwarding anything', async () => {
    stubFetch(() => new Response('never'));
    const response = await worker.fetch(
      new Request('https://hybrid.api.undal.bsdc.info.bd/compat/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '/orders' }),
      }),
      env({ UNDAL_PUBLIC_DIAGNOSTICS: '1' }),
    );
    const body = (await response.json()) as {
      routed: boolean;
      worker: string;
      target: string;
      versionAdded: boolean;
    };
    expect(body.routed).toBe(true);
    expect(body.worker).toBe('core');
    expect(body.versionAdded).toBe(true);
    expect(body.target).toBe('https://core.api.undal.bsdc.info.bd/v1/orders');
    expect(forwarded).toHaveLength(0);
  });

  it('refuses a request with no path', async () => {
    const response = await worker.fetch(
      new Request('https://hybrid.api.undal.bsdc.info.bd/compat/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env({ UNDAL_PUBLIC_DIAGNOSTICS: '1' }),
    );
    expect(response.status).toBe(400);
  });
});

describe('the gateway never authenticates', () => {
  it('does not read the Authorization header on a routed request', async () => {
    // An unverifiable token would be a 401 from any Worker that checked it. The
    // gateway's job is to carry it, not to have an opinion.
    const response = await call('/route/v1/me', { headers: { Authorization: 'garbage' } });
    expect(response.status).toBe(307);
  });
});
