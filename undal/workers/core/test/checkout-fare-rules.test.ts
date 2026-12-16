import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { SURGE_CAP } from '@undal/shared-config';
import { fareLines, quoteDelivery, priceCheckout } from '../src/services/checkout.js';

/**
 * The fare an operator sets is the fare a customer is charged.
 *
 * A5's screen is worthless if the number it saves is not the number the engine
 * reads, and the failure is silent: the panel shows `৳25 base`, the checkout keeps
 * charging `৳20`, and nothing throws. So these tests assert the **read** — that the
 * quote asks `undal.setting_number` for both live rules — and then assert what the
 * engine does with the answers, including the two ways the read can be wrong:
 *
 *   - PostgREST hands every `numeric` back as a **string**, so an uncoerced read
 *     puts `"22"` into arithmetic and a widened surge cap becomes `NaN`;
 *   - a rule that has been **paused** is dropped by the reader, and the returned
 *     default must be the compiled one rather than `null`/`0`, which would quote a
 *     free delivery.
 */
const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

const STORE = '11111111-1111-4111-8111-111111111111';
const CART = '33333333-3333-4333-8333-333333333333';
const TEHARI = '44444444-4444-4444-8444-444444444444';
const ADDRESS = '77777777-7777-4777-8777-777777777777';
const UID = 'cust-1';

/** Zindabazar to Amberkhana — about 4.4 km, inside the radius. */
const NEAR = { storeLat: 24.8949, storeLng: 91.8687, addressLat: 24.9045, addressLng: 91.8904 };

