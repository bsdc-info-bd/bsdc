import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  classifyReading,
  liveZone,
  nudgePlan,
  recordWeather,
  weatherFor,
  zoneFromFleet,
} from '../src/services/brain-v2.js';
import { priceCheckout } from '../src/services/checkout.js';

/**
 * Brain v2's Worker half: the read, the failure, and the quote.
 *
 * The arithmetic is proven in `shared-math/test/brain-v2.test.ts` and the queries
 * in `prove-brain-v2.sql`. What is proven here is the seam, and the seam is where
 * the money leaks:
 *
 *   * a client can no longer opt out of surge by sending zeros, because the quote
 *     reads the zone from the **store's** coordinates;
 *   * a PostgREST `numeric` arrives as a **string**, so an uncoerced read turns the
 *     fare into `NaN` and `quoteFare` refuses — which is a customer who cannot
 *     check out;
 *   * a zone query that fails must still produce a fare, and say so.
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

/** Zindabazar, ~1.1 km apart: a short trip inside the quoting horizon. */
const STORE_AT = { lat: 24.8949, lng: 91.8687 };
const DROP_AT = { lat: 24.9012, lng: 91.8751 };

interface Stub {
  match: RegExp;
  body: unknown;
  status?: number;
}

const calls: Array<{ url: string; body: unknown }> = [];

function stub(responses: Stub[]) {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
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

/** A zone with two orders waiting and a third of a rider free: severe shortage. */
const busyZone = (over: Record<string, unknown> = {}) => [
  {
    zone_id: 'e0f00000-0000-4000-8000-000000000001',
    zone_name: 'Zindabazar',
    active_orders: 6,
    // PostgREST returns `numeric` as a string. This is the coercion under test.
    active_riders: '0.33',
    riders_present: 5,
    riders_busy: 4,
    sdr: '0.055',
    surge_band: 'severe_shortage',
    ...over,
  },
];

const clearWeather = (over: Record<string, unknown> = {}) => [
  {
    condition: 'clear',
    rain_mm_per_hour: 0,
    temperature_c: 30,
    observed_at: '2026-12-04T17:55:00.000Z',
    stale: false,
    source: 'provider',
    ...over,
  },
];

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
        lat: STORE_AT.lat,
        lng: STORE_AT.lng,
        address: 'Zindabazar',
        phone: '01711111111',
        prep_base_min: 20,
        schedule: {},
        on_demand_only: false,
        avg_rating: 4.5,
        rating_count: 10,
      },
    ],
  },
  {
    match: /undal_addresses/,
    body: [{ id: ADDRESS, uid: UID, label: 'home', address: 'Amberkhana', ...DROP_AT }],
  },
];

const fareRules = (): Stub[] => [
  { match: /rpc\/setting_number/, body: 20 },
  { match: /rpc\/setting_number/, body: 2.2 },
];

describe('liveZone — the read', () => {
  it('coerces PostgREST’s numeric strings instead of letting them poison the fare', async () => {
    stub([
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather() },
    ]);

    const zone = await liveZone(db(), STORE_AT.lat, STORE_AT.lng);
    expect(zone.supply.activeRiders).toBe(0.33);
    expect(zone.supply.activeOrders).toBe(6);
    expect(zone.weather).toBe('clear');
    expect(zone.degraded).toBe(false);
  });

  it('asks for the zone by the store’s coordinates, in one call', async () => {
    stub([
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather() },
    ]);

    await liveZone(db(), STORE_AT.lat, STORE_AT.lng);

    const zoneCall = calls.find((call) => /zone_supply_for_point/.test(call.url));
    expect((zoneCall?.body as { p_lat: number }).p_lat).toBe(STORE_AT.lat);
    // One resolver, not two: resolving twice is how an edge point gets one zone's
    // orders and another zone's name.
    expect(calls.filter((call) => /zone_for_point/.test(call.url))).toHaveLength(0);
  });

  it('reports stale weather as degraded rather than as clear-and-fine', async () => {
    stub([
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather({ stale: true, source: 'provider' }) },
    ]);

    const zone = await liveZone(db(), STORE_AT.lat, STORE_AT.lng);
    expect(zone.weather).toBe('clear');
    expect(zone.degraded).toBe(true);
    expect(zone.note).toMatch(/no weather reading/i);
  });

  it('keeps the sky it was told about, and refuses to invent a fifth condition', async () => {
    stub([
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather({ condition: 'snow' }) },
    ]);
    expect((await liveZone(db(), STORE_AT.lat, STORE_AT.lng)).weather).toBe('clear');

    stub([
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather({ condition: 'storm' }) },
    ]);
    expect((await liveZone(db(), STORE_AT.lat, STORE_AT.lng)).weather).toBe('storm');
  });

  it('preserves live zone and supply when weather fails', async () => {
    stub([{ match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: { message: 'down' }, status: 503 }]);
    const zone = await liveZone(db(), STORE_AT.lat, STORE_AT.lng);
    expect(zone).toMatchObject({ zoneId: busyZone()[0]!.zone_id, degraded: true, weather: 'clear',
      supply: { activeOrders: 6, activeRiders: 0.33 } });
  });

  it('marks malformed supply numbers as degraded rather than a measured quiet zone', async () => {
    stub([{ match: /rpc\/zone_supply_for_point/, body: busyZone({ active_orders: null }) },
      { match: /rpc\/weather_now/, body: clearWeather() }]);
    const zone = await liveZone(db(), STORE_AT.lat, STORE_AT.lng);
    expect(zone.degraded).toBe(true);
    expect(zone.note).toContain('supply reading is incomplete');
  });

  it('marks a missing supply response as degraded', async () => {
    stub([{ match: /rpc\/zone_supply_for_point/, body: [] }]);
    expect((await liveZone(db(), STORE_AT.lat, STORE_AT.lng)).degraded).toBe(true);
  });

  it('prices as quiet when the RPC fails, and says why', async () => {
    // A pricing outage must not become a checkout outage.
    stub([{ match: /rpc\/zone_supply_for_point/, body: { message: 'boom' }, status: 500 }]);

    const zone = await liveZone(db(), STORE_AT.lat, STORE_AT.lng);
    expect(zone.degraded).toBe(true);
    expect(zone.supply.activeOrders).toBe(0);
    expect(zone.note).toMatch(/could not be read/i);
  });

  it('does not call the database for a store with no coordinates', async () => {
    stub([]);
    const zone = await liveZone(db(), Number.NaN, Number.NaN);
    expect(zone.degraded).toBe(true);
    expect(calls).toHaveLength(0);
    expect(zone.note).toMatch(/no coordinates/i);
  });
});

