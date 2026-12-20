/**
 * The governance routes — Response 39.
 *
 * The service tests prove the rules; these prove the *router*:
 *
 *   * `/admin/payouts/balance` is reachable, which it only is if it was registered before
 *     `/admin/payouts/:id` — a static path behind a parameter is a route that exists and is
 *     never called;
 *   * `POST /admin/mfa/verify` refuses a code that is not six digits without reading the
 *     secret, and refuses an account with no factor with an instruction rather than a mystery;
 *   * a read of the roster cannot succeed when the audit could not be written, because the
 *     failure mode of an audit is "data handed over, nothing recorded".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router, SupabaseClient, createWorker, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { governanceRoutes } from '@undal/shared-ops/routes/governance';
import { base32Decode, totpAt } from '@undal/shared-ops/governance';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  IMGBB_API_KEY: 'imgbb-key',
  CLOUDINARY_CLOUD_NAME: 'undal',
  CLOUDINARY_API_KEY: 'cloud-key',
  CLOUDINARY_API_SECRET: 'cloud-secret',
};

const SECRET = 'JBSWY3DPEHPK3PXP';

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

let calls: Array<{ method: string; url: string; body: unknown }> = [];

function stub(script: Scripted[]) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      const found = script.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!found) return new Response('[]', { status: 200 });
      const size = Array.isArray(found.body) ? found.body.length : 0;
      return new Response(JSON.stringify(found.body), { status: found.status ?? 200,
        headers: { 'content-range': `0-${Math.max(0, size - 1)}/${size}` } });
    }),
  );
}

function ticket(role: string, overrides: Record<string, unknown> = {}) {
  return [
    {
      staff_role: role,
      mfa_required: role !== 'owner',
      mfa_confirmed: true,
      totp_issued: true,
      session_minutes: '240',
      last_seen_at: new Date().toISOString(),
      session_expired: false,
      ...overrides,
    },
  ];
}

function buildApp(options: { script: Scripted[]; uid?: string; role?: Role | null }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const deps = depsFrom(env, service, {
    verify: async (token: string) => {
      if (token !== 'good') throw new Error('bad token');
      return {
        sub: options.uid ?? 'staff-finance',
        iss: 'https://securetoken.google.com/bsdc-bd',
        aud: 'bsdc-bd',
        exp: 9_999_999_999,
        iat: 1,
      } as TokenClaims;
    },
    loadRole: async () => (options.role === undefined ? 'admin' : options.role),
  });

  const gov = governanceRoutes(deps);
  const router = new Router()
    .get('/admin/me', gov.whoAmI, { roles: ['admin'] })
    .get('/admin/staff', gov.staff, { roles: ['admin'] })
    .get('/admin/reads', gov.reads, { roles: ['admin'] })
    .post('/admin/mfa/verify', gov.verifyMfa, { roles: ['admin'] })
    .get('/admin/payouts', gov.payouts, { roles: ['admin'] })
    .get('/admin/payouts/balance', gov.balance, { roles: ['admin'] })
    .get('/admin/payouts/:id', gov.payout, { roles: ['admin'] })
    .post('/admin/payouts', gov.raise, { roles: ['admin'] })
    .post('/admin/payouts/:id/move', gov.move, { roles: ['admin'] });

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth, startedAt: 0 });
}

function call(path: string, init: RequestInit = {}): Request {
  return new Request(`https://api.test${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      authorization: 'Bearer good',
      'content-type': 'application/json',
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('who the caller is', () => {
  it('answers with the ticket and the scopes the page may draw', async () => {
    const app = buildApp({ script: [{ match: /staff_mfa_ticket/, body: ticket('finance') }] });
    const response = await app.fetch(call('/admin/me'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { staff: { role: string }; mfaPrompt: boolean };
    expect(body.staff.role).toBe('finance');
    expect(body.mfaPrompt).toBe(false);
  });

  it('asks for the code when the factor was issued but not confirmed', async () => {
    const app = buildApp({
      script: [{ match: /staff_mfa_ticket/, body: ticket('finance', { mfa_confirmed: false }) }],
    });
    const body = (await (await app.fetch(call('/admin/me'))).json()) as { mfaPrompt: boolean };
    expect(body.mfaPrompt).toBe(true);
  });

  it('refuses a session that idle-timed out, with a sentence', async () => {
    const app = buildApp({
      script: [
        { match: /touch_staff_session/, body: {}, status: 403 },
        { match: /staff_mfa_ticket/, body: ticket('finance', { session_expired: true }) },
      ],
    });
    const response = await app.fetch(call('/admin/me'));
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/session expired/i);
  });
});

describe('the second factor over HTTP', () => {
  it('refuses a code that is not six digits without reading the secret', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(
      call('/admin/mfa/verify', { method: 'POST', body: JSON.stringify({ code: 'abc' }) }),
    );
    expect(response.status).toBe(400);
    expect(calls.some((entry) => /staff_totp_secret/.test(entry.url))).toBe(false);
  });

  it('tells an account with no factor to ask an admin, rather than "wrong code"', async () => {
    const app = buildApp({ script: [{ match: /staff_totp_secret/, body: [] }] });
    const response = await app.fetch(
      call('/admin/mfa/verify', { method: 'POST', body: JSON.stringify({ code: '123456' }) }),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/ask an admin/);
  });

  it('accepts the code for the current step and records the confirmation', async () => {
    const step = Math.floor(Date.now() / 30_000);
    const code = await totpAt(base32Decode(SECRET) && SECRET, step);
    const app = buildApp({
      script: [
        { match: /staff_totp_secret/, body: [{ totp_secret: SECRET }] },
        { match: /confirm_totp/, body: true },
      ],
    });
    const response = await app.fetch(
      call('/admin/mfa/verify', { method: 'POST', body: JSON.stringify({ code }) }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { confirmed: boolean }).confirmed).toBe(true);
  });

  it('refuses a valid-looking code from an hour ago', async () => {
    const stale = await totpAt(SECRET, Math.floor(Date.now() / 30_000) - 120);
    const app = buildApp({ script: [{ match: /staff_totp_secret/, body: [{ totp_secret: SECRET }] }] });
    const response = await app.fetch(
      call('/admin/mfa/verify', { method: 'POST', body: JSON.stringify({ code: stale }) }),
    );
    expect(response.status).toBe(403);
  });
});

describe('the payout paths', () => {
  it('routes /admin/payouts/balance to the balance, not to a payout called "balance"', async () => {
    // The reason the route order matters: registered after `:id`, this URL would be a 404 for
    // a payout whose id is the literal string "balance".
    const app = buildApp({
      script: [
        { match: /staff_mfa_ticket/, body: ticket('finance') },
        { match: /undal_ledger/, body: [] },
        { match: /undal_payouts/, body: [] },
      ],
    });
    const response = await app.fetch(call('/admin/payouts/balance?payeeKind=rider&payeeUid=rider-1'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ outstandingPoisha: 0 });
  });

  it('refuses a balance query with no payee', async () => {
    const app = buildApp({ script: [{ match: /staff_mfa_ticket/, body: ticket('finance') }] });
    const response = await app.fetch(call('/admin/payouts/balance'));
    expect(response.status).toBe(400);
  });

  it('refuses the queue to a role with no payouts scope', async () => {
    const app = buildApp({ script: [{ match: /staff_mfa_ticket/, body: ticket('dispatch') }] });
    const response = await app.fetch(call('/admin/payouts'));
    expect(response.status).toBe(403);
  });

  it('refuses read-only compliance a payout request before calling the payout RPC', async () => {
    const app = buildApp({ script: [{ match: /staff_mfa_ticket/, body: ticket('compliance') }] });
    const response = await app.fetch(call('/admin/payouts', {
      method: 'POST', body: JSON.stringify({ payeeKind: 'rider', payeeUid: 'rider-1',
        ledgerIds: ['00000000-0000-4000-8000-000000000001'] }),
    }));
    expect(response.status).toBe(403);
    expect(calls.some((entry) => /raise_payout/.test(entry.url))).toBe(false);
  });

  it('draws no approve button for the person who raised it', async () => {
    const app = buildApp({
      script: [
        { match: /staff_mfa_ticket/, body: ticket('finance') },
        {
          match: /undal_payouts/,
          body: [
            {
              id: 'p1',
              payee_kind: 'rider',
              payee_uid: 'rider-1',
              amount_poisha: '7500',
              status: 'pending',
              method: 'bkash',
              account_ref: '017',
              ledger_ids: [],
              requested_by: 'staff-finance',
              approved_by: '',
              approved_at: null,
              paid_by: '',
              paid_at: null,
              transaction_id: '',
              reason: '',
              created_at: '2026-12-04T12:00:00.000Z',
            },
          ],
        },
      ],
    });
    const body = (await (await app.fetch(call('/admin/payouts'))).json()) as {
      payouts: Array<{ actions: string[] }>;
    };
    expect(body.payouts[0]!.actions).toEqual([]);
  });
});

describe('the roster', () => {
  it('is refused to a role without audit.read', async () => {
    const app = buildApp({ script: [{ match: /staff_mfa_ticket/, body: ticket('onboarding') }] });
    expect((await app.fetch(call('/admin/staff'))).status).toBe(403);
  });

  it('is not returned when the read could not be audited', async () => {
    const app = buildApp({
      script: [
        { match: /staff_mfa_ticket/, body: ticket('compliance') },
        { match: /undal_staff/, body: [{ uid: 'staff-a', role: 'finance', display_name: 'A' }] },
        { match: /log_read/, body: null },
      ],
    });
    const response = await app.fetch(call('/admin/staff'));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).not.toContain('display_name');
  });
});