interface Stub {
  match: RegExp;
  body: unknown;
  status?: number;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Stub[]) {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({
        method: (init?.method ?? 'GET').toUpperCase(),
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const match = responses.find((entry) => entry.match.test(url));
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: match.status ?? 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );

afterEach(() => vi.unstubAllGlobals());

/**
 * The one fare-matrix read the quote makes (R36).
 *
 * It replaced two `setting_number` calls with `fare_rules(zone, vehicle)`: one round trip,
 * one shape, and — the reason it is one call — no way to read a base from this week's rule
 * and a cap from last week's. The numbers below are what PostgREST actually returns for the
 * function's `numeric` columns: **strings**.
 */
const rpcFareRules = (row: Record<string, unknown> = {}): Stub => ({
  match: /rpc\/fare_rules/,
  body: [
    {
      base_fare_bdt: '20',
      poisha_per_km: '1200',
      rain_premium_rate: '0.200',
      storm_premium_rate: '0.400',
      traffic_block_poisha: '800',
      surge_cap: '2.20',
      source: 'default',
      zone_id: null,
      vehicle: 'motorbike',
      ...row,
    },
  ],
});

const cartStubs = (): Stub[] => [
  { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
  {
    match: /undal_cart_items/,
    body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }],
  },
  {
    match: /undal_menu_items\?/,
    body: [
      {
        id: TEHARI,
        store_id: STORE,
        name: 'Mutton Tehari',
        image_url: '',
        price_poisha: 25000,
        available: true,
      },
    ],
  },
  {
    match: /undal_stores\?/,
    body: [
      {
        id: STORE,
        owner_uid: 'vend-1',
        type: 'restaurant',
        status: 'approved',
        name: 'Rahman Kitchen',
        description: '',
        logo_url: '',
        cover_url: '',
        lat: 24.8949,
        lng: 91.8687,
        address: 'Zindabazar',
        phone: '01711111111',
        prep_base_min: 20,
        schedule: {},
        on_demand_only: false,
        avg_rating: 4.5,
        rating_count: 10,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  },
  {
    match: /undal_addresses/,
    body: [{ id: ADDRESS, uid: UID, label: 'home', address: 'Amberkhana', ...{ lat: NEAR.addressLat, lng: NEAR.addressLng } }],
  },
];

describe('quoteDelivery and the live surge cap', () => {
  it('honours a cap an operator has tightened', () => {
    // A rider shortage at Friday prayer. Tightening the cap is the direction that
    // actually changes a fare, and it is the direction an operator reaches for when
    // customers complain about a spike.
    const busy = { ...NEAR, activeOrdersInZone: 40, activeRidersInZone: 1 };
    const wide = quoteDelivery({ ...busy, surgeCap: SURGE_CAP });
    const tight = quoteDelivery({ ...busy, surgeCap: 1.25 });

    expect(tight.fare.surgeMultiplier).toBe(1.25);
    expect(tight.fare.riderPayoutPoisha).toBeLessThan(wide.fare.riderPayoutPoisha);
  });

  it('cannot exceed the formula’s own ceiling, at any cap', () => {
    // The compiled cap (2.2) sits exactly on `surgeMultiplierFor`'s maximum — 1.5 at
    // a ratio of 0, plus 0.7 of the shortage term — so raising it above 2.2 is a no-op
    // rather than a way to charge more. Recorded here because a preview that shows a
    // 3x cap having an effect would be lying to the operator who sets it.
    const extreme = { ...NEAR, activeOrdersInZone: 500, activeRidersInZone: 0 };
    expect(quoteDelivery({ ...extreme, surgeCap: 3 }).fare.surgeMultiplier).toBe(2.2);
    expect(quoteDelivery({ ...extreme, surgeCap: SURGE_CAP }).fare.surgeMultiplier).toBe(2.2);
  });

  it('never applies more surge than the cap allows', () => {
    const extreme = quoteDelivery({
      ...NEAR,
      activeOrdersInZone: 500,
      activeRidersInZone: 0,
      surgeCap: 1.5,
    });
    expect(extreme.fare.surgeMultiplier).toBeLessThanOrEqual(1.5);
  });

  it('defaults to the compiled cap when the caller passes none', () => {
    // `quoteDelivery` is exported and used by the quote endpoint; a caller that forgets
    // the cap must get today's behaviour, not an uncapped fare.
    const busy = { ...NEAR, activeOrdersInZone: 40, activeRidersInZone: 1 };
    expect(quoteDelivery(busy).fare.surgeMultiplier).toBeLessThanOrEqual(SURGE_CAP);
  });

  it('leaves a quiet zone uncapped and unsurged', () => {
    const quiet = quoteDelivery({ ...NEAR, surgeCap: 3, activeOrdersInZone: 0, activeRidersInZone: 4 });
    expect(quiet.fare.surgeMultiplier).toBe(1);
  });
});

describe('priceCheckout — the live pricing rules', () => {
  it('reads the zone\'s matrix cell once, for this vehicle', async () => {
    stub([...cartStubs(), rpcFareRules()]);

    await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });

    const calls = requests.filter((request) => /rpc\/fare_rules/.test(request.url));
    expect(calls).toHaveLength(1);
    // One call is the point: a base read and a cap read are two chances to straddle a rule
    // change, and the second is the one that silently keeps yesterday's ceiling.
    expect((calls[0]!.body as { p_vehicle: string }).p_vehicle).toBe('motorbike');
  });

  it('resolves the store zone before requesting the matching matrix cell', async () => {
    const zone = 'e0f00000-0000-4000-8000-000000000001';
    stub([...cartStubs(), rpcFareRules({ base_fare_bdt: '35', source: 'zone', zone_id: zone }),
      { match: /rpc\/zone_supply_for_point/, body: [{ zone_id: zone, zone_name: 'Zone', active_orders: 0, active_riders: '4', riders_present: 4, riders_busy: 0 }] },
      { match: /rpc\/weather_now/, body: [{ condition: 'clear', stale: false }] },
    ]);
    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(requests.find((r) => /rpc\/fare_rules/.test(r.url))?.body).toEqual({ p_zone: zone, p_vehicle: 'motorbike' });
    expect(priced.zone.id).toBe(zone);
    expect(priced.fare.baseFarePoisha).toBe(3500);
    expect(requests.findIndex((r) => /zone_supply_for_point/.test(r.url))).toBeLessThan(requests.findIndex((r) => /fare_rules/.test(r.url)));
  });

  it('preserves valid zero base and weather premiums from the matrix', async () => {
    stub([...cartStubs(), rpcFareRules({ base_fare_bdt: '0', rain_premium_rate: '0' })]);
    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null }, { weather: 'rain' });
    expect(priced.fare.baseFarePoisha).toBe(0);
    expect(priced.fare.weatherPremiumPoisha).toBe(0);
  });

  it('supports an explicit null zone override instead of silently using the resolved zone', async () => {
    stub([...cartStubs(), rpcFareRules(),
      { match: /rpc\/zone_supply_for_point/, body: [{ zone_id: 'e0f00000-0000-4000-8000-000000000001', active_orders: 0, active_riders: 4, riders_present: 4, riders_busy: 0 }] },
      { match: /rpc\/weather_now/, body: [{ condition: 'clear', stale: false }] },
    ]);
    await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null }, { zoneId: null });
    expect(requests.find((r) => /rpc\/fare_rules/.test(r.url))?.body).toEqual({ p_zone: null, p_vehicle: 'motorbike' });
  });

  it('charges the base fare the operator set', async () => {
    // Every column is `numeric`, so PostgREST answers with a string. A reader that forgets
    // to coerce gets `"30"` where a number belongs and the fare silently stays at 20.
    stub([...cartStubs(), rpcFareRules({ base_fare_bdt: '30' })]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    const baseline = quoteDelivery(NEAR);

    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(baseline.fare.riderPayoutPoisha);
  });

  it('charges a zone\'s per-km rate, not the platform constant', async () => {
    // R36: a bridge zone costs 200 poisha more per kilometre. Four point four kilometres is
    // about ৳8.80 — small, and invisible unless a test looks for exactly this.
    stub([...cartStubs(), rpcFareRules({ poisha_per_km: '1400' })]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    const baseline = quoteDelivery(NEAR);

    // The exact difference, not a bound: the trip is ~2.44 km, so 200 poisha per km is
    // 487 poisha after rounding — and a rounding bug is exactly what a bound would hide.
    expect(priced.fare.distanceFarePoisha - baseline.fare.distanceFarePoisha).toBe(487);
  });

  it('falls back to the compiled defaults when the matrix is unreadable', async () => {
    // An empty response is what a database mid-replay looks like. The Worker must not quote
    // a ৳0 base or a `NaN` cap.
    stub([...cartStubs(), { match: /rpc\/fare_rules/, body: [] }]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });

    expect(Number.isFinite(priced.fare.riderPayoutPoisha)).toBe(true);
    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(2000);
  });

  it('honours a surge ceiling of exactly 1.00, which switches surge off', async () => {
    // The boundary the generic `> 0` guard would have broken: 1.0 is a legitimate cap and
    // also the value a naive fallback treats as "unset".
    stub([...cartStubs(), rpcFareRules({ surge_cap: '1.00' })]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(priced.fare.surgeMultiplier).toBeGreaterThanOrEqual(1);
    expect(priced.fare.surge.cap).toBe(1);
  });

  it('refuses a garbage rule rather than quoting a negative fare', async () => {
    stub([
      ...cartStubs(),
      rpcFareRules({ base_fare_bdt: 'not-a-number', poisha_per_km: '-5', surge_cap: '-5' }),
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(0);
  });

  it('lets a caller that already read the matrix skip the read', async () => {
    stub([...cartStubs(), rpcFareRules()]);

    await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null }, {
      baseFareBdt: 25,
      surgeCap: 3,
    });

    expect(requests.filter((request) => /rpc\/fare_rules/.test(request.url))).toHaveLength(0);
  });
});

