/**
 * Checkout: placing an order, and the QR handshake.
 *
 * Split from `cart.test.ts` at the point where the subject changes from "what is
 * in the basket" to "what happens when it becomes an order" — and, not
 * incidentally, to stay inside the 700-line file budget.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { QUOTE_TTL_MS, verifyQr } from '../src/services/checkout.js';
import { isDuplicateKey, placeOrder } from '../src/services/order-place.js';
import { mintQrToken, sha256 } from '../src/services/tokens.js';

/**
 * Placing orders, against a scripted PostgREST.
 *
 * What is worth asserting here and nowhere else: that a repeated `clientToken`
 * produces one order and not two, that the QR token is stored only as a hash and
 * returned exactly once, and that a lost race on the unique index resolves to the
 * customer's own order rather than a 500.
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

describe('placeOrder', () => {
  const pricedStubs = (overrides: Stub[] = []) => [
    { match: /undal_carts/, body: [{ id: CART, customer_uid: UID, store_id: STORE }] },
    {
      match: /undal_cart_items/,
      body: [{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }],
    },
    { match: /undal_menu_items\?/, body: [dish(TEHARI, 25000)] },
    { match: /undal_stores\?/, body: [storeRow()] },
    { match: /undal_addresses/, body: [addressRow()] },
    ...overrides,
  ];

  const orderRow = (overrides: Record<string, unknown> = {}) => ({
    id: '88888888-8888-4888-8888-888888888888',
    customer_uid: UID,
    store_id: STORE,
    status: 'placed',
    subtotal_poisha: 25000,
    small_fee_poisha: 2500,
    delivery_fee_poisha: 4200,
    total_poisha: 31700,
    commission_poisha: 3750,
    tax_poisha: 1250,
    rider_bonus_poisha: 750,
    payment_method: 'cod',
    delivery_address: 'House 12',
    created_at: '2026-12-04T00:00:00.000Z',
    ...overrides,
  });

  it('writes the order, the lines with their names, and the history — then empties the cart', async () => {
    stub([
      ...pricedStubs(),
      { method: 'POST', match: /undal_orders$/, body: [orderRow()] },
      { method: 'POST', match: /undal_order_items/, body: [] },
      { method: 'POST', match: /undal_order_status_history/, body: [] },
      { method: 'DELETE', match: /undal_cart_items/, body: [] },
      { method: 'PATCH', match: /undal_carts/, body: [] },
    ]);

    const result = await placeOrder(db(), UID, {
      storeId: STORE,
      items: [{ itemId: TEHARI, qty: 1 }],
      addressId: ADDRESS,
      paymentMethod: 'cod',
      promoId: null,
      note: 'extra spicy',
    });

    expect(result.reused).toBe(false);
    expect(result.qrToken.length).toBe(20);

    const lineWrite = requests.find((entry) => /undal_order_items/.test(entry.url) && entry.method === 'POST');
    const line = (lineWrite?.body as Array<Record<string, unknown>>)[0]!;
    // The name is snapshotted. A later rename must not rewrite this invoice.
    expect(line['name']).toBe('Mutton Tehari');
    expect(line['line_total_poisha']).toBe(25000);
    expect(requests.some((entry) => entry.method === 'DELETE' && /undal_cart_items/.test(entry.url))).toBe(true);
  });

  it('stores only the hash of the QR token', async () => {
    stub([
      ...pricedStubs(),
      { method: 'POST', match: /undal_orders$/, body: [orderRow()] },
      { method: 'POST', match: /undal_order_items/, body: [] },
      { method: 'POST', match: /undal_order_status_history/, body: [] },
      { method: 'DELETE', match: /undal_cart_items/, body: [] },
      { method: 'PATCH', match: /undal_carts/, body: [] },
    ]);

    const result = await placeOrder(db(), UID, {
      storeId: STORE,
      items: [{ itemId: TEHARI, qty: 1 }],
      addressId: ADDRESS,
      paymentMethod: 'cod',
      promoId: null,
      note: '',
    });

    const orderWrite = requests.find((entry) => entry.method === 'POST' && /undal_orders$/.test(entry.url));
    const written = orderWrite?.body as Record<string, unknown>;
    expect(written['qr_token_hash']).toBe(await sha256(result.qrToken));
    // The token that a rider scans is never in the row.
    expect(JSON.stringify(written)).not.toContain(result.qrToken);
  });

  it('returns the existing order for a repeated client token, and mints no second QR', async () => {
    stub([
      // The first read is the idempotency lookup and it already finds a row.
      { method: 'GET', match: /client_token=eq/, body: [orderRow()] },
    ]);

    const result = await placeOrder(db(), UID, {
      storeId: STORE,
      items: [{ itemId: TEHARI, qty: 1 }],
      addressId: ADDRESS,
      paymentMethod: 'cod',
      promoId: null,
      note: '',
      clientToken: 'checkout-abc-123',
    });

    expect(result.reused).toBe(true);
    // Empty, not a fresh token: two QR codes for one bag is two riders claiming
    // one order.
    expect(result.qrToken).toBe('');
    // Nothing was written.
    expect(requests.some((entry) => entry.method === 'POST')).toBe(false);
  });

  it('resolves a lost race on the unique index into the same order', async () => {
    let lookups = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        requests.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });

        if (/client_token=eq/.test(url)) {
          lookups += 1;
          // First lookup finds nothing (the race has not resolved yet), second
          // finds the row the winning request inserted.
          return new Response(JSON.stringify(lookups === 1 ? [] : [orderRow()]), { status: 200 });
        }
        if (method === 'POST' && /undal_orders$/.test(url)) {
          return new Response('duplicate key value violates unique constraint', { status: 409 });
        }
        if (/undal_carts/.test(url)) {
          return new Response(JSON.stringify([{ id: CART, customer_uid: UID, store_id: STORE }]), { status: 200 });
        }
        if (/undal_cart_items/.test(url)) {
          return new Response(
            JSON.stringify([{ id: 'a', cart_id: CART, item_id: TEHARI, qty: 1, unit_price_poisha: 25000 }]),
            { status: 200 },
          );
        }
        if (/undal_menu_items\?/.test(url)) return new Response(JSON.stringify([dish(TEHARI, 25000)]), { status: 200 });
        if (/undal_stores\?/.test(url)) return new Response(JSON.stringify([storeRow()]), { status: 200 });
        if (/undal_addresses/.test(url)) return new Response(JSON.stringify([addressRow()]), { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );

    const result = await placeOrder(db(), UID, {
      storeId: STORE,
      items: [{ itemId: TEHARI, qty: 1 }],
      addressId: ADDRESS,
      paymentMethod: 'cod',
      promoId: null,
      note: '',
      clientToken: 'checkout-race-456',
    });

    expect(result.reused).toBe(true);
    expect(result.order.id).toBe(orderRow().id);
  });
});

describe('QR handshake', () => {
  it('mints a token with no ambiguous characters', () => {
    const token = mintQrToken();
    expect(token).toHaveLength(20);
    // No 0/O/1/l/I: a rider reading a code off a cracked phone screen should not
    // have to guess.
    expect(token).not.toMatch(/[01loi]/);
  });

  it('mints a different token every time', () => {
    expect(mintQrToken()).not.toBe(mintQrToken());
  });

  it('accepts the right token inside the window', async () => {
    const token = 'abcdefghjkmnpqrstuvwxy';
    stub([
      {
        match: /undal_orders/,
        body: [
          {
            id: 'o1',
            status: 'ready',
            qr_token_hash: await sha256(token),
            qr_expires_at: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      },
    ]);

    expect(await verifyQr(db(), 'o1', token)).toEqual({ ok: true });
  });

  it('rejects the wrong token', async () => {
    stub([
      {
        match: /undal_orders/,
        body: [
          {
            id: 'o1',
            status: 'ready',
            qr_token_hash: await sha256('right'),
            qr_expires_at: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      },
    ]);

    const result = await verifyQr(db(), 'o1', 'wrong');
    expect(result.ok).toBe(false);
  });

  it('rejects an expired token even when it matches', async () => {
    const token = 'abcdefghjkmnpqrstuvwxy';
    stub([
      {
        match: /undal_orders/,
        body: [
          {
            id: 'o1',
            status: 'ready',
            qr_token_hash: await sha256(token),
            qr_expires_at: new Date(Date.now() - 1000).toISOString(),
          },
        ],
      },
    ]);

    const result = await verifyQr(db(), 'o1', token);
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/expired/i) });
  });

  it('rejects a token that has already been used', async () => {
    const token = 'abcdefghjkmnpqrstuvwxy';
    stub([
      {
        match: /undal_orders/,
        body: [
          {
            id: 'o1',
            status: 'picked_up',
            qr_token_hash: await sha256(token),
            qr_expires_at: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      },
    ]);

    const result = await verifyQr(db(), 'o1', token);
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/already/i) });
  });
});

describe('QUOTE_TTL_MS', () => {
  it('is long enough to read the screen and short enough to mean something', () => {
    expect(QUOTE_TTL_MS).toBe(10 * 60 * 1000);
  });
});
