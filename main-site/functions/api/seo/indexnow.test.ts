import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeIndexNowUrls, onRequestGet, onRequestPost } from './indexnow';

const configuredEnv = {
  INDEXNOW_KEY: '5f6041ad86678167338c3ddd308d12a3',
  INDEXNOW_SECRET: 'scheduler-secret',
  SUPABASE_URL: 'https://db.example',
  SUPABASE_ANON_KEY: 'sb_publishable_test_key',
  SITE_URL: 'https://site.example',
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type GetContext = Parameters<typeof onRequestGet>[0];
type PostContext = Parameters<typeof onRequestPost>[0];

function getContext(url: string, env: object, headers: Record<string, string> = {}): GetContext {
  return {
    request: new Request(url, { headers }),
    env,
  } as unknown as GetContext;
}

function postContext(
  url: string,
  env: object,
  body: unknown,
  headers: Record<string, string> = {},
): PostContext {
  return {
    request: new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    env,
  } as unknown as PostContext;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('IndexNow endpoint gating', () => {
  it('reports configuration without leaking secrets', async () => {
    const bare = await onRequestGet(getContext('https://site.example/api/seo/indexnow', {}));
    expect(bare.status).toBe(200);
    expect(await bare.json()).toEqual({
      keyConfigured: false,
      secretConfigured: false,
      queue: false,
    });

    const ready = await onRequestGet(
      getContext('https://site.example/api/seo/indexnow', configuredEnv),
    );
    expect(await ready.json()).toEqual({
      keyConfigured: true,
      secretConfigured: true,
      queue: true,
    });
  });

  it('refuses flush and submit when unconfigured or unauthorized', async () => {
    const unconfigured = await onRequestGet(
      getContext('https://site.example/api/seo/indexnow?flush=1', {}),
    );
    expect(unconfigured.status).toBe(503);

    const unauthorized = await onRequestGet(
      getContext('https://site.example/api/seo/indexnow?flush=1', configuredEnv),
    );
    expect(unauthorized.status).toBe(401);

    const postUnauthorized = await onRequestPost(
      postContext('https://site.example/api/seo/indexnow', configuredEnv, {
        urls: ['https://site.example/p/hello'],
      }),
    );
    expect(postUnauthorized.status).toBe(401);
  });

  it('keeps only same-host URLs, deduped and capped', () => {
    expect(
      normalizeIndexNowUrls(
        [
          'https://site.example/p/a',
          '/p/b',
          'https://evil.example/p/c',
          'notaurl',
          'https://site.example/p/a',
        ],
        'https://site.example',
      ),
    ).toEqual(['https://site.example/p/a', 'https://site.example/p/b']);
    expect(normalizeIndexNowUrls('nope', 'https://site.example')).toEqual([]);
  });
});

describe('IndexNow submission flows', () => {
  it('flushes the queue: pending -> IndexNow -> mark sent', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/rpc/indexnow_pending')) {
        return Promise.resolve(json([{ id: 7, url: 'https://site.example/p/fresh' }]));
      }
      if (url.includes('api.indexNow.org')) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body['host']).toBe('site.example');
        expect(body['key']).toBe('5f6041ad86678167338c3ddd308d12a3');
        expect(body['urlList']).toEqual(['https://site.example/p/fresh']);
        return Promise.resolve(new Response('ok', { status: 200 }));
      }
      if (url.includes('/rpc/indexnow_mark_sent')) return Promise.resolve(json(null));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await onRequestGet(
      getContext('https://site.example/api/seo/indexnow?flush=1', configuredEnv, {
        authorization: 'Bearer scheduler-secret',
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ submitted: 1, status: 200 });
    expect(calls.some((url) => url.includes('indexnow_mark_sent'))).toBe(true);
  });

  it('submits explicit URLs for an authorized caller', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await onRequestPost(
      postContext(
        'https://site.example/api/seo/indexnow',
        configuredEnv,
        { urls: ['https://site.example/jobs/react-dev'] },
        { authorization: 'Bearer scheduler-secret' },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ submitted: 1, status: 200 });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('api.indexNow.org');
  });

  it('rejects a submission with no same-host URLs', async () => {
    const response = await onRequestPost(
      postContext(
        'https://site.example/api/seo/indexnow',
        configuredEnv,
        { urls: ['https://other.example/x'] },
        { authorization: 'Bearer scheduler-secret' },
      ),
    );
    expect(response.status).toBe(400);
  });
});
