/**
 * The admin ops desk — pricing, moderation, disputes and cash.
 *
 * Every test here is about a value that parses and is still wrong:
 *
 *   * **`numeric` arrives as a string.** PostgREST returns every `numeric` as a
 *     string, so `"2000"` in an uncoerced `+` is `"20001"`. One missed `Number()`
 *     in a pricing preview is a delivery fee of twenty thousand taka, and it reads
 *     perfectly in review.
 *   * **A unit belongs to the key, not the request.** `fare.base_bdt` is quoted in
 *     BDT and every other amount in poisha. Sending `{ poisha: 25 }` for the base
 *     fare is a fare twenty-five times too small, and the database cannot tell —
 *     both are integers of money in a JSON object. The service refuses the
 *     mismatch, and that refusal is the point of this file.
 *   * **A bulk action's failure count is a promise.** Reporting "40 approved" when
 *     three were refused is a lie an operator relies on.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  bulkDecideKyc,
  decideKycSubmission,
  kycQueue,
  menuFlags,
  pricingPreview,
  pricingSettings,
  savePricingSetting,
  unlistMenuItem,
} from '../src/services/admin-ops-desk.js';
import {
  advanceDispute,
  decideRemittance,
  listDisputes,
  pendingRemittances,
  riderCash,
  savePromo,
} from '../src/services/admin-cash.js';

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
      return new Response(JSON.stringify(route.body), {
        status: route.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

/* -------------------------------------------------------------------------- */
/* Pricing                                                                    */
/* -------------------------------------------------------------------------- */

const pricingRow = (overrides: Record<string, unknown> = {}) => ({
  key: 'fare.base_bdt',
  label: 'Base fare (BDT)',
  kind: 'bdt',
  value: { bdt: 20 },
  effect: { bdt: 20 },
  source: 'default',
  updated_at: null,
  updated_by: null,
  ...overrides,
});

describe('reading the pricing table', () => {
  it('asks the database rather than holding a second copy of the defaults', async () => {
    stub([{ match: /pricing_view/, body: [pricingRow()] }]);
    const settings = await pricingSettings(db());

    // The whole point of `0172` §1: the default lives in one place. A Worker that
    // hard-coded 20 would be the fourth copy of it.
    expect(calls.some((call) => call.url.includes('pricing_view'))).toBe(true);
    expect(settings[0]?.source).toBe('default');
    expect(settings[0]?.value).toEqual({ bdt: 20 });
  });

  it('keeps "paused" distinct from "default"', async () => {
    // Both mean the engine is using the compiled default, and an operator who
    // cannot tell them apart will file a bug the day they pause a surge cap.
    stub([
      {
        match: /pricing_view/,
        body: [
          pricingRow({ key: 'fare.surge_cap', kind: 'value', value: { value: 3 }, source: 'paused' }),
          pricingRow({ key: 'money.tax_rate', kind: 'value', value: { value: 0.05 }, source: 'default' }),
        ],
      },
    ]);
    const settings = await pricingSettings(db());
    expect(settings.map((row) => row.source)).toEqual(['paused', 'default']);
  });

  it('treats an unknown source as the default rather than trusting it', async () => {
    stub([{ match: /pricing_view/, body: [pricingRow({ source: 'live-ish' })] }]);
    const settings = await pricingSettings(db());
    expect(settings[0]?.source).toBe('default');
  });
});

