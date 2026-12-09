import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IdTokenResult, User } from 'firebase/auth';
import { bootstrapRole, ensureDataAccess, resetAccessChecksForTests } from '@/lib/auth/data-access';

function token(claims: Record<string, unknown>): IdTokenResult {
  return { claims } as IdTokenResult;
}

function memberUser(getIdTokenResult: ReturnType<typeof vi.fn>): User {
  return {
    uid: 'member-1',
    getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
    getIdTokenResult,
  } as unknown as User;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetAccessChecksForTests();
});

describe('bootstrapRole', () => {
  it('uses only the application role represented in the signed token claims', () => {
    expect(bootstrapRole({ role: 'authenticated', bsdc_role: 'vendor' })).toBe('vendor');
    expect(bootstrapRole({ role: 'authenticated' })).toBe('member');
  });
});

describe('ensureDataAccess', () => {
  it('checks account standing but skips claim repair when the token already has a database role', async () => {
    const getIdTokenResult = vi.fn().mockResolvedValue(token({ role: 'authenticated' }));
    const user = memberUser(getIdTokenResult);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    await expect(ensureDataAccess(user)).resolves.toMatchObject({
      claims: { role: 'authenticated' },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/security/session');
  });

  it('mints a member claim for the same user, never browser-requested privileges, then refreshes', async () => {
    const getIdTokenResult = vi
      .fn()
      .mockResolvedValueOnce(token({}))
      .mockResolvedValueOnce(token({ role: 'authenticated', bsdc_role: 'member' }));
    const user = memberUser(getIdTokenResult);
    let submittedBody: BodyInit | null | undefined;
    let submittedHeaders: HeadersInit | undefined;
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      submittedBody = init?.body;
      submittedHeaders = init?.headers;
      return Promise.resolve({ ok: true, status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(ensureDataAccess(user)).resolves.toMatchObject({
      claims: { role: 'authenticated', bsdc_role: 'member' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/security/session', expect.anything());
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/auth/claims', expect.anything());
    expect(submittedHeaders).toMatchObject({ authorization: 'Bearer firebase-id-token' });
    expect(submittedBody).toBe(
      JSON.stringify({ uid: 'member-1', role: 'member', vendor: false, staff: false }),
    );
    expect(getIdTokenResult).toHaveBeenNthCalledWith(2, true);
  });
});

describe('database access recovery', () => {
  it('coalesces concurrent bootstrap calls for the same account', async () => {
    const getIdTokenResult = vi
      .fn()
      .mockResolvedValueOnce(token({}))
      .mockResolvedValueOnce(token({ role: 'authenticated' }));
    const user = memberUser(getIdTokenResult);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([ensureDataAccess(user), ensureDataAccess(user), ensureDataAccess(user)]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/security/session', expect.anything());
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/auth/claims', expect.anything());
    expect(getIdTokenResult).toHaveBeenCalledTimes(2);
  });

  it('fails closed on a failed claims endpoint and allows a later retry', async () => {
    const getIdTokenResult = vi.fn().mockResolvedValue(token({}));
    const user = memberUser(getIdTokenResult);
    // The standing check passes once and is then cached for the session
    // window, so the retry goes straight to the claims endpoint.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    await expect(ensureDataAccess(user)).rejects.toMatchObject({ status: 503 });
    getIdTokenResult
      .mockResolvedValueOnce(token({}))
      .mockResolvedValueOnce(token({ role: 'authenticated' }));
    await expect(ensureDataAccess(user)).resolves.toMatchObject({
      claims: { role: 'authenticated' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('refuses a refreshed token that still lacks the required database role', async () => {
    const user = memberUser(vi.fn().mockResolvedValue(token({})));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    await expect(ensureDataAccess(user)).rejects.toMatchObject({ status: 502 });
  });
});

describe('standing check cadence', () => {
  it('verifies standing once per session window, not once per database request', async () => {
    const getIdTokenResult = vi.fn().mockResolvedValue(token({ role: 'authenticated' }));
    const user = memberUser(getIdTokenResult);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    await ensureDataAccess(user);
    await ensureDataAccess(user);
    await ensureDataAccess(user);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/security/session');
  });

  it('re-checks after the window and rides out a throttle inside the grace window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'));
    const getIdTokenResult = vi.fn().mockResolvedValue(token({ role: 'authenticated' }));
    const user = memberUser(getIdTokenResult);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: false, status: 429 });
    vi.stubGlobal('fetch', fetchMock);
    await ensureDataAccess(user);
    vi.advanceTimersByTime(6 * 60_000);
    await expect(ensureDataAccess(user)).resolves.toMatchObject({
      claims: { role: 'authenticated' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails closed when standing was never established and the check is throttled', async () => {
    const user = memberUser(vi.fn().mockResolvedValue(token({ role: 'authenticated' })));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    await expect(ensureDataAccess(user)).rejects.toMatchObject({ status: 429 });
  });

  it('never softens a rejected token, even with a recent positive check', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'));
    const getIdTokenResult = vi.fn().mockResolvedValue(token({ role: 'authenticated' }));
    const user = memberUser(getIdTokenResult);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: false, status: 401 });
    vi.stubGlobal('fetch', fetchMock);
    await ensureDataAccess(user);
    vi.advanceTimersByTime(6 * 60_000);
    await expect(ensureDataAccess(user)).rejects.toMatchObject({ status: 401 });
  });
});
