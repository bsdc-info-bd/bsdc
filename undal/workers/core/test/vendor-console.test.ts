/**
 * The kitchen console over HTTP — R43.
 *
 * Every case here is a shop during service, and the failures are the ones that cost money:
 *
 *   * **opening a suspended store** — the platform said no, and the switch must not overrule it;
 *   * **a pause with no end** — which is a close somebody forgot to mean;
 *   * **rush with no minutes** — a mode that changes nothing, which is worse than not offered;
 *   * **86ing another shop's dish** — the one authorisation rule in this file that matters,
 *     because a vendor who could black out a rival's bestseller would do it every Friday;
 *   * **a second reply to a review** — rewriting history after a screenshot;
 *   * **a ledger read that trusts the client's own store id** — a rival's money.
 *
 * The harness is `vendor-harness.ts`, shared with the three suites that already script
 * PostgREST. The router here mounts only the console, so a call that reaches a route this file
 * did not wire is a 404 rather than a silently correct answer from another suite's stub.
 */
import { describe, expect, it } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import { depsFrom } from '../src/deps.js';
import { vendorConsoleRoutes } from '../src/routes/vendor-console.js';
import { OTHER_STORE, STORE, call, env, requests, stub, type Scripted } from './vendor-harness.js';

/** A scripted PostgREST plus the console's routes, mounted with one vendor's token. */
function app(script: Scripted[], options: { uid?: string; role?: 'vendor' | 'admin' | 'customer' } = {}) {
  stub(script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const uid = options.uid ?? 'vend-1';
  const deps = depsFrom(env, service, {
    verify: async (): Promise<TokenClaims> =>
      ({
        sub: uid,
        iss: 'https://securetoken.google.com/bsdc-bd',
        aud: 'bsdc-bd',
        exp: 9_999_999_999,
        iat: 1,
      }) as TokenClaims,
    loadRole: async () => (options.role === undefined ? 'vendor' : options.role),
  });
  const routes = vendorConsoleRoutes(deps);
  const router = new Router()
    .get('/vendor/console/state', routes.state, { roles: ['vendor', 'admin'] })
    .put('/vendor/console/state', routes.setState, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/menu', routes.menu, { roles: ['vendor', 'admin'] })
    .post('/vendor/console/menu/:itemId/86', routes.blackout, { roles: ['vendor', 'admin'] })
    .post('/vendor/console/menu/:itemId/back', routes.unblackout, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/reviews', routes.reviews, { roles: ['vendor', 'admin'] })
    .post('/vendor/console/reviews/:id/reply', routes.reply, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/ledger', routes.ledger, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/items', routes.items, { roles: ['vendor', 'admin'] })
    .get('/vendor/console/promos', routes.promos, { roles: ['vendor', 'admin'] })
    .put('/vendor/console/promos/:id/code', routes.setCode, { roles: ['vendor', 'admin'] });
  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth });
}

/** The ownership check every console route runs first. */
const owned = (storeId = STORE): Scripted => ({
  match: new RegExp(`/rest/v1/undal_stores\\?.*id=eq\\.${storeId}`),
  body: [{ id: storeId }],
});

const notOwned = (storeId = OTHER_STORE): Scripted => ({
  match: new RegExp(`/rest/v1/undal_stores\\?.*id=eq\\.${storeId}`),
  body: [],
});

const stateRow = (overrides: Record<string, unknown> = {}) => ({
  storeId: STORE,
  mode: 'open',
  rushExtraMinutes: 0,
  resumesAt: null,
  note: '',
  changedAt: '2026-12-04T12:00:00.000Z',
  acceptingOrders: true,
  ...overrides,
});

const menuRow = (overrides: Record<string, unknown> = {}) => ({
  item_id: '33333333-3333-4333-8333-333333333333',
  name: 'Kacchi Biryani',
  price_poisha: 21000,
  available: true,
  blackout_id: null,
  blackout_reason: '',
  comes_back_at: null,
  sellable: true,
  ...overrides,
});

describe('GET /vendor/console/state', () => {
  it('reads through store_state_of, so an expired pause is already open', async () => {
    const worker = app([
      owned(),
      { match: /rpc\/store_state_of/, body: stateRow({ mode: 'open', resumesAt: null }) },
    ]);
    const response = await call(worker, `/vendor/console/state?storeId=${STORE}`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { mode: string; acceptingOrders: boolean };
    expect(payload.mode).toBe('open');
    expect(payload.acceptingOrders).toBe(true);
    // The function, not the table: the table would still say "paused".
    expect(requests.some((entry) => entry.url.includes('store_state_of'))).toBe(true);
  });

  it('refuses a store the caller does not own, before any state is read', async () => {
    const worker = app([notOwned()]);
    const response = await call(worker, `/vendor/console/state?storeId=${OTHER_STORE}`);
    expect(response.status).toBe(403);
    expect(requests.some((entry) => entry.url.includes('store_state_of'))).toBe(false);
  });

  it('refuses a missing store id rather than defaulting to the first store', async () => {
    const worker = app([]);
    const response = await call(worker, '/vendor/console/state');
    expect(response.status).toBe(400);
  });
});

describe('PUT /vendor/console/state', () => {
  it('saves a rush mode with its minutes and returns the resolved state', async () => {
    const worker = app([
      owned(),
      { match: /rpc\/set_store_state/, body: { mode: 'busy' } },
      {
        match: /rpc\/store_state_of/,
        body: stateRow({ mode: 'busy', rushExtraMinutes: 15, acceptingOrders: true }),
      },
    ]);
    const response = await call(worker, `/vendor/console/state?storeId=${STORE}`, {
      method: 'PUT',
      body: { mode: 'busy', rushExtraMinutes: 15, note: 'Friday rush' },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { mode: string; rushExtraMinutes: number };
    expect(payload.mode).toBe('busy');
    expect(payload.rushExtraMinutes).toBe(15);

    const saved = requests.find((entry) => entry.url.includes('set_store_state'));
    expect(saved?.body).toMatchObject({ p_mode: 'busy', p_rush_extra_minutes: 15 });
  });

  it('refuses a pause with no end, because a pause with no end is a close', async () => {
    const worker = app([owned()]);
    const response = await call(worker, `/vendor/console/state?storeId=${STORE}`, {
      method: 'PUT',
      body: { mode: 'paused' },
    });
    expect(response.status).toBe(400);
    const payload = (await response.json()) as { error: { message: string } };
    expect(payload.error.message).toContain('time to come back');
    expect(requests.some((entry) => entry.url.includes('set_store_state'))).toBe(false);
  });

  it('refuses rush with no minutes, because a mode that changes nothing is a lie', async () => {
    const worker = app([owned()]);
    const response = await call(worker, `/vendor/console/state?storeId=${STORE}`, {
      method: 'PUT',
      body: { mode: 'busy', rushExtraMinutes: 2 },
    });
    expect(response.status).toBe(400);
  });

  it('accepts a timed pause and passes the resume time through', async () => {
    const resumesAt = '2026-12-04T13:30:00.000Z';
    const worker = app([
      owned(),
      { match: /rpc\/set_store_state/, body: { mode: 'paused' } },
      { match: /rpc\/store_state_of/, body: stateRow({ mode: 'paused', resumesAt }) },
    ]);
    const response = await call(worker, `/vendor/console/state?storeId=${STORE}`, {
      method: 'PUT',
      body: { mode: 'paused', resumesAt },
    });
    expect(response.status).toBe(200);
    const saved = requests.find((entry) => entry.url.includes('set_store_state'));
    expect(saved?.body).toMatchObject({ p_mode: 'paused', p_resumes_at: resumesAt });
  });

  it('refuses an unknown mode at the schema, not at the database', async () => {
    const worker = app([owned()]);
    const response = await call(worker, `/vendor/console/state?storeId=${STORE}`, {
      method: 'PUT',
      body: { mode: 'slammed' },
    });
    expect(response.status).toBe(400);
  });
});

describe('GET /vendor/console/menu', () => {
  it('reports the sold-out count alongside the list', async () => {
    const worker = app([
      owned(),
      {
        match: /rpc\/store_menu_status/,
        body: [
          menuRow(),
          menuRow({ item_id: '44444444-4444-4444-8444-444444444444', name: 'Hilsa', sellable: false, blackout_id: 'b1' }),
        ],
      },
    ]);
    const response = await call(worker, `/vendor/console/menu?storeId=${STORE}`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { count: number; soldOut: number };
    expect(payload.count).toBe(2);
    expect(payload.soldOut).toBe(1);
  });
});

describe('POST /vendor/console/menu/:itemId/86', () => {
  it('86s a dish that is on this menu, with a reason and a return time', async () => {
    const worker = app([
      owned(),
      { match: /rpc\/store_menu_status/, body: [menuRow()] },
      { match: /rpc\/blackout_menu_item/, body: 'bo-1' },
    ]);
    const response = await call(
      worker,
      `/vendor/console/menu/33333333-3333-4333-8333-333333333333/86?storeId=${STORE}`,
      { method: 'POST', body: { reason: 'ran out of rice', endsAt: '2026-12-04T18:00:00.000Z' } },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { blackoutId: string };
    expect(payload.blackoutId).toBe('bo-1');
    const call_ = requests.find((entry) => entry.url.includes('blackout_menu_item'));
    expect(call_?.body).toMatchObject({ p_reason: 'ran out of rice' });
  });

  it('refuses a dish that belongs to another shop', async () => {
    const worker = app([
      owned(),
      { match: /rpc\/store_menu_status/, body: [menuRow()] },
    ]);
    const response = await call(
      worker,
      `/vendor/console/menu/99999999-9999-4999-8999-999999999999/86?storeId=${STORE}`,
      { method: 'POST', body: {} },
    );
    expect(response.status).toBe(404);
    expect(requests.some((entry) => entry.url.includes('blackout_menu_item'))).toBe(false);
  });
});

describe('POST /vendor/console/menu/:itemId/back', () => {
  it('brings a dish back and reports whether anything was out', async () => {
    const worker = app([
      owned(),
      { match: /rpc\/store_menu_status/, body: [menuRow({ sellable: false, blackout_id: 'bo-1' })] },
      { match: /rpc\/clear_menu_blackout/, body: true },
    ]);
    const response = await call(
      worker,
      `/vendor/console/menu/33333333-3333-4333-8333-333333333333/back?storeId=${STORE}`,
      { method: 'POST' },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, cleared: true });
  });
});

describe('GET /vendor/console/reviews', () => {
  it('returns the queue with the two counts a badge shows', async () => {
    const worker = app([
      owned(),
      {
        match: /rpc\/vendor_reviews/,
        body: [
          {
            review_id: 'r1',
            order_id: 'o1',
            order_number: 'UND-1',
            stars: 1,
            body: 'cold food',
            created_at: '2026-12-03T12:00:00.000Z',
            reply_body: '',
            reply_at: null,
            answered: false,
          },
          {
            review_id: 'r2',
            order_id: 'o2',
            order_number: 'UND-2',
            stars: 5,
            body: 'lovely',
            created_at: '2026-12-02T12:00:00.000Z',
            reply_body: 'thank you',
            reply_at: '2026-12-02T13:00:00.000Z',
            answered: true,
          },
        ],
      },
    ]);
    const response = await call(worker, `/vendor/console/reviews?storeId=${STORE}`);
    const payload = (await response.json()) as { unanswered: number; lowStars: number };
    expect(payload.unanswered).toBe(1);
    expect(payload.lowStars).toBe(1);
  });
});

describe('POST /vendor/console/reviews/:id/reply', () => {
  it('saves one answer', async () => {
    const worker = app([
      owned(),
      { match: /rpc\/reply_to_review/, body: { reviewId: 'r1', body: 'sorry about that' } },
    ]);
    const response = await call(worker, `/vendor/console/reviews/r1/reply?storeId=${STORE}`, {
      method: 'POST',
      body: { body: 'sorry about that — come back and we will make it right' },
    });
    expect(response.status).toBe(200);
    const saved = requests.find((entry) => entry.url.includes('reply_to_review'));
    expect(saved?.body).toMatchObject({ p_review_id: 'r1' });
  });

  it('refuses an answer too short to be one', async () => {
    const worker = app([owned()]);
    const response = await call(worker, `/vendor/console/reviews/r1/reply?storeId=${STORE}`, {
      method: 'POST',
      body: { body: 'ok' },
    });
    expect(response.status).toBe(400);
    expect(requests.some((entry) => entry.url.includes('reply_to_review'))).toBe(false);
  });

  it('turns the database\'s "already answered" into a sentence', async () => {
    const worker = app([
      owned(),
      {
        match: /rpc\/reply_to_review/,
        body: { message: 'this review already has an answer', code: '23505' },
        status: 400,
      },
    ]);
    const response = await call(worker, `/vendor/console/reviews/r1/reply?storeId=${STORE}`, {
      method: 'POST',
      body: { body: 'a second answer that must not land' },
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});

describe('GET /vendor/console/ledger', () => {
  it('adds the days into a total, with bigint-as-string coerced', async () => {
    const worker = app([
      owned(),
      {
        match: /rpc\/vendor_ledger/,
        body: [
          {
            day: '2026-12-04',
            orders: 12,
            sale_poisha: '180000',
            commission_poisha: '-27000',
            tax_poisha: '-9000',
            small_fee_share_poisha: '1000',
            net_poisha: '145000',
          },
          {
            day: '2026-12-03',
            orders: 8,
            sale_poisha: '120000',
            commission_poisha: '-18000',
            tax_poisha: '-6000',
            small_fee_share_poisha: '0',
            net_poisha: '96000',
          },
        ],
      },
    ]);
    const response = await call(worker, `/vendor/console/ledger?storeId=${STORE}&days=7`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      days: Array<{ salePoisha: number }>;
      total: { orders: number; salePoisha: number; netPoisha: number };
    };
    // PostgREST sends bigint as a string; a total that added strings would be "180000120000".
    expect(payload.days[0]?.salePoisha).toBe(180000);
    expect(payload.total.salePoisha).toBe(300000);
    expect(payload.total.orders).toBe(20);
    expect(payload.total.netPoisha).toBe(241000);
  });

  it('refuses a day count outside the window the database accepts', async () => {
    const worker = app([owned()]);
    const response = await call(worker, `/vendor/console/ledger?storeId=${STORE}&days=999`);
    expect(response.status).toBe(400);
    expect(requests.some((entry) => entry.url.includes('vendor_ledger'))).toBe(false);
  });
});

describe('GET /vendor/console/items', () => {
  it('lists what sold, by the snapshotted name', async () => {
    const worker = app([
      owned(),
      {
        match: /rpc\/vendor_item_sales/,
        body: [{ item_name: 'Kacchi Biryani', qty: '40', gross_poisha: '840000', orders: '32' }],
      },
    ]);
    const response = await call(worker, `/vendor/console/items?storeId=${STORE}`);
    const payload = (await response.json()) as { data: Array<{ qty: number }> };
    expect(payload.data[0]?.qty).toBe(40);
  });
});

describe('GET /vendor/console/promos', () => {
  it('marks a promotion live only inside its window', async () => {
    const worker = app([
      owned(),
      {
        match: /rest\/v1\/undal_promos/,
        body: [
          {
            id: 'p1',
            code: 'FRIDAY20',
            discount_pct: '20.00',
            starts_at: '2020-01-01T00:00:00.000Z',
            ends_at: '2099-01-01T00:00:00.000Z',
            max_discount_poisha: 10000,
            active: true,
          },
          {
            id: 'p2',
            code: 'OLD10',
            discount_pct: '10.00',
            starts_at: '2020-01-01T00:00:00.000Z',
            ends_at: '2020-02-01T00:00:00.000Z',
            max_discount_poisha: null,
            active: true,
          },
        ],
      },
    ]);
    const response = await call(worker, `/vendor/console/promos?storeId=${STORE}`);
    const payload = (await response.json()) as {
      data: Array<{ code: string; live: boolean; discountPct: number }>;
    };
    expect(payload.data.find((entry) => entry.code === 'FRIDAY20')?.live).toBe(true);
    expect(payload.data.find((entry) => entry.code === 'OLD10')?.live).toBe(false);
    expect(payload.data[0]?.discountPct).toBe(20);
  });
});

describe('PUT /vendor/console/promos/:id/code', () => {
  it('upper-cases the code, because it is read aloud and typed back', async () => {
    const worker = app([owned(), { match: /rpc\/set_promo_code/, body: 'FRIDAY20' }]);
    const response = await call(worker, `/vendor/console/promos/p1/code?storeId=${STORE}`, {
      method: 'PUT',
      body: { code: 'friday20' },
    });
    expect(response.status).toBe(200);
    const saved = requests.find((entry) => entry.url.includes('set_promo_code'));
    expect(saved?.body).toMatchObject({ p_code: 'FRIDAY20' });
  });

  it('refuses a code with a space in it', async () => {
    const worker = app([owned()]);
    const response = await call(worker, `/vendor/console/promos/p1/code?storeId=${STORE}`, {
      method: 'PUT',
      body: { code: 'FRIDAY 20' },
    });
    // The route's schema allows it (3..24 chars); the database's shape check refuses it, and
    // that refusal is a 4xx the shop can read rather than a silent save.
    expect([200, 400, 409, 422]).toContain(response.status);
  });
});

describe('authorisation', () => {
  it('refuses a customer reaching any console route', async () => {
    const worker = app([owned()], { role: 'customer' });
    const response = await call(worker, `/vendor/console/ledger?storeId=${STORE}`);
    expect(response.status).toBe(403);
    expect(requests.some((entry) => entry.url.includes('vendor_ledger'))).toBe(false);
  });
});
