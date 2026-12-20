import { describe, expect, it, vi } from 'vitest';
import { proxyAdmin } from '../src/lib/proxy';
import { WORKER_ORIGINS } from '@undal/shared-config';

const request = (path: string, init?: RequestInit) => new Request(`https://admin.invalid${path}`, init);
const authorized = { Authorization: 'Bearer a.b.c' };
const tower = { generatedAt: '2026-12-01T10:00:00Z', counts: {}, orders: [{ id: '1', orderNumber: 'O1', status: 'placed', storeName: 'Kitchen', totalPoisha: 1000, minutesStill: 2, overdueAccept: false, customerUid: 'private-user', address: 'private-address', riderUid: 'private-rider' }] };
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
describe('restricted admin read proxy', () => {
  it.each(['rbac', 'me', 'overview', 'tower'])('forwards only the bearer token to %s', async (path) => {
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json(path === 'tower' ? tower : { value: 0 }));
    const response = await proxyAdmin(request(`/api/admin/${path}`, { headers: { ...authorized, Cookie: 'secret=1', 'X-Internal': 'secret' } }), fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const result = await response.json();
    if (path === 'tower') {
      expect(result.orders[0]).not.toHaveProperty('customerUid');
      expect(result.orders[0]).not.toHaveProperty('address');
      expect(result.orders[0]).not.toHaveProperty('riderUid');
    } else expect(result).toEqual({ value: 0 });
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe(`${WORKER_ORIGINS.admin}/v1/admin/${path}`);
    expect(new Headers(options?.headers).get('authorization')).toBe('Bearer a.b.c');
    expect(new Headers(options?.headers).get('cookie')).toBeNull();
    expect(new Headers(options?.headers).get('x-internal')).toBeNull();
    expect(options?.redirect).toBe('error');
  });
  it.each(['/api/admin/payouts', '/api/admin/orders/anything', '/api/admin/overview?x=1', '/api/admin/../admin/fraud/sweep'])('rejects %s without a network call', async (path) => {
    const send = vi.fn();
    expect((await proxyAdmin(request(path, { headers: authorized }), send)).status).toBe(path.includes('?') ? 400 : 404);
    expect(send).not.toHaveBeenCalled();
  });
  it.each(['POST', 'PUT', 'DELETE'])('refuses %s even on an allowed path', async (method) => {
    const send = vi.fn();
    const res = await proxyAdmin(request('/api/admin/overview', { method, headers: authorized }), send);
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET');
    expect(send).not.toHaveBeenCalled();
  });
  it.each(['', 'Basic token', 'Bearer a b', `Bearer ${'a'.repeat(8193)}`])('rejects malformed bearer headers', async (authorization) => {
    const send = vi.fn();
    expect((await proxyAdmin(request('/api/admin/me', { headers: { Authorization: authorization } }), send)).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });
  it('propagates auth refusals without leaking upstream bodies', async () => {
    for (const status of [401, 403, 500]) {
      const res = await proxyAdmin(request('/api/admin/me', { headers: authorized }), vi.fn(async () => new Response('sensitive backend detail', { status })));
      expect(res.status).toBe(status === 500 ? 502 : status);
      expect(await res.text()).not.toContain('sensitive');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
  it('fails closed on invalid or too-large upstream data', async () => {
    for (const result of [new Response('oops', { headers: { 'content-type': 'application/json' } }), new Response('{}', { headers: { 'content-type': 'text/html' } }), new Response('x'.repeat(1_000_001), { headers: { 'content-type': 'application/json' } })]) {
      expect((await proxyAdmin(request('/api/admin/me', { headers: authorized }), vi.fn(async () => result))).status).toBe(502);
    }
  });
  it('allows only a same-origin, bounded, six-digit MFA verification request', async () => {
    const send = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json({ confirmed: true }));
    const make = (body: string, origin = 'https://admin.invalid') => request('/api/admin/mfa/verify', { method: 'POST', headers: { ...authorized, Origin: origin, 'Content-Type': 'application/json' }, body });
    expect((await proxyAdmin(make(JSON.stringify({ code: '123456' })), send)).status).toBe(200);
    expect(send.mock.calls[0]?.[0]).toBe(`${WORKER_ORIGINS.admin}/v1/admin/mfa/verify`);
    expect(send.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ code: '123456' }));
    expect((await proxyAdmin(make(JSON.stringify({ code: '123456' }), 'https://other.invalid'), send)).status).toBe(403);
    for (const body of ['{}', '{"code":"abc"}', '{"code":"123456","uid":"other"}', 'x'.repeat(257)]) {
      expect((await proxyAdmin(make(body), send)).status).toBe(400);
    }
    expect(send).toHaveBeenCalledTimes(1);
  });

});
