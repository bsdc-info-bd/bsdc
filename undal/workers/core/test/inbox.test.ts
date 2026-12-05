import { describe, expect, it } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { checkoutRoutes } from '../src/routes/checkout.js';
import { getInbox, inboxTitle } from '../src/services/inbox.js';

/**
 * The inbox — C12 — and why it is not built on the notification log.
 *
 * `undal_notifications` records FCM delivery: a message id, an attempt count, an error
 * body. It has no title and no body, so an inbox rendered from it would be invented
 * words. These tests pin the history-derived inbox instead, plus the two properties that
 * matter: one row per order, and a stranger's orders never appear.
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

const CUSTOMER = 'cust-1';

const ORDERS = [
  {
    id: 'order-1',
    order_number: 'UND-2026-000001',
    store_id: 'store-1',
    status: 'on_the_way',
    updated_at: '2026-12-04T10:20:00Z',
  },
  {
    id: 'order-2',
    order_number: 'UND-2026-000002',
    store_id: 'store-2',
    status: 'delivered',
    updated_at: '2026-12-03T10:20:00Z',
  },
  {
    id: 'order-3',
    order_number: 'UND-2026-000003',
    store_id: 'store-1',
    status: 'placed',
    updated_at: '2026-12-02T10:20:00Z',
  },
];

const HISTORY = [
  { order_id: 'order-1', to_status: 'on_the_way', reason: '', created_at: '2026-12-04T10:20:00Z' },
  { order_id: 'order-1', to_status: 'picked_up', reason: '', created_at: '2026-12-04T10:15:00Z' },
  { order_id: 'order-1', to_status: 'placed', reason: '', created_at: '2026-12-04T10:00:00Z' },
  { order_id: 'order-2', to_status: 'delivered', reason: '', created_at: '2026-12-03T10:20:00Z' },
  // order-3 has no history at all: it exists but nothing has happened to it yet.
];

function stub(responses: Array<{ match: RegExp; body: unknown }>) {
  const seen: string[] = [];
  const fetchMock = async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const match = responses.find((entry) => entry.match.test(url));
    return new Response(JSON.stringify(match?.body ?? []), { status: 200 });
  };
  globalThis.fetch = fetchMock as typeof fetch;
  return seen;
}

function db() {
  return new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
}

function script(orders: unknown[] = ORDERS, history: unknown[] = HISTORY) {
  return [
    { match: /undal_orders\?/, body: orders },
    { match: /undal_order_status_history/, body: history },
    {
      match: /undal_stores\?/,
      body: [
        { id: 'store-1', name: 'Bismillah Biryani' },
        { id: 'store-2', name: 'Chotpoti Ghor' },
      ],
    },
  ];
}

describe('the inbox', () => {
  it('makes one row per order, carrying the newest event', async () => {
    stub(script());
    const rows = await getInbox(db(), CUSTOMER);

    expect(rows).toHaveLength(2);
    const live = rows[0]!;
    expect(live.orderId).toBe('order-1');
    expect(live.title).toBe('On the way to you');
    expect(live.storeName).toBe('Bismillah Biryani');
    // Three history entries, one row: twelve updates about one delivery must not be
    // twelve rows.
    expect(live.count).toBe(3);
  });

  it('names the order number on every row, because support asks for it', async () => {
    stub(script());
    const rows = await getInbox(db(), CUSTOMER);
    expect(rows[0]!.body).toBe('Bismillah Biryani · UND-2026-000001');
  });

  it('orders the inbox by the newest event, not by the order’s age', async () => {
    stub(script());
    const rows = await getInbox(db(), CUSTOMER);
    expect(rows.map((row) => row.orderId)).toEqual(['order-1', 'order-2']);
  });

  it('skips an order nothing has happened to yet', async () => {
    stub(script());
    const rows = await getInbox(db(), CUSTOMER);
    // order-3 exists with no history. An inbox row for it would be an entry the
    // customer cannot act on, so it is left out rather than given invented words.
    expect(rows.map((row) => row.orderId)).not.toContain('order-3');
  });

  it('marks a live order unread and a finished one read, without storing a flag', async () => {
    stub(script());
    const rows = await getInbox(db(), CUSTOMER);
    expect(rows.find((row) => row.orderId === 'order-1')?.unread).toBe(true);
    // Delivered: the last message is read by the time it matters.
    expect(rows.find((row) => row.orderId === 'order-2')?.unread).toBe(false);
  });

  it('asks only for this customer’s orders', async () => {
    const seen = stub(script());
    await getInbox(db(), CUSTOMER);
    const ordersQuery = seen.find((url) => /undal_orders\?/.test(url));
    // The service-role client bypasses RLS, so this filter is the only thing standing
    // between one customer's inbox and everybody's.
    expect(ordersQuery).toContain('customer_uid=eq.cust-1');
  });

  it('answers an empty inbox for a customer with no orders, and reads nothing else', async () => {
    const seen = stub(script([], []));
    const rows = await getInbox(db(), 'new-customer');
    expect(rows).toEqual([]);
    // No history or store read: there is nothing to join against.
    expect(seen.filter((url) => /undal_order_status_history/.test(url))).toHaveLength(0);
  });

  it('has a title for every status a history row can carry', () => {
    const statuses = [
      'placed', 'confirmed', 'preparing', 'ready', 'rider_assigned',
      'picked_up', 'on_the_way', 'delivered', 'cancelled', 'refunded',
    ] as const;
    for (const status of statuses) {
      const title = inboxTitle(status);
      expect(title.length).toBeGreaterThan(3);
      expect(title).not.toContain('_');
      expect(title).not.toBe(status);
    }
  });
});

describe('the inbox route', () => {
  function app(uid = CUSTOMER) {
    const service = db();
    const deps = depsFrom(env, service, {
      verify: async (token: string) => {
        if (token !== 'good') throw new Error('bad token');
        return {
          sub: uid,
          iss: 'https://securetoken.google.com/bsdc-bd',
          aud: 'bsdc-bd',
          exp: 9_999_999_999,
          iat: 1,
        } as TokenClaims;
      },
      loadRole: async () => 'customer' as const,
    });
    const checkout = checkoutRoutes(deps);
    return createWorker({
      name: 'core',
      version: 'test',
      router: new Router().get('/inbox', checkout.inbox),
      auth: deps.auth,
    });
  }

  it('answers { data: [...] } for a signed-in customer', async () => {
    stub(script());
    const response = await app().fetch(
      new Request('https://core.test/inbox', { headers: { Authorization: 'Bearer good' } }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ title: string }> };
    expect(body.data[0]!.title).toBe('On the way to you');
  });

  it('refuses an unauthenticated read', async () => {
    stub(script());
    const response = await app().fetch(new Request('https://core.test/inbox'));
    expect(response.status).toBe(401);
  });
});
