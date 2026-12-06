/**
 * Vendor order operations.
 *
 * The board is the part of Undal a kitchen touches fifty times a day, so the
 * tests are about the four things that go wrong in the field:
 *
 *   1. the accept clock keeps running when the screen is open (it is computed
 *      from the server's deadline, not counted down locally);
 *   2. an expired window is visibly expired before the watchdog runs;
 *   3. the prep default is the brief's formula and the `+`/`−` cannot leave 5–200;
 *   4. a kitchen cannot quietly move a promise it already made.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  adjustPrepMinutes,
  defaultPrepMinutes,
  PREP_MAX_MINUTES,
  PREP_MIN_MINUTES,
} from '@undal/shared-math';
import {
  decorate,
  getPrepStats,
  listVendorOrders,
  shortenPrep,
  stepPrep,
  suggestPrepMinutes,
  vendorTransition,
  type VendorOrderRow,
} from '../src/services/vendor-orders.js';

const UID = 'vendor-1';
const STORE = '00000000-0000-4000-8000-0000000000aa';
const OTHER_STORE = '00000000-0000-4000-8000-0000000000bb';
const ORDER = '00000000-0000-4000-8000-0000000000o1'.replace('o', 'e');

interface Stub {
  match: RegExp;
  body: unknown;
  status?: number;
}

const DB = 'https://supabase.test';
const KEY = 'service-key';

/**
 * A scripted PostgREST.
 *
 * `fetch` is replaced globally rather than injected, because that is how the
 * client is built in production: it reaches for the platform's `fetch`. A test
 * that injected one would not be exercising the same code path.
 */
function client(stubs: Stub[]): { db: SupabaseClient; calls: string[] } {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      // The body is part of the call: the promise is sent in it, and a test that
      // only recorded the URL would pass whether or not the minutes travelled.
      calls.push(
        `${init?.method ?? 'GET'} ${decodeURIComponent(url)} ${typeof init?.body === 'string' ? init.body : ''}`,
      );
      const stub = stubs.find((candidate) => candidate.match.test(url));
      if (!stub) {
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify(stub.body), {
        status: stub.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );

  const db = new SupabaseClient({ url: DB, serviceKey: KEY }, { mode: 'service', schema: 'undal' });
  return { db, calls };
}

function row(overrides: Partial<VendorOrderRow> = {}): VendorOrderRow {
  return {
    id: ORDER,
    customer_uid: 'customer-1',
    store_id: STORE,
    status: 'placed',
    subtotal_poisha: 22000,
    total_poisha: 26200,
    order_number: 'UND-2026-000021',
    delivery_fee_poisha: 4200,
    payment_method: 'cod',
    delivery_address: 'Zindabazar, Sylhet',
    prep_minutes: null,
    accept_by: null,
    created_at: '2026-12-04T10:00:00.000Z',
    updated_at: '2026-12-04T10:00:00.000Z',
    ...overrides,
  };
}

const ownedStore: Stub = { match: /undal_stores/, body: [{ id: STORE }] };
const noStore: Stub = { match: /undal_stores/, body: [] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the accept clock', () => {
  const deadline = '2026-12-04T10:02:00.000Z';

  it('counts down from the server deadline, not from the page load', () => {
    const atStart = decorate(row({ accept_by: deadline }), Date.parse('2026-12-04T10:00:00.000Z'));
    expect(atStart.secondsToAccept).toBe(120);

    // Ten seconds later, with no new data, the same row yields a smaller number:
    // the countdown is a function of the clock, so a phone that sleeps and wakes
    // shows the truth rather than where it left off.
    const later = decorate(row({ accept_by: deadline }), Date.parse('2026-12-04T10:00:10.000Z'));
    expect(later.secondsToAccept).toBe(110);
  });

  it('floors at zero instead of going negative', () => {
    const late = decorate(row({ accept_by: deadline }), Date.parse('2026-12-04T10:05:00.000Z'));
    expect(late.secondsToAccept).toBe(0);
    expect(late.acceptExpired).toBe(true);
  });

  it('is not expired one second before the deadline', () => {
    const almost = decorate(row({ accept_by: deadline }), Date.parse('2026-12-04T10:01:59.000Z'));
    expect(almost.secondsToAccept).toBe(1);
    expect(almost.acceptExpired).toBe(false);
  });

  it('stops counting once the order is confirmed', () => {
    const accepted = decorate(
      row({ status: 'confirmed', accept_by: deadline, prep_minutes: 25 }),
      Date.parse('2026-12-04T10:03:00.000Z'),
    );
    // A confirmed order is not waiting on anyone's clock; the number would be a
    // lie and, worse, a 0 that reads as "expired" on a healthy order.
    expect(accepted.secondsToAccept).toBeNull();
    expect(accepted.acceptExpired).toBe(false);
  });

  it('survives a row with no deadline at all', () => {
    const legacy = decorate(row({ accept_by: null }), Date.now());
    expect(legacy.secondsToAccept).toBeNull();
    expect(legacy.acceptExpired).toBe(false);
  });

  it('says what the kitchen does next, and says nothing when it is not their turn', () => {
    expect(decorate(row({ status: 'placed' }), 0).nextAction).toBe('accept');
    expect(decorate(row({ status: 'confirmed' }), 0).nextAction).toBe('start');
    expect(decorate(row({ status: 'preparing' }), 0).nextAction).toBe('ready');
    // `ready` is waiting on a rider; `picked_up` is not the kitchen's problem.
    expect(decorate(row({ status: 'ready' }), 0).nextAction).toBeNull();
    expect(decorate(row({ status: 'picked_up' }), 0).nextAction).toBeNull();
    expect(decorate(row({ status: 'delivered' }), 0).nextAction).toBeNull();
  });
});