describe('saving a pricing rule', () => {
  const saveOk = {
    match: /save_pricing_rule/,
    body: { key: 'fare.base_bdt', before: {}, after: { bdt: 35 }, active: true },
  };

  it('refuses a poisha value for a rule quoted in taka', async () => {
    // This is the test the file exists for. `{"poisha": 2500}` for the base fare is
    // a 25 BDT fare written as 2500 BDT — a hundred times too high — and it stores
    // happily because nothing in the column knows what unit the key means.
    stub([{ match: /pricing_view/, body: [pricingRow()] }, saveOk]);
    await expect(
      savePricingSetting(db(), 'admin', { key: 'fare.base_bdt', value: { poisha: 2500 } }),
    ).rejects.toThrow(/quoted in taka/);
  });

  it('refuses a bdt value for a rule quoted in poisha', async () => {
    stub([
      {
        match: /pricing_view/,
        body: [pricingRow({ key: 'small_order.fee_poisha', kind: 'poisha', value: { poisha: 2500 } })],
      },
      saveOk,
    ]);
    await expect(
      savePricingSetting(db(), 'admin', {
        key: 'small_order.fee_poisha',
        value: { bdt: 25 },
      }),
    ).rejects.toThrow(/quoted in poisha/);
  });

  it('refuses a rule that does not exist', async () => {
    stub([{ match: /pricing_view/, body: [pricingRow()] }]);
    await expect(
      savePricingSetting(db(), 'admin', { key: 'fare.invented', value: { value: 1 } }),
    ).rejects.toThrow(/no pricing rule/);
  });

  it('refuses a non-numeric value and a negative one', async () => {
    stub([{ match: /pricing_view/, body: [pricingRow()] }, saveOk]);
    await expect(
      savePricingSetting(db(), 'admin', { key: 'fare.base_bdt', value: { bdt: 'free' } }),
    ).rejects.toThrow(/a number/);
    await expect(
      savePricingSetting(db(), 'admin', { key: 'fare.base_bdt', value: { bdt: -5 } }),
    ).rejects.toThrow(/zero or more/);
  });

  it('refuses an operator who is not an admin before it reads anything', async () => {
    stub([{ match: /pricing_view/, body: [pricingRow()] }]);
    await expect(
      savePricingSetting(db(), 'vendor', { key: 'fare.base_bdt', value: { bdt: 1 } }),
    ).rejects.toThrow(/only an admin/);
    expect(calls).toHaveLength(0);
  });

  it('returns both sides of the change so the caller can show the delta', async () => {
    stub([
      { match: /pricing_view/, body: [pricingRow()] },
      {
        match: /save_pricing_rule/,
        body: { key: 'fare.base_bdt', before: { bdt: 20 }, after: { bdt: 35 }, active: true },
      },
    ]);
    const result = await savePricingSetting(db(), 'admin', {
      key: 'fare.base_bdt',
      value: { bdt: 35 },
    });
    expect(result.before).toEqual({ bdt: 20 });
    expect(result.after).toEqual({ bdt: 35 });
    expect(result.active).toBe(true);
  });
});

