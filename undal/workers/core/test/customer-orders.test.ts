import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { checkoutRoutes } from '../src/routes/checkout.js';
import {
  estimateEtaMinutes,
  maskPhone,
  riderPhoneVisible,
  timelineNote,
  type OrderDetailRow,
} from '../src/services/order-detail.js';
import type { HistoryRow } from '../src/services/order-detail.js';

/**
 * The customer's order detail and reviews — Response 17.
 *
 * Until this response `GET /orders/:id` answered a raw `OrderRow`: no items, no
 * timeline, no order number, no rider. Every assertion here is about the screen that
 * had nothing to draw, and about the three things it must not leak or invent —
 * another customer's order, a rider's number before pickup, and an ETA for an order
 * that is already delivered.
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

const ORDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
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

function buildApp(options: { uid?: string; role?: Role; script: Scripted[] }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? CUSTOMER),
    loadRole: async () => options.role ?? 'customer',
  });
  const checkout = checkoutRoutes(deps);

  return createWorker({
    name: 'core',
    version: 'test',
    router: new Router()
      .get('/orders/:id', checkout.get)
      .get('/reviews/reviewable', checkout.reviewable)
      .post('/reviews', checkout.review)
      .get('/orders/:id/review', checkout.reviewFor),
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

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The order row as `ORDER_DETAIL_COLUMNS` returns it. */
function orderRow(overrides: Partial<OrderDetailRow> = {}): OrderDetailRow {
  return {
    id: ORDER,
    customer_uid: CUSTOMER,
    store_id: STORE,
    rider_id: 'rider-1',
    status: 'preparing',
    subtotal_poisha: 60_000,
    small_fee_poisha: 0,
    delivery_fee_poisha: 4_500,
    total_poisha: 64_500,
    payment_method: 'cod',
    delivery_address: 'House 12, Road 5, Mirpur 10',
    delivery_lat: 23.8069,
    delivery_lng: 90.3687,
    prep_minutes: 30,
    cancel_reason: null,
    order_number: 'UND-2026-000123',
    created_at: '2026-12-04T10:00:00Z',
    updated_at: '2026-12-04T10:05:00Z',
    ...overrides,
  };
}

const ITEMS = [
  { item_id: null, name: 'Chicken Biryani', qty: 2, unit_price_poisha: 25_000, line_total_poisha: 50_000 },
  { item_id: null, name: 'Borhani', qty: 1, unit_price_poisha: 10_000, line_total_poisha: 10_000 },
];

/**
 * The history rows the detail reads. Typed as the service's own row shape so a status
 * token the switch does not know becomes a compile error here, not a blank line on a
 * timeline.
 */
const HISTORY: HistoryRow[] = [
  { from_status: null, to_status: 'placed', actor_uid: CUSTOMER, reason: '', created_at: '2026-12-04T10:00:00Z' },
  { from_status: 'placed', to_status: 'confirmed', actor_uid: 'vend-1', reason: '', created_at: '2026-12-04T10:01:00Z' },
  { from_status: 'confirmed', to_status: 'preparing', actor_uid: 'vend-1', reason: '30', created_at: '2026-12-04T10:02:00Z' },
];

const STORE_ROW = {
  id: STORE,
  owner_uid: 'vend-1',
  name: 'Bismillah Biryani',
  logo_url: 'https://cdn.test/logo.png',
  lat: 23.81,
  lng: 90.36,
  phone: '01712345678',
};

function detailScript(row: OrderDetailRow = orderRow(), rider: unknown[] = []) {
  return [
    { match: /undal_orders\?/, body: [row] },
    { match: /undal_order_items/, body: ITEMS },
    { match: /undal_order_status_history/, body: HISTORY },
    { match: /undal_stores\?/, body: [STORE_ROW] },
    { match: /undal_profiles/, body: rider },
  ];
}

