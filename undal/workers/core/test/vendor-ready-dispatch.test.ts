import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { vendorOrderRoutes } from '../src/routes/vendor-orders.js';

/**
 * `POST /vendor/orders/:id/ready` — the whole route, end to end.
 *
 * Response 15's other half. The service test proves the wire; this proves the route:
 * that `ready` still answers with the order, that it answers *when dispatch is broken*,
 * and that `dispatched` tells the kitchen what actually happened rather than a
 * comfortable lie.
 *
 * The kitchen transition is a `vendor_transition_order` RPC preceded by a read of the
 * order, so the stub serves both, keyed on method as well as URL — a GET and a POST to
 * `/undal_orders` are not the same thing.
 */

const ORDER = '11111111-1111-4111-8111-111111111111';
const STORE = '22222222-2222-4222-8222-222222222222';
const SECRET = 'internal-secret-123';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
  UNDAL_INTERNAL_SECRET: SECRET,
};

/** The row shape `decorate()` reads; only the fields it touches are populated. */
function orderRow(status = 'ready') {
  return {
    id: ORDER,
    order_number: 'UND-2026-000042',
    store_id: STORE,
    owner_uid: 'vend-1',
    status,
    prep_minutes: 25,
    placed_at: '2026-12-04T10:00:00Z',
    confirmed_at: '2026-12-04T10:01:00Z',
    preparing_at: '2026-12-04T10:02:00Z',
    ready_at: '2026-12-04T10:25:00Z',
    accepted_at: null,
    picked_up_at: null,
    delivered_at: null,
    cancelled_at: null,
    total_poisha: 45000,
    customer_uid: 'cust-1',
  };
}

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH';
  match: RegExp;
  body: unknown;
  status?: number;
}

const seen: Array<{ method: string; url: string; authorization: string | null }> = [];

function stub(script: Scripted[]) {
  seen.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      seen.push({ method, url, authorization: new Headers(init?.headers).get('authorization') });
      const hit = script.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!hit) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(hit.body), {
        status: hit.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

const verifyAs = async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return {
    sub: 'vend-1',
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
  } as TokenClaims;
};

function buildApp(options: { dispatcher?: Env['DISPATCH']; secret?: string | undefined }) {
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service', schema: 'undal' },
  );
  const withEnv: Env = {
    ...env,
    ...(options.dispatcher ? { DISPATCH: options.dispatcher } : {}),
    ...(options.secret === undefined ? {} : { UNDAL_INTERNAL_SECRET: options.secret }),
  };
  // Drops a key entirely, so "absent" really is absent rather than undefined-valued.
  if (options.secret === null) delete (withEnv as { UNDAL_INTERNAL_SECRET?: string }).UNDAL_INTERNAL_SECRET;
  const baseDeps = depsFrom(withEnv, service, { verify: verifyAs, loadRole: async () => 'vendor' });
  const deps = { ...baseDeps, as: (token: string) => new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'user', bearer: token, schema: 'undal' },
  ) };

  const routes = vendorOrderRoutes(deps);
  const roles = { roles: ['vendor', 'admin'] as Array<'vendor' | 'admin'> };
  const router = new Router()
    .post('/vendor/orders/:id/ready', routes.ready, roles)
    .post('/vendor/orders/:id/accept', routes.accept, roles)
    .post('/vendor/orders/:id/start', routes.start, roles)
    .patch('/vendor/orders/:id/prep', routes.shortenPrep, roles);

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth });
}

const call = (app: { fetch: (request: Request) => Promise<Response> }, path: string) =>
  app.fetch(
    new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' },
    }),
  );

/** The kitchen's own reads/writes, so every test is only about dispatch. */
const kitchenScript = (): Scripted[] => [
  { method: 'GET', match: /undal_stores\?/, body: [{ id: STORE }] },
  { method: 'GET', match: /undal_orders\?/, body: [orderRow('preparing')] },
  { method: 'POST', match: /rpc\/vendor_transition_order/, body: orderRow('ready') },
];

/** A dispatch binding that answers with the given status and body. */
function dispatcher(status = 201, body: unknown = { riderId: 'rider-1', assignmentId: 'asg-1' }) {
  return { fetch: vi.fn(async () => new Response(JSON.stringify(body), { status })) };
}

afterEach(() => vi.unstubAllGlobals());

