import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { DEFAULT_MIN_ORDER_POISHA } from '@undal/shared-config';
import { allocationResidual } from '@undal/shared-math';
import {
  checkoutBlocker,
  clearCart,
  getCart,
  readCartForCheckout,
} from '../src/services/cart.js';
import { setCartItem, setLineNote } from '../src/services/cart-write.js';
import { priceCheckout, quoteDelivery } from '../src/services/checkout.js';

/**
 * Cart and checkout against a scripted PostgREST.
 *
 * Three things are worth asserting here and nowhere else:
 *
 *   1. the money identity — `allocationResidual` is zero, so every poisha of the
 *      customer's total lands in someone's pocket;
 *   2. that a cart cannot be checked out with a line that is no longer buyable;
 *   3. that a repeated `clientToken` produces one order, not two.
 */

const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

const STORE = '11111111-1111-4111-8111-111111111111';
const OTHER_STORE = '22222222-2222-4222-8222-222222222222';
const CART = '33333333-3333-4333-8333-333333333333';
const TEHARI = '44444444-4444-4444-8444-444444444444';
const BORHANI = '55555555-5555-4555-8555-555555555555';
const FOREIGN = '66666666-6666-4666-8666-666666666666';
const ADDRESS = '77777777-7777-4777-8777-777777777777';
const UID = 'cust-1';

