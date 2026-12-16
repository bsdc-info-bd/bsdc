// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';

const rbac = { uid: 'operator-1', role: 'admin', capabilities: ['overview.read', 'tower.read'] };
const staff = { staff: { uid: 'operator-1', role: 'admin', displayName: 'Operator', mfaRequired: true, mfaConfirmed: true, totpIssued: true, sessionExpired: false, scopes: ['*'] }, can: 'all', mfaPrompt: false };
const overview = { generatedAt: '2026-12-01T10:00:00Z', windowStart: '2026-11-30T18:00:00Z', timeZone: 'Asia/Dhaka', kpis: { ordersToday: 0, gmvTodayPoisha: 0, deliveredToday: 0, onTimeToday: 0, liveByStatus: { placed: 0 }, pendingStores: 0, pendingKyc: 0, openDisputes: 0, ridersOnShift: 0, exceptions: 0 }, exceptionQueue: [] };
const tower = { generatedAt: '2026-12-01T10:00:00Z', counts: {}, orders: [] };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'public-key'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
async function logIn() {
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'operator@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } });
  fireEvent.click(screen.getByRole('button', { name: /Sign in securely/ }));
  const code = await screen.findByLabelText('Authenticator code');
  fireEvent.change(code, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: /Verify code/ }));
}
function response(url: string) {
  if (url.includes('identitytoolkit')) return json({ idToken: 'a.b.c', expiresIn: '3600' });
  if (url.endsWith('/rbac')) return json(rbac);
  if (url.endsWith('/me')) return json(staff);
  if (url.endsWith('/mfa/verify')) return json({ confirmed: true, step: 1 });
  if (url.endsWith('/overview')) return json(overview);
  if (url.endsWith('/tower')) return json(tower);
  throw new Error('unexpected endpoint');
}
describe('read-only operations preview', () => {
  it('shows real zeros, navigates to the tower, and signs out', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => response(String(url)));
    vi.stubGlobal('fetch', fetcher);
    render(<App />);
    expect(fetcher).not.toHaveBeenCalled();
    await logIn();
    expect(await screen.findByText('No exceptions returned for this snapshot.')).toBeTruthy();
    expect(screen.getByText('Orders today').parentElement?.textContent).toContain('0');
    fireEvent.click(screen.getByRole('button', { name: /Live tower/ }));
    expect(await screen.findByText('No active orders returned for this snapshot.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('button', { name: /Sign in securely/ })).toBeTruthy();
    expect(screen.queryByText('No active orders returned for this snapshot.')).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
  it('does not show data when the server refuses the staff ticket', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => String(url).endsWith('/me') ? json({}, 403) : response(String(url)));
    vi.stubGlobal('fetch', fetcher); render(<App />);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'operator@example.invalid' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in securely/ }));
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toContain('does not have access');
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/overview'))).toBe(false);
  });
  it('shows a retryable error rather than invented numbers and refreshes on retry', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/overview') && ++calls === 1) return json({}, 502);
      return response(String(url));
    }));
    render(<App />); await logIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No exceptions returned for this snapshot.')).toBeTruthy();
    expect(calls).toBe(2);
  });
  it('does not show a late overview after sign-out', async () => {
    let release!: (value: Response) => void;
    const fetcher = vi.fn(async (url: string | URL | Request) => String(url).endsWith('/overview') ? new Promise<Response>((resolve) => { release = resolve; }) : response(String(url)));
    vi.stubGlobal('fetch', fetcher); render(<App />); await logIn();
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/overview'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    release(json(overview));
    await waitFor(() => expect(screen.getByRole('button', { name: /Sign in securely/ })).toBeTruthy());
    expect(screen.queryByText('Operational overview')).toBeNull();
  });
  it('does not fetch data before a successful second-factor challenge', async () => {
    let valid = false;
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/mfa/verify') && !valid) return json({}, 403);
      return response(String(url));
    });
    vi.stubGlobal('fetch', fetcher); render(<App />); await logIn();
    expect((await screen.findByRole('alert')).textContent).toContain('not accepted');
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/overview'))).toBe(false);
    valid = true;
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify code/ }));
    expect(await screen.findByText('No exceptions returned for this snapshot.')).toBeTruthy();
  });

  it('clearly blocks credential entry when Firebase configuration is absent', () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    render(<App />);
    expect(screen.getByRole('status').textContent).toContain('Do not enter credentials');
    expect((screen.getByLabelText('Password') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Sign in securely/ }) as HTMLButtonElement).disabled).toBe(true);
  });

});