describe('the pricing preview', () => {
  const previewBody = {
    key: 'fare.base_bdt',
    sample: {
      distanceKm: '3',
      subtotalPoisha: '45000',
      vehicle: 'motorbike',
      activeOrdersInZone: 0,
      activeRidersInZone: 0,
    },
    current: {
      baseFarePoisha: '2000',
      distanceFarePoisha: '3600',
      surgeMultiplier: '1',
      smallOrderFeePoisha: '0',
      commissionPoisha: '6750',
      taxPoisha: '2250',
    },
    proposed: {
      baseFarePoisha: '3500',
      distanceFarePoisha: '3600',
      surgeMultiplier: '1',
      smallOrderFeePoisha: '0',
      commissionPoisha: '6750',
      taxPoisha: '2250',
    },
    delta: {
      deliveryFeePoisha: '1500',
      smallOrderFeePoisha: '0',
      commissionPoisha: '0',
      taxPoisha: '0',
    },
  };

  it('coerces every numeric it receives, because PostgREST sends strings', async () => {
    // Without the coercion, `current.baseFarePoisha + 1` would be `"20001"` and the
    // delta arithmetic would silently concatenate.
    stub([{ match: /pricing_preview/, body: previewBody }]);
    const preview = await pricingPreview(db(), 'admin', {
      key: 'fare.base_bdt',
      value: { bdt: 35 },
    });

    expect(preview.current.baseFarePoisha).toBe(2000);
    expect(preview.proposed.baseFarePoisha).toBe(3500);
    expect(preview.delta.deliveryFeePoisha).toBe(1500);
    expect(typeof preview.delta.deliveryFeePoisha).toBe('number');
    expect(preview.sample.distanceKm).toBe(3);
  });

  it('writes nothing: the preview is an RPC call and no table request', async () => {
    stub([{ match: /pricing_preview/, body: previewBody }]);
    await pricingPreview(db(), 'admin', { key: 'fare.base_bdt', value: { bdt: 35 } });

    // A preview that touched a table would make "look, then decide" impossible.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toContain('rpc/pricing_preview');
  });

  it('passes the sample through, so an operator can price a small order too', async () => {
    stub([{ match: /pricing_preview/, body: previewBody }]);
    await pricingPreview(db(), 'admin', {
      key: 'small_order.threshold_poisha',
      value: { poisha: 40000 },
      distanceKm: 1.5,
      subtotalPoisha: 8000,
      vehicle: 'bicycle',
      activeOrders: 9,
      activeRiders: 2,
    });

    const sent = calls[0]?.body as Record<string, unknown>;
    expect(sent['p_distance_km']).toBe(1.5);
    expect(sent['p_subtotal_poisha']).toBe(8000);
    expect(sent['p_vehicle']).toBe('bicycle');
    expect(sent['p_active_orders']).toBe(9);
    expect(sent['p_active_riders']).toBe(2);
  });

  it('refuses a distance beyond a delivery radius and a negative subtotal', async () => {
    stub([{ match: /pricing_preview/, body: previewBody }]);
    await expect(
      pricingPreview(db(), 'admin', {
        key: 'fare.base_bdt',
        value: { bdt: 35 },
        distanceKm: 55,
      }),
    ).rejects.toThrow(/0 and 40 km/);
    await expect(
      pricingPreview(db(), 'admin', {
        key: 'fare.base_bdt',
        value: { bdt: 35 },
        subtotalPoisha: -1,
      }),
    ).rejects.toThrow(/cannot be negative/);
  });

  it('defaults the sample to a 3 km trip on a 450 taka order', async () => {
    stub([{ match: /pricing_preview/, body: previewBody }]);
    await pricingPreview(db(), 'admin', { key: 'fare.base_bdt', value: { bdt: 35 } });
    const sent = calls[0]?.body as Record<string, unknown>;
    // The median Sylhet delivery, so the first number an operator sees is one they
    // recognise rather than a contrived sample.
    expect(sent['p_distance_km']).toBe(3);
    expect(sent['p_subtotal_poisha']).toBe(45000);
  });
});

/* -------------------------------------------------------------------------- */
/* Moderation                                                                 */
/* -------------------------------------------------------------------------- */

describe('the KYC queue', () => {
  it('keeps the server-computed wait and the oldest-first order', async () => {
    stub([
      {
        match: /admin_kyc_queue/,
        body: [
          {
            id: 'a',
            uid: 'u1',
            kind: 'trade_licence',
            doc_urls: ['https://res.cloudinary.com/x/a.pdf'],
            status: 'pending',
            reason: '',
            submitted_at: '2026-03-08T09:00:00.000Z',
            waiting_seconds: '172800',
          },
        ],
      },
    ]);
    const rows = await kycQueue(db(), 'admin', 'pending');
    expect(rows[0]?.waitingSeconds).toBe(172800);
    expect(rows[0]?.docUrls).toHaveLength(1);
  });

  it('defaults a missing document list to an empty array rather than null', async () => {
    stub([
      {
        match: /admin_kyc_queue/,
        body: [{ id: 'a', uid: 'u', kind: 'nid', doc_urls: null, status: 'pending', reason: '', submitted_at: 'x', waiting_seconds: 0 }],
      },
    ]);
    const rows = await kycQueue(db(), 'admin');
    expect(rows[0]?.docUrls).toEqual([]);
  });

  it('refuses a non-admin', async () => {
    stub([]);
    await expect(kycQueue(db(), 'vendor')).rejects.toThrow(/only an admin/);
  });
});

