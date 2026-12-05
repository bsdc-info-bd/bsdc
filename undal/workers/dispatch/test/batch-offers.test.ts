/**
 * Batch offers — Response 36.
 *
 * `prove-batch-offers.sql` pins the database's half: the capacity refusal, the one-live-offer
 * index, the all-or-nothing accept. What is tested here is the caller, and the caller is
 * where a batch becomes a promise:
 *
 *   * the payout a rider accepts must be **the number the receipt shows**, frozen at offer
 *     time rather than recomputed after a surge band moved;
 *   * a rider with no room must be **excluded, not ranked last**, because offering a batch
 *     they cannot take costs two customers a minute;
 *   * an empty accept must **never** be reported as success — that is the failure that
 *     leaves a rider believing they hold two bags they do not have;
 *   * a batch must arrive from **one store**, and the refusal must say so.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { RiderCandidate } from '@undal/shared-math';
import {
  acceptBatch,
  currentBatchOffer,
  offerBatch,
  rejectBatch,
  riderShareOf,
} from '../src/services/batch-offers.js';

/* ------------------------------------------------------------------------- */
/* Harness                                                                    */
/* ------------------------------------------------------------------------- */

interface Call {
  url: string;
  body: unknown;
}

function stub(options: { tables?: Record<string, unknown[]>; rpc?: Record<string, unknown> }) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes('/rpc/')) {
      const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
    }
    const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
    return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
  });
  return calls;
}

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const now = Date.parse('2026-12-04T12:00:00.000Z');
const BATCH = '9d000000-0000-4000-8000-000000000001';
const O1 = '9a000000-0000-4000-8000-000000000001';
const O2 = '9a000000-0000-4000-8000-000000000002';
const STORE = '9b000000-0000-4000-8000-000000000001';

const orderRow = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  store_id: STORE,
  rider_id: null,
  status: 'ready',
  rider_bonus_poisha: 0,
  delivery_fee_poisha: 6000,
  ...overrides,
});

const candidate = (overrides: Partial<RiderCandidate> = {}): RiderCandidate => ({
  riderUid: 'r1',
  vehicle: 'motorbike',
  distanceToStoreKm: 1.2,
  activeOrders: 0,
  completedOrders: 50,
  rating: 4.6,
  ratingCount: 20,
  minutesSinceLastDelivery: 8,
  recentlyRejected: false,
  ...overrides,
});

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */
/* Money                                                                      */
/* ------------------------------------------------------------------------- */

describe('what a batch pays', () => {
  it('is the delivery fee plus the bonus, and nothing else', () => {
    expect(riderShareOf(orderRow(O1) as never)).toBe(6000);
    expect(riderShareOf(orderRow(O1, { rider_bonus_poisha: 1500 }) as never)).toBe(7500);
  });

  it('survives the string numerics PostgREST returns, rather than becoming NaN', () => {
    // A NaN payout posted to `offer_batch` would be refused by the money check, and the
    // rider would see "the batch offer could not be recorded" for a database that is fine.
    expect(riderShareOf(orderRow(O1, { delivery_fee_poisha: '6000', rider_bonus_poisha: '500' }) as never)).toBe(6500);
  });

  it('treats a missing or null column as zero rather than throwing', () => {
    expect(
      riderShareOf({ ...orderRow(O1), delivery_fee_poisha: null, rider_bonus_poisha: null } as never),
    ).toBe(0);
  });
});

/* ------------------------------------------------------------------------- */
/* Offering                                                                   */
/* ------------------------------------------------------------------------- */