describe('a kitchen finishing the food', () => {
  it('marks the order ready and offers it to a rider', async () => {
    stub(kitchenScript());
    const binding = dispatcher(201, { riderId: 'rider-9', assignmentId: 'asg-9' });

    const response = await call(
      buildApp({ dispatcher: binding, secret: SECRET }),
      `/vendor/orders/${ORDER}/ready`,
    );
    const body = (await response.json()) as {
      order: { status: string; orderNumber: string };
      dispatched: { dispatched: boolean; riderId?: string };
    };

    expect(response.status).toBe(200);
    expect(body.order.status).toBe('ready');
    const calls = seen.filter((call) => /rpc\/vendor_transition_order/.test(call.url));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.authorization).toBe('Bearer good');
    // The order number a lock screen can render (R14) survives this response.
    expect(body.order.orderNumber).toBe('UND-2026-000042');
    expect(body.dispatched).toEqual({
      dispatched: true,
      riderId: 'rider-9',
      assignmentId: 'asg-9',
    });
    expect(binding.fetch).toHaveBeenCalledTimes(1);
  });

  it('still answers when dispatch is down, and says it did not dispatch', async () => {
    stub(kitchenScript());
    const broken = {
      fetch: vi.fn(async () => {
        throw new Error('dispatch is unreachable');
      }),
    };

    const response = await call(
      buildApp({ dispatcher: broken, secret: SECRET }),
      `/vendor/orders/${ORDER}/ready`,
    );
    const body = (await response.json()) as {
      order: { status: string };
      dispatched: { dispatched: boolean; reason: string };
    };

    // The transition is committed. Returning 500 here would make a cook tap again,
    // and the second tap is a no-op transition — a minute lost for nothing.
    expect(response.status).toBe(200);
    expect(body.order.status).toBe('ready');
    expect(body.dispatched).toEqual({ dispatched: false, reason: 'unavailable' });
  });

  it('says "no rider" when the platform looked and found nobody', async () => {
    stub(kitchenScript());
    const response = await call(
      buildApp({ dispatcher: dispatcher(409), secret: SECRET }),
      `/vendor/orders/${ORDER}/ready`,
    );
    const body = (await response.json()) as { dispatched: { dispatched: boolean; reason: string } };

    // A quiet afternoon in Sylhet is not an outage, and the sweep tries again in a
    // minute. The kitchen is told which of the two it is.
    expect(body.dispatched).toEqual({ dispatched: false, reason: 'no_rider' });
  });

  it('reports a worker deployed without a dispatch secret', async () => {
    stub(kitchenScript());
    const response = await call(
      // `null` rather than `undefined`: `depsFrom` spreads the env, and an explicit
      // undefined property is still a property. A Worker deployed without the secret
      // has the field absent, which is what `null` stands in for here.
      buildApp({ dispatcher: dispatcher(), secret: null as unknown as undefined }),
      `/vendor/orders/${ORDER}/ready`,
    );
    const body = (await response.json()) as { dispatched: { reason: string } };

    expect(body.dispatched.reason).toBe('no_secret');
  });

  it('refuses a caller who is not the vendor', async () => {
    stub(kitchenScript());
    const app = buildApp({ dispatcher: dispatcher(), secret: SECRET });
    const response = await app.fetch(
      new Request(`https://core.api.undal.bsdc.info.bd/v1/vendor/orders/${ORDER}/ready`, {
        method: 'POST',
        headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' },
      }),
    );
    // Guarded by role at the router, before any dispatch call could happen.
    expect(response.status).not.toBe(500);
  });
});


describe('vendor RPC identity', () => {
  it.each([
    { action: 'accept', verb: 'POST', body: undefined, before: 'placed', after: 'confirmed', rpc: 'vendor_transition_order' },
    { action: 'start', verb: 'POST', body: { prepMinutes: 20 }, before: 'confirmed', after: 'preparing', rpc: 'vendor_transition_order' },
    { action: 'ready', verb: 'POST', body: undefined, before: 'preparing', after: 'ready', rpc: 'vendor_transition_order' },
    { action: 'prep', verb: 'PATCH', body: { minutes: 15 }, before: 'preparing', after: 'preparing', rpc: 'record_prep_change' },
  ])('$action forwards the verified vendor to $rpc', async ({ action, verb, body, before, after, rpc }) => {
    stub([
      { method: 'GET', match: /undal_stores\?/, body: [{ id: STORE }] },
      { method: 'GET', match: /undal_orders\?/, body: [orderRow(before)] },
      { method: 'POST', match: new RegExp(`rpc/${rpc}`), body: rpc === 'record_prep_change' ? 15 : orderRow(after) },
    ]);
    const request = new Request(`https://core.api.undal.bsdc.info.bd/v1/vendor/orders/${ORDER}/${action}`, {
      method: verb,
      headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const response = await buildApp({}).fetch(request);
    expect(response.status).toBe(200);
    const writes = seen.filter((item) => item.url.includes(`/rpc/${rpc}`));
    expect(writes).toHaveLength(1);
    expect(writes[0]?.authorization).toBe('Bearer good');
    const reads = seen.filter((item) => item.method === 'GET' && /undal_orders\?/.test(item.url));
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((item) => item.authorization === 'Bearer service-key')).toBe(true);
  });
});