describe('deciding a KYC submission', () => {
  it('reports how many documents it covered and what is still pending', async () => {
    stub([
      {
        match: /kyc_decide/,
        body: {
          id: 'a',
          uid: 'u1',
          kind: 'nid',
          status: 'rejected',
          reason: 'NID photo is blurry',
          documents: 2,
          stillPending: 1,
        },
      },
    ]);
    const result = await decideKycSubmission(db(), 'admin', {
      id: 'a',
      decision: 'rejected',
      reason: 'NID photo is blurry',
    });
    expect(result.documents).toBe(2);
    expect(result.stillPending).toBe(1);
    expect(result.status).toBe('rejected');
  });

  it('does not read or write anything when the caller is not an admin', async () => {
    stub([]);
    await expect(
      decideKycSubmission(db(), 'customer', { id: 'a', decision: 'approved', reason: '' }),
    ).rejects.toThrow(/only an admin/);
    expect(calls).toHaveLength(0);
  });
});

describe('bulk decisions', () => {
  it('reports successes and refusals separately, not as one error', async () => {
    stub([
      {
        match: /kyc_bulk_decide/,
        body: {
          decision: 'approved',
          approved: 1,
          failed: 2,
          results: [{ id: 'a', uid: 'u1', kind: 'nid', status: 'approved', reason: '', documents: 1, stillPending: 0 }],
          refusals: [
            { id: 'b', error: 'this submission is already rejected', code: '23505' },
            { id: 'c', error: 'no such submission', code: 'P0002' },
          ],
        },
      },
    ]);
    const result = await bulkDecideKyc(db(), 'admin', {
      ids: ['a', 'b', 'c'],
      decision: 'approved',
      reason: '',
    });

    expect(result.approved).toBe(1);
    expect(result.failed).toBe(2);
    expect(result.refusals.map((row) => row.code)).toEqual(['23505', 'P0002']);
  });

  it('refuses an empty list and a list over the cap before the round trip', async () => {
    stub([]);
    await expect(
      bulkDecideKyc(db(), 'admin', { ids: [], decision: 'approved', reason: '' }),
    ).rejects.toThrow(/nothing to decide/);
    await expect(
      bulkDecideKyc(db(), 'admin', {
        ids: Array.from({ length: 101 }, (_, i) => `id-${i}`),
        decision: 'approved',
        reason: '',
      }),
    ).rejects.toThrow(/at most 100/);
    expect(calls).toHaveLength(0);
  });
});

describe('menu flags', () => {
  it('keeps the two flags distinct and coerces the price', async () => {
    stub([
      {
        match: /admin_menu_flags/,
        body: [
          { item_id: 'i1', store_id: 's1', store_name: 'Kitchen', name: 'Biryani', price_poisha: '0', available: true, flag: 'zero_price', detail: 'priced at zero', updated_at: 'x' },
          { item_id: 'i2', store_id: 's1', store_name: 'Kitchen', name: 'Kebab', price_poisha: '12000', available: true, flag: 'big_change', detail: 'halved', updated_at: 'x' },
        ],
      },
    ]);
    const flags = await menuFlags(db(), 'admin');
    expect(flags[0]?.flag).toBe('zero_price');
    expect(flags[0]?.pricePoisha).toBe(0);
    expect(flags[1]?.flag).toBe('big_change');
    expect(flags[1]?.pricePoisha).toBe(12000);
  });
});

