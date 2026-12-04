/**
 * The bridge, end to end without a network.
 *
 * `shared-config`'s `fanout.test.ts` proves the policy; this proves the *delivery*
 * of it: that the plan is addressed to real uids, that a missing rider is skipped
 * rather than pushed to an empty string, that a dead vendor phone does not fail a
 * working order, and that a sync is safe to replay.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { depsFrom } from './harness.js';
import type { BridgeOrder, OrderRow } from '../src/services/bridge.js';
import {
  audienceUid,
  deliverFanOut,
  liveOrders,
  planFanOut,
  purgeRider,
  readOrder,
  readRiderFix,
  toBridgeOrder,
} from '../src/services/bridge.js';
import type { Env, Fetcher } from '../src/env.js';
import { syncRoutes } from '../src/routes/sync.js';
import { sendNotification } from '../src/deps.js';

/* ------------------------------------------------------------------------- */
/* Harness                                                                    */
/* ------------------------------------------------------------------------- */

const calls: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];

function stub(options: {
  tables?: Record<string, unknown[]>;
  notifications?: { delivered?: number; status?: number };
  trackingBody?: unknown;
  trackingStatus?: number;
}) {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers: Record<string, string> = {};
      new Headers(init?.headers ?? {}).forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      calls.push({
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        headers,
      });

      if (url.includes('notifications.internal')) {
        const answer = options.notifications ?? { delivered: 1 };
        return new Response(JSON.stringify({ delivered: answer.delivered ?? 1 }), {
          status: answer.status ?? 200,
        });
      }
      if (url.includes('tracking.internal')) {
        return new Response(JSON.stringify(options.trackingBody ?? { rider: null }), {
          status: options.trackingStatus ?? 200,
        });
      }
      const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
    }),
  );
}

/** A service binding that forwards to the stubbed global `fetch`. */
const binding = (): Fetcher => ({
  fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
});

const env = (overrides: Partial<Env> = {}): Env => ({
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'k',
  UNDAL_INTERNAL_SECRET: 'internal',
  CRON_SECRET: 'cron',
  FIREBASE_PROJECT_ID: 'undal-test',
  NOTIFICATIONS: binding(),
  TRACKING: binding(),
  ...overrides,
});

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const order = (overrides: Partial<BridgeOrder> = {}): BridgeOrder => ({
  id: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'UND-2026-000123',
  storeId: '22222222-2222-4222-8222-222222222222',
  customerUid: 'u-customer',
  vendorUid: 'u-vendor',
  riderUid: 'u-rider',
  status: 'picked_up',
  ...overrides,
});

function routeContext(options: {
  body?: unknown;
  headers?: Record<string, string>;
}): Parameters<ReturnType<typeof syncRoutes>['order']>[0] {
  const url = new URL('https://hybrid-core.test/sync/order');
  return {
    request: new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    url,
    params: {},
    requestId: 'req-test',
    auth: null,
  } as never;
}

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* The plan                                                                   */
/* ------------------------------------------------------------------------- */

describe('planning the fan-out', () => {
  it('addresses each role to the right uid', () => {
    expect(audienceUid(order(), 'customer')).toBe('u-customer');
    expect(audienceUid(order(), 'vendor')).toBe('u-vendor');
    expect(audienceUid(order(), 'rider')).toBe('u-rider');
  });

  it('returns null for a role this order has no person for', () => {
    // Cancelled before dispatch: there is no rider, and "no rider" must not become
    // an empty-string uid that `notifications` then fails to look up.
    expect(audienceUid(order({ riderUid: null }), 'rider')).toBeNull();
  });

  it('never addresses an admin from a status change', () => {
    expect(audienceUid(order(), 'admin')).toBeNull();
  });

  it('skips a role with nobody in it, rather than planning an empty address', () => {
    const plan = planFanOut(order({ status: 'cancelled', riderUid: null }));
    expect(plan.map((entry) => entry.role).sort()).toEqual(['customer', 'vendor']);
    expect(plan.every((entry) => entry.uid !== '')).toBe(true);
  });

  it('plans nothing for a status that concerns nobody — and that is a real answer', () => {
    expect(planFanOut(order({ status: 'preparing' }))).toEqual([]);
    expect(planFanOut(order({ status: 'ready' }))).toEqual([]);
  });

  it('carries the order number, because a lock screen cannot fetch one', () => {
    const plan = planFanOut(order());
    expect(plan[0]?.data['orderNumber']).toBe('UND-2026-000123');
  });
});