interface Stub {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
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
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({
        method,
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const match = responses.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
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

const storeRow = (overrides: Record<string, unknown> = {}) => ({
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
  ...overrides,
});

const addressRow = (overrides: Record<string, unknown> = {}) => ({
  id: ADDRESS,
  uid: UID,
  label: 'home',
  address: 'House 12, Road 3, Zindabazar, Sylhet',
  lat: 24.8949,
  lng: 91.8687,
  ...overrides,
});

const dish = (id: string, price: number, overrides: Record<string, unknown> = {}) => ({
  id,
  store_id: STORE,
  name: id === TEHARI ? 'Mutton Tehari' : 'Borhani',
  image_url: '',
  price_poisha: price,
  available: true,
  ...overrides,
});

describe('checkoutBlocker', () => {
  // A line as `checkoutBlocker` sees it: the two R35 fields are present because the type
  // now carries them, and the cart supplies them — a fixture without them would test a
  // shape the service never produces.
  const line = (available: boolean) => ({
    selections: [],
    note: null,
    itemId: TEHARI,
    name: 'Tehari',
    imageUrl: '',
    qty: 1,
    unitPricePoisha: 20000,
    lineTotalPoisha: 20000,
    available,
  });

  it('stops an empty cart', () => {
    expect(checkoutBlocker({ lines: [], storeStatus: 'approved', subtotalPoisha: 0 })).toMatch(
      /empty/i,
    );
  });

  it('stops a cart with an unavailable line, and says to remove it', () => {
    const reason = checkoutBlocker({
      lines: [line(false)],
      storeStatus: 'approved',
      subtotalPoisha: 20000,
    });
    expect(reason).toMatch(/no longer available/i);
  });

  it('stops a cart under the minimum, and says how much is missing', () => {
    // 30 BDT against a 50 BDT minimum: 20 more taka.
    const reason = checkoutBlocker({
      lines: [line(true)],
      storeStatus: 'approved',
      subtotalPoisha: 3000,
    });
    expect(reason).toContain('20 taka');
    expect(DEFAULT_MIN_ORDER_POISHA).toBe(5000);
  });

  it('allows a valid cart from an approved store', () => {
    expect(
      checkoutBlocker({ lines: [line(true)], storeStatus: 'approved', subtotalPoisha: 20000 }),
    ).toBeNull();
  });

  it('refuses a store that is not approved', () => {
    expect(
      checkoutBlocker({ lines: [line(true)], storeStatus: 'suspended', subtotalPoisha: 20000 }),
    ).toMatch(/not taking orders/i);
  });
});

describe('quoteDelivery', () => {
  const near = { storeLat: 24.8949, storeLng: 91.8687, addressLat: 24.9, addressLng: 91.87 };

  it('prices a nearby trip and reports the distance', () => {
    const quote = quoteDelivery(near);
    expect(quote.distanceKm).toBeLessThan(1);
    expect(quote.fare.riderPayoutPoisha).toBeGreaterThan(0);
  });

  it('refuses a trip beyond the delivery radius instead of quoting it', () => {
    // Dhaka to Sylhet, roughly 195 km.
    expect(() =>
      quoteDelivery({
        storeLat: 23.8103,
        storeLng: 90.4125,
        addressLat: 24.8949,
        addressLng: 91.8687,
      }),
    ).toThrow(/delivers up to/i);
  });

  it('adds no surge when the zone is quiet', () => {
    const quote = quoteDelivery({ ...near, activeOrdersInZone: 0, activeRidersInZone: 0 });
    expect(quote.fare.surgeMultiplier).toBe(1);
    expect(quote.fare.weatherPremiumPoisha).toBe(0);
  });
});

describe('cart', () => {
  it('returns an empty cart, not a 404, for a customer who has never shopped', async () => {
    stub([{ match: /undal_carts/, body: [] }]);
    const cart = await getCart(db(), UID);
    expect(cart.lines).toEqual([]);
    expect(cart.canCheckout).toBe(false);
    expect(cart.blockedReason).toMatch(/empty/i);
  });

  it('marks a line unavailable when its dish has been taken off the menu', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [
          { id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 22000 },
        ],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 22000, { available: false })] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    expect(cart.lines[0]!.available).toBe(false);
    expect(cart.canCheckout).toBe(false);
    expect(cart.blockedReason).toMatch(/no longer available/i);
  });

  it('reports a price change as stale, and totals the new price', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 2, unit_price_poisha: 20000 }],
      },
      // The vendor raised it from 200 to 220 after the item went in the cart.
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 22000)] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    expect(cart.stale).toBe(true);
    expect(cart.lines[0]!.unitPricePoisha).toBe(22000);
    expect(cart.lines[0]!.lineTotalPoisha).toBe(44000);
    expect(cart.subtotalPoisha).toBe(44000);
  });

  it('computes the small-order fee on the recomputed subtotal', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 15000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 15000)] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    // 150 BDT is above the 100 BDT threshold: the 25 BDT fee applies.
    expect(cart.smallOrderFeePoisha).toBe(2500);
  });

  it('refuses an item from another store with a sentence, before writing', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: OTHER_STORE }] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 20000)] },
    ]);

    await expect(setCartItem(db(), UID, { itemId: TEHARI, qty: 1 })).rejects.toThrow(
      /another store/i,
    );
  });

  it('refuses a sold-out item', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 20000, { available: false })] },
    ]);

    await expect(setCartItem(db(), UID, { itemId: TEHARI, qty: 1 })).rejects.toThrow(/sold out/i);
  });

  it('deletes the line when the quantity reaches zero', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 20000)] },
      {
        // The line is found by reading the cart, not by a PostgREST filter: a line's
        // identity is the *set* of options it carries, which a filter cannot express.
        match: /undal_cart_items\?.*cart_id=eq/,
        body: [{ id: 'line-1', cart_id: CART, item_id: TEHARI, qty: 2, unit_price_poisha: 20000 }],
      },
      { method: 'DELETE', match: /undal_cart_items/, body: [] },
      // `setCartItem` returns the re-read cart, which reads the store's name.
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    await setCartItem(db(), UID, { itemId: TEHARI, qty: 0 });

    const deletion = requests.find((entry) => entry.method === 'DELETE');
    expect(deletion?.url).toContain('id=eq.line-1');
  });

  it('clears the lines before clearing the store, which is the order the trigger requires', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      { method: 'DELETE', match: /undal_cart_items/, body: [] },
      { method: 'PATCH', match: /undal_carts/, body: [] },
    ]);

    await clearCart(db(), UID);

    const deleteAt = requests.findIndex((entry) => entry.method === 'DELETE');
    const patchAt = requests.findIndex((entry) => entry.method === 'PATCH');
    expect(deleteAt).toBeGreaterThanOrEqual(0);
    expect(patchAt).toBeGreaterThan(deleteAt);
  });
});

