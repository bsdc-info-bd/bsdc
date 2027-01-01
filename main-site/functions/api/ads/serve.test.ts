import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from './serve';

const env = {
  SUPABASE_URL: 'https://db.example',
  SUPABASE_ANON_KEY: 'sb_publishable_test_key',
};

function rpcResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function contextFor(query: string) {
  return {
    env,
    request: new Request(`https://site.example/api/ads/serve?${query}`),
  } as never;
}

const ROW = {
  creative_id: '11111111-2222-3333-4444-555555555555',
  campaign_id: 'camp-1',
  headline: 'Ship faster',
  body: 'Deploy in minutes.',
  image_url: 'https://img.example/ad.webp',
  cta_label: 'Try it',
  target_url: 'https://example.com/product',
  placement: 'feed',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /api/ads/serve', () => {
  it('rejects unknown placements before touching the database', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await onRequestGet(contextFor('placement=popup'));
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('proxies serve_ads with cleaned context arguments', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        seen.push(String(init?.body ?? ''));
        void input;
        return rpcResponse([ROW]);
      }),
    );
    const response = await onRequestGet(
      contextFor(
        'placement=feed&limit=3&language=bn&topic=react&city=Sylhet&allow_fallback=true&viewer_token=tok-1',
      ),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { ads: unknown[] };
    expect(payload.ads).toHaveLength(1);
    const args = JSON.parse(seen[0] ?? '{}') as Record<string, unknown>;
    expect(args).toMatchObject({
      p_placement: 'feed',
      p_limit: 3,
      p_platform: 'web',
      p_language: 'bn',
      p_topic: 'react',
      p_city: 'Sylhet',
      p_allow_fallback: true,
      p_viewer_token: 'tok-1',
    });
  });

  it('retries with legacy arguments when the extended signature is absent (PGRST202)', async () => {
    const bodies: string[] = [];
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        call += 1;
        if (call === 1) {
          return rpcResponse(
            JSON.stringify({
              code: 'PGRST202',
              message: 'Could not find the function public.serve_ads(...) in the schema cache',
            }),
            404,
          );
        }
        return rpcResponse([ROW]);
      }),
    );
    const response = await onRequestGet(
      contextFor('placement=sidebar&allow_fallback=false&slot_context=feed-rail'),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { ads: unknown[] };
    expect(payload.ads).toHaveLength(1);
    expect(bodies).toHaveLength(2);
    const retry = JSON.parse(bodies[1] ?? '{}') as Record<string, unknown>;
    expect(retry).not.toHaveProperty('p_allow_fallback');
    expect(retry).not.toHaveProperty('p_slot_context');
    expect(retry.p_placement).toBe('sidebar');
  });

  it('never shared-caches a personalized answer, briefly caches a tokenless one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => rpcResponse([ROW])),
    );
    const personal = await onRequestGet(contextFor('placement=feed&viewer_token=abc'));
    expect(personal.headers.get('cache-control')).toBe('private, no-store');
    const shared = await onRequestGet(contextFor('placement=feed'));
    expect(shared.headers.get('cache-control')).toContain('s-maxage=60');
    expect(shared.headers.get('cache-control')).toContain('stale-while-revalidate=300');
  });

  it('answers an empty ad list with 200 when the database is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    const response = await onRequestGet(contextFor('placement=search'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ads: [] });
  });

  it('clamps limit and drops non-UUID exclusions', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        seen.push(String(init?.body ?? ''));
        return rpcResponse([]);
      }),
    );
    await onRequestGet(
      contextFor(`placement=article&limit=999&exclude=${ROW.creative_id},not-a-uuid`),
    );
    const args = JSON.parse(seen[0] ?? '{}') as Record<string, unknown>;
    expect(args.p_limit).toBe(20);
    expect(args.p_exclude_creatives).toEqual([ROW.creative_id]);
  });
});