describe('the board', () => {
  it('asks for open orders only by default', async () => {
    const { db, calls } = client([ownedStore, { match: /undal_orders/, body: [] }]);
    await listVendorOrders(db, UID, STORE);

    const query = calls.find((call) => call.includes('undal_orders')) ?? '';
    expect(query).toContain('status=in.(placed,confirmed,preparing,ready');
    expect(query).not.toContain('delivered');
    expect(query).not.toContain('cancelled');
  });

  it('includes the closed ones when asked', async () => {
    const { db, calls } = client([ownedStore, { match: /undal_orders/, body: [] }]);
    await listVendorOrders(db, UID, STORE, { includeClosed: true });

    const query = calls.find((call) => call.includes('undal_orders')) ?? '';
    expect(query).toContain('delivered');
    expect(query).toContain('cancelled');
  });

  it('orders by age, so the longest wait is at the top', async () => {
    const { db, calls } = client([ownedStore, { match: /undal_orders/, body: [] }]);
    await listVendorOrders(db, UID, STORE);
    expect(calls.find((call) => call.includes('undal_orders'))).toContain('order=created_at.asc');
  });

  it('refuses a store that belongs to someone else', async () => {
    const { db } = client([noStore, { match: /undal_orders/, body: [row()] }]);
    await expect(listVendorOrders(db, UID, OTHER_STORE)).rejects.toThrow(/another account/i);
  });

  it('refuses a board with no store named', async () => {
    const { db } = client([{ match: /undal_stores/, body: [{ id: STORE }] }]);
    await expect(listVendorOrders(db, UID, '')).rejects.toThrow(/store/i);
  });

  it('caps the page at 100 rows even when asked for more', async () => {
    const { db, calls } = client([ownedStore, { match: /undal_orders/, body: [] }]);
    await listVendorOrders(db, UID, STORE, { limit: 5000 });
    expect(calls.find((call) => call.includes('undal_orders'))).toContain('limit=100');
  });
});