describe('offering a batch', () => {
  it('sums the orders into one payout and freezes it on the offer', async () => {
    const calls = stub({
      tables: { undal_orders: [orderRow(O1, { delivery_fee_poisha: 6000 }), orderRow(O2, { delivery_fee_poisha: 4500 })] },
      rpc: { offer_batch: BATCH },
    });

    const offer = await offerBatch(db(), {
      orderIds: [O1, O2],
      vehicle: 'motorbike',
      totalKm: 6.4,
      savedKm: 2.1,
      candidates: [candidate()],
      now,
    });

    expect(offer.payoutPoisha).toBe(10500);
    expect(offer.orderIds).toEqual([O1, O2]);
    expect(offer.expiresAt).toBe('2026-12-04T12:01:00.000Z');
    const rpc = calls.find((call) => call.url.includes('offer_batch'))!;
    expect(rpc.body).toMatchObject({ p_payout_poisha: 10500, p_ttl_seconds: 60, p_vehicle: 'motorbike' });
  });

  it('refuses a plan wider than the vehicle', async () => {
    stub({ tables: { undal_orders: [] } });
    await expect(
      offerBatch(db(), {
        orderIds: [O1, O2, '9a000000-0000-4000-8000-000000000003'],
        vehicle: 'bicycle',
        totalKm: 5,
        savedKm: 1,
        candidates: [candidate({ vehicle: 'bicycle' })],
        now,
      }),
    ).rejects.toThrow(/carries 2 orders at most/);
  });

  it('excludes a rider who has no room, instead of ranking them last', async () => {
    // `r-busy` would outrank `r-free` on completion count; the point is that room is a
    // filter and not a penalty, so the two-order batch goes to the empty bike.
    const calls = stub({
      tables: { undal_orders: [orderRow(O1), orderRow(O2)] },
      rpc: { offer_batch: BATCH },
    });
    const offer = await offerBatch(db(), {
      orderIds: [O1, O2],
      vehicle: 'motorbike',
      totalKm: 6,
      savedKm: 2,
      candidates: [
        candidate({ riderUid: 'r-busy', activeOrders: 2, completedOrders: 900 }),
        candidate({ riderUid: 'r-free', activeOrders: 0, completedOrders: 40 }),
      ],
      now,
    });
    expect(offer.riderUid).toBe('r-free');
    expect(calls.find((call) => call.url.includes('offer_batch'))!.body).toMatchObject({
      p_rider_uid: 'r-free',
    });
  });

  it('says how many riders were too full when nobody has room', async () => {
    stub({ tables: { undal_orders: [orderRow(O1), orderRow(O2)] } });
    await expect(
      offerBatch(db(), {
        orderIds: [O1, O2],
        vehicle: 'motorbike',
        totalKm: 6,
        savedKm: 2,
        candidates: [candidate({ activeOrders: 3 }), candidate({ riderUid: 'r2', activeOrders: 2 })],
        now,
      }),
    ).rejects.toThrow(/no motorbike has room for 2 orders \(2 too full\)/);
  });

  it('skips a rider who already let an offer for these orders expire', async () => {
    stub({ tables: { undal_orders: [orderRow(O1), orderRow(O2)] }, rpc: { offer_batch: BATCH } });
    const offer = await offerBatch(db(), {
      orderIds: [O1, O2],
      vehicle: 'motorbike',
      totalKm: 6,
      savedKm: 2,
      candidates: [candidate({ riderUid: 'r-slow', completedOrders: 900 }), candidate({ riderUid: 'r-next' })],
      alreadyOffered: ['r-slow'],
      now,
    });
    expect(offer.riderUid).toBe('r-next');
  });

  it('refuses an order that is no longer ready', async () => {
    stub({ tables: { undal_orders: [orderRow(O1), orderRow(O2, { status: 'preparing' })] } });
    await expect(
      offerBatch(db(), {
        orderIds: [O1, O2],
        vehicle: 'motorbike',
        totalKm: 6,
        savedKm: 2,
        candidates: [candidate()],
        now,
      }),
    ).rejects.toThrow(/must be ready before it is batched/);
  });

  it('refuses a plan that shrank on the board between reading and offering', async () => {
    stub({ tables: { undal_orders: [orderRow(O1)] } });
    await expect(
      offerBatch(db(), {
        orderIds: [O1, O2],
        vehicle: 'motorbike',
        totalKm: 6,
        savedKm: 2,
        candidates: [candidate()],
        now,
      }),
    ).rejects.toThrow(/no longer on the board/);
  });
});

/* ------------------------------------------------------------------------- */
/* Answering                                                                  */
/* ------------------------------------------------------------------------- */

describe('answering a batch', () => {
  it('accepts the whole batch and reports every order', async () => {
    stub({ rpc: { accept_batch: [{ order_id: O1 }, { order_id: O2 }] } });
    const result = await acceptBatch(db(), BATCH, 'r1', now);
    expect(result.orderIds).toEqual([O1, O2]);
  });

  it('never reports success when the database assigned nothing', async () => {
    stub({ rpc: { accept_batch: [] } });
    await expect(acceptBatch(db(), BATCH, 'r1', now)).rejects.toThrow(/was not assigned/);
  });

  it('passes the rider and the time to the function, so expiry is judged server-side', async () => {
    const calls = stub({ rpc: { accept_batch: [{ order_id: O1 }] } });
    await acceptBatch(db(), BATCH, 'r7', now);
    expect(calls.find((call) => call.url.includes('accept_batch'))!.body).toMatchObject({
      p_batch_id: BATCH,
      p_rider_uid: 'r7',
      p_now: '2026-12-04T12:00:00.000Z',
    });
  });

  it('records the reason a rider declined', async () => {
    const calls = stub({ rpc: { reject_batch: null } });
    expect(await rejectBatch(db(), BATCH, 'r1', 'too far', now)).toEqual({ ok: true });
    expect(calls.find((call) => call.url.includes('reject_batch'))!.body).toMatchObject({
      p_reason: 'too far',
    });
  });
});

/* ------------------------------------------------------------------------- */
/* Reading back                                                               */
/* ------------------------------------------------------------------------- */

describe('the live batch', () => {
  it('returns null rather than an empty batch when the rider has none', async () => {
    stub({ tables: { undal_batch_offers: [] } });
    expect(await currentBatchOffer(db(), 'r1')).toBeNull();
  });

  it('reads the stops in plan order and coerces the numerics', async () => {
    stub({
      tables: {
        undal_batch_offers: [
          {
            id: BATCH,
            rider_uid: 'r1',
            vehicle: 'bicycle',
            total_km: '5.500',
            saved_km: '1.200',
            payout_poisha: '8000',
            expires_at: '2026-12-04T12:01:00.000Z',
          },
        ],
        undal_batch_offer_items: [{ order_id: O2, position: 1 }, { order_id: O1, position: 2 }],
      },
    });
    const offer = (await currentBatchOffer(db(), 'r1'))!;
    expect(offer).toMatchObject({
      batchId: BATCH,
      vehicle: 'bicycle',
      totalKm: 5.5,
      savedKm: 1.2,
      payoutPoisha: 8000,
    });
    expect(offer.orderIds).toEqual([O2, O1]);
  });
});
