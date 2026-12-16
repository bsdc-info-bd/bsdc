import { afterEach, describe, expect, it, vi } from 'vitest';
import { categories, stores, storePage, taka, CatalogError } from '../src/lib/catalog';

afterEach(() => vi.unstubAllGlobals());
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
describe('catalog transport', () => {
  it('fetches categories and pages with encoded filters from the same origin', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => ok({ data: [], total: 0 }));
    vi.stubGlobal('fetch', fetcher);
    expect(await categories()).toEqual({ data: [] });
    expect(await stores('home-kitchen', 12)).toEqual({ data: [], total: 0 });
    expect(fetcher.mock.calls.map((args) => args[0])).toEqual([
      '/api/v1/categories', '/api/v1/stores?limit=12&offset=12&categoryId=home-kitchen',
    ]);
  });
  it('does not silently render a malformed response as an empty catalogue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ data: [{ name: 'missing required fields' }], total: 1 })));
    await expect(stores('', 0)).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('distinguishes missing store, transport failure and unreadable JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    await expect(storePage('123')).rejects.toMatchObject({ kind: 'notFound' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(stores('', 0)).rejects.toBeInstanceOf(CatalogError);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not JSON', { status: 200 })));
    await expect(categories()).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('formats poisha without rounding away sub-taka values', () => {
    expect(taka(1050, 'en')).toBe('৳10.50');
    expect(taka(1000, 'bn')).toBe('৳১০');
  });
});
