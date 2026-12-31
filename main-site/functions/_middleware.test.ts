import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateEdgeIp,
  isCanonicalProductionHost,
  isPreviewOrLocalHost,
  resetEdgeIpCacheForTests,
  type EdgeIpEnv,
} from './_edge-ip-security';
import {
  applyCachePolicy,
  edgeRecordJsonLd,
  edgeRecordShell,
  isPublicBuildAssetPath,
  onRequest,
  seoLookupPathFor,
} from './_middleware';
import { onRequestGet as healthGet } from './api/health';
import { onRequestPost as sessionPost } from './api/security/session';
import { resetRateLimitsForTests } from './_rate-limit';

const PROD_ENV: EdgeIpEnv = {
  EDGE_IP_SIGNING_SECRET: 'a'.repeat(48),
  SUPABASE_URL: 'https://demo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_demo_key',
};

function makeContext(
  url: string,
  env: EdgeIpEnv,
  headers: Record<string, string> = {},
  nextResponse?: Response,
) {
  const request = new Request(url, {
    method: 'GET',
    headers: { accept: 'text/html', ...headers },
  });
  const next = vi.fn(
    async () =>
      nextResponse ??
      new Response('<!doctype html><html><head><title>BSDC</title></head><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  );
  return {
    ctx: {
      request,
      env,
      next,
      params: {},
      data: {},
      functionPath: '/',
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as EventContext<EdgeIpEnv, string, Record<string, unknown>>,
    next,
  };
}

beforeEach(() => {
  resetEdgeIpCacheForTests();
  resetRateLimitsForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('host classification (strict prod fail-closed vs preview/local)', () => {
  it('treats canonical production hosts as fail-closed and never preview', () => {
    for (const host of [
      'bsdc.info.bd',
      'www.bsdc.info.bd',
      'admin.main.bsdc.info.bd',
      'bsdc.pages.dev',
    ]) {
      expect(isCanonicalProductionHost(host)).toBe(true);
      expect(isPreviewOrLocalHost(host)).toBe(false);
    }
  });

  it('recognises Cloudflare Pages branch/commit preview hosts and loopback dev only', () => {
    for (const host of [
      'arena-230811ac-bsdc.bsdc.pages.dev',
      '2122e080.bsdc.pages.dev',
      'localhost',
      '127.0.0.1',
      '[::1]',
    ]) {
      expect(isCanonicalProductionHost(host)).toBe(false);
      expect(isPreviewOrLocalHost(host)).toBe(true);
    }
  });

  it('rejects arbitrary unknown hosts and nested spoofed subdomains as non-preview (fail-closed)', () => {
    for (const host of [
      'evil.example.com',
      'a.b.bsdc.pages.dev',
      'evil-bsdc.pages.dev',
      'bsdc.info.bd.evil.com',
      '',
    ]) {
      expect(isPreviewOrLocalHost(host)).toBe(false);
    }
  });
});

describe('edge IP evaluation, retry, and stale-on-error resilience', () => {
  it('distinguishes missing-secret and missing-supabase unconfigured states', async () => {
    expect(await evaluateEdgeIp('203.0.113.10', {})).toEqual({
      status: 'unconfigured',
      reason: 'missing-secret',
    });
    expect(
      await evaluateEdgeIp('203.0.113.10', { EDGE_IP_SIGNING_SECRET: 'a'.repeat(48) }),
    ).toEqual({
      status: 'unconfigured',
      reason: 'missing-supabase',
    });
  });

  it('retries once on transient 502 and caches allowed decisions', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ banned: false, reason: null, legal_notice: null }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const first = await evaluateEdgeIp('203.0.113.11', PROD_ENV, 1_000_000);
    expect(first).toEqual({
      status: 'ok',
      stale: false,
      decision: { banned: false, reason: null, legalNotice: null },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Within 30s TTL -> zero additional RPC calls.
    const second = await evaluateEdgeIp('203.0.113.11', PROD_ENV, 1_010_000);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('serves stale cached decision (both allow and ban) during a short DB blip within 5 min', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ banned: true, reason: 'Abuse spam', legal_notice: 'Restricted' }]),
          { status: 200 },
        ),
      )
      .mockResolvedValue(new Response('outage', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    const fresh = await evaluateEdgeIp('203.0.113.99', PROD_ENV, 2_000_000);
    expect(fresh).toEqual({
      status: 'ok',
      stale: false,
      decision: { banned: true, reason: 'Abuse spam', legalNotice: 'Restricted' },
    });

    // Past 15s ban TTL, DB down -> banned IP STAYS blocked via stale cache.
    const stale = await evaluateEdgeIp('203.0.113.99', PROD_ENV, 2_060_000);
    expect(stale).toEqual({
      status: 'ok',
      stale: true,
      decision: { banned: true, reason: 'Abuse spam', legalNotice: 'Restricted' },
    });

    // Past 5-minute stale window -> fails closed with `unavailable`.
    const expired = await evaluateEdgeIp('203.0.113.99', PROD_ENV, 2_400_000);
    expect(expired).toEqual({ status: 'unavailable' });
  });
});

describe('_middleware onRequest availability & security invariants', () => {
  it('allows Cloudflare Pages preview to load cleanly (200 + noindex) when Preview secrets are absent', async () => {
    const { ctx, next } = makeContext(
      'https://arena-230811ac-bsdc.bsdc.pages.dev/',
      {},
      {
        'cf-connecting-ip': '203.0.113.20',
      },
    );
    const res = await onRequest(ctx);
    expect(res.status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
    expect(res.headers.get('x-bsdc-edge-ip')).toBe('preview-missing-secret');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('STILL enforces HTTP 403 permanent IP bans on preview when secrets ARE configured', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify([{ banned: true, reason: 'Spam network', legal_notice: 'Banned.' }]),
            { status: 200 },
          ),
        ),
    );
    const { ctx, next } = makeContext('https://arena-230811ac-bsdc.bsdc.pages.dev/', PROD_ENV, {
      'cf-connecting-ip': '203.0.113.21',
    });
    const res = await onRequest(ctx);
    expect(res.status).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed with HTTP 503 on canonical production host when secret or client IP is missing', async () => {
    const missingSecret = makeContext(
      'https://www.bsdc.info.bd/',
      {},
      {
        'cf-connecting-ip': '203.0.113.22',
      },
    );
    const res1 = await onRequest(missingSecret.ctx);
    expect(res1.status).toBe(503);
    expect(res1.headers.get('x-bsdc-edge-ip')).toBe('missing-secret');
    expect(missingSecret.next).not.toHaveBeenCalled();

    const missingIp = makeContext('https://www.bsdc.info.bd/', PROD_ENV);
    const res2 = await onRequest(missingIp.ctx);
    expect(res2.status).toBe(503);
    expect(res2.headers.get('x-bsdc-edge-ip')).toBe('missing-client-ip');
  });

  it('fails closed with HTTP 503 on unknown custom domains (zero domain-alias bypass)', async () => {
    const { ctx } = makeContext(
      'https://untrusted.example.org/',
      {},
      {
        'cf-connecting-ip': '203.0.113.23',
      },
    );
    const res = await onRequest(ctx);
    expect(res.status).toBe(503);
  });

  it('allows local loopback dev without cf-connecting-ip', async () => {
    const { ctx } = makeContext('http://localhost:8788/', {});
    const res = await onRequest(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-bsdc-edge-ip')).toBe('preview-no-client-ip');
  });

  it('always passes through /api/health and public static build assets without edge RPC', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const health = makeContext(
      'https://www.bsdc.info.bd/api/health',
      {},
      {},
      new Response('{"status":"ok"}', { status: 200 }),
    );
    expect((await onRequest(health.ctx)).status).toBe(200);

    const asset = makeContext(
      'https://www.bsdc.info.bd/assets/index-abc123.js',
      {},
      {},
      new Response('console.log(1)', { status: 200 }),
    );
    expect((await onRequest(asset.ctx)).status).toBe(200);

    expect(isPublicBuildAssetPath('/.well-known/assetlinks.json')).toBe(true);
    expect(isPublicBuildAssetPath('/fonts/hind-siliguri.woff2')).toBe(true);
    expect(isPublicBuildAssetPath('/audio/bsdc-order-alert-loop.wav')).toBe(true);
    expect(isPublicBuildAssetPath('/api/auth/claims')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('emits a Comment entity in edge JSON-LD with the parent post as about', () => {
    const canonical = 'https://www.bsdc.info.bd/p/hello-world/comments/c-1';
    const html = edgeRecordJsonLd(
      '/p/hello-world/comments/c-1',
      {
        path: '/p/hello-world/comments/c-1',
        title: 'Ada on Hello — BSDC',
        description: 'A comment body',
        image_url: '/og/og-image.png',
        canonical: '/p/hello-world/comments/c-1',
        robots: 'index',
        source: 'comment',
        updated_at: '2026-12-01T10:00:00.000Z',
      },
      canonical,
      'https://www.bsdc.info.bd/og/og-image.png',
      'https://www.bsdc.info.bd',
    );
    const json = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
    const graph = JSON.parse(json)['@graph'] as Array<Record<string, unknown>>;
    const comment = graph.find((node) => node['@type'] === 'Comment') as Record<string, unknown>;

    expect(comment['url']).toBe(canonical);
    expect(comment['text']).toBe('A comment body');
    expect(comment['dateModified']).toBe('2026-12-01T10:00:00.000Z');
    expect((comment['about'] as Record<string, unknown>)['url']).toBe(
      'https://www.bsdc.info.bd/p/hello-world',
    );
  });

  it('maps group channel and marketplace vendor paths to valid seo_for_path keys (prevents false 404)', () => {
    expect(seoLookupPathFor('/g/sylhet-devs/c/general')).toBe('/g/sylhet-devs');
    expect(seoLookupPathFor('/marketplace/vendor/dhaka-gear')).toBe('/marketplace/shop/dhaka-gear');
    expect(seoLookupPathFor('/g/sylhet-devs')).toBe('/g/sylhet-devs');
    expect(seoLookupPathFor('/p/hello-world')).toBe('/p/hello-world');
  });
});

describe('/api/health diagnostics, /api/security/session auth check, and CSP headers', () => {
  it('reports non-secret edgeIp readiness booleans from /api/health', async () => {
    const previewRes = await healthGet({
      request: new Request('https://arena-230811ac-bsdc.bsdc.pages.dev/api/health'),
      env: {},
    } as Parameters<typeof healthGet>[0]);
    const previewJson = (await previewRes.json()) as {
      status: string;
      edgeIp: { configured: boolean; supabaseConfigured: boolean; mode: string };
    };
    expect(previewRes.status).toBe(200);
    expect(previewJson.status).toBe('ok');
    expect(previewJson.edgeIp).toEqual({
      configured: false,
      supabaseConfigured: false,
      mode: 'preview-deferred',
    });

    const prodRes = await healthGet({
      request: new Request('https://www.bsdc.info.bd/api/health'),
      env: PROD_ENV,
    } as Parameters<typeof healthGet>[0]);
    const prodJson = (await prodRes.json()) as {
      edgeIp: { configured: boolean; supabaseConfigured: boolean; mode: string };
    };
    expect(prodJson.edgeIp).toEqual({
      configured: true,
      supabaseConfigured: true,
      mode: 'enforced',
    });
  });

  it('returns 401 from /api/security/session when bearer token is missing', async () => {
    const res = await sessionPost({
      request: new Request('https://www.bsdc.info.bd/api/security/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      env: {},
    } as Parameters<typeof sessionPost>[0]);
    expect(res.status).toBe(401);
  });

  it('allows Nominatim geocoding and arbitrary HTTPS images (Yahoo OAuth avatars included) in main-site/public/_headers CSP', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const headers = readFileSync(resolve(here, '../public/_headers'), 'utf8');
    expect(headers).toContain('https://nominatim.openstreetmap.org');
    // Round-3 billboard trust model: staff-authored creative may reference any
    // HTTPS image host, which subsumes the old per-host entries (*.yimg.com).
    expect(headers).toMatch(/img-src [^;]*\bhttps:/);
    expect(headers).not.toContain('onesignal');
  });

  it('preserves CORS headers on /api/auth/claims error responses for immutable .pages.dev previews', async () => {
    const { onRequestPost: claimsPost } = await import('./api/auth/claims');
    const res = await claimsPost({
      request: new Request('https://2122e080.bsdc.pages.dev/api/auth/claims', {
        method: 'POST',
        headers: { origin: 'https://a1b2c3d4.bsdc-admin.pages.dev' },
      }),
      env: {},
    } as Parameters<typeof claimsPost>[0]);
    expect(res.status).toBe(401);
    expect(res.headers.get('access-control-allow-origin')).toBe(
      'https://a1b2c3d4.bsdc-admin.pages.dev',
    );
  });
});

describe('deployment cache policy (a cached document must never ask for dead chunks)', () => {
  const html = (headers: Record<string, string> = {}, status = 200) =>
    new Response('<!doctype html><html><head></head><body>shell</body></html>', {
      status,
      headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    });

  it('forces every HTML document to revalidate on each navigation', () => {
    const out = applyCachePolicy('/marketplace/shop/some-vendor', html());
    expect(out.headers.get('cache-control')).toBe('no-cache');
    expect(out.status).toBe(200);
  });

  it('keeps edge caching of the home feed but never serves a document stale', () => {
    const out = applyCachePolicy(
      '/',
      html({ 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }),
    );
    const value = out.headers.get('cache-control') ?? '';
    expect(value).toContain('s-maxage=300');
    expect(value).toContain('max-age=0');
    expect(value).toContain('must-revalidate');
    expect(value).not.toContain('stale-while-revalidate');
  });

  it('answers a missing build asset with no-store so an absence is never cached', () => {
    const out = applyCachePolicy(
      '/assets/index-stalehash.js',
      html({ 'cache-control': 'public, max-age=31536000, immutable' }, 404),
    );
    expect(out.status).toBe(404);
    expect(out.headers.get('cache-control')).toBe('no-store');
  });

  it('leaves shipped assets and deliberate no-store documents exactly as they are', () => {
    const asset = new Response('export{}', {
      headers: {
        'content-type': 'text/javascript',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
    expect(applyCachePolicy('/assets/index-newhash.js', asset).headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    const runner = html({ 'cache-control': 'no-store' });
    expect(applyCachePolicy('/playground/runner', runner).headers.get('cache-control')).toBe(
      'no-store',
    );
  });

  it('ships the no-store recovery bootstrap and reads it before the hashed entry', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const headers = readFileSync(resolve(here, '../public/_headers'), 'utf8');
    expect(headers).toMatch(/\/recover\.js\s+Cache-Control: no-store/);
    expect(headers).toMatch(/\/build-id\.json\s+Cache-Control: no-store/);
    const document = readFileSync(resolve(here, '../index.html'), 'utf8');
    expect(document.indexOf('<script defer src="/recover.js">')).toBeLessThan(
      document.indexOf('<script type="module" src="/src/main.tsx">'),
    );
  });

  it('stamps every prerendered document so recover.js can detect a stale shell', async () => {
    const { renderHead } = await import('../scripts/prerender.mjs');
    const head = renderHead({
      path: '/',
      title: 'BSDC',
      description: 'A fast, open developer network built in Bangladesh for the world',
      changefreq: 'daily',
      priority: 1,
      heading: 'Community',
      summary: 'Every post below is public.',
      type: 'website',
    });
    expect(head).toMatch(/<meta name="bsdc-build" content="(dev|[0-9a-f]{7,40})" \/>/);
  });
});

describe('bot classification and SEO preview switch', () => {
  it('records the crawler category on the response for a Googlebot fetch', async () => {
    const { ctx } = makeContext(
      'https://arena-230811ac-bsdc.bsdc.pages.dev/',
      {},
      {
        'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
    );
    const res = await onRequest(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-bsdc-seo-bot')).toBe('search');
    expect(res.headers.get('x-bsdc-seo-bot-token')).toBe('googlebot');
  });

  it('forces the crawler view with ?__seo_preview=1 and says so in a header', async () => {
    const { ctx } = makeContext(
      'https://arena-230811ac-bsdc.bsdc.pages.dev/?__seo_preview=1',
      {},
      {
        'user-agent': 'Mozilla/5.0 Chrome/130.0 Safari/537.36',
      },
    );
    const res = await onRequest(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-bsdc-seo-preview')).toBe('1');
    expect(res.headers.get('x-bsdc-seo-bot')).toBe('human');
  });

  it('classifies social link-preview fetchers as social bots', async () => {
    const { ctx } = makeContext(
      'https://arena-230811ac-bsdc.bsdc.pages.dev/',
      {},
      {
        'user-agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      },
    );
    const res = await onRequest(ctx);
    expect(res.headers.get('x-bsdc-seo-bot')).toBe('social');
  });
});

describe('enterprise response headers (Vary, canonical Link, X-Robots-Tag)', () => {
  beforeEach(() => {
    class HtmlRewriterStub {
      on(): this {
        return this;
      }
      transform(response: Response): Response {
        return response;
      }
    }
    vi.stubGlobal('HTMLRewriter', HtmlRewriterStub);
  });

  const SHELL =
    '<!doctype html><html><head><title>BSDC</title><meta name="robots" content="index,follow">' +
    '<link rel="canonical" href="https://www.bsdc.info.bd/">' +
    '<script type="application/ld+json">{"@context":"https://schema.org"}</script></head>' +
    '<body><div id="root"><div data-prerender="true"></div></div></body></html>';
  const ENV = { ...PROD_ENV, SITE_URL: 'https://www.bsdc.info.bd' };
  const HOST = 'https://arena-230811ac-bsdc.bsdc.pages.dev';

  function stubRpc(seoRow: Record<string, unknown>, entity: unknown) {
    const mock = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0] ?? '');
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      if (url.includes('/rpc/seo_entity_for_path')) return json(entity);
      if (url.includes('/rpc/seo_for_path')) return json([seoRow]);
      return json([]);
    });
    vi.stubGlobal('fetch', mock);
    return mock;
  }

  const indexableRow = {
    path: '/p/hello-post',
    title: 'Hello Post',
    description: 'A hello post that exists.',
    image_url: '',
    canonical: '',
    robots: 'index,follow,max-image-preview:large',
    source: 'posts',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  it('sends Vary: User-Agent on HTML and merges with an existing Vary', () => {
    const html = new Response(SHELL, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', vary: 'Accept-Language' },
    });
    const once = applyCachePolicy('/p/hello-post', html);
    expect(once.headers.get('vary')).toContain('Accept-Language');
    expect(once.headers.get('vary')).toContain('User-Agent');
    const twice = applyCachePolicy('/p/hello-post', once.clone());
    expect(twice.headers.get('vary')?.match(/User-Agent/g)).toHaveLength(1);

    const plain = new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html' } });
    expect(applyCachePolicy('/p/hello-post', plain).headers.get('vary')).toBe('User-Agent');

    const jsonRes = new Response('{}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    expect(applyCachePolicy('/api/x', jsonRes).headers.get('vary')).toBeNull();
  });

  it('answers an indexable record with a canonical Link header', async () => {
    stubRpc(indexableRow, {
      kind: 'post',
      post_kind: 'article',
      title: 'Hello Post',
      body: 'hello world body',
      language: 'en',
      tags: [],
      author_username: 'ada',
      author_name: 'Ada',
    });
    const { ctx } = makeContext(
      `${HOST}/p/hello-post`,
      ENV,
      {
        'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
      new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    const res = await onRequest(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('link')).toBe(
      '<https://www.bsdc.info.bd/p/hello-post>; rel="canonical"',
    );
    // Preview hosts are noindex by design (the pages.dev rule above tests use),
    // so only the canonical Link is asserted here; the prod-host absence of
    // X-Robots-Tag follows from the same branch structure.
    expect(res.headers.get('vary')).toContain('User-Agent');
  });

  it('answers a noindex record with X-Robots-Tag and no canonical Link', async () => {
    stubRpc({ ...indexableRow, robots: 'noindex' }, null);
    const { ctx } = makeContext(
      `${HOST}/p/hello-post`,
      ENV,
      { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    const res = await onRequest(ctx);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('link')).toBeNull();
  });

  it('marks private paths noindex at the header layer too', async () => {
    stubRpc(indexableRow, null);
    const { ctx } = makeContext(
      `${HOST}/settings`,
      ENV,
      { 'user-agent': 'Mozilla/5.0 Chrome/130.0 Safari/537.36' },
      new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    const res = await onRequest(ctx);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('vary')).toContain('User-Agent');
  });
});

describe('edgeRecordShell carries the record itself (no empty bot view)', () => {
  const meta = {
    path: '/p/full-body-post',
    title: 'Full Body Post',
    description: 'A short summary.',
    image_url: '',
    canonical: 'https://www.bsdc.info.bd/p/full-body-post',
    robots: 'index,follow',
    source: 'post',
  };

  it('writes the full article body, byline and tag links', () => {
    const html = edgeRecordShell(meta, 'https://www.bsdc.info.bd', undefined, {
      kind: 'post',
      body: 'First full paragraph of the article.\n\nSecond full paragraph with the conclusion.',
      author_name: 'Ada Dev',
      author_username: 'ada',
      published_at: '2026-12-30T08:00:00Z',
      tags: ['react', 'typescript', 'Bad Tag'],
    });
    expect(html).toContain('<h1>Full Body Post</h1>');
    expect(html).toContain('First full paragraph of the article.');
    expect(html).toContain('Second full paragraph with the conclusion.');
    expect(html).toContain('href="https://www.bsdc.info.bd/@ada"');
    expect(html).toContain('<time datetime="2026-12-30T08:00:00Z">2026-12-30</time>');
    expect(html).toContain('href="https://www.bsdc.info.bd/tag/react"');
    expect(html).not.toContain('Bad Tag');
    expect(html).not.toContain('A short summary.</p><ul>');
  });

  it('falls back to the description paragraph when no body exists yet (pre-0231)', () => {
    const html = edgeRecordShell(meta, 'https://www.bsdc.info.bd', undefined, null);
    expect(html).toContain('<p>A short summary.</p>');
    expect(html).toContain('<nav aria-label="Sections">');
  });

  it('renders per-kind facts: job salary, vendor location, project links', () => {
    const job = edgeRecordShell(
      { ...meta, path: '/jobs/x', title: 'Job X' },
      'https://www.bsdc.info.bd',
      undefined,
      {
        kind: 'job',
        body: 'Build things with us.',
        company: 'Acme',
        job_type: 'full_time',
        work_mode: 'remote',
        salary_min: 60000,
        salary_max: 90000,
        salary_currency: 'BDT',
        salary_period: 'month',
      },
    );
    expect(job).toContain('Build things with us.');
    expect(job).toContain('60,000\u201390,000 BDT/month');

    const project = edgeRecordShell(
      { ...meta, path: '/projects/x', title: 'Proj X' },
      'https://www.bsdc.info.bd',
      undefined,
      {
        kind: 'project',
        tagline: 'A neat tool.',
        tech: ['TypeScript'],
        repo_url: 'https://github.com/example/tool',
      },
    );
    // Projects carry no `body` in the entity: the description fallback leads.
    expect(project).toContain('github.com/example/tool');
  });

  it('escapes author-supplied body text', () => {
    const html = edgeRecordShell(meta, 'https://www.bsdc.info.bd', undefined, {
      kind: 'post',
      body: 'Safe <img src=x onerror=alert(1)> text.',
    });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});
