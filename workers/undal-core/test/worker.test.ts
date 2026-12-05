import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../src/http';
import type { Env } from '../src/contracts';

const RPC_URL = 'https://example.supabase.co/rest/v1/rpc/undal_public_catalog_v1';
const upstreamFetch = vi.fn<typeof fetch>();
const env: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'publishable-test-key',
  ALLOWED_ORIGINS: 'https://undal.bsdc.info.bd,https://preview.example',
};

function rpcResponse(items: unknown[] = [], hasMore = false): Response {
  return Response.json({ items, has_more: hasMore });
}

beforeEach(() => upstreamFetch.mockReset());

describe('Undal core HTTP API', () => {
  it('reports a minimal health response without contacting Supabase', async () => {
    const response = await handleRequest(new Request('https://core.example/health'), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      service: 'undal-core',
      api_version: 'v1',
    });
    expect(upstreamFetch).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('returns a genuine empty-state contract when the database has no eligible vendors', async () => {
    upstreamFetch.mockResolvedValueOnce(rpcResponse());
    const response = await handleRequest(
      new Request('https://core.example/v1/catalog?lat=24.8949&lon=91.8687'),
      env,
      upstreamFetch,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [],
      has_more: false,
      next_cursor: null,
      availability: 'NO_VENDORS',
      message_key: 'catalog.no_vendors',
    });
  });

  it('calls only the narrow catalog RPC with validated typed inputs', async () => {
    upstreamFetch.mockResolvedValueOnce(rpcResponse());
    await handleRequest(
      new Request(
        'https://core.example/v1/catalog?lat=24.8949&lon=91.8687&category=bangla&limit=7',
      ),
      env,
      upstreamFetch,
    );
    expect(upstreamFetch).toHaveBeenCalledOnce();
    const [input, init] = upstreamFetch.mock.calls[0]!;
    expect(String(input)).toBe(RPC_URL);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('apikey')).toBe(env.SUPABASE_ANON_KEY);
    expect(JSON.parse(String(init?.body))).toEqual({
      p_latitude: 24.8949,
      p_longitude: 91.8687,
      p_category_key: 'bangla',
      p_limit: 7,
      p_after_distance_m: null,
      p_after_vendor_id: null,
    });
  });

  it('returns a cursor only when a full page reports further results', async () => {
    const items = Array.from({ length: 2 }, (_, index) => ({
      id:
        index === 0
          ? 'b1ef32fc-6b79-4f81-8be1-a9ad16824ba0'
          : 'c1ef32fc-6b79-4f81-8be1-a9ad16824ba1',
      slug: index === 0 ? 'green-kitchen' : 'river-cafe',
      name: index === 0 ? 'Green Kitchen' : 'River Cafe',
      vendor_type: 'restaurant',
      category_key: 'bangla',
      category_label_en: 'Bangla',
      category_label_bn: 'বাংলা',
      distance_m: 100 + index,
    }));
    upstreamFetch.mockResolvedValueOnce(rpcResponse(items, true));
    const response = await handleRequest(
      new Request('https://core.example/v1/catalog?lat=24&lon=91&limit=2'),
      env,
      upstreamFetch,
    );
    const body = (await response.json()) as {
      has_more: boolean;
      next_cursor: string | null;
      items: unknown[];
    };
    expect(body.has_more).toBe(true);
    expect(body.items).toHaveLength(2);
    expect(body.next_cursor).toBeTruthy();
  });

  it('rejects a browser origin that is not in the exact allowlist', async () => {
    const response = await handleRequest(
      new Request('https://core.example/health', {
        headers: { origin: 'https://evil.example' },
      }),
      env,
    );
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows configured origins and handles preflight with an empty 204 response', async () => {
    const response = await handleRequest(
      new Request('https://core.example/v1/catalog', {
        method: 'OPTIONS',
        headers: { origin: 'https://undal.bsdc.info.bd' },
      }),
      env,
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('access-control-allow-origin')).toBe('https://undal.bsdc.info.bd');
  });

  it('does not leak Supabase provider errors', async () => {
    upstreamFetch.mockResolvedValueOnce(new Response('private database detail', { status: 500 }));
    const response = await handleRequest(
      new Request('https://core.example/v1/catalog?lat=24&lon=91'),
      env,
      upstreamFetch,
    );
    expect(response.status).toBe(503);
    const body = await response.text();
    expect(body).not.toContain('private database detail');
    expect(body).toContain('CATALOG_UNAVAILABLE');
  });

  it('converts malformed upstream data into a safe retryable error', async () => {
    upstreamFetch.mockResolvedValueOnce(
      Response.json({ items: [{ id: 'not-an-id' }], has_more: false }),
    );
    const response = await handleRequest(
      new Request('https://core.example/v1/catalog?lat=24&lon=91'),
      env,
      upstreamFetch,
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: 'CATALOG_UPSTREAM_INVALID', retryable: true },
    });
  });

  it('rejects unknown paths and unsupported methods with structured errors', async () => {
    const missing = await handleRequest(new Request('https://core.example/nope'), env);
    expect(missing.status).toBe(404);
    const method = await handleRequest(
      new Request('https://core.example/v1/catalog', { method: 'POST' }),
      env,
    );
    expect(method.status).toBe(405);
    expect(method.headers.get('allow')).toBe('GET, OPTIONS');
  });
});