/**
 * The surge breakdown a customer sees — R36.
 *
 * The multiplier on its own says "1.6×" without saying 1.6× of what, which is the number a
 * complaint arrives about. These assert that the lines add up, that the ceiling named is the
 * one that applied, and that the sentence says *why*.
 */
describe('the surge breakdown', () => {
  const base = {
    storeLat: 24.8949,
    storeLng: 91.8687,
    addressLat: 24.9045,
    addressLng: 91.8904,
    vehicle: 'motorbike' as const,
    weather: 'clear' as const,
    activeOrdersInZone: 9,
    activeRidersInZone: 3,
  };

  it('adds up: pre-surge plus applied is the surcharged amount', () => {
    const lines = fareLines(quoteDelivery(base).fare);
    expect(lines.surge).toBeDefined();
    expect(lines.surge!.preSurgePoisha + lines.surge!.appliedPoisha).toBe(
      // The quote's own post-surge number, which is not a line of its own.
      quoteDelivery(base).fare.afterSurgePoisha,
    );
  });

  it('names the cap that applied, not the default', () => {
    const lines = fareLines(quoteDelivery({ ...base, surgeCap: 1.25 }).fare);
    expect(lines.surge!.cap).toBe(1.25);
    expect(lines.surge!.multiplier).toBeLessThanOrEqual(1.25);
    expect(lines.surge!.reason).toMatch(/capped at 1\.25× by the pricing rules/);
  });

  it('keeps the breakdown when there is no surge at all', () => {
    // A customer who was *not* surcharged is also owed the sentence; and a screen that
    // renders nothing at 1.0× hides the moment the multiplier alone is the answer.
    const lines = fareLines(quoteDelivery({ ...base, activeOrdersInZone: 0, activeRidersInZone: 5 }).fare);
    expect(lines.surge!.multiplier).toBe(1);
    expect(lines.surge!.appliedPoisha).toBe(0);
    expect(lines.surge!.reason).toMatch(/no surge/);
  });

  it('counts the SDR as riders per order, and rounds it to two places', () => {
    // Not orders per rider: three riders facing ten orders is 0.30, and it is the low number
    // that means shortage. Reading the ratio the other way round would report "10 riders per
    // order" for the emptiest zone on the board.
    const lines = fareLines(quoteDelivery({ ...base, activeOrdersInZone: 10, activeRidersInZone: 3 }).fare);
    expect(lines.surge!.sdr).toBe(0.3);
    expect(lines.surge!.multiplier).toBeGreaterThan(1);
  });

  it('carries the same numbers into the stored quote as into the response', () => {
    // One function writes both, so a field cannot exist in one and not the other — the bug
    // that made `surgeMultiplier` visible while the arithmetic behind it was not.
    const fare = quoteDelivery(base).fare;
    const lines = fareLines(fare);
    expect(lines.baseFarePoisha).toBe(fare.baseFarePoisha);
    expect(lines.surgeMultiplier).toBe(fare.surgeMultiplier);
    expect(lines.weatherPremiumPoisha).toBe(fare.weatherPremiumPoisha);
    expect(lines.trafficCompensationPoisha).toBe(fare.trafficCompensationPoisha);
  });
});