describe('readCartForCheckout', () => {
  const cartStubs = (items: unknown[], menu: unknown[]) => [
    { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
    { match: /undal_cart_items/, body: items },
    { match: /undal_menu_items\?/, body: menu },
  ];

  it('prices from the stored line, which only the database wrote', async () => {
    // The stored `unit_price_poisha` is set by the trigger and `reprice_cart_line`, never by
    // a client. Checkout must use it rather than re-deriving from the menu: the row was
    // priced when the customer chose, and a vendor raising a price this second must not
    // change a bill the customer is looking at. A 99999 here comes back as 99999 — that is
    // the contract, and the `stale` flag on the cart is what warns them.
    stub(
      cartStubs(
        [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 2, unit_price_poisha: 99999 }],
        [dish(TEHARI, 22000)],
      ),
    );

    const { lines } = await readCartForCheckout(db(), UID);
    expect(lines[0]!.unitPricePoisha).toBe(99999);
    expect(lines[0]!.qty).toBe(2);
  });

  it('refuses when a dish has left the menu rather than dropping the line', async () => {
    stub(
      cartStubs(
        [
          { id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 22000 },
          { id: 'b', cart_id: CART, item_id: BORHANI, qty: 1, unit_price_poisha: 3000 },
        ],
        [dish(TEHARI, 22000)],
      ),
    );

    await expect(readCartForCheckout(db(), UID)).rejects.toThrow(/no longer on the menu/i);
  });

  it('refuses a sold-out dish at checkout even if it was available while shopping', async () => {
    stub(
      cartStubs(
        [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 22000 }],
        [dish(TEHARI, 22000, { available: false })],
      ),
    );

    await expect(readCartForCheckout(db(), UID)).rejects.toThrow(/sold out/i);
  });

  it('refuses an empty cart', async () => {
    stub([{ match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: null }] }]);
    await expect(readCartForCheckout(db(), UID)).rejects.toThrow(/empty/i);
  });
});

describe('priceCheckout — the money identity', () => {
  it('allocates every poisha of the total, with zero residual', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 25000)] },
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_addresses/, body: [addressRow()] },
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null });

    // Worked example C from 04 §7: subtotal 250 BDT.
    expect(priced.economics.subtotalPoisha).toBe(25000);
    expect(priced.economics.smallOrderFeePoisha).toBe(2500);
    expect(priced.economics.commissionPoisha).toBe(3750);
    expect(priced.economics.taxPoisha).toBe(1250);
    expect(priced.economics.riderBonusPoisha).toBe(750);
    expect(priced.economics.vendorNetPoisha).toBe(20500);
    expect(priced.economics.platformNetPoisha).toBe(5750);
    expect(allocationResidual(priced.economics)).toBe(0);
  });

  it('refuses someone else’s address as a 404, not a 403', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 25000)] },
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_addresses/, body: [addressRow({ uid: 'someone-else' })] },
    ]);

    // Distinguishing "not yours" from "does not exist" tells a stranger which
    // address ids are real.
    await expect(
      priceCheckout(db(), UID, { addressId: ADDRESS, promoId: null }),
    ).rejects.toThrow(/no such address/i);
  });

  it('refuses a promo belonging to another store', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 25000)] },
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_addresses/, body: [addressRow()] },
      {
        match: /undal_promos/,
        body: [
          {
            id: 'p1',
            store_id: OTHER_STORE,
            discount_pct: 20,
            starts_at: '2026-01-01T00:00:00Z',
            ends_at: '2027-01-01T00:00:00Z',
            active: true,
          },
        ],
      },
    ]);

    await expect(
      priceCheckout(db(), UID, { addressId: ADDRESS, promoId: 'p1' }),
    ).rejects.toThrow(/another store/i);
  });

  it('applies a percentage discount to the subtotal, before commission and tax', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 25000)] },
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_addresses/, body: [addressRow()] },
      {
        match: /undal_promos/,
        body: [
          {
            id: 'p1',
            store_id: STORE,
            discount_pct: 10,
            starts_at: '2026-01-01T00:00:00Z',
            ends_at: '2027-01-01T00:00:00Z',
            active: true,
          },
        ],
      },
    ]);

    const priced = await priceCheckout(db(), UID, { addressId: ADDRESS, promoId: 'p1' });
    // 10% of 250 BDT = 25 BDT off, so 225 BDT of taxable subtotal.
    expect(priced.economics.discountPoisha).toBe(2500);
    expect(priced.economics.subtotalPoisha).toBe(22500);
    expect(priced.economics.commissionPoisha).toBe(3375);
    expect(allocationResidual(priced.economics)).toBe(0);
  });
});