describe('unlisting an item', () => {
  it('refuses a reason shorter than eight characters before calling the database', async () => {
    stub([]);
    await expect(unlistMenuItem(db(), 'admin', { itemId: 'i1', reason: 'bad' })).rejects.toThrow(
      /reason the vendor can act on/,
    );
    expect(calls).toHaveLength(0);
  });

  it('trims the reason it sends', async () => {
    stub([{ match: /admin_unlist_item/, body: { id: 'i1', available: false, reason: 'price missing', storeId: 's1' } }]);
    await unlistMenuItem(db(), 'admin', { itemId: 'i1', reason: '  price missing  ' });
    expect((calls[0]?.body as Record<string, unknown>)['p_reason']).toBe('price missing');
  });
});

/* -------------------------------------------------------------------------- */
/* Disputes                                                                   */
/* -------------------------------------------------------------------------- */

describe('the dispute list', () => {
  it('carries the refund beside the case, so "settled with money" needs no extra call', async () => {
    stub([
      {
        match: /admin_disputes/,
        body: [
          {
            id: 'd1',
            order_id: 'o1',
            order_number: 'UND-2026-000123',
            store_name: 'Kitchen',
            opened_by: 'customer',
            status: 'resolved',
            resolution: 'full refund',
            refund_poisha: '49500',
            opened_at: 'x',
            updated_at: 'y',
          },
        ],
      },
    ]);
    const rows = await listDisputes(db(), 'admin');
    expect(rows[0]?.refundPoisha).toBe(49500);
    expect(rows[0]?.orderNumber).toBe('UND-2026-000123');
  });

  it('clamps the page size to what the database allows', async () => {
    stub([{ match: /admin_disputes/, body: [] }]);
    await listDisputes(db(), 'admin', { limit: 5000 });
    expect((calls[0]?.body as Record<string, unknown>)['p_limit']).toBe(200);
  });
});

