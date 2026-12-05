import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { SURGE_CAP } from '@undal/shared-config';
import { quoteDelivery, priceCheckout } from '../src/services/checkout.js';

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

/** The two RPC calls the quote makes, and the order it is allowed to make them in. */
const rpcSettings = (base: unknown, cap: unknown): Stub[] => [
  { match: /rpc\/setting_number/, body: base },
  { match: /rpc\/setting_number/, body: cap },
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
  it('reads both rules before quoting', async () => {
    stub([...cartStubs(), ...rpcSettings(20, 2.2)]);

    await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });

    const calls = requests.filter((request) => /rpc\/setting_number/.test(request.url));
    expect(calls).toHaveLength(2);
    // The key is in the POST body, and the two keys are the two units: BDT for the
    // base, a bare multiplier for the cap. Sending a key the reader does not know
    // returns the default, so a typo is invisible without this assertion.
    expect(calls.map((call) => (call.body as { p_key: string }).p_key).sort()).toEqual([
      'fare.base_bdt',
      'fare.surge_cap',
    ]);
  });

  it('charges the base fare the operator set', async () => {
    // `setting_number` is `numeric`, so PostgREST answers with a string. A reader that
    // forgets to coerce gets `"30"` where a number belongs and the fare silently
    // stays at the default.
    stub([...cartStubs(), ...rpcSettings('30', '2.2')]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    const baseline = quoteDelivery(NEAR);

    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(baseline.fare.riderPayoutPoisha);
  });

  it('falls back to the compiled defaults when the rules are unreadable', async () => {
    // A paused rule is not returned at all, and the Worker must not quote a ৳0 base or
    // a `NaN` cap. `null` is what an absent row looks like through the RPC.
    stub([...cartStubs(), ...rpcSettings(null, null)]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });

    expect(Number.isFinite(priced.fare.riderPayoutPoisha)).toBe(true);
    // A 5 km-ish trip must still cost more than the base fare alone.
    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(2000);
  });

  it('refuses a garbage rule rather than quoting a negative fare', async () => {
    stub([...cartStubs(), ...rpcSettings('not-a-number', '-5')]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });
    expect(priced.fare.riderPayoutPoisha).toBeGreaterThan(0);
  });

  it('lets a caller that already read the rules skip the read', async () => {
    stub([...cartStubs(), ...rpcSettings(20, 2.2)]);

    await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null }, {
      baseFareBdt: 25,
      surgeCap: 3,
    });

    expect(requests.filter((request) => /rpc\/setting_number/.test(request.url))).toHaveLength(0);
  });
});
