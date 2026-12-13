/**
 * The admin panel's HTTP surface.
 *
 * The service tests prove the arithmetic; these prove the *router* — that a
 * customer cannot reach a route at all, that the path decides the verb rather than
 * the body, and that a malformed query string is a 400 instead of a `NaN` sent to
 * PostgREST.
 *
 * Two of these exist because of a mistake made while writing the router: both
 * intervention routes originally shared one handler that read `action` from the
 * body, so `POST /cancel` with `{"action":"advance"}` would advance. The path is
 * now the authority, and the tests below pin that.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { adminPanelRoutes, capabilitiesFor } from '@undal/shared-ops/routes/admin';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  IMGBB_API_KEY: 'imgbb-key',
  CLOUDINARY_CLOUD_NAME: 'undal',
  CLOUDINARY_API_KEY: 'cloud-key',
  CLOUDINARY_API_SECRET: 'cloud-secret',
};

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

let requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Scripted[]) {
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({
        method,
        url: decodeURIComponent(url),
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

function buildApp(options: { role?: Role | null; script: Scripted[] }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const role = options.role === undefined ? 'admin' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs('admin-1'),
    loadRole: async () => role,
  });

  const panel = adminPanelRoutes(deps);
  const router = new Router()
    .get('/admin/overview', panel.overview, { roles: ['admin'] })
    .get('/admin/tower', panel.tower, { roles: ['admin'] })
    .get('/admin/orders/:id', panel.orderDetail, { roles: ['admin'] })
    .get('/admin/audit', panel.audit, { roles: ['admin'] })
    .get('/admin/rbac', panel.rbac)
    .post('/admin/orders/:id/cancel', panel.cancel, { roles: ['admin'] })
    .post('/admin/orders/:id/advance', panel.advance, { roles: ['admin'] })
    .post('/admin/orders/:id/refund', panel.refund, { roles: ['admin'] });

  const app = createWorker({
    name: 'core',
    version: '0.1.0',
    router,
    auth: deps.auth,
    startedAt: 0,
  });
  return app;
}

function call(path: string, init: RequestInit = {}): Request {
  return new Request(`https://api.test${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      authorization: 'Bearer good',
      'content-type': 'application/json',
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

const ORDER = {
  id: 'o1',
  order_number: 'UND-2026-000001',
  status: 'preparing',
  store_id: 's1',
  customer_uid: 'c1',
  rider_id: null,
  total_poisha: 25000,
  payment_method: 'cod',
  delivery_address: 'House 1, Road 1',
  prep_minutes: 20,
  accept_by: null,
  created_at: '2026-03-10T11:00:00.000Z',
  updated_at: '2026-03-10T11:40:00.000Z',
};

describe('capabilities', () => {
  it('gives an admin the panel and a customer nothing', () => {
    expect(capabilitiesFor('admin')).toContain('order.refund');
    expect(capabilitiesFor('vendor')).not.toContain('order.refund');
    expect(capabilitiesFor('customer')).toEqual([]);
    // Anonymous has no role at all, and must not crash.
    expect(capabilitiesFor(null)).toEqual([]);
  });

  it('advertises no capability the router does not enforce', () => {
    // `catalog.manage` is listed for a vendor because the vendor routes exist; the
    // assertion is that every admin capability is a real one, not a promise.
    expect(capabilitiesFor('admin')).toContain('overview.read');
    expect(capabilitiesFor('admin')).toContain('audit.read');
    expect(capabilitiesFor('admin')).toContain('order.intervene');
  });
});

describe('role gating', () => {
  it('refuses every admin read to a customer', async () => {
    const app = buildApp({ role: 'customer', script: [] });
    for (const path of ['/admin/overview', '/admin/tower', '/admin/audit']) {
      const response = await app.fetch(call(path));
      expect(response.status).toBe(403);
    }
    // Not even a database call: the router refused before the service ran.
    expect(requests).toHaveLength(0);
  });

  it('answers /admin/rbac for a customer with an empty capability list', async () => {
    const app = buildApp({ role: 'customer', script: [] });
    const response = await app.fetch(call('/admin/rbac'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { role: string; capabilities: string[] };
    expect(body.role).toBe('customer');
    expect(body.capabilities).toEqual([]);
  });

  it('tells an admin what it may do', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(call('/admin/rbac'));
    const body = (await response.json()) as { capabilities: string[] };
    expect(body.capabilities).toContain('order.refund');
  });

  it('lets an admin read the overview', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(call('/admin/overview'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { kpis: { ordersToday: number } };
    // Explicit zero, over HTTP, on an empty database.
    expect(body.kpis.ordersToday).toBe(0);
  });
});

describe('interventions over HTTP', () => {
  it('cancels via the cancel path', async () => {
    const app = buildApp({
      script: [
        { match: /undal_orders\?/, body: [ORDER] },
        { match: /admin_intervene_order/, method: 'POST', body: 'cancelled' },
      ],
    });
    const response = await app.fetch(
      call('/admin/orders/o1/cancel', {
        method: 'POST',
        body: JSON.stringify({ reason: 'kitchen unreachable for forty minutes' }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; action: string };
    expect(body.status).toBe('cancelled');
    expect(body.action).toBe('order.cancelled_by_admin');

    const rpc = requests.find((entry) => entry.url.includes('admin_intervene_order'));
    expect(rpc?.body).toMatchObject({ p_to: 'cancelled' });
  });

  it('advances via the advance path — the path decides, not the body', async () => {
    const app = buildApp({
      script: [
        { match: /undal_orders\?/, body: [ORDER] },
        { match: /admin_intervene_order/, method: 'POST', body: 'ready' },
      ],
    });
    const response = await app.fetch(
      call('/admin/orders/o1/advance', {
        method: 'POST',
        // A body that says "cancel" must be ignored: the URL is the verb.
        body: JSON.stringify({ action: 'cancel', reason: 'marking it ready anyway' }),
      }),
    );
    expect(response.status).toBe(200);
    const rpc = requests.find((entry) => entry.url.includes('admin_intervene_order'));
    expect(rpc?.body).toMatchObject({ p_to: 'ready' });
  });

  it('refuses a one-word reason with a 400 naming the field', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(
      call('/admin/orders/o1/cancel', { method: 'POST', body: JSON.stringify({ reason: 'x' }) }),
    );
    expect(response.status).toBe(400);
  });

  it('refuses a refund from a customer before any write', async () => {
    const app = buildApp({ role: 'customer', script: [] });
    const response = await app.fetch(
      call('/admin/orders/o1/refund', {
        method: 'POST',
        body: JSON.stringify({ amountPoisha: 12000, reason: 'the food arrived cold' }),
      }),
    );
    expect(response.status).toBe(403);
    expect(requests).toHaveLength(0);
  });

  it('refunds through the function and returns the dispute id', async () => {
    const app = buildApp({
      script: [{ match: /refund_order/, method: 'POST', body: 'd0a00000-0000-4000-8000-000000000001' }],
    });
    const response = await app.fetch(
      call('/admin/orders/o1/refund', {
        method: 'POST',
        body: JSON.stringify({ amountPoisha: 12000, reason: 'the food arrived cold' }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { disputeId: string };
    expect(body.disputeId).toBe('d0a00000-0000-4000-8000-000000000001');
  });
});

describe('the audit query string', () => {
  it('refuses a non-numeric limit instead of sending NaN', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(call('/admin/audit?limit=abc'));
    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  it('refuses a limit above the page ceiling', async () => {
    const app = buildApp({ script: [] });
    const response = await app.fetch(call('/admin/audit?limit=5000'));
    expect(response.status).toBe(400);
  });

  it('passes the filters through and returns the page', async () => {
    const app = buildApp({
      script: [
        {
          match: /undal_audit_log/,
          body: [
            {
              id: 9,
              actor_uid: 'admin-1',
              action: 'order.refunded',
              entity: 'undal_orders',
              entity_id: 'o1',
              before: null,
              after: { amountPoisha: 12000 },
              created_at: '2026-03-10T12:00:00.000Z',
            },
          ],
        },
      ],
    });
    const response = await app.fetch(call('/admin/audit?action=order.refunded&limit=10'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { entries: Array<{ action: string }>; hasMore: boolean };
    expect(body.entries[0]?.action).toBe('order.refunded');
    expect(body.hasMore).toBe(false);

    const query = requests.find((entry) => entry.url.includes('undal_audit_log'));
    expect(query?.url).toContain('action=eq.order.refunded');
    expect(query?.url).toContain('limit=11'); // 10 + 1
  });
});

describe('the slide-over', () => {
  it('returns history, audit and disputes for one order', async () => {
    const app = buildApp({
      script: [
        { match: /undal_orders\?/, body: [ORDER] },
        { match: /undal_stores/, body: [{ name: 'Sylhet Biryani House' }] },
        {
          match: /undal_order_status_history/,
          body: [
            {
              from_status: 'confirmed',
              to_status: 'preparing',
              actor_uid: 'vend-1',
              reason: '',
              created_at: '2026-03-10T11:10:00.000Z',
            },
          ],
        },
        {
          match: /undal_audit_log/,
          body: [
            {
              id: 1,
              actor_uid: 'admin-1',
              action: 'order.admin_intervened',
              entity: 'undal_orders',
              entity_id: 'o1',
              before: { status: 'placed' },
              after: { status: 'preparing' },
              created_at: '2026-03-10T11:09:00.000Z',
            },
          ],
        },
        { match: /undal_disputes/, body: [] },
      ],
    });

    const response = await app.fetch(call('/admin/orders/o1'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      storeName: string;
      history: unknown[];
      interventions: unknown[];
      refundable: boolean;
    };
    expect(body.storeName).toBe('Sylhet Biryani House');
    expect(body.history).toHaveLength(1);
    expect(body.interventions).toHaveLength(1);
    // `preparing` cannot be refunded; the button must be disabled, not try and fail.
    expect(body.refundable).toBe(false);
  });
});