describe('the customer order detail', () => {
  it('carries the items, the number and the timeline the screen needs', async () => {
    const app = buildApp({ script: detailScript() });
    const response = await call(app, `/orders/${ORDER}`);
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      number: string;
      itemCount: number;
      items: unknown[];
      timeline: Array<{ status: string; note: string }>;
      storeName: string;
      storeCoordinate: { lat: number };
    };

    expect(body.number).toBe('UND-2026-000123');
    // Three things arriving, not two lines on an invoice.
    expect(body.itemCount).toBe(3);
    expect(body.items).toHaveLength(2);
    expect(body.storeName).toBe('Bismillah Biryani');
    expect(body.storeCoordinate.lat).toBe(23.81);
    // The `preparing` note carries the promised minutes, which 0162 stores in `reason`.
    expect(body.timeline.at(-1)).toMatchObject({
      status: 'preparing',
      note: 'Cooking — ready in about 30 minutes.',
    });
  });

  it('refuses another customer’s order', async () => {
    const app = buildApp({
      uid: 'someone-else',
      script: detailScript(orderRow({ customer_uid: 'cust-1' })),
    });
    const response = await call(app, `/orders/${ORDER}`);
    expect(response.status).toBe(403);
  });

  it('hides the rider’s number until the food is in a bag', async () => {
    // `confirmed`: a rider may be assigned but is still travelling to the kitchen.
    const app = buildApp({
      script: detailScript(orderRow({ status: 'confirmed' }), [{ uid: 'rider-1', phone: '01711111111' }]),
    });
    const body = (await (await call(app, `/orders/${ORDER}`)).json()) as { riderPhone: unknown };
    expect(body.riderPhone).toBeNull();
    // And it was not even read: a stranger's number must not sit in memory early.
    expect(requests.some((request) => /undal_profiles/.test(request.url))).toBe(false);
  });

  it('reveals the rider’s number once they have collected it', async () => {
    const app = buildApp({
      script: detailScript(orderRow({ status: 'picked_up' }), [{ uid: 'rider-1', phone: '01711111111' }]),
    });
    const body = (await (await call(app, `/orders/${ORDER}`)).json()) as { riderPhone: string };
    expect(body.riderPhone).toBe('01711111111');
  });

  it('answers a delivered order with no ETA', async () => {
    const app = buildApp({ script: detailScript(orderRow({ status: 'delivered' })) });
    const body = (await (await call(app, `/orders/${ORDER}`)).json()) as { etaMinutes: unknown };
    expect(body.etaMinutes).toBeNull();
  });
});

describe('the ETA arithmetic', () => {
  const now = Date.parse('2026-12-04T10:12:00Z');

  it('counts down from the promise while cooking', () => {
    // Promised 30 at 10:02; `now` is 10:12, so ten minutes have elapsed.
    expect(estimateEtaMinutes(orderRow(), HISTORY, now)).toBe(20);
  });

  it('floors at zero for a kitchen that overran, never goes negative', () => {
    const late = now + 60 * 60 * 1000;
    expect(estimateEtaMinutes(orderRow(), HISTORY, late)).toBe(0);
  });

  it('says nothing from ready onwards, because the rest is the road', () => {
    // The tracking Worker owns the road; an ETA from here would be contradicted in
    // seconds by the map.
    for (const status of ['ready', 'rider_assigned', 'picked_up', 'on_the_way'] as const) {
      expect(estimateEtaMinutes(orderRow({ status }), HISTORY, now)).toBeNull();
    }
  });

  it('has no estimate for a finished or cancelled order', () => {
    expect(estimateEtaMinutes(orderRow({ status: 'delivered' }), HISTORY, now)).toBeNull();
    expect(estimateEtaMinutes(orderRow({ status: 'cancelled' }), HISTORY, now)).toBeNull();
  });
});

describe('the small pure pieces', () => {
  it('names the auto-cancel as the platform’s doing, not the kitchen’s', () => {
    // The most common support call in this market is "why was I cancelled"; blaming a
    // shop that never saw the order is worse than saying nothing.
    expect(timelineNote('cancelled', '')).toBe('Cancelled.');
    expect(riderPhoneVisible('picked_up')).toBe(true);
    expect(riderPhoneVisible('ready')).toBe(false);
  });

  it('masks a phone number but keeps it recognisable', () => {
    expect(maskPhone('01712345678')).toBe('0171••••78');
    expect(maskPhone('123')).toBe('123');
  });
});