/* ------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* ------------------------------------------------------------------------- */

describe('delivering the fan-out', () => {
  const deps = (sendImpl?: (body: { uid: string; type: string }) => Promise<number>) => ({
    service: db(),
    ...(sendImpl ? { send: sendImpl } : {}),
  });

  it('sends one push per planned audience member', async () => {
    const sent: Array<{ uid: string; type: string }> = [];
    const outcomes = await deliverFanOut(
      deps(async (body) => {
        sent.push({ uid: body.uid, type: body.type });
        return 1;
      }),
      order({ status: 'cancelled' }),
    );

    expect(sent).toHaveLength(3);
    expect(outcomes.every((outcome) => outcome.delivered === 1)).toBe(true);
  });

  it('reports delivered:0 without failing, when a phone has no token', async () => {
    // A vendor who never installed the app is a normal state. The order moved; the
    // push did not reach anybody; both are true and only one is an error.
    const outcomes = await deliverFanOut(
      deps(async () => 0),
      order({ status: 'delivered' }),
    );
    expect(outcomes).toHaveLength(2);
    expect(outcomes.every((outcome) => outcome.delivered === 0)).toBe(true);
  });

  it('does not fail the sync when a push throws', async () => {
    const outcomes = await deliverFanOut(
      deps(async () => {
        throw new Error('notifications is down');
      }),
      order({ status: 'delivered' }),
    );
    expect(outcomes.every((outcome) => outcome.delivered === 0)).toBe(true);
  });

  it('marks every push skipped when the bridge has no sender', async () => {
    const outcomes = await deliverFanOut(deps(), order({ status: 'delivered' }));
    expect(outcomes.every((outcome) => outcome.skipped)).toBe(true);
  });

  it('keeps delivering after one audience member fails', async () => {
    let call = 0;
    const outcomes = await deliverFanOut(
      deps(async () => {
        call += 1;
        if (call === 1) throw new Error('first one fails');
        return 1;
      }),
      order({ status: 'cancelled' }),
    );
    expect(outcomes.filter((outcome) => outcome.delivered === 1)).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------------- */
/* Reads                                                                      */
/* ------------------------------------------------------------------------- */

describe('reading an order', () => {
  it('joins the store, because the vendor uid lives there', () => {
    const row: OrderRow = {
      id: 'o-1',
      order_number: 'UND-1',
      store_id: 's-1',
      customer_uid: 'u-customer',
      rider_id: null,
      status: 'placed',
      undal_stores: { owner_uid: 'u-vendor' },
    };
    expect(toBridgeOrder(row)).toMatchObject({ vendorUid: 'u-vendor', riderUid: null });
  });

  it('answers an empty vendor uid when the join found nothing', () => {
    const row: OrderRow = {
      id: 'o-1',
      order_number: 'UND-1',
      store_id: 's-1',
      customer_uid: 'u-customer',
      rider_id: 'u-rider',
      status: 'placed',
      undal_stores: null,
    };
    // A deleted store must not become an `undefined` vendor uid that the plan
    // then addresses a push to.
    expect(toBridgeOrder(row).vendorUid).toBe('');
  });

  it('returns null for an order that does not exist', async () => {
    stub({ tables: { undal_orders: [] } });
    expect(await readOrder(db(), 'nope')).toBeNull();
  });

  it('asks only for live orders when polling', async () => {
    stub({ tables: { undal_orders: [] } });
    await liveOrders(db(), 10);
    // The query arrives percent-encoded — `in.%28rider_assigned…%29` — so the
    // assertion decodes it rather than matching the encoding.
    const url = decodeURIComponent(calls[0]?.url ?? '');
    expect(url).toContain('rider_assigned,picked_up,on_the_way');
    expect(url).toContain('limit=10');
    // Ordered by recency: the order that just changed is the one somebody is
    // watching, and a bounded tick must serve that one first.
    expect(url).toContain('order=updated_at.desc');
  });
});

describe('reading the dot', () => {
  it('returns the fix tracking reports', async () => {
    stub({
      trackingBody: {
        rider: { lat: 23.81, lng: 90.41, updatedAt: '2026-12-04T12:00:00.000Z', stale: false, toDestinationM: 900 },
      },
    });
    const fix = await readRiderFix(
      { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) } as never,
      'o-1',
    );
    expect(fix).toMatchObject({ lat: 23.81, stale: false });
  });

  it('returns null when nobody is carrying the order', async () => {
    stub({ trackingBody: { rider: null } });
    expect(
      await readRiderFix({ fetch: (...args: Parameters<typeof fetch>) => fetch(...args) } as never, 'o-1'),
    ).toBeNull();
  });

  it('returns null rather than throwing when tracking is unreachable', async () => {
    stub({ trackingStatus: 500 });
    expect(
      await readRiderFix({ fetch: (...args: Parameters<typeof fetch>) => fetch(...args) } as never, 'o-1'),
    ).toBeNull();
    // ... and when there is no binding at all.
    expect(await readRiderFix(undefined, 'o-1')).toBeNull();
  });
});

/* ------------------------------------------------------------------------- */
/* Purge                                                                      */
/* ------------------------------------------------------------------------- */

describe('purging a rider across two stores', () => {
  const fakeFetch = () => ({ fetch: (...args: Parameters<typeof fetch>) => fetch(...args) }) as never;

  it('reports each half separately — there is no cross-store transaction', async () => {
    stub({});
    const result = await purgeRider(
      { tracking: fakeFetch(), service: db(), internalSecret: 'internal' },
      'u-rider',
    );
    expect(result).toEqual({ riderId: 'u-rider', d1: 'purged', presence: 'offline' });
  });

  it('still marks presence offline when tracking fails', async () => {
    stub({ trackingStatus: 503 });
    const result = await purgeRider(
      { tracking: fakeFetch(), service: db(), internalSecret: 'internal' },
      'u-rider',
    );
    expect(result.d1).toBe('unreachable');
    expect(result.presence).toBe('offline');
  });

  it('says so when there is no tracking binding, rather than claiming success', async () => {
    stub({});
    const result = await purgeRider({ service: db() }, 'u-rider');
    expect(result.d1).toBe('unreachable');
  });
});

/* ------------------------------------------------------------------------- */
/* Routes                                                                     */
/* ------------------------------------------------------------------------- */

describe('POST /sync/order', () => {
  const routes = (overrides: Partial<Env> = {}) => {
    const e = env(overrides);
    return syncRoutes(depsFrom(e, db(), async () => 1));
  };

  it('refuses a caller without the internal secret', async () => {
    stub({});
    await expect(
      routes().order(routeContext({ body: { orderId: '11111111-1111-4111-8111-111111111111' } })),
    ).rejects.toThrow(/internal secret is wrong/);
  });

  it('refuses to run with no secret configured', async () => {
    stub({});
    await expect(
      routes({ UNDAL_INTERNAL_SECRET: undefined }).order(
        routeContext({
          headers: { 'X-Internal-Secret': 'x' },
          body: { orderId: '11111111-1111-4111-8111-111111111111' },
        }),
      ),
    ).rejects.toThrow(/no internal secret configured/);
  });

  it('rejects a body that is not an order id', async () => {
    stub({});
    await expect(
      routes().order(routeContext({ headers: { 'X-Internal-Secret': 'internal' }, body: { orderId: 'nope' } })),
    ).rejects.toThrow(/not an order the bridge can sync/);
  });

  it('404s an order that does not exist', async () => {
    stub({ tables: { undal_orders: [] } });
    await expect(
      routes().order(
        routeContext({
          headers: { 'X-Internal-Secret': 'internal' },
          body: { orderId: '11111111-1111-4111-8111-111111111111' },
        }),
      ),
    ).rejects.toThrow(/no such order/);
  });

  it('answers with the plan, the outcomes and the dot', async () => {
    stub({
      tables: {
        undal_orders: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            order_number: 'UND-2026-000123',
            store_id: 's-1',
            customer_uid: 'u-customer',
            rider_id: 'u-rider',
            status: 'on_the_way',
            undal_stores: { owner_uid: 'u-vendor' },
          },
        ],
      },
      trackingBody: {
        rider: { lat: 23.81, lng: 90.41, updatedAt: '2026-12-04T12:00:00.000Z', stale: false, toDestinationM: 700 },
      },
    });

    const response = await routes().order(
      routeContext({
        headers: { 'X-Internal-Secret': 'internal' },
        body: { orderId: '11111111-1111-4111-8111-111111111111' },
      }),
    );
    const payload = (await response.json()) as {
      synced: boolean;
      planned: Array<{ role: string }>;
      delivered: number;
      rider: { lat: number } | null;
    };

    expect(payload.synced).toBe(true);
    expect(payload.planned).toEqual([{ role: 'customer', type: 'on_the_way' }]);
    expect(payload.delivered).toBe(1);
    expect(payload.rider?.lat).toBe(23.81);
  });

  it('is safe to replay — the second call sends the same push, not a new transition', async () => {
    stub({
      tables: {
        undal_orders: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            order_number: 'UND-1',
            store_id: 's-1',
            customer_uid: 'u-customer',
            rider_id: null,
            status: 'placed',
            undal_stores: { owner_uid: 'u-vendor' },
          },
        ],
      },
    });
    const routes_ = routes();
    const ctx = () =>
      routeContext({
        headers: { 'X-Internal-Secret': 'internal' },
        body: { orderId: '11111111-1111-4111-8111-111111111111' },
      });

    const a = (await (await routes_.order(ctx())).json()) as { planned: unknown[] };
    const b = (await (await routes_.order(ctx())).json()) as { planned: unknown[] };
    expect(a.planned).toEqual(b.planned);
  });
});

