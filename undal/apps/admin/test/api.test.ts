import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, fetchOverview, openSession, signIn, verifyMfa } from '../src/lib/api';

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const rbac = { uid: 'operator-1', role: 'admin', capabilities: ['overview.read', 'tower.read'] };
const staff = { staff: { uid: 'operator-1', role: 'admin', displayName: 'Operator', mfaRequired: true, mfaConfirmed: true, totpIssued: true, sessionExpired: false, scopes: ['*'] }, can: 'all', mfaPrompt: false };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('admin session and reads', () => {
  it('rejects absent Firebase configuration without network access', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    await expect(signIn('', 'a@example.invalid', 'secret')).rejects.toMatchObject({ kind: 'config' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('submits credentials only to Firebase and caps the in-memory expiry', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json({ idToken: 'a.b.c', expiresIn: '99999', refreshToken: 'must-not-be-returned' }));
    vi.stubGlobal('fetch', fetcher);
    expect(await signIn('public-key', ' admin@example.invalid ', 'secret')).toEqual({ token: 'a.b.c', expiresAt: 4_600_000 });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=public-key');
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'admin@example.invalid', password: 'secret', returnSecureToken: true });
    expect(init?.credentials).toBe('omit');
  });
  it('checks role, capabilities, identity, staff scope, and MFA status before opening', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => json(String(url).endsWith('/rbac') ? rbac : staff));
    vi.stubGlobal('fetch', fetcher);
    expect(await openSession('a.b.c', 10)).toEqual({ token: 'a.b.c', expiresAt: 10, name: 'Operator', role: 'admin', stage: 'pending' });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/admin/rbac', '/api/admin/me']);
  });
  it.each([
    [{ ...rbac, role: 'vendor' }, staff, 'denied'],
    [{ ...rbac, capabilities: ['overview.read'] }, staff, 'denied'],
    [rbac, { ...staff, staff: { ...staff.staff, uid: 'other' } }, 'denied'],
    [rbac, { ...staff, can: ['orders.read'], staff: { ...staff.staff, scopes: ['orders.read'] } }, 'denied'],
    [rbac, { ...staff, staff: { ...staff.staff, totpIssued: false } }, 'mfa'],
  ])('fails closed when the access ticket is insufficient', async (role, ticket, kind) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => json(String(url).endsWith('/rbac') ? role : ticket)));
    await expect(openSession('a.b.c', 10)).rejects.toMatchObject({ kind });
  });
  it('does not turn an invalid or unavailable overview into zeros', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ kpis: {} })));
    await expect(fetchOverview('a.b.c')).rejects.toMatchObject({ kind: 'invalid' });
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 401)));
    await expect(fetchOverview('a.b.c')).rejects.toMatchObject({ kind: 'expired' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(fetchOverview('a.b.c')).rejects.toBeInstanceOf(ApiError);
  });
  it('requires a real successful code-verification response without storing the code', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json({ confirmed: true, step: 1 }));
    vi.stubGlobal('fetch', fetcher);
    const pending = { token: 'a.b.c', expiresAt: 10, name: 'Operator', role: 'admin', stage: 'pending' } as const;
    await expect(verifyMfa(pending, '123456')).resolves.toMatchObject({ stage: 'authenticated' });
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/admin/mfa/verify');
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ code: '123456' });
    await expect(verifyMfa(pending, '12')).rejects.toMatchObject({ kind: 'code' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => json({ confirmed: false })));
    await expect(verifyMfa(pending, '123456')).rejects.toMatchObject({ kind: 'invalid' });
  });

});
