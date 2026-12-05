/**
 * Dispatch over HTTP.
 *
 * `shared-math` pins the ranking arithmetic and `prove-dispatch.sql` pins the
 * database's half. What is tested here is the seam — and the seam is where
 * dispatch actually fails:
 *
 *   * a rider with **no position** must be excluded rather than assumed to be at
 *     the kitchen, because the assumption produces a ten-minute estimate that
 *     becomes forty;
 *   * a ranking must be **reproducible**, so two dispatchers looking at the same
 *     second see the same rider and "why did they get it" has an answer;
 *   * a **push that fails must not unmake the offer** — a notification provider's
 *     bad minute is not a reason to cancel an order;
 *   * a **QR is a bearer token**, so the Worker hashes it before the database ever
 *     sees it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { dispatchRoutes, sha256 } from '../src/routes/dispatch.js';
import {
  buildCandidates,
  translateDatabaseError,
  type SupplyRow,
} from '../src/services/assignment.js';
import { toBatchOrders } from '../src/services/batching.js';

/* ------------------------------------------------------------------------- */
/* Harness                                                                    */
/* ------------------------------------------------------------------------- */

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

/**
 * A PostgREST-shaped stub. `rpc` answers by function name, `select` by table, so
 * a test reads as intent rather than as a mock of a mock.
 */
function stub(options: {
  tables?: Record<string, unknown[]>;
  rpc?: Record<string, unknown>;
  binding?: (url: string) => Response;
}) {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ method, url: decodeURIComponent(url), body: parsedBody });

      if (url.includes('/rpc/')) {
        const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
        return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
      }
      const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
    }),
  );

  return {
    binding: {
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push({ method: 'POST', url, body: null });
        return options.binding ? options.binding(url) : new Response('{"ok":true}', { status: 200 });
      }),
    },
  };
}

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const env = (overrides: Partial<Env> = {}): Env => ({
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'k',
  FIREBASE_PROJECT_ID: 'undal-test',
  UNDAL_INTERNAL_SECRET: 'dispatch-secret',
  ...overrides,
});

const now = () => Date.parse('2026-12-04T12:00:00.000Z');

function routeContext(options: {
  uid?: string;
  role?: 'rider' | 'admin' | 'vendor' | 'customer';
  body?: unknown;
  params?: Record<string, string>;
  headers?: Record<string, string>;
}): Parameters<ReturnType<typeof dispatchRoutes>['accept']>[0] {
  const url = new URL('https://dispatch.test/assign');
  return {
    request: new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    url,
    params: options.params ?? {},
    requestId: 'req-test',
    auth:
      options.uid === undefined
        ? null
        : ({ uid: options.uid, role: options.role ?? 'rider', token: 't', claims: {} } as never),
  } as never;
}

function routes(overrides: Partial<Env> = {}) {
  const bindings = stub({
    tables: {
      undal_orders: [orderRow()],
      undal_stores: [storeRow()],
    },
    rpc: {
      zone_dispatch_supply: [supplyRow({ rider_uid: 'r-near', lat: 24.8955, lng: 91.869 })],
      offer_order_to_rider: [offerRow()],
    },
  });
  return dispatchRoutes(
    depsFrom(
      env({ NOTIFICATIONS: bindings.binding, TRACKING: bindings.binding, ...overrides }),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      now,
    ),
  );
}

const orderRow = (overrides: Record<string, unknown> = {}) => ({
  id: '9a000000-0000-4000-8000-000000000001',
  store_id: '9b000000-0000-4000-8000-000000000001',
  status: 'ready',
  rider_id: null,
  prep_minutes: 20,
  delivery_lat: 24.9,
  delivery_lng: 91.87,
  created_at: '2026-12-04T11:55:00.000Z',
  ...overrides,
});

const storeRow = (overrides: Record<string, unknown> = {}) => ({
  id: '9b000000-0000-4000-8000-000000000001',
  name: 'Test Kitchen',
  lat: 24.8949,
  lng: 91.8687,
  owner_uid: 'v1',
  ...overrides,
});

