import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { checkoutRoutes } from '../src/routes/checkout.js';

/**
 * The cart's HTTP surface for a line's whole choice — Response 35.
 *
 * `cart.test.ts` proves the service's arithmetic and its refusals. This file proves the two
 * things only the route can get wrong: the *body* a client may send (a `selections` array,
 * bounded, with uuid ids) and the note endpoint's own contract — 280 characters, a 404 for a
 * line in someone else's cart, and a `null` that clears rather than an empty string that
 * renders a blank line on a kitchen ticket.
 */

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  IMGBB_API_KEY: 'imgbb-key',
  CLOUDINARY_CLOUD_NAME: 'undal',
  CLOUDINARY_API_KEY: 'cloud-key',
  CLOUDINARY_API_SECRET: 'cloud-secret',
};

const CART = '11111111-1111-4111-8111-111111111111';
const STORE = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const LINE = '44444444-4444-4444-8444-444444444444';
const PORTION = '55555555-5555-4555-8555-555555555555';
const DRINK = '66666666-6666-4666-8666-666666666666';
const FULL = '77777777-7777-4777-8777-777777777777';
const BORHANI = '88888888-8888-4888-8888-888888888888';
const CUSTOMER = 'cust-1';

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Scripted[]) {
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

const verifyAs = (uid: string) => async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return {
    sub: uid,
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
  } as TokenClaims;
};

function buildApp(script: Scripted[]) {
  stub(script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const deps = depsFrom(env, service, {
    verify: verifyAs(CUSTOMER),
    loadRole: async (): Promise<Role> => 'customer',
  });
  const checkout = checkoutRoutes(deps);

  return createWorker({
    name: 'core',
    version: 'test',
    router: new Router()
      .get('/cart', checkout.getCart)
      .put('/cart/items', checkout.setItem)
      .put('/cart/lines/:lineId/note', checkout.setNote),
    auth: deps.auth,
  });
}

async function call(app: ReturnType<typeof buildApp>, path: string, init: RequestInit = {}) {
  return app.fetch(
    new Request(`https://core.test${path}`, {
      ...init,
      headers: {
        Authorization: 'Bearer good',
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    }),
  );
}

/** What the cart route needs in order to answer at all. */
const cartStubs = (): Scripted[] => [
  { match: /undal_carts/, body: [{ id: CART, customer_uid: CUSTOMER, store_id: STORE }] },
  {
    match: /undal_cart_items\?/,
    body: [{ id: LINE, cart_id: CART, item_id: ITEM, qty: 1, unit_price_poisha: 16000, note: null }],
  },
  {
    match: /undal_menu_items/,
    body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', image_url: '', price_poisha: 16000, available: true }],
  },
  { match: /undal_cart_item_selections/, body: [] },
  { match: /undal_menu_variant_groups/, body: [] },
  {
    match: /undal_stores/,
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
        area: 'Zindabazar',
        min_order_poisha: 5000,
        prep_minutes: 20,
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PUT /cart/items — the body a client may send', () => {
  it('accepts a whole choice and stores one row per group', async () => {
    const app = buildApp([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: CUSTOMER, store_id: STORE }] },
      {
        match: /undal_menu_items/,
        body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', image_url: '', price_poisha: 16000, available: true }],
      },
      {
        match: /undal_menu_variants/,
        body: [
          {
            id: FULL,
            name: 'Full',
            price_delta_poisha: 6000,
            available: true,
            position: 0,
            group_id: PORTION,
            group: { id: PORTION, name: 'Portion', item_id: ITEM, position: 0, required: true },
          },
          {
            id: BORHANI,
            name: 'Borhani',
            price_delta_poisha: 3000,
            available: true,
            position: 0,
            group_id: DRINK,
            group: { id: DRINK, name: 'Drink', item_id: ITEM, position: 1, required: false },
          },
        ],
      },
      { match: /undal_cart_items\?/, body: [] },
      { method: 'POST', match: /undal_cart_items$/, body: [{ id: LINE }] },
      { match: /undal_cart_item_selections/, body: [] },
      { method: 'POST', match: /rpc\/reprice_cart_line/, body: 25000 },
      ...cartStubs(),
    ]);

    const response = await call(app, '/cart/items', {
      method: 'PUT',
      body: JSON.stringify({
        itemId: ITEM,
        qty: 2,
        selections: [
          { groupId: PORTION, variantId: FULL },
          { groupId: DRINK, variantId: BORHANI },
        ],
        note: 'no onions',
      }),
    });

    expect(response.status).toBe(200);
    const posted = requests.find(
      (entry) => entry.method === 'POST' && entry.url.includes('undal_cart_item_selections'),
    );
    expect(posted).toBeDefined();
    expect(posted!.body).toHaveLength(2);
  });

  it('refuses a body whose ids are not uuids, rather than sending them to PostgREST', async () => {
    const app = buildApp([]);
    const response = await call(app, '/cart/items', {
      method: 'PUT',
      body: JSON.stringify({ itemId: 'not-a-uuid', qty: 1 }),
    });

    expect(response.status).toBe(400);
    // Nothing reached the database: a malformed id must not become a query string.
    expect(requests).toHaveLength(0);
  });

  it('refuses more than twelve choices on one line', async () => {
    const app = buildApp([]);
    const response = await call(app, '/cart/items', {
      method: 'PUT',
      body: JSON.stringify({
        itemId: ITEM,
        qty: 1,
        selections: Array.from({ length: 13 }, (_, index) => ({
          groupId: PORTION,
          variantId: `7777777${index % 10}-7777-4777-8777-77777777777${index % 10}`,
        })),
      }),
    });

    // Twelve is already more groups than any real dish; the cap exists so a hostile body
    // cannot become a thousand-row insert.
    expect(response.status).toBe(400);
  });

  it('refuses a note longer than 280 characters', async () => {
    const app = buildApp([]);
    const response = await call(app, '/cart/items', {
      method: 'PUT',
      body: JSON.stringify({ itemId: ITEM, qty: 1, note: 'x'.repeat(281) }),
    });

    expect(response.status).toBe(400);
  });
});