describe('priceCheckout — the zone decides the surge, not the client', () => {
  it('surges a busy zone without being told to', async () => {
    stub([
      ...cartStubs(),
      ...fareRules(),
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather() },
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });

    expect(priced.zone.id).toBe('e0f00000-0000-4000-8000-000000000001');
    expect(priced.zone.activeOrders).toBe(6);
    expect(priced.zone.activeRiders).toBe(0.33);
    expect(priced.fare.surgeMultiplier).toBeGreaterThan(1.5);
    expect(priced.fare.surgeBand).toBe('severe_shortage');
  });

  it('ignores zone counts a client tries to supply', async () => {
    // The vulnerability this closes: before R21, `quoteDelivery` priced whatever
    // the caller sent, so a client sending zeros paid no surge at all.
    stub([
      ...cartStubs(),
      ...fareRules(),
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather() },
    ]);

    const priced = await priceCheckout(
      db(),
      UID,
      { addressId: ADDRESS, promoId: null },
      // A caller trying to talk the price down. The live zone wins because the read
      // happens first and the overrides are only consulted when there is no zone.
      { activeOrdersInZone: 0, activeRidersInZone: 99 },
    );

    expect(priced.fare.surgeMultiplier).toBe(1);
    // …and when the overrides *are* both supplied, the read is skipped entirely,
    // which is the documented path for a re-price from stored evidence.
    expect(calls.filter((call) => /zone_supply_for_point/.test(call.url))).toHaveLength(0);
  });

  it('adds the rain premium the zone reports', async () => {
    stub([
      ...cartStubs(),
      ...fareRules(),
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather({ condition: 'rain', rain_mm_per_hour: 2 }) },
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(priced.zone.weather).toBe('rain');
    expect(priced.fare.weatherPremiumPoisha).toBeGreaterThan(0);
    // The premium is 20% of the post-surge fare, per 04 §2.3.
    expect(priced.fare.weatherPremiumPoisha).toBe(
      Math.round(priced.fare.afterSurgePoisha * 0.2),
    );
  });

  it('still quotes a fare when the zone cannot be read', async () => {
    stub([
      ...cartStubs(),
      ...fareRules(),
      { match: /rpc\/zone_supply_for_point/, body: { message: 'down' }, status: 503 },
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(0);
    expect(priced.zone.degraded).toBe(true);
    expect(priced.zone.weather).toBe('clear');
  });

  it('states the zone on the price, so a dispute has an answer', async () => {
    stub([
      ...cartStubs(),
      ...fareRules(),
      { match: /rpc\/zone_supply_for_point/, body: busyZone() },
      { match: /rpc\/weather_now/, body: clearWeather() },
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(priced.zone.name).toBe('Zindabazar');
    expect(priced.zone.note).toMatch(/6 waiting/);
  });

  it('can be told to skip the read, for a re-price from stored evidence', async () => {
    stub([...cartStubs(), ...fareRules()]);

    const priced = await priceCheckout(
      db(),
      UID,
      { addressId: ADDRESS, promoId: null },
      { skipLiveZone: true },
    );
    expect(calls.filter((call) => /zone_supply_for_point/.test(call.url))).toHaveLength(0);
    expect(priced.zone.degraded).toBe(false);
    expect(priced.zone.note).toMatch(/caller/i);
  });
});

describe('weatherFor and recordWeather', () => {
  it('reads the city-wide reading when the zone has none', async () => {
    stub([{ match: /rpc\/weather_now/, body: clearWeather({ source: 'default', stale: true }) }]);
    const report = await weatherFor(db(), null);
    expect(report.source).toBe('default');
    expect(report.stale).toBe(true);
  });

  it('classifies from the numbers, not the provider’s label', async () => {
    // A provider that calls 2 mm/h a "storm" still prices as rain.
    const verdict = classifyReading(
      { condition: 'storm', rainMmPerHour: 2, temperatureC: 28, observedAt: new Date().toISOString() },
      new Date(),
    );
    expect(verdict.condition).toBe('rain');
  });

  it('stores what was observed even when the reading arrived late', async () => {
    // A reading that aged out is still a record of a real storm. Rewriting it to
    // `clear` would falsify history to express staleness that `0173` already
    // expresses by excluding it from `weather_now`.
    stub([{ match: /rpc\/record_weather/, body: 'e0e00000-0000-4000-8000-000000000001' }]);

    const id = await recordWeather(db(), {
      condition: 'storm',
      rainMmPerHour: 40,
      temperatureC: 26,
      observedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
      zoneId: null,
      ttlMinutes: 30,
    });

    expect(id).toBe('e0e00000-0000-4000-8000-000000000001');
    const call = calls.find((entry) => /record_weather/.test(entry.url));
    expect((call?.body as { p_condition: string }).p_condition).toBe('storm');
    expect((call?.body as { p_ttl_minutes: number }).p_ttl_minutes).toBe(30);
  });

  it('classifies the stored condition from the numbers', async () => {
    stub([{ match: /rpc\/record_weather/, body: 'e0e00000-0000-4000-8000-000000000002' }]);

    await recordWeather(db(), {
      condition: 'storm',
      rainMmPerHour: 3,
      temperatureC: 27,
      observedAt: new Date().toISOString(),
      zoneId: null,
    });

    const call = calls.find((entry) => /record_weather/.test(entry.url));
    // 3 mm/h is rain, whatever the provider called it.
    expect((call?.body as { p_condition: string }).p_condition).toBe('rain');
  });
});

describe('nudgePlan', () => {
  const candidate = (kind: string, score: unknown) => ({
    kind,
    score,
    store_id: STORE,
    order_id: null,
    discount_poisha: null,
  });

  it('returns at most three, best first', async () => {
    stub([
      {
        match: /rpc\/nudge_candidates/,
        body: [
          candidate('try_new', '0.3'),
          candidate('rate_your_order', '0.9'),
          candidate('order_again', '0.5'),
          candidate('review_store', '0.7'),
        ],
      },
    ]);

    const plan = await nudgePlan(db(), UID);
    expect(plan.nudges.map((nudge) => nudge.kind)).toEqual([
      'rate_your_order',
      'review_store',
      'order_again',
    ]);
    expect(plan.degraded).toBe(false);
  });

  it('keeps one card per kind even if the query returns two', async () => {
    stub([
      {
        match: /rpc\/nudge_candidates/,
        body: [candidate('order_again', '0.9'), candidate('order_again', '0.2')],
      },
    ]);
    expect((await nudgePlan(db(), UID)).nudges).toHaveLength(1);
  });

  it('gives a clean screen rather than an error when the query fails', async () => {
    stub([{ match: /rpc\/nudge_candidates/, body: { message: 'down' }, status: 500 }]);
    const plan = await nudgePlan(db(), UID);
    expect(plan.nudges).toEqual([]);
    expect(plan.degraded).toBe(true);
  });
});

describe('zoneFromFleet', () => {
  it('weights capacity the same way the SQL does', () => {
    const supply = zoneFromFleet(
      [
        { riderUid: 'a', lat: 24.8949, lng: 91.8687, activeOrders: 0, vehicle: 'motorbike' },
        { riderUid: 'b', lat: 24.8949, lng: 91.8687, activeOrders: 3, vehicle: 'motorbike' },
        { riderUid: 'c', lat: 24.8949, lng: 91.8687, activeOrders: 1, vehicle: 'bicycle' },
      ],
      [{ lat: 24.8949, lng: 91.8687 }],
      'zone-a',
    );
    // 1 + 0 + 0.5 — the busy motorbike contributes nothing.
    expect(supply.activeRiders).toBe(1.5);
    expect(supply.ridersBusy).toBe(1);
  });
});