describe('the prep-time default', () => {
  it('is the store average for a normal basket in clear weather', () => {
    expect(
      defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 3, weather: 'clear' }),
    ).toBe(20);
  });

  it('inflates by 10% per item past three', () => {
    // 20 × 1.2 = 24
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 5, weather: 'clear' })).toBe(24);
  });

  it('inflates for rain and storm', () => {
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 2, weather: 'rain' })).toBe(23);
    expect(defaultPrepMinutes({ storeBaseMinutes: 20, itemCount: 2, weather: 'storm' })).toBe(26);
  });

  it('never leaves 5..200, however large the basket', () => {
    const huge = defaultPrepMinutes({ storeBaseMinutes: 200, itemCount: 60, weather: 'storm' });
    expect(huge).toBe(PREP_MAX_MINUTES);
    expect(defaultPrepMinutes({ storeBaseMinutes: 5, itemCount: 1, weather: 'clear' })).toBeGreaterThanOrEqual(
      PREP_MIN_MINUTES,
    );
  });

  it('reads the store it was asked about', async () => {
    const { db, calls } = client([
      { match: /undal_stores/, body: [{ prep_base_min: 40 }] },
    ]);
    const suggested = await suggestPrepMinutes(db, STORE, 3);
    expect(suggested).toBe(40);
    expect(calls.some((call) => call.includes(`id=eq.${STORE}`))).toBe(true);
  });

  it('steps by one minute and stops at the ceiling', () => {
    expect(stepPrep(25, 1)).toBe(26);
    expect(stepPrep(25, -1)).toBe(24);
    expect(stepPrep(200, 1)).toBe(200);
    expect(stepPrep(5, -1)).toBe(5);
  });

  it('refuses a fractional step rather than rounding someone’s promise', () => {
    expect(() => adjustPrepMinutes(20, 0.5)).toThrow(/whole minutes/i);
  });
});

describe('the kitchen’s three moves', () => {
  it('accepts without a prep time — accepting is "yes", not "yes, 25 minutes"', async () => {
    const { db, calls } = client([
      ownedStore,
      { match: /undal_orders\?/, body: [row()] },
      { match: /rpc\/vendor_transition_order/, body: row({ status: 'confirmed' }) },
    ]);

    const result = await vendorTransition(db, UID, { orderId: ORDER, to: 'confirmed' });
    expect(result.status).toBe('confirmed');

    const rpc = calls.find((call) => call.includes('vendor_transition_order')) ?? '';
    expect(rpc).toContain('"p_to":"confirmed"');
  });

  it('requires a prep time to start cooking', async () => {
    const { db } = client([ownedStore, { match: /undal_orders\?/, body: [row({ status: 'confirmed' })] }]);

    await expect(
      vendorTransition(db, UID, { orderId: ORDER, to: 'preparing' }),
    ).rejects.toThrow(/how long it will take/i);
  });

  it('sends the promise with the move that makes it', async () => {
    const { db, calls } = client([
      ownedStore,
      { match: /undal_orders\?/, body: [row({ status: 'confirmed' })] },
      { match: /rpc\/vendor_transition_order/, body: row({ status: 'preparing', prep_minutes: 25 }) },
    ]);

    const result = await vendorTransition(db, UID, {
      orderId: ORDER,
      to: 'preparing',
      prepMinutes: 25,
    });
    expect(result.prep_minutes).toBe(25);

    const rpc = calls.find((call) => call.includes('vendor_transition_order')) ?? '';
    expect(rpc).toContain('"p_prep_minutes":25');
  });

  it('refuses a prep time on any move that is not "start cooking"', async () => {
    const { db } = client([
      ownedStore,
      { match: /undal_orders\?/, body: [row({ status: 'preparing', prep_minutes: 25 })] },
    ]);

    await expect(
      vendorTransition(db, UID, { orderId: ORDER, to: 'ready', prepMinutes: 30 }),
    ).rejects.toThrow(/not before/i);
  });

  it('refuses to accept an order whose window has closed', async () => {
    const { db } = client([
      ownedStore,
      {
        match: /undal_orders\?/,
        body: [row({ accept_by: new Date(Date.now() - 60_000).toISOString() })],
      },
    ]);

    await expect(vendorTransition(db, UID, { orderId: ORDER, to: 'confirmed' })).rejects.toThrow(
      /window/i,
    );
  });

  it('accepts one that is still inside it', async () => {
    const { db } = client([
      ownedStore,
      {
        match: /undal_orders\?/,
        body: [row({ accept_by: new Date(Date.now() + 30_000).toISOString() })],
      },
      { match: /rpc\/vendor_transition_order/, body: row({ status: 'confirmed' }) },
    ]);

    await expect(
      vendorTransition(db, UID, { orderId: ORDER, to: 'confirmed' }),
    ).resolves.toMatchObject({ status: 'confirmed' });
  });
});