/* ------------------------------------------------------------------------- */
/* R34 — a cart line that is a chosen option                                 */
/* ------------------------------------------------------------------------- */

describe('cart lines with variants', () => {
  const FULL = '77777777-7777-4777-8777-777777777777';

  it('prices the line from the menu plus the option, and names the option', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [
          {
            id: 'a',
            cart_id: CART,
            item_id: TEHARI,
            qty: 1,
            unit_price_poisha: 22000,
            variant_id: FULL,
          },
        ],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_menu_variants/, body: [{ id: FULL, name: 'Full', price_delta_poisha: 6000, available: true }] },
      { match: /undal_menu_variant_groups/, body: [] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    // The line shows what the customer pays for what they chose: 16000 + 6000. The
    // comparison that decides `stale` uses the same sum, so this line is *not* stale.
    expect(cart.lines[0]!.unitPricePoisha).toBe(22000);
    expect(cart.lines[0]!.variantName).toBe('Full');
    expect(cart.lines[0]!.variantId).toBe(FULL);
    expect(cart.stale).toBe(false);
  });

  it('marks a line unavailable when the option was taken off the menu', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 22000, variant_id: FULL }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_menu_variants/, body: [{ id: FULL, name: 'Full', price_delta_poisha: 6000, available: false }] },
      { match: /undal_menu_variant_groups/, body: [] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    // The dish is fine; the *size* is gone. The customer must see that before paying, and
    // the line stays so they can choose again rather than losing it silently.
    expect(cart.lines[0]!.available).toBe(false);
    expect(cart.canCheckout).toBe(false);
  });

  it('blocks checkout, naming the group, when a required choice is unanswered', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 16000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_menu_variant_groups/, body: [{ item_id: TEHARI }] },
      { match: /cart_missing_choices/, body: [{ item_id: TEHARI, group_id: 'g', group_name: 'Portion' }] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    expect(cart.canCheckout).toBe(false);
    // "Choose a portion before checking out" is actionable; "cart incomplete" is not.
    expect(cart.blockedReason).toContain('portion');
  });

  it('does not ask the database about choices when no item has a group', async () => {
    stub([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
      {
        match: /undal_cart_items/,
        body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 16000 }],
      },
      { match: /undal_menu_items\?/, body: [dish(TEHARI, 16000)] },
      { match: /undal_menu_variant_groups/, body: [] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const cart = await getCart(db(), UID);
    expect(cart.canCheckout).toBe(true);
    // The most frequent authenticated request in the app must not pay a round trip for a
    // feature the cart does not use.
    expect(requests.some((request) => request.url.includes('cart_missing_choices'))).toBe(false);
  });
});

/* ------------------------------------------------------------------------- */
/* R35 — a cart line that carries its whole choice (0178)                     */
/* ------------------------------------------------------------------------- */