describe('reviews', () => {
  const reviewRow = {
    id: 'rev-1',
    order_id: ORDER,
    customer_uid: CUSTOMER,
    store_id: STORE,
    rider_id: 'rider-1',
    stars: 5,
    text: 'Arrived hot.',
    created_at: '2026-12-04T11:00:00Z',
  };

  it('files a review for a delivered order', async () => {
    const app = buildApp({
      script: [
        { match: /undal_orders\?/, body: [{ ...orderRow({ status: 'delivered' }) }] },
        { method: 'GET', match: /undal_reviews/, body: [] },
        { method: 'POST', match: /undal_reviews/, body: [reviewRow] },
      ],
    });

    const response = await call(app, '/reviews', {
      method: 'POST',
      body: JSON.stringify({ orderId: ORDER, stars: 5, text: 'Arrived hot.' }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { stars: number; text: string };
    expect(body.stars).toBe(5);
    expect(body.text).toBe('Arrived hot.');

    const posted = requests.find((request) => request.method === 'POST');
    expect(posted?.body).toMatchObject({ order_id: ORDER, stars: 5 });
  });

  it('refuses a review for an order that has not been delivered', async () => {
    const app = buildApp({
      script: [{ match: /undal_orders\?/, body: [{ ...orderRow({ status: 'preparing' }) }] }],
    });
    const response = await call(app, '/reviews', {
      method: 'POST',
      body: JSON.stringify({ orderId: ORDER, stars: 5 }),
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('once it has been delivered');
  });

  it('refuses a second review rather than a raw unique violation', async () => {
    const app = buildApp({
      script: [
        { match: /undal_orders\?/, body: [{ ...orderRow({ status: 'delivered' }) }] },
        { match: /undal_reviews/, body: [reviewRow] },
      ],
    });
    const response = await call(app, '/reviews', {
      method: 'POST',
      body: JSON.stringify({ orderId: ORDER, stars: 4 }),
    });
    // 409, with a sentence — not a 500 the client has to decode from a PostgREST body.
    expect(response.status).toBe(409);
  });

  it('refuses a review for somebody else’s order', async () => {
    const app = buildApp({
      uid: 'stranger',
      script: [{ match: /undal_orders\?/, body: [{ ...orderRow({ status: 'delivered' }) }] }],
    });
    const response = await call(app, '/reviews', {
      method: 'POST',
      body: JSON.stringify({ orderId: ORDER, stars: 1 }),
    });
    expect(response.status).toBe(403);
  });

  it('rejects a star count outside one to five before any read', async () => {
    const app = buildApp({ script: [] });
    const response = await call(app, '/reviews', {
      method: 'POST',
      body: JSON.stringify({ orderId: ORDER, stars: 0 }),
    });
    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  it('lists reviewable orders with the review already filed', async () => {
    const app = buildApp({
      script: [
        {
          match: /undal_orders\?/,
          body: [
            {
              id: ORDER,
              store_id: STORE,
              rider_id: 'rider-1',
              total_poisha: 64_500,
              order_number: 'UND-2026-000123',
              status: 'delivered',
              updated_at: '2026-12-04T11:00:00Z',
            },
          ],
        },
        { match: /undal_reviews/, body: [reviewRow] },
        { match: /undal_stores\?/, body: [{ id: STORE, name: 'Bismillah Biryani' }] },
      ],
    });

    const response = await call(app, '/reviews/reviewable');
    const body = (await response.json()) as {
      data: Array<{ orderNumber: string; storeName: string; review: { stars: number } | null }>;
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.orderNumber).toBe('UND-2026-000123');
    expect(body.data[0]?.storeName).toBe('Bismillah Biryani');
    expect(body.data[0]?.review?.stars).toBe(5);
  });

  it('answers an empty reviewable list for a customer with no orders', async () => {
    const app = buildApp({ script: [{ match: /undal_orders\?/, body: [] }] });
    const response = await call(app, '/reviews/reviewable');
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: unknown[] }).data).toEqual([]);
  });

  it('answers { review: null } rather than a 404 the form must catch', async () => {
    const app = buildApp({ script: [{ match: /undal_reviews/, body: [] }] });
    const response = await call(app, `/orders/${ORDER}/review`);
    expect(response.status).toBe(200);
    expect((await response.json()) as { review: unknown }).toEqual({ review: null });
  });
});