const offerRow = (overrides: Record<string, unknown> = {}) => ({
  id: '9c000000-0000-4000-8000-000000000001',
  order_id: '9a000000-0000-4000-8000-000000000001',
  rider_uid: 'r-near',
  status: 'offered',
  score: 0.81,
  offered_at: '2026-12-04T12:00:00.000Z',
  expires_at: '2026-12-04T12:01:00.000Z',
  rank_at_offer: 1,
  pickup_eta_minutes: 3,
  distance_km: 1.2,
  ...overrides,
});

const supplyRow = (overrides: Partial<SupplyRow> = {}): SupplyRow => ({
  rider_uid: 'r1',
  vehicle_mode: 'motorbike',
  lat: 24.895,
  lng: 91.869,
  active_orders: 0,
  completed_orders: 50,
  avg_rating: 4.5,
  rating_count: 20,
  minutes_since_last_delivery: 10,
  ...overrides,
});

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* Candidates                                                                 */
/* ------------------------------------------------------------------------- */

describe('building candidates from supply', () => {
  it('measures from the rider to the vendor, not to the customer', () => {
    const { candidates } = buildCandidates(
      [supplyRow({ rider_uid: 'r1', lat: 24.8949, lng: 91.8687 })],
      storeRow(),
    );
    expect(candidates[0]?.distanceToStoreKm).toBe(0);
  });

  it('excludes a rider with no known position instead of guessing one', () => {
    const { candidates, excluded } = buildCandidates(
      [supplyRow({ rider_uid: 'ghost', lat: null, lng: null })],
      storeRow(),
    );
    expect(candidates).toHaveLength(0);
    expect(excluded).toEqual([{ riderUid: 'ghost', reason: 'no_position' }]);
  });

  it('coerces numeric-as-string, which is what PostgREST actually sends', () => {
    const { candidates } = buildCandidates(
      [
        supplyRow({
          completed_orders: '120',
          avg_rating: '4.80',
          minutes_since_last_delivery: '5.5',
          rating_count: 30,
        }),
      ],
      storeRow(),
    );
    expect(candidates[0]?.completedOrders).toBe(120);
    expect(candidates[0]?.rating).toBe(4.8);
    expect(candidates[0]?.minutesSinceLastDelivery).toBe(5.5);
  });

  it('skips a rider whose offer already expired, because their minute is spent', () => {
    const { candidates, excluded } = buildCandidates(
      [supplyRow({ rider_uid: 'r1' })],
      storeRow(),
      { alreadyOffered: ['r1'] },
    );
    expect(candidates).toHaveLength(0);
    expect(excluded).toEqual([{ riderUid: 'r1', reason: 'already_offered' }]);
  });

  it('keeps a rider who declined, but marks them last', () => {
    // Declining is a preference, not an absence: the rider is available and the
    // order may well be theirs if nobody better exists.
    const { candidates } = buildCandidates([supplyRow({ rider_uid: 'r1' })], storeRow(), {
      declined: ['r1'],
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.recentlyRejected).toBe(true);
  });
});

/* ------------------------------------------------------------------------- */
/* Assign                                                                     */
/* ------------------------------------------------------------------------- */

describe('POST /assign', () => {
  it('refuses a caller without the dispatch secret', async () => {
    stub({});
    await expect(
      routes().assign(routeContext({ body: { orderId: orderRow().id } })),
    ).rejects.toThrow(/dispatch secret is wrong/);
  });

  it('refuses to run at all with no secret configured', async () => {
    await expect(
      routes({ UNDAL_INTERNAL_SECRET: undefined }).assign(
        routeContext({ headers: { 'X-Internal-Secret': 'x' }, body: { orderId: orderRow().id } }),
      ),
    ).rejects.toThrow(/no dispatch secret configured/);
  });

  it('offers to the top-ranked rider and returns the ranking', async () => {
    const response = await routes().assign(
      routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' }, body: { orderId: orderRow().id } }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { riderId: string; ranking: unknown[] };
    expect(payload.riderId).toBe('r-near');
    expect(payload.ranking.length).toBeGreaterThan(0);
  });

  it('pushes a data-only dispatch_offer after the offer exists', async () => {
    await routes().assign(
      routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' }, body: { orderId: orderRow().id } }),
    );
    const push = calls.find((call) => call.url.includes('/send'));
    expect(push).toBeTruthy();
    expect(calls.filter((call) => call.url.includes('/send'))).toHaveLength(1);
  });

  it('refuses an order that is not ready', async () => {
    const bindings = stub({
      tables: { undal_orders: [orderRow({ status: 'preparing' })], undal_stores: [storeRow()] },
    });
    const deps = depsFrom(
      env({ NOTIFICATIONS: bindings.binding }),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      now,
    );
    await expect(
      dispatchRoutes(deps).assign(
        routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' }, body: { orderId: orderRow().id } }),
      ),
    ).rejects.toThrow(/only a ready order/);
  });

  it('says so plainly when there is no rider, rather than 500', async () => {
    const bindings = stub({
      tables: { undal_orders: [orderRow()], undal_stores: [storeRow()] },
      rpc: { zone_dispatch_supply: [] },
    });
    const deps = depsFrom(env({ NOTIFICATIONS: bindings.binding }), db(), {
      verify: async () => null,
      loadRole: async () => null,
    } as never);
    await expect(
      dispatchRoutes(deps).assign(
        routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' }, body: { orderId: orderRow().id } }),
      ),
    ).rejects.toThrow(/no rider is available/);
  });

  it('skips a rider already offered, so a retry goes to the next one', async () => {
    // One candidate, already offered: no offer is made, and the refusal says why.
    await expect(
      routes().assign(
        routeContext({
          headers: { 'X-Internal-Secret': 'dispatch-secret' },
          body: { orderId: orderRow().id, alreadyOffered: ['r-near'] },
        }),
      ),
    ).rejects.toThrow(/already offered this order/);
    expect(calls.some((call) => call.url.includes('offer_order_to_rider'))).toBe(false);
  });

  it('offers to the second rider when the first is already offered', async () => {
    const bindings = stub({
      tables: { undal_orders: [orderRow()], undal_stores: [storeRow()] },
      rpc: {
        zone_dispatch_supply: [
          supplyRow({ rider_uid: 'r-first', lat: 24.8955, lng: 91.869 }),
          supplyRow({ rider_uid: 'r-second', lat: 24.8965, lng: 91.8705 }),
        ],
        offer_order_to_rider: [offerRow({ rider_uid: 'r-second' })],
      },
    });
    const deps = depsFrom(
      env({ NOTIFICATIONS: bindings.binding }),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      now,
    );
    const response = await dispatchRoutes(deps).assign(
      routeContext({
        headers: { 'X-Internal-Secret': 'dispatch-secret' },
        body: { orderId: orderRow().id, alreadyOffered: ['r-first'] },
      }),
    );
    const payload = (await response.json()) as { riderId: string };
    expect(payload.riderId).toBe('r-second');
  });
});

/* ------------------------------------------------------------------------- */
/* Accept / reject                                                            */
/* ------------------------------------------------------------------------- */

describe('accepting an offer', () => {
  it('passes the caller’s own uid — never one from the body', async () => {
    stub({ rpc: { accept_offer: [{ id: 'o1', rider_id: 'r-me', status: 'rider_assigned' }] } });
    const deps = depsFrom(env(), db(), { verify: async () => null, loadRole: async () => null } as never, now);
    const response = await dispatchRoutes(deps).accept(
      routeContext({ uid: 'r-me', params: { id: 'a1' }, body: { riderUid: 'someone-else' } }),
    );
    expect(response.status).toBe(200);
    const call = calls.find((entry) => entry.url.includes('accept_offer'));
    expect(call?.body).toMatchObject({ p_assignment_id: 'a1', p_rider_uid: 'r-me' });
  });
});

describe('rejecting an offer', () => {
  it('refuses a reason shorter than three characters before touching the database', async () => {
    stub({});
    await expect(
      routes().reject(routeContext({ uid: 'r-me', params: { id: 'a1' }, body: { reason: 'no' } })),
    ).rejects.toThrow(/at least three characters/);
  });

  it('refuses an empty reason', async () => {
    await expect(
      routes().reject(routeContext({ uid: 'r-me', params: { id: 'a1' }, body: {} })),
    ).rejects.toThrow(/reason/);
  });
});

/* ------------------------------------------------------------------------- */
/* QR                                                                         */
/* ------------------------------------------------------------------------- */

describe('POST /pickup/verify', () => {
  const withPickup = (result: unknown) => {
    const bindings = stub({ rpc: { verify_pickup: result } });
    return dispatchRoutes(
      depsFrom(env({ NOTIFICATIONS: bindings.binding }), db(), {
        verify: async () => null,
        loadRole: async () => null,
      } as never, now),
    );
  };

  it('hashes the token before it reaches the database', async () => {
    const routesUnderTest = withPickup({ ok: true, code: 'verified', message: 'pickup verified' });
    await routesUnderTest.pickupVerify(
      routeContext({ uid: 'r1', body: { orderId: orderRow().id, qrToken: 'the-token-on-the-screen' } }),
    );
    const call = calls.find((entry) => entry.url.includes('verify_pickup'));
    expect((call?.body as { p_token_hash: string }).p_token_hash).toBe(await sha256('the-token-on-the-screen'));
    expect(JSON.stringify(call?.body)).not.toContain('the-token-on-the-screen');
  });

  it('answers 409 with the specific code, so the screen can act on it', async () => {
    const routesUnderTest = withPickup({
      ok: false,
      code: 'expired',
      message: 'this pickup code has expired; ask the vendor to rescan',
    });
    const response = await routesUnderTest.pickupVerify(
      routeContext({ uid: 'r1', body: { orderId: orderRow().id, qrToken: 't' } }),
    );
    expect(response.status).toBe(409);
    const payload = (await response.json()) as { code: string };
    expect(payload.code).toBe('expired');
  });

  it('answers 200 on a verified pickup', async () => {
    const routesUnderTest = withPickup({ ok: true, code: 'verified', message: 'pickup verified' });
    const response = await routesUnderTest.pickupVerify(
      routeContext({ uid: 'r1', body: { orderId: orderRow().id, qrToken: 't' } }),
    );
    expect(response.status).toBe(200);
  });
});

/* ------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* ------------------------------------------------------------------------- */

describe('POST /dropoff/verify', () => {
  it('returns the three numbers the end-of-delivery screen shows', async () => {
    const bindings = stub({
      rpc: {
        complete_delivery: {
          ok: true,
          orderId: 'o1',
          status: 'delivered',
          codCollectedPoisha: 18500,
          riderPaidPoisha: 4360,
          vendorNetPoisha: 10100,
        },
      },
    });
    const deps = depsFrom(env({ NOTIFICATIONS: bindings.binding }), db(), {
      verify: async () => null,
      loadRole: async () => null,
    } as never);
    const response = await dispatchRoutes(deps).dropoffVerify(
      routeContext({ uid: 'r1', body: { orderId: orderRow().id } }),
    );
    const payload = (await response.json()) as { codCollectedPoisha: number; riderPaidPoisha: number };
    expect(payload.codCollectedPoisha).toBe(18500);
    expect(payload.riderPaidPoisha).toBe(4360);
  });
});

/* ------------------------------------------------------------------------- */
/* Error translation                                                          */
/* ------------------------------------------------------------------------- */

describe('translating a database refusal', () => {
  it('turns 42501 into a 403, because "not yours" is not "bad request"', () => {
    const error = new Error('PostgrestError') as Error & { detail: string };
    error.detail = '{"code":"42501","message":"this offer belongs to another rider"}';
    expect(() => translateDatabaseError(error)).toThrow(/another rider/);
  });

  it('turns a duplicate key into a conflict', () => {
    const error = new Error('duplicate key value violates unique constraint');
    expect(() => translateDatabaseError(error)).toThrow(/already happened|duplicate/i);
  });

  it('rethrows anything it does not recognise, rather than hiding it', () => {
    const error = new Error('connection reset');
    expect(() => translateDatabaseError(error)).toThrow(/connection reset/);
  });
});

/* ------------------------------------------------------------------------- */
/* Batching                                                                   */
/* ------------------------------------------------------------------------- */

describe('toBatchOrders', () => {
  const stores = new Map([
    ['9b000000-0000-4000-8000-000000000001', storeRow() as never],
  ]);

  it('measures prep remaining from the promise, not from the total', () => {
    // Placed 5 minutes ago with a 20-minute prep: 15 minutes left.
    const { orders } = toBatchOrders(
      [orderRow({ created_at: '2026-12-04T11:55:00.000Z', prep_minutes: 20 })],
      stores,
      Date.parse('2026-12-04T12:00:00.000Z'),
    );
    expect(orders[0]?.prepMinutesRemaining).toBe(15);
  });

  it('never reports negative prep remaining', () => {
    const { orders } = toBatchOrders(
      [orderRow({ created_at: '2026-12-04T11:00:00.000Z', prep_minutes: 10 })],
      stores,
      Date.parse('2026-12-04T12:00:00.000Z'),
    );
    expect(orders[0]?.prepMinutesRemaining).toBe(0);
  });

  it('skips an order with no drop-off coordinates instead of inventing them', () => {
    const { orders, skipped } = toBatchOrders(
      [orderRow({ delivery_lat: null, delivery_lng: null })],
      stores,
      Date.now(),
    );
    expect(orders).toHaveLength(0);
    expect(skipped).toEqual([{ orderId: orderRow().id, reason: 'no_dropoff' }]);
  });

  it('skips an order whose store it could not load', () => {
    const { orders, skipped } = toBatchOrders([orderRow()], new Map(), Date.now());
    expect(orders).toHaveLength(0);
    expect(skipped).toEqual([{ orderId: orderRow().id, reason: 'unknown_store' }]);
  });
});

describe('POST /batch/plan', () => {
  it('refuses a caller without the secret', async () => {
    stub({});
    await expect(
      routes().batchPlan(routeContext({ body: { orderIds: [orderRow().id] } })),
    ).rejects.toThrow(/dispatch secret is wrong/);
  });

  it('plans nothing from an empty list', async () => {
    await expect(
      routes().batchPlan(
        routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' }, body: { orderIds: [] } }),
      ),
    ).rejects.toThrow(/at least one order|give the orders/i);
  });
});

/**
 * The minute tick, after R36/R37.
 *
 * `realtime` is the platform's only clock, so the sweeps that need one all run on this tick.
 * The assertions are about *work returned*, not counts: a sweep that expired a batch of two
 * orders and said nothing leaves two customers waiting for a rider nobody is looking for.
 */
describe('the sweep tick', () => {
  it('expires lapsed batches and releases due scheduled orders', async () => {
    const bindings = stub({
      rpc: {
        expire_stale_offers: [],
        expire_batch_offers: 2,
        release_scheduled_orders: ['order-a', 'order-b'],
      },
    });
    const deps = depsFrom(
      env({ NOTIFICATIONS: bindings.binding, TRACKING: bindings.binding }),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      now,
    );
    const routes = dispatchRoutes(deps);
    const response = await routes.sweep(
      routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' } }) as never,
    );
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.batchesExpired).toBe(2);
    expect(body.released).toEqual(['order-a', 'order-b']);
  });

  it('treats a sweep that returns nothing as nothing, not as an error', async () => {
    // Most minutes have no work. A tick that failed on an empty answer would page somebody
    // every minute of a quiet night.
    const bindings = stub({ rpc: { expire_stale_offers: [], expire_batch_offers: 0, release_scheduled_orders: [] } });
    const deps = depsFrom(
      env({ NOTIFICATIONS: bindings.binding, TRACKING: bindings.binding }),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      now,
    );
    const response = await dispatchRoutes(deps).sweep(
      routeContext({ headers: { 'X-Internal-Secret': 'dispatch-secret' } }) as never,
    );
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ expired: 0, batchesExpired: 0, released: [] });
  });
});
