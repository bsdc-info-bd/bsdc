/**
 * The admin panel's arithmetic.
 *
 * Three things are worth testing here, and each one is a bug that a screenshot
 * would not reveal:
 *
 *   1. **The day boundary.** "Today" on a dashboard is a financial statement. Dhaka
 *      is UTC+6, so a naive `toISOString().slice(0,10)` starts the day six hours
 *      late and quietly files the morning's breakfast trade under yesterday.
 *   2. **A zero is a measurement.** `07` §4.4 A1 asks for "explicit zero, not
 *      blank", which in code means every key exists even when no row contributed to
 *      it — the failure mode is a missing `rider_assigned` key making a filter chip
 *      vanish rather than read 0.
 *   3. **Refusals.** A non-admin is refused by the service as well as the router,
 *      and an intervention on an order that has already moved is refused rather
 *      than applied twice.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { getOverview, getTower, startOfDay } from '../src/services/admin-ops.js';
import { intervene, listAudit, refund } from '../src/services/admin-actions.js';

const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[] = [];

/** Stub every request, recording it. `routes` matches on the path. */
function stub(routes: Array<{ match: RegExp; body: unknown; status?: number }>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url: decodeURIComponent(url),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const route = routes.find((entry) => entry.match.test(url));
      if (!route) return new Response('[]', { status: 200 });
      // Always serialise, even for a scalar: PostgREST returns a `text`-returning
      // function as a JSON string, and a stub that wrote a bare `ready` would be
      // testing a response shape the real API never sends.
      return new Response(JSON.stringify(route.body), {
        status: route.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

/* -------------------------------------------------------------------------- */
/* The day boundary                                                           */
/* -------------------------------------------------------------------------- */

describe('startOfDay', () => {
  it('starts the Dhaka day at 18:00 UTC the evening before', () => {
    // 2026-03-10T02:00Z is 08:00 in Dhaka on the 10th, so "today" began at
    // 2026-03-09T18:00Z. A UTC day would say 00:00Z, six hours later.
    const start = startOfDay(new Date('2026-03-10T02:00:00.000Z'));
    expect(start.toISOString()).toBe('2026-03-09T18:00:00.000Z');
  });

  it('is stable across the whole Dhaka day, including just before midnight', () => {
    // 17:59Z is 23:59 in Dhaka on the 10th — still the 10th's day, not the 11th's.
    expect(startOfDay(new Date('2026-03-10T17:59:00.000Z')).toISOString()).toBe(
      '2026-03-09T18:00:00.000Z',
    );
    // 18:00Z is 00:00 on the 11th, and the boundary rolls.
    expect(startOfDay(new Date('2026-03-10T18:00:00.000Z')).toISOString()).toBe(
      '2026-03-10T18:00:00.000Z',
    );
  });

  it('honours a zone that changes clocks', () => {
    // London on 2026-07-01 is BST (UTC+1), so its day began at 23:00Z on 30 June.
    // This is why the zone is a parameter and not `+06:00` in a constant.
    expect(startOfDay(new Date('2026-07-01T12:00:00.000Z'), 'Europe/London').toISOString()).toBe(
      '2026-06-30T23:00:00.000Z',
    );
    // And in January, GMT: the same call at 00:00Z on the 1st is the day's start.
    expect(startOfDay(new Date('2026-01-01T12:00:00.000Z'), 'Europe/London').toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

describe('getOverview', () => {
  const now = new Date('2026-03-10T12:00:00.000Z');

  it('refuses a caller who is not an admin', async () => {
    stub([]);
    await expect(getOverview(db(), 'vendor', now)).rejects.toThrow(/admin/i);
    await expect(getOverview(db(), null, now)).rejects.toThrow(/admin/i);
    expect(calls).toHaveLength(0);
  });

  it('returns explicit zeros rather than omitting a quiet day', async () => {
    stub([]);
    const overview = await getOverview(db(), 'admin', now);

    // The whole point of A1: a quiet morning and a broken query must look
    // different, so every figure is present and every one of them is 0.
    expect(overview.kpis).toMatchObject({
      ordersToday: 0,
      gmvTodayPoisha: 0,
      deliveredToday: 0,
      onTimeToday: 0,
      pendingStores: 0,
      pendingKyc: 0,
      openDisputes: 0,
      ridersOnShift: 0,
      exceptions: 0,
    });
    // Every live status is a key, even with nothing in it.
    expect(Object.keys(overview.kpis.liveByStatus).sort()).toEqual([
      'confirmed',
      'on_the_way',
      'picked_up',
      'placed',
      'preparing',
      'ready',
      'rider_assigned',
    ]);
    expect(overview.exceptionQueue).toEqual([]);
  });

  it('measures the window in Dhaka, and says so', async () => {
    stub([]);
    const overview = await getOverview(db(), 'admin', now);

    expect(overview.windowStart).toBe('2026-03-09T18:00:00.000Z');
    expect(overview.timeZone).toBe('Asia/Dhaka');
    expect(overview.generatedAt).toBe('2026-03-10T12:00:00.000Z');

    // The query itself asks for that instant, not for UTC midnight.
    const ordersCall = calls.find((call) => call.url.includes('undal_orders') && call.url.includes('created_at'));
    expect(ordersCall?.url).toContain('created_at=gte.2026-03-09T18:00:00.000Z');
  });

  it('counts GMV without cancelled or refunded orders', async () => {
    stub([
      {
        match: /undal_orders.*created_at/,
        body: [
          { id: 'a', status: 'delivered', total_poisha: '12000', created_at: '', delivered_at: null, accept_by: null, prep_minutes: 20 },
          { id: 'b', status: 'delivered', total_poisha: 8000, created_at: '', delivered_at: null, accept_by: null, prep_minutes: 20 },
          // Cancelled COD was never money; counting it inflates the day.
          { id: 'c', status: 'cancelled', total_poisha: '99999', created_at: '', delivered_at: null, accept_by: null, prep_minutes: 20 },
          { id: 'd', status: 'refunded', total_poisha: '5000', created_at: '', delivered_at: null, accept_by: null, prep_minutes: 20 },
        ],
      },
    ]);
    const overview = await getOverview(db(), 'admin', now);

    // A string `12000` from PostgREST must add as a number, not concatenate.
    expect(overview.kpis.ordersToday).toBe(4);
    expect(overview.kpis.gmvTodayPoisha).toBe(20_000);
    expect(overview.kpis.deliveredToday).toBe(2);
  });

  it('counts on-time against the promise the customer saw', async () => {
    stub([
      {
        match: /undal_orders.*created_at/,
        body: [
          {
            id: 'on-time',
            status: 'delivered',
            total_poisha: 1000,
            created_at: '2026-03-10T06:00:00.000Z',
            // 60 minutes later, against a 20-minute kitchen + 45 minutes of slack.
            delivered_at: '2026-03-10T07:00:00.000Z',
            accept_by: null,
            prep_minutes: 20,
          },
          {
            id: 'late',
            status: 'delivered',
            total_poisha: 1000,
            created_at: '2026-03-10T06:00:00.000Z',
            // 66 minutes: one over the promise, and one is enough.
            delivered_at: '2026-03-10T07:06:00.000Z',
            accept_by: null,
            prep_minutes: 20,
          },
          {
            id: 'no-delivery-time',
            status: 'delivered',
            total_poisha: 1000,
            created_at: '2026-03-10T06:00:00.000Z',
            delivered_at: null,
            accept_by: null,
            prep_minutes: 20,
          },
        ],
      },
    ]);
    const overview = await getOverview(db(), 'admin', now);

    expect(overview.kpis.deliveredToday).toBe(3);
    // A delivered order with no delivery timestamp cannot be proven on time, so it
    // is not counted as such. Optimistic defaults are how a metric stops meaning
    // anything.
    expect(overview.kpis.onTimeToday).toBe(1);
  });

  it('passes the server clock to the exception queue instead of letting the database guess', async () => {
    stub([{ match: /admin_exception_queue/, body: [] }]);
    await getOverview(db(), 'admin', now);

    const rpc = calls.find((call) => call.url.includes('admin_exception_queue'));
    expect(rpc?.method).toBe('POST');
    expect(rpc?.body).toEqual({ p_now: '2026-03-10T12:00:00.000Z' });
  });
});

/* -------------------------------------------------------------------------- */
/* Tower                                                                      */
/* -------------------------------------------------------------------------- */

describe('getTower', () => {
  const now = new Date('2026-03-10T12:00:00.000Z');

  it('refuses a non-admin', async () => {
    stub([]);
    await expect(getTower(db(), 'customer', now)).rejects.toThrow(/admin/i);
  });

  it('puts the oldest still order first and floors minutes at zero', async () => {
    stub([
      {
        match: /undal_orders\?/,
        body: [
          {
            id: 'o1',
            order_number: 'UND-2026-000001',
            status: 'preparing',
            store_id: 's1',
            customer_uid: 'c1',
            rider_id: null,
            total_poisha: '25000',
            payment_method: 'cod',
            delivery_address: 'House 1, Road 1',
            prep_minutes: 20,
            accept_by: null,
            created_at: '2026-03-10T11:00:00.000Z',
            updated_at: '2026-03-10T11:40:00.000Z',
          },
          {
            id: 'o2',
            order_number: 'UND-2026-000002',
            status: 'placed',
            store_id: 's1',
            customer_uid: 'c2',
            rider_id: null,
            total_poisha: 19500,
            payment_method: 'cod',
            delivery_address: 'House 2, Road 2',
            prep_minutes: 20,
            // The deadline passed four minutes ago: this is the one to call.
            accept_by: '2026-03-10T11:56:00.000Z',
            created_at: '2026-03-10T11:54:00.000Z',
            updated_at: '2026-03-10T11:54:00.000Z',
          },
        ],
      },
      { match: /undal_stores/, body: [{ id: 's1', name: 'Sylhet Biryani House' }] },
    ]);

    const tower = await getTower(db(), 'admin', now);

    // The database does the ordering (`updated_at.asc`); the service must ask for it.
    const ordersCall = calls.find((call) => call.url.includes('undal_orders?'));
    expect(ordersCall?.url).toContain('order=updated_at.asc');

    expect(tower.orders.map((order) => order.id)).toEqual(['o1', 'o2']);
    expect(tower.orders[0]?.minutesStill).toBe(20);
    expect(tower.orders[1]?.minutesStill).toBe(6);
    expect(tower.orders[1]?.storeName).toBe('Sylhet Biryani House');

    // The accept clock is derived from the server's now, so a phone with the wrong
    // timezone cannot make an expired ticket look fresh.
    expect(tower.orders[1]?.overdueAccept).toBe(true);
    expect(tower.orders[1]?.secondsToAccept).toBe(0);
    // A `preparing` order has no accept clock at all.
    expect(tower.orders[0]?.secondsToAccept).toBeNull();
    expect(tower.orders[0]?.overdueAccept).toBe(false);

    expect(tower.counts).toMatchObject({ preparing: 1, placed: 1, ready: 0 });
  });

  it('never reports a live order as refundable', async () => {
    stub([
      {
        match: /undal_orders\?/,
        body: [
          {
            id: 'o1',
            order_number: 'UND-2026-000001',
            status: 'placed',
            store_id: 's1',
            customer_uid: 'c1',
            rider_id: null,
            total_poisha: 1000,
            payment_method: 'cod',
            delivery_address: 'x',
            prep_minutes: 20,
            accept_by: null,
            created_at: '2026-03-10T11:00:00.000Z',
            updated_at: '2026-03-10T11:00:00.000Z',
          },
        ],
      },
    ]);
    const tower = await getTower(db(), 'admin', now);
    expect(tower.orders[0]?.refundable).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Interventions                                                              */
/* -------------------------------------------------------------------------- */

describe('intervene', () => {
  const order = {
    id: 'o1',
    order_number: 'UND-2026-000001',
    status: 'preparing',
    store_id: 's1',
    customer_uid: 'c1',
    rider_id: null,
    total_poisha: 25000,
    payment_method: 'cod',
    delivery_address: 'x',
    prep_minutes: 20,
    accept_by: null,
    created_at: '2026-03-10T11:00:00.000Z',
    updated_at: '2026-03-10T11:40:00.000Z',
  };

  it('refuses a non-admin before it reads anything', async () => {
    stub([]);
    await expect(
      intervene(db(), {
        actorUid: 'u1',
        actorRole: 'vendor',
        orderId: 'o1',
        to: 'cancelled',
        reason: 'kitchen closed for the day',
      }),
    ).rejects.toThrow(/admin/i);
    expect(calls).toHaveLength(0);
  });

  it('refuses a reason that is too short to be useful six weeks later', async () => {
    stub([]);
    await expect(
      intervene(db(), {
        actorUid: 'u1',
        actorRole: 'admin',
        orderId: 'o1',
        to: 'cancelled',
        reason: 'x',
      }),
    ).rejects.toThrow(/reason/i);
    expect(calls).toHaveLength(0);
  });

  it('advances one legal step and calls the database function', async () => {
    stub([
      { match: /undal_orders\?/, body: [order] },
      { match: /admin_intervene_order/, body: 'ready' },
    ]);
    const result = await intervene(db(), {
      actorUid: 'admin-1',
      actorRole: 'admin',
      orderId: 'o1',
      to: 'advance',
      reason: 'kitchen finished, marking ready',
    });

    expect(result).toEqual({
      orderId: 'o1',
      status: 'ready',
      action: 'order.advanced_by_admin',
    });
    const rpc = calls.find((call) => call.url.includes('admin_intervene_order'));
    expect(rpc?.body).toEqual({
      p_order_id: 'o1',
      p_to: 'ready',
      p_reason: 'kitchen finished, marking ready',
    });
  });

  it('refuses to advance an order that cannot move on, rather than guessing a target', async () => {
    stub([{ match: /undal_orders\?/, body: [{ ...order, status: 'on_the_way' }] }]);
    await expect(
      intervene(db(), {
        actorUid: 'admin-1',
        actorRole: 'admin',
        orderId: 'o1',
        to: 'advance',
        reason: 'push it along please',
      }),
    ).rejects.toThrow(/cannot be advanced/i);
    // Nothing was written: a refusal must not be a half-intervention.
    expect(calls.some((call) => call.url.includes('admin_intervene_order'))).toBe(false);
  });

  it('refuses when the order moved since the tower drew the row', async () => {
    stub([{ match: /undal_orders\?/, body: [{ ...order, status: 'ready' }] }]);
    await expect(
      intervene(db(), {
        actorUid: 'admin-1',
        actorRole: 'admin',
        orderId: 'o1',
        to: 'advance',
        reason: 'marking it ready',
        expect: 'preparing',
      }),
    ).rejects.toThrow(/already moved to ready/i);
  });

  it('cancels with the operator reason and the admin action name', async () => {
    stub([
      { match: /undal_orders\?/, body: [order] },
      { match: /admin_intervene_order/, body: 'cancelled' },
    ]);
    const result = await intervene(db(), {
      actorUid: 'admin-1',
      actorRole: 'admin',
      orderId: 'o1',
      to: 'cancelled',
      reason: 'vendor phone unreachable for 40 minutes',
    });
    expect(result.action).toBe('order.cancelled_by_admin');
    expect(result.status).toBe('cancelled');
  });
});

/* -------------------------------------------------------------------------- */
/* Refunds                                                                    */
/* -------------------------------------------------------------------------- */

describe('refund', () => {
  it('refuses a non-admin', async () => {
    stub([]);
    await expect(
      refund(db(), {
        actorUid: 'u1',
        actorRole: 'customer',
        orderId: 'o1',
        amountPoisha: 1000,
        reason: 'the food was cold',
      }),
    ).rejects.toThrow(/admin/i);
  });

  it('refuses a fractional amount of poisha', async () => {
    stub([]);
    // Poisha is the smallest unit; a refund of 10.5 poisha is a rounding bug with a
    // receipt, and it must not reach the ledger.
    await expect(
      refund(db(), {
        actorUid: 'a',
        actorRole: 'admin',
        orderId: 'o1',
        amountPoisha: 10.5,
        reason: 'the food was cold',
      }),
    ).rejects.toThrow(/positive/i);
  });

  it('passes the dispute id back to the caller', async () => {
    stub([
      { match: /refund_order/, body: 'd0a00000-0000-4000-8000-000000000001' },
    ]);
    const result = await refund(db(), {
      actorUid: 'a',
      actorRole: 'admin',
      orderId: 'o1',
      amountPoisha: 12000,
      reason: 'cold food, photo attached',
    });
    expect(result.disputeId).toBe('d0a00000-0000-4000-8000-000000000001');
    expect(result.status).toBe('refunded');
  });
});

/* -------------------------------------------------------------------------- */
/* Audit search                                                               */
/* -------------------------------------------------------------------------- */

describe('listAudit', () => {
  const row = (id: number, action: string, entityId: string, createdAt: string) => ({
    id,
    actor_uid: 'admin-1',
    action,
    entity: 'undal_orders',
    entity_id: entityId,
    before: null,
    after: null,
    created_at: createdAt,
  });

  it('refuses a non-admin', async () => {
    stub([]);
    await expect(listAudit(db(), 'vendor', {})).rejects.toThrow(/admin/i);
  });

  it('asks for one row more than the page, to know whether another exists', async () => {
    stub([
      {
        match: /undal_audit_log/,
        body: [row(3, 'order.refunded', 'o3', '2026-03-10T12:00:03Z'), row(2, 'x', 'o2', '2026-03-10T12:00:02Z'), row(1, 'x', 'o1', '2026-03-10T12:00:01Z')],
      },
    ]);
    const page = await listAudit(db(), 'admin', { limit: 2 });

    const call = calls.find((entry) => entry.url.includes('undal_audit_log'));
    expect(call?.url).toContain('limit=3'); // 2 + 1
    expect(call?.url).toContain('order=created_at.desc,id.desc');
    expect(page.entries).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    // The cursor is the last row *returned*, not the extra one.
    expect(page.nextBefore).toBe('2026-03-10T12:00:02Z');
  });

  it('reports no next page when the extra row is absent', async () => {
    stub([{ match: /undal_audit_log/, body: [row(1, 'x', 'o1', '2026-03-10T12:00:01Z')] }]);
    const page = await listAudit(db(), 'admin', { limit: 5 });
    expect(page.hasMore).toBe(false);
    expect(page.nextBefore).toBeNull();
  });

  it('passes the keyset cursor through as `created_at=lt.`', async () => {
    stub([]);
    await listAudit(db(), 'admin', { before: '2026-03-10T12:00:00Z', actor: 'admin-9' });
    const call = calls.find((entry) => entry.url.includes('undal_audit_log'));
    expect(call?.url).toContain('created_at=lt.2026-03-10T12:00:00Z');
    expect(call?.url).toContain('actor_uid=eq.admin-9');
  });

  it('filters free text across the action, the entity and the id', async () => {
    stub([
      {
        match: /undal_audit_log/,
        body: [
          row(4, 'order.refunded', 'o4', '2026-03-10T12:00:04Z'),
          row(3, 'store.approved', 'o3', '2026-03-10T12:00:03Z'),
          row(2, 'order.admin_intervened', 'ORD-9', '2026-03-10T12:00:02Z'),
        ],
      },
    ]);
    const page = await listAudit(db(), 'admin', { q: 'REFUND' });
    // Case-insensitive, and matched against the action.
    expect(page.entries.map((entry) => entry.id)).toEqual([4]);
  });

  it('clamps an absurd limit instead of letting it through', async () => {
    stub([]);
    await listAudit(db(), 'admin', { limit: 100_000 });
    const call = calls.find((entry) => entry.url.includes('undal_audit_log'));
    expect(call?.url).toContain('limit=201'); // 200 + 1
  });
});
