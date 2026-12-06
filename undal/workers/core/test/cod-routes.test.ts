/**
 * The COD routes — Response 22's acceptance surface, mounted as the Worker mounts
 * them.
 *
 * What these prove is what a client sees: who may call, what a refusal looks like,
 * and that a shortfall comes back as a **result** rather than an error. That last
 * one is the whole design decision — a rider who is ৳650 short needs the app to say
 * so, and a 4xx would be presented as "something went wrong", which reads as "the
 * form is broken" and invites a retry that files nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { codRoutes } from '../src/routes/cod.js';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  CLOUDINARY_CLOUD_NAME: 'undal',
};

const CLOUD = 'undal';
const PREFIX = `https://res.cloudinary.com/${CLOUD}/image/upload/undal/cod_proof/`;

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

let requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Scripted[]) {
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({
        method,
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const match = responses.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: match.status ?? 200 });
    }),
  );
}

const verifyAs = (uid: string) => async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return {
    sub: uid,
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
  } as TokenClaims;
};

function buildApp(options: { role?: Role | null; script?: Scripted[]; uid?: string } = {}) {
  stub(options.script ?? []);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const role = options.role === undefined ? 'rider' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? 'rider-1'),
    loadRole: async () => role,
  });

  const cash = codRoutes(deps);
  const router = new Router()
    .get('/me/cod', cash.cash, { roles: ['rider'] })
    .get('/me/cod/remittances', cash.declarations, { roles: ['rider'] })
    .post('/me/cod/shifts/:id/remit', cash.remit, { roles: ['rider'] })
    .patch('/me/cod/remittances/:id', cash.correct, { roles: ['rider'] });

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth, startedAt: 0 });
}

function call(path: string, init: RequestInit = {}): Request {
  return new Request(`https://api.test${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      authorization: 'Bearer good',
    },
  });
}

const declaration = (over: Record<string, unknown> = {}) => ({
  id: 'rem-1',
  shiftId: 'shift-1',
  status: 'pending',
  amountPoisha: 120000,
  owedPoisha: 185000,
  shortfallPoisha: 65000,
  exact: false,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the COD surface', () => {
  it('answers a rider with nothing outstanding as a row of zeros', async () => {
    const app = buildApp({
      script: [
        {
          match: /rpc\/cod_account/,
          body: [
            {
              locked_shifts: 0,
              cash_poisha: 0,
              pending_remittances: 0,
              shortfall_poisha: 0,
              owed_poisha: 0,
              blocked: false,
            },
          ],
        },
      ],
    });
    const response = await app.fetch(call('/me/cod'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ cashPoisha: 0, blocked: false });
  });

  it('reports the shortfall beside the cash in hand', async () => {
    const app = buildApp({
      script: [
        {
          match: /rpc\/cod_account/,
          body: [
            {
              locked_shifts: 1,
              cash_poisha: '0',
              pending_remittances: 1,
              shortfall_poisha: '65000',
              owed_poisha: '185000',
              blocked: true,
            },
          ],
        },
      ],
    });
    const body = (await (await app.fetch(call('/me/cod'))).json()) as Record<string, unknown>;
    expect(body.cashPoisha).toBe(0);
    expect(body.shortfallPoisha).toBe(65000);
    expect(body.owedPoisha).toBe(185000);
  });

  it('files a declaration and returns the shortfall with a 200', async () => {
    const app = buildApp({
      script: [{ method: 'POST', match: /rpc\/submit_remittance/, body: [declaration()] }],
    });
    const response = await app.fetch(
      call('/me/cod/shifts/shift-1/remit', {
        method: 'POST',
        body: JSON.stringify({
          amountPoisha: 120000,
          bkashTxid: 'BKA12345XY',
          selfieUrl: `${PREFIX}selfie.jpg`,
          screenshotUrls: [`${PREFIX}proof.jpg`],
          senderNumber: '01710000009',
        }),
      }),
    );

    // 200, not 4xx. A shortfall is a declaration we accepted and must display.
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.shortfallPoisha).toBe(65000);
    expect(body.exact).toBe(false);

    const submit = requests.find((r) => r.url.includes('submit_remittance'));
    expect((submit?.body as Record<string, unknown>).p_shift_id).toBe('shift-1');
    expect((submit?.body as Record<string, unknown>).p_amount_poisha).toBe(120000);
  });

  it('never accepts a uid from the body', async () => {
    const app = buildApp({
      script: [{ method: 'POST', match: /rpc\/submit_remittance/, body: [declaration()] }],
    });
    await app.fetch(
      call('/me/cod/shifts/shift-1/remit', {
        method: 'POST',
        body: JSON.stringify({
          uid: 'rider-2',
          amountPoisha: 185000,
          bkashTxid: 'BKA12345XY',
        }),
      }),
    );
    // The schema has no uid field, and the RPC is called with the session's shift
    // and no rider at all — `submit_remittance` derives the rider from the shift.
    expect(JSON.stringify(requests.map((r) => r.body))).not.toContain('rider-2');
  });

  it('refuses a fractional amount before the database is called', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call('/me/cod/shifts/shift-1/remit', {
        method: 'POST',
        body: JSON.stringify({ amountPoisha: 120000.5, bkashTxid: 'BKA12345XY' }),
      }),
    );
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it('refuses a body that is not JSON', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call('/me/cod/shifts/shift-1/remit', { method: 'POST', body: 'not json' }),
    );
    expect(response.status).toBe(400);
  });

  it('refuses a declaration with no proof, naming the field', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call('/me/cod/shifts/shift-1/remit', {
        method: 'POST',
        body: JSON.stringify({ amountPoisha: 185000 }),
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error?: { fields?: Array<{ path: string }> } };
    expect(body.error?.fields?.map((f) => f.path)).toContain('bkashTxid');
    expect(requests).toEqual([]);
  });

  it('refuses a proof that was not uploaded through Undal', async () => {
    const app = buildApp();
    const response = await app.fetch(
      call('/me/cod/shifts/shift-1/remit', {
        method: 'POST',
        body: JSON.stringify({
          amountPoisha: 185000,
          bkashTxid: 'BKA12345XY',
          screenshotUrls: ['https://example.com/receipt.png'],
        }),
      }),
    );
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it('corrects a pending declaration', async () => {
    const app = buildApp({
      script: [
        {
          method: 'POST',
          match: /rpc\/adjust_remittance/,
          body: [{ id: 'rem-1', amountPoisha: 185000, owedPoisha: 185000, shortfallPoisha: 0 }],
        },
      ],
    });
    const response = await app.fetch(
      call('/me/cod/remittances/rem-1', {
        method: 'PATCH',
        body: JSON.stringify({ amountPoisha: 185000, reason: 'sent the rest' }),
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json())).toMatchObject({ shortfallPoisha: 0 });
  });

  it('lists the rider’s own declarations', async () => {
    const app = buildApp({
      script: [
        {
          match: /undal_cod_remittances/,
          body: [
            {
              id: 'rem-1',
              shift_id: 'shift-1',
              status: 'pending',
              amount_poisha: 120000,
              reason: '',
              created_at: '2026-12-01T10:00:00Z',
              undal_rider_shifts: { cod_collected_poisha: 185000 },
            },
          ],
        },
      ],
    });
    const response = await app.fetch(call('/me/cod/remittances'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ shortfallPoisha: number }> };
    expect(body.data[0]?.shortfallPoisha).toBe(65000);
    expect(requests[0]?.url).toContain('rider_uid=eq.rider-1');
  });

  it('refuses a customer: these routes are the rider’s', async () => {
    const app = buildApp({ role: 'customer' });
    const response = await app.fetch(call('/me/cod'));
    expect(response.status).toBe(403);
  });

  it('refuses a caller with no token at all', async () => {
    const app = buildApp();
    const response = await app.fetch(new Request('https://api.test/me/cod'));
    expect(response.status).toBe(401);
  });
});