describe('a promise already made', () => {
  const cooking = row({ status: 'preparing', prep_minutes: 25 });

  it('may be shortened, and the reason is recorded', async () => {
    // One client, two reads: the first returns the order as it stands (25), the
    // second as it stands after the correction (20). A single stub would hide the
    // fact that the function re-reads.
    let read = 0;
    const { db, calls } = client([
      ownedStore,
      {
        match: /undal_orders\?/,
        get body() {
          read += 1;
          return read === 1
            ? [cooking]
            : [row({ status: 'preparing', prep_minutes: 20 })];
        },
      },
      { match: /rpc\/record_prep_change/, body: 20 },
    ]);

    const result = await shortenPrep(db, UID, ORDER, 20, 'second wok on');
    expect(result.prep_minutes).toBe(20);
    expect(read).toBe(2);

    const rpc = calls.find((call) => call.includes('record_prep_change')) ?? '';
    expect(rpc).toContain('"p_minutes":20');
    expect(rpc).toContain('second wok on');
  });

  it('may not be extended — the kitchen is told to ring the customer', async () => {
    const { db } = client([ownedStore, { match: /undal_orders\?/, body: [cooking] }]);

    await expect(shortenPrep(db, UID, ORDER, 40, 'busy')).rejects.toThrow(
      /call the customer/i,
    );
  });

  it('may not be changed twice to the same number', async () => {
    const { db } = client([ownedStore, { match: /undal_orders\?/, body: [cooking] }]);
    await expect(shortenPrep(db, UID, ORDER, 25, 'same')).rejects.toThrow(/call the customer/i);
  });

  it('may not be touched before the kitchen starts cooking', async () => {
    const { db } = client([
      ownedStore,
      { match: /undal_orders\?/, body: [row({ status: 'confirmed', prep_minutes: 25 })] },
    ]);
    await expect(shortenPrep(db, UID, ORDER, 20, 'nope')).rejects.toThrow(/cooking/i);
  });

  it('is closed once the food is ready', async () => {
    const { db } = client([
      ownedStore,
      { match: /undal_orders\?/, body: [row({ status: 'ready', prep_minutes: 25 })] },
    ]);
    await expect(shortenPrep(db, UID, ORDER, 10, 'late')).rejects.toThrow(/cooking/i);
  });
});

describe('prep reliability', () => {
  it('reads the ratio the database computed, without recomputing it', async () => {
    const { db } = client([
      ownedStore,
      {
        match: /rpc\/vendor_prep_stats/,
        // PostgREST hands `bigint` and `numeric` back as strings, which is the
        // case this normalisation exists for.
        body: [{ total_preps: '120', on_time_preps: '111', on_time_ratio: '0.9250', avg_prep_minutes: '18.4' }],
      },
    ]);

    const stats = await getPrepStats(db, UID, STORE);
    expect(stats).toEqual({
      totalPreps: 120,
      onTimePreps: 111,
      onTimeRatio: 0.925,
      avgPrepMinutes: 18.4,
    });
  });

  it('reports a thin record as null rather than zero', async () => {
    const { db } = client([
      ownedStore,
      { match: /rpc\/vendor_prep_stats/, body: [{ total_preps: '3', on_time_preps: '3', on_time_ratio: null, avg_prep_minutes: '12.0' }] },
    ]);

    const stats = await getPrepStats(db, UID, STORE);
    // A new kitchen is neutral to the ranker, not bad. Zero would bury it.
    expect(stats.onTimeRatio).toBeNull();
    expect(stats.totalPreps).toBe(3);
  });

  it('answers with zeroes, not NaN, when the function returns nothing', async () => {
    const { db } = client([ownedStore, { match: /rpc\/vendor_prep_stats/, body: [] }]);
    const stats = await getPrepStats(db, UID, STORE);
    expect(stats.totalPreps).toBe(0);
    expect(stats.avgPrepMinutes).toBeNull();
  });

  it('will not show one store’s record to another store’s owner', async () => {
    const { db } = client([noStore, { match: /rpc\/vendor_prep_stats/, body: [] }]);
    await expect(getPrepStats(db, UID, OTHER_STORE)).rejects.toThrow(/another account/i);
  });
});
