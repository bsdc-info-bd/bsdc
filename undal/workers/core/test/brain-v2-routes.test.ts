/**
 * The Brain v2 routes, as the router mounts them.
 *
 * The service tests prove the reads; these prove the **surface**. Four questions,
 * and each one is a way this could have shipped wrong:
 *
 *   1. Is `/brain/zone` public, and does it answer a store id *or* a coordinate?
 *      A zone that requires a store id cannot price a delivery to a new shop.
 *   2. Does it leak the fleet? A public endpoint that returns `ridersPresent` tells
 *      a competitor the platform's staffing every minute, so the response is
 *      narrowed to a band and the counts never leave the service.
 *   3. Is `/brain/nudges` the caller's own? Two customers asking in the same second
 *      must not get each other's history, so the uid comes from the token.
 *   4. Is `record-weather` closed? A customer who can write a storm surcharges the
 *      whole city for twenty minutes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { brainRoutes } from '../src/routes/brain.js';

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

const STORE = '11111111-1111-4111-8111-111111111111';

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

function buildApp(options: { role?: Role | null; script: Scripted[]; uid?: string }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const role = options.role === undefined ? 'customer' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? 'cust-1'),
    loadRole: async () => role,
  });

  const brain = brainRoutes(deps);
  const router = new Router()
    .get('/brain/zone', brain.zone, { authenticated: false })
    .get('/brain/weather', brain.weather, { authenticated: false })
    .post('/brain/record-weather', brain.recordWeather, { authenticated: false })
    .get('/brain/nudges', brain.nudges);

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth, startedAt: 0 });
}

function call(path: string, init: RequestInit = {}): Request {
  return new Request(`https://api.test${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      authorization: 'Bearer good',
    },
  });
}

const storeRow = () => ({
  id: STORE,
  lat: 24.8949,
  lng: 91.8687,
  prep_base_min: 20,
  avg_rating: '4.5',
  rating_count: 10,
  status: 'approved',
  schedule: {},
});

const zoneRows = (over: Record<string, unknown> = {}) => [
  {
    zone_id: 'e0f00000-0000-4000-8000-000000000001',
    zone_name: 'Zindabazar',
    active_orders: '6',
    active_riders: '0.33',
    riders_present: '5',
    riders_busy: '4',
    sdr: '0.055',
    surge_band: 'severe_shortage',
    ...over,
  },
];

const weatherRows = (over: Record<string, unknown> = {}) => [
  {
    condition: 'rain',
    rain_mm_per_hour: '2.00',
    temperature_c: '28.00',
    observed_at: '2026-12-04T17:55:00.000Z',
    stale: false,
    source: 'provider',
    ...over,
  },
];

afterEach(() => vi.unstubAllGlobals());

describe('GET /brain/zone', () => {
  it('answers for a store id, resolving the fence from the store’s own pin', async () => {
    const app = buildApp({
      role: null,
      script: [
        { match: /undal_stores\?/, body: [storeRow()] },
        { match: /rpc\/zone_supply_for_point/, body: zoneRows() },
        { match: /rpc\/weather_now/, body: weatherRows() },
      ],
    });

    const response = await app.fetch(call(`/brain/zone?storeId=${STORE}`));
    expect(response.status).toBe(200);

    const body = (await response.json()) as Record<string, unknown>;
    expect(body['zoneId']).toBe('e0f00000-0000-4000-8000-000000000001');
    expect(body['zoneName']).toBe('Zindabazar');
    expect(body['ordersWaiting']).toBe(6);
    expect(body['weather']).toBe('rain');
    expect(body['band']).toBe('busy');
    expect(body['degraded']).toBe(false);

    const zoneCall = requests.find((entry) => /zone_supply_for_point/.test(entry.url));
    expect((zoneCall?.body as { p_lat: number }).p_lat).toBe(24.8949);
  });

  it('never publishes the fleet, only a band', async () => {
    // `riders_present` and `riders_busy` are operational figures. A competitor
    // polling this endpoint would learn the platform's staffing every minute.
    const app = buildApp({
      role: null,
      script: [
        { match: /undal_stores\?/, body: [storeRow()] },
        { match: /rpc\/zone_supply_for_point/, body: zoneRows() },
        { match: /rpc\/weather_now/, body: weatherRows() },
      ],
    });

    const body = (await (await app.fetch(call(`/brain/zone?storeId=${STORE}`))).json()) as Record<
      string,
      unknown
    >;
    for (const leaked of ['activeRiders', 'ridersPresent', 'ridersBusy', 'sdr']) {
      expect(body[leaked], `${leaked} must not be public`).toBeUndefined();
    }
  });

  it('answers for a bare coordinate when there is no store', async () => {
    const app = buildApp({
      role: null,
      script: [
        { match: /rpc\/zone_supply_for_point/, body: zoneRows({ active_orders: '0' }) },
        { match: /rpc\/weather_now/, body: weatherRows({ stale: true, source: 'default' }) },
      ],
    });

    const body = (await (await app.fetch(call('/brain/zone?lat=24.8949&lng=91.8687'))).json()) as Record<
      string,
      unknown
    >;
    expect(body['band']).toBe('quiet');
    expect(body['degraded']).toBe(true);
  });

  it('is a 400, not a 500, when the query is nonsense', async () => {
    const app = buildApp({ role: null, script: [] });
    expect((await app.fetch(call('/brain/zone?lat=abc'))).status).toBe(400);
    expect((await app.fetch(call('/brain/zone'))).status).toBe(400);
    expect((await app.fetch(call('/brain/zone?lat=24.9'))).status).toBe(400);
    expect((await app.fetch(call('/brain/zone?lat=991&lng=91'))).status).toBe(400);
  });

  it('is a 404 for a store that is not approved, rather than a guess', async () => {
    const app = buildApp({ role: null, script: [{ match: /undal_stores\?/, body: [] }] });
    expect((await app.fetch(call(`/brain/zone?storeId=${STORE}`))).status).toBe(404);
  });
});

describe('GET /brain/weather', () => {
  it('reports the reading and whether it is still evidence', async () => {
    const app = buildApp({
      role: null,
      script: [{ match: /rpc\/weather_now/, body: weatherRows({ condition: 'storm', rain_mm_per_hour: '22.00' }) }],
    });

    const body = (await (await app.fetch(call('/brain/weather'))).json()) as Record<string, unknown>;
    expect(body['condition']).toBe('storm');
    expect(body['stale']).toBe(false);
    expect(body['source']).toBe('provider');
  });

  it('says stale when the reading aged out, instead of saying clear', async () => {
    const app = buildApp({
      role: null,
      script: [{ match: /rpc\/weather_now/, body: weatherRows({ condition: 'clear', stale: true }) }],
    });
    const body = (await (await app.fetch(call('/brain/weather'))).json()) as Record<string, unknown>;
    expect(body['stale']).toBe(true);
    expect(body['condition']).toBe('clear');
  });
});

describe('POST /brain/record-weather', () => {
  const reading = {
    condition: 'rain',
    rainMmPerHour: 4,
    temperatureC: 27,
    observedAt: '2026-12-04T18:00:00.000Z',
    zoneId: null,
    ttlMinutes: 30,
  };

  it('refuses a customer: this is the platform’s write', async () => {
    const app = buildApp({ role: 'customer', script: [] });
    const response = await app.fetch(
      call('/brain/record-weather', { method: 'POST', body: JSON.stringify(reading) }),
    );
    expect(response.status).toBe(403);
    // Refused before the write, not after it.
    expect(requests.filter((entry) => /record_weather/.test(entry.url))).toHaveLength(0);
  });

  it('refuses a rider and a vendor too', async () => {
    for (const role of ['rider', 'vendor'] as const) {
      const app = buildApp({ role, script: [] });
      const response = await app.fetch(
        call('/brain/record-weather', { method: 'POST', body: JSON.stringify(reading) }),
      );
      expect(response.status, role).toBe(403);
    }
  });

  it('lets an operator record one', async () => {
    const app = buildApp({
      role: 'admin',
      script: [{ match: /rpc\/record_weather/, body: 'e0e00000-0000-4000-8000-000000000001' }],
    });

    const response = await app.fetch(
      call('/brain/record-weather', { method: 'POST', body: JSON.stringify(reading) }),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body['recorded']).toBe(true);

    const write = requests.find((entry) => /record_weather/.test(entry.url));
    expect((write?.body as { p_condition: string }).p_condition).toBe('rain');
    expect((write?.body as { p_rain_mm_per_hour: number }).p_rain_mm_per_hour).toBe(4);
  });

  it('refuses a reading with no observation time', async () => {
    // A reading with no time has no age, and a reading with no age cannot be
    // trusted — the database would store it as stale, so it must not arrive.
    const app = buildApp({ role: 'admin', script: [] });
    const { observedAt: _omitted, ...undated } = reading;
    void _omitted;
    const response = await app.fetch(
      call('/brain/record-weather', { method: 'POST', body: JSON.stringify(undated) }),
    );
    expect(response.status).toBe(400);
  });

  it('refuses a negative rain rate and an impossible temperature', async () => {
    const app = buildApp({ role: 'admin', script: [] });
    for (const bad of [
      { ...reading, rainMmPerHour: -1 },
      { ...reading, temperatureC: 200 },
      { ...reading, ttlMinutes: 1 },
      { ...reading, condition: 'snow' },
    ]) {
      const response = await app.fetch(
        call('/brain/record-weather', { method: 'POST', body: JSON.stringify(bad) }),
      );
      expect(response.status, JSON.stringify(bad)).toBe(400);
    }
  });
});

describe('GET /brain/nudges', () => {
  it('requires a signed-in caller', async () => {
    const app = buildApp({ role: null, script: [] });
    const response = await app.fetch(new Request('https://api.test/brain/nudges'));
    expect(response.status).toBe(401);
  });

  it('asks for the caller’s own history, from the token', async () => {
    const app = buildApp({
      role: 'customer',
      uid: 'cust-42',
      script: [
        {
          match: /rpc\/nudge_candidates/,
          body: [
            { kind: 'rate_your_order', score: '0.9', store_id: STORE, order_id: null },
            { kind: 'order_again', score: '0.5', store_id: STORE, order_id: null },
          ],
        },
      ],
    });

    const response = await app.fetch(call('/brain/nudges'));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { nudges: Array<{ kind: string }>; degraded: boolean };
    expect(body.nudges.map((nudge) => nudge.kind)).toEqual(['rate_your_order', 'order_again']);
    expect(body.degraded).toBe(false);

    const read = requests.find((entry) => /nudge_candidates/.test(entry.url));
    expect((read?.body as { p_uid: string }).p_uid).toBe('cust-42');
  });

  it('is private: two callers in one second must not share a cache entry', async () => {
    const app = buildApp({ role: 'customer', script: [{ match: /rpc\/nudge_candidates/, body: [] }] });
    const response = await app.fetch(call('/brain/nudges'));
    expect(response.headers.get('cache-control') ?? '').toMatch(/private|no-store/);
  });

  it('gives a clean screen when the read fails, not a 500', async () => {
    const app = buildApp({
      role: 'customer',
      script: [{ match: /rpc\/nudge_candidates/, body: { message: 'down' }, status: 500 }],
    });
    const response = await app.fetch(call('/brain/nudges'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { nudges: unknown[]; degraded: boolean };
    expect(body.nudges).toEqual([]);
    expect(body.degraded).toBe(true);
  });
});
