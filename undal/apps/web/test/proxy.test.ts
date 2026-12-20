import { describe, expect, it, vi } from 'vitest';
import { WORKER_ORIGINS } from '@undal/shared-config';
import { proxyCatalog } from '../src/lib/proxy';

const req = (path: string, init?: RequestInit) => new Request(`https://shop.invalid${path}`, init);
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
describe('public catalog proxy', () => {
  it('forwards only the allowed URL and omits all caller credentials', async () => {
    const send = vi.fn(async () => json({ data: [], total: 0 }));
    const response = await proxyCatalog(req('/api/v1/stores?categoryId=biryani&limit=12&offset=24', {
      headers: { Authorization: 'Bearer secret', Cookie: 'session=secret', 'X-Request-Id': 'private' },
    }), send);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ data: [], total: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${WORKER_ORIGINS.core}/v1/stores?categoryId=biryani&limit=12&offset=24`);
    expect(new Headers(init.headers).get('authorization')).toBeNull();
    expect(new Headers(init.headers).get('cookie')).toBeNull();
    expect(init.redirect).toBe('error');
  });
  it.each([
    ['/api/v1/me/wallet', 404], ['/api/v1/stores/../../me/wallet', 404],
    ['/api/v1/stores?limit=101', 400], ['/api/v1/stores?offset=-1', 400],
    ['/api/v1/stores?limit=1&limit=2', 400], ['/api/v1/stores?lat=2', 400],
    ['/api/v1/categories?counts=1', 400],
  ])('rejects %s before network access', async (path, status) => {
    const send = vi.fn();
    expect((await proxyCatalog(req(path), send)).status).toBe(status);
    expect(send).not.toHaveBeenCalled();
  });
  it('refuses writes before contacting the backend', async () => {
    const send = vi.fn();
    const response = await proxyCatalog(req('/api/v1/stores', { method: 'POST' }), send);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    expect(send).not.toHaveBeenCalled();
  });
  it('preserves a missing store without leaking backend errors', async () => {
    const send = vi.fn(async () => new Response('internal detail', { status: 404 }));
    const response = await proxyCatalog(req('/api/v1/stores/12345678-1234-1234-1234-123456789abc/page'), send);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('internal detail');
  });
  it('fails closed for bad JSON, wrong content type, errors and oversized bodies', async () => {
    for (const make of [
      () => new Response('not json', { headers: { 'Content-Type': 'application/json' } }),
      () => new Response('{}', { headers: { 'Content-Type': 'text/html' } }),
      () => new Response('secret', { status: 500 }),
      () => new Response('x'.repeat(1_000_001), { headers: { 'Content-Type': 'application/json' } }),
    ]) {
      const response = await proxyCatalog(req('/api/v1/categories'), vi.fn(async () => make()));
      expect(response.status).toBe(502);
      expect(await response.text()).toBe('Catalog unavailable');
    }
  });
});