describe('POST /sync/presence', () => {
  it('answers offline for an account that has never checked in', async () => {
    stub({ tables: { undal_presence: [] } });
    const routes = syncRoutes(depsFrom(env(), db(), async () => 1));
    const response = await routes.presence(
      routeContext({ headers: { 'X-Internal-Secret': 'internal' }, body: { uid: 'u-1' } }),
    );
    const payload = (await response.json()) as { state: string; known: boolean };
    // "We have never seen them" and "we saw them an hour ago" are the same answer
    // to the screen that asks.
    expect(payload).toEqual({ uid: 'u-1', state: 'offline', known: false });
  });

  it('reports the stored state when there is one', async () => {
    stub({ tables: { undal_presence: [{ uid: 'u-1', state: 'online' }] } });
    const routes = syncRoutes(depsFrom(env(), db(), async () => 1));
    const response = await routes.presence(
      routeContext({ headers: { 'X-Internal-Secret': 'internal' }, body: { uid: 'u-1' } }),
    );
    expect(await response.json()).toMatchObject({ state: 'online', known: true });
  });
});

describe('POST /sync/tick', () => {
  const routes = () => syncRoutes(depsFrom(env(), db(), async () => 1));

  it('requires the cron secret, not the internal one', async () => {
    stub({});
    await expect(
      routes().tick(routeContext({ headers: { 'X-Internal-Secret': 'internal' }, body: {} })),
    ).rejects.toThrow(/cron secret is wrong/);
  });

  it('polls the live orders and reports the cost', async () => {
    stub({
      tables: {
        undal_orders: [
          {
            id: 'o-1',
            order_number: 'UND-1',
            store_id: 's-1',
            customer_uid: 'u-c',
            rider_id: 'u-r',
            status: 'on_the_way',
            undal_stores: { owner_uid: 'u-v' },
          },
          {
            id: 'o-2',
            order_number: 'UND-2',
            store_id: 's-1',
            customer_uid: 'u-c',
            rider_id: 'u-r2',
            status: 'picked_up',
            undal_stores: { owner_uid: 'u-v' },
          },
        ],
      },
      trackingBody: { rider: { lat: 23.81, lng: 90.41, updatedAt: '2026-12-04T12:00:00.000Z', stale: true } },
    });

    const response = await routes().tick(
      routeContext({ headers: { 'X-Cron-Secret': 'cron' }, body: { limit: 10 } }),
    );
    const payload = (await response.json()) as { polled: number; withFix: number; stale: number };
    expect(payload.polled).toBe(2);
    expect(payload.withFix).toBe(2);
    expect(payload.stale).toBe(2);
  });
});

/* ------------------------------------------------------------------------- */
/* The sender                                                                 */
/* ------------------------------------------------------------------------- */

describe('the notification seam', () => {
  it('presents the internal secret and reads `delivered` back', async () => {
    stub({ notifications: { delivered: 2 } });
    const delivered = await sendNotification(env(), {
      uid: 'u-1',
      type: 'delivered',
      data: { orderId: 'o-1' },
    });
    expect(delivered).toBe(2);
    expect(calls[0]?.headers['x-internal-secret']).toBe('internal');
  });

  it('answers 0 rather than throwing when notifications refuses', async () => {
    stub({ notifications: { delivered: 1, status: 403 } });
    expect(await sendNotification(env(), { uid: 'u-1', type: 'delivered', data: {} })).toBe(0);
  });

  it('answers 0 when there is no binding at all', async () => {
    expect(
      await sendNotification(env({ NOTIFICATIONS: undefined }), { uid: 'u-1', type: 'delivered', data: {} }),
    ).toBe(0);
  });
});