describe('PUT /cart/lines/:lineId/note', () => {
  it('writes the trimmed note and answers with the recomputed cart', async () => {
    const app = buildApp(cartStubs());
    const response = await call(app, `/cart/lines/${LINE}/note`, {
      method: 'PUT',
      body: JSON.stringify({ note: '  extra raita  ' }),
    });

    expect(response.status).toBe(200);
    const patch = requests.find(
      (entry) => entry.method === 'PATCH' && entry.url.includes('undal_cart_items'),
    );
    expect(patch!.body).toEqual({ note: 'extra raita' });
  });

  it('clears with null instead of storing an empty string', async () => {
    const app = buildApp(cartStubs());
    const response = await call(app, `/cart/lines/${LINE}/note`, {
      method: 'PUT',
      body: JSON.stringify({ note: null }),
    });

    expect(response.status).toBe(200);
    const patch = requests.find(
      (entry) => entry.method === 'PATCH' && entry.url.includes('undal_cart_items'),
    );
    expect(patch!.body).toEqual({ note: null });
  });

  it('answers 404 for a line in another customer’s cart', async () => {
    // Not a 403: distinguishing "not yours" from "does not exist" tells a stranger which
    // line ids are real.
    const app = buildApp([
      { match: /undal_carts/, body: [{ id: CART, customer_uid: CUSTOMER, store_id: STORE }] },
      { match: /undal_cart_items\?/, body: [] },
    ]);

    const response = await call(app, `/cart/lines/${LINE}/note`, {
      method: 'PUT',
      body: JSON.stringify({ note: 'hi' }),
    });

    expect(response.status).toBe(404);
  });

  it('refuses an over-long note with a 400, before any write', async () => {
    const app = buildApp(cartStubs());
    const response = await call(app, `/cart/lines/${LINE}/note`, {
      method: 'PUT',
      body: JSON.stringify({ note: 'x'.repeat(400) }),
    });

    expect(response.status).toBe(400);
    expect(requests.some((entry) => entry.method === 'PATCH')).toBe(false);
  });

  it('requires a token, because a note is the customer’s instruction', async () => {
    const app = buildApp(cartStubs());
    const response = await app.fetch(
      new Request(`https://core.test/cart/lines/${LINE}/note`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'hi' }),
      }),
    );

    expect(response.status).toBe(401);
  });
});