describe('moving a case', () => {
  it('returns the transition and the refund count', async () => {
    stub([
      {
        match: /resolve_dispute/,
        body: { id: 'd1', orderId: 'o1', from: 'investigating', status: 'resolved', refunds: 1 },
      },
    ]);
    const result = await advanceDispute(db(), 'admin', {
      id: 'd1',
      status: 'resolved',
      resolution: 'full refund, kitchen confirmed',
    });
    expect(result.from).toBe('investigating');
    expect(result.refunds).toBe(1);
  });

  it('refuses a non-admin without touching the network', async () => {
    stub([]);
    await expect(
      advanceDispute(db(), 'customer', { id: 'd1', status: 'resolved', resolution: 'x' }),
    ).rejects.toThrow(/only an admin/);
    expect(calls).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Cash                                                                       */
/* -------------------------------------------------------------------------- */

describe("a rider's outstanding cash", () => {
  it('reads the block and the amount the rider is carrying', async () => {
    stub([
      {
        match: /cod_outstanding/,
        body: [{ locked_shifts: 1, cash_poisha: '124050', pending_remittances: 1, blocked: true }],
      },
    ]);
    const cash = await riderCash(db(), 'rider-1');
    expect(cash.blocked).toBe(true);
    expect(cash.cashPoisha).toBe(124050);
    expect(cash.pendingRemittances).toBe(1);
  });

  it('answers a rider with nothing outstanding rather than throwing', async () => {
    // The rider app asks for this *before* it draws the shift button. A 404 here
    // would be a request error on every clean rider's home screen.
    stub([
      { match: /cod_outstanding/, body: [{ locked_shifts: 0, cash_poisha: 0, pending_remittances: 0, blocked: false }] },
    ]);
    const cash = await riderCash(db(), 'rider-2');
    expect(cash).toEqual({ lockedShifts: 0, cashPoisha: 0, pendingRemittances: 0, blocked: false });
  });
});

describe('deciding a remittance', () => {
  it('returns the shift status the lock was waiting for', async () => {
    stub([
      {
        match: /decide_remittance/,
        body: { id: 'r1', status: 'approved', shiftId: 's1', shiftStatus: 'approved', riderUid: 'u1', cashPoisha: '124050' },
      },
    ]);
    const result = await decideRemittance(db(), 'admin', {
      id: 'r1',
      decision: 'approved',
      reason: '',
    });
    expect(result.shiftStatus).toBe('approved');
    expect(result.cashPoisha).toBe(124050);
  });
});

describe('the remittance queue', () => {
  it('flattens the embedded shift and coerces its cash', async () => {
    stub([
      {
        match: /undal_cod_remittances/,
        body: [
          {
            id: 'r1',
            rider_uid: 'u1',
            shift_id: 's1',
            bkash_txid: 'BKX8H2LQ9',
            sender_number: '01712345678',
            sender_name: 'Ao Rider',
            selfie_url: 'https://res.cloudinary.com/x/selfie.jpg',
            screenshot_urls: ['https://res.cloudinary.com/x/tx.png'],
            created_at: 'x',
            undal_rider_shifts: { cod_collected_poisha: '124050' },
          },
          {
            id: 'r2',
            rider_uid: 'u2',
            shift_id: 's2',
            bkash_txid: '',
            sender_number: '',
            sender_name: '',
            selfie_url: '',
            screenshot_urls: null,
            created_at: 'y',
            undal_rider_shifts: [{ cod_collected_poisha: 5000 }],
          },
        ],
      },
    ]);
    const rows = await pendingRemittances(db(), 'admin');
    expect(rows[0]?.cashPoisha).toBe(124050);
    // An embedded row can arrive as an object or an array depending on the
    // relationship PostgREST infers; both shapes are handled.
    expect(rows[1]?.cashPoisha).toBe(5000);
    expect(rows[1]?.screenshots).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Promotions                                                                 */
/* -------------------------------------------------------------------------- */

describe('saving a promotion', () => {
  const body = {
    storeId: 'e0c00000-0000-4000-8000-000000000001',
    discountPct: 40,
    startsAt: '2026-03-10T10:00:00.000Z',
    endsAt: '2026-03-13T10:00:00.000Z',
  };

  it('refuses a discount above the cap', async () => {
    stub([]);
    await expect(savePromo(db(), 'admin', { id: null, ...body, discountPct: 95, maxDiscountPoisha: null, active: true })).rejects.toThrow(
      /between 1 and 60/,
    );
  });

  it('refuses a window that ends before it starts', async () => {
    stub([]);
    await expect(
      savePromo(db(), 'admin', {
        id: null,
        ...body,
        startsAt: '2026-03-13T10:00:00.000Z',
        endsAt: '2026-03-10T10:00:00.000Z',
        maxDiscountPoisha: null,
        active: true,
      }),
    ).rejects.toThrow(/ends after it starts/);
  });

  it('refuses an unparseable date rather than sending NaN', async () => {
    stub([]);
    await expect(
      savePromo(db(), 'admin', { id: null, ...body, startsAt: 'someday', maxDiscountPoisha: null, active: true }),
    ).rejects.toThrow(/two dates/);
  });

  it('returns the id the database minted', async () => {
    stub([{ match: /save_promo/, body: 'e0f00000-0000-4000-8000-000000000001' }]);
    const result = await savePromo(db(), 'admin', {
      id: null,
      ...body,
      maxDiscountPoisha: 50000,
      active: true,
    });
    expect(result.id).toBe('e0f00000-0000-4000-8000-000000000001');
  });

  it('keeps a null ceiling as null, so "no cap" survives the round trip', async () => {
    stub([{ match: /save_promo/, body: 'e0f00000-0000-4000-8000-000000000001' }]);
    await savePromo(db(), 'admin', { id: null, ...body, maxDiscountPoisha: null, active: true });
    // A 0 here would be a ceiling of zero poisha — a discount that never applies,
    // which is the opposite of "no cap".
    expect((calls[0]?.body as Record<string, unknown>)['p_max_discount_poisha']).toBeNull();
  });

  it('refuses a vendor', async () => {
    stub([]);
    await expect(
      savePromo(db(), 'vendor', { id: null, ...body, maxDiscountPoisha: null, active: true }),
    ).rejects.toThrow(/only an admin/);
  });
});
