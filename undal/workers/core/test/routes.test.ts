import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import { createDeps, depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { Router } from '@undal/shared-edge';
import { catalogRoutes } from '../src/routes/catalog.js';
import { healthResponse } from '@undal/shared-edge';

/**
 * Route-level tests against a scripted PostgREST.
 *
 * The fake returns rows shaped exactly as the columns the service selects, so a
 * change to a column list that forgets a field shows up here rather than as an
 * empty screen in production.
 */

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

interface StubResponse {
  /** Matched before the regex: an RPC is a POST to `/rpc/...`, and the URL
   *  alone cannot distinguish it from a table read on the same path. */
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function supabaseStub(responses: StubResponse[]) {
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
  return { calls: requests.map((entry) => entry.url) };
}

const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';

/** A week where every day keeps the same hours. */
function allWeek(from: string, to: string) {
  const day = { open: true, from, to };
  return { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
}

const verify: (token: string) => Promise<TokenClaims> = async (token) => {
  if (token !== 'good') throw new Error('bad');
  return {
    sub: 'uid-1',
    iss: 'https://securetoken.google.com/bsdc-bd',
    aud: 'bsdc-bd',
    exp: 9_999_999_999,
    iat: 1,
  };
};

function buildApp(responses: StubResponse[]) {
  supabaseStub(responses);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const deps = depsFrom(env, service, { verify, loadRole: async () => 'customer' });
  const catalog = catalogRoutes(deps);
  const router = new Router()
    .get(
      '/health',
      () =>
        healthResponse({
          worker: 'core',
          version: '0.1.0',
          bindings: { SUPABASE_URL: env.SUPABASE_URL },
          startedAt: Date.now(),
        }),
      { authenticated: false },
    )
    .get('/categories', catalog.categories, { authenticated: false })
    .get('/stores', catalog.stores, { authenticated: false })
    .get('/stores/:id', catalog.store, { authenticated: false })
    .get('/stores/:id/menu', catalog.menu, { authenticated: false });

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth });
}

const get = (path: string) =>
  new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/health', () => {
  it('reports the bound dependencies and validates against the contract', async () => {
    const response = await buildApp([]).fetch(get('/health'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; dependencies: Record<string, string> };
    expect(body.ok).toBe(true);
    expect(body.dependencies['SUPABASE_URL']).toBe('bound');
  });
});

describe('/categories', () => {
  it('maps snake_case rows to the camelCase contract', async () => {
    const response = await buildApp([
      {
        match: /undal_categories/,
        body: [
          { id: 'c1', parent_id: null, slug: 'biryani', name_bn: 'বিরিয়ানি', name_en: 'Biryani', sort: 1 },
        ],
      },
    ]).fetch(get('/categories'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data[0]).toEqual({
      id: 'c1',
      parentId: null,
      slug: 'biryani',
      nameBn: 'বিরিয়ানি',
      nameEn: 'Biryani',
      sort: 1,
      itemCount: 0,
    });
  });
});

describe('/stores', () => {
  const storeRow = {
    id: 's1',
    name: 'Rahman Kitchen',
    type: 'home_kitchen',
    logo_url: '',
    cover_url: '',
    avg_rating: '4.5',
    rating_count: 40,
    lat: 24.8949,
    lng: 91.8687,
    prep_base_min: 20,
    status: 'approved',
    description: '',
    phone: '01712345678',
    address: 'Zindabazar',
    schedule: Object.fromEntries(
      ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [
        day,
        { open: true, from: '00:00', to: '23:59' },
      ]),
    ),
    on_demand_only: false,
  };

  it('returns approved stores with a ranking score', async () => {
    const response = await buildApp([{ match: /undal_stores\?/, body: [storeRow] }]).fetch(
      get('/stores?lat=24.89&lng=91.86'),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.['name']).toBe('Rahman Kitchen');
    expect(typeof body.data[0]?.['rankScore']).toBe('number');
  });

  it('rejects an impossible coordinate', async () => {
    const response = await buildApp([]).fetch(get('/stores?lat=999&lng=91.86'));
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; fields?: unknown[] } };
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.fields?.length).toBeGreaterThan(0);
  });

  it('still lists a closed store, marked closed, and never outranks an open one', async () => {
    // This test used to assert `data === []` — that is, it asserted the bug.
    // `rankStores` filters to `availabilityStage > 0`, so a closed store with no
    // opening time inside the next 30 minutes was dropped from the list entirely,
    // and a customer browsing at 23:00 got a blank home screen with no
    // explanation. A closed kitchen is not an absent kitchen.
    const response = await buildApp([
      {
        match: /undal_stores\?/,
        body: [
          { ...storeRow, id: '22222222-2222-4222-8222-222222222222', schedule: {} },
        ],
      },
    ]).fetch(get('/stores?lat=24.89&lng=91.86'));

    const body = (await response.json()) as {
      data: Array<{ isOpenNow: boolean; opensInMinutes: number | null }>;
      total: number;
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]!.isOpenNow).toBe(false);
    expect(body.data[0]!.opensInMinutes).toBeNull();
    expect(body.total).toBe(1);
  });

  it('puts an open store ahead of a closed one regardless of rating', async () => {
    // The closed store has the better rating on purpose: availability is the
    // first ranking stage and must not be outvoted by quality.
    const response = await buildApp([
      {
        match: /undal_stores\?/,
        body: [
          {
            ...storeRow,
            id: '22222222-2222-4222-8222-222222222222',
            avg_rating: 4.9,
            schedule: {},
          },
          {
            ...storeRow,
            id: '33333333-3333-4333-8333-333333333333',
            avg_rating: 3.1,
            // Open at every hour the suite might run: see catalog-read.test.ts.
            schedule: allWeek('00:00', '23:59'),
          },
        ],
      },
    ]).fetch(get('/stores?lat=24.89&lng=91.86'));

    const body = (await response.json()) as { data: Array<{ id: string; isOpenNow: boolean }> };
    expect(body.data).toHaveLength(2);
    expect(body.data[0]!.isOpenNow).toBe(true);
    expect(body.data[1]!.isOpenNow).toBe(false);
  });

  it('returns an empty page, not an unfiltered one, for a category nobody is in', async () => {
    // The filter used to be `id=in.(select store_id from ...)`, which PostgREST
    // cannot parse as a join — a 400 on every category page. The fix resolves
    // membership with an RPC; an empty result must stay empty rather than
    // falling through to the whole catalogue, which is how a filter silently
    // stops filtering.
    const response = await buildApp([
      { method: 'POST', match: /rpc\/store_ids_in_category/, body: [] },
    ]).fetch(get(`/stores?categoryId=${CATEGORY_ID}`));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: unknown[]; total: number };
    expect(body.data).toEqual([]);
    expect(body.total).toBe(0);
  });

  it('filters by a category using a literal id list, not a subquery', async () => {
    const app = buildApp([
      { method: 'POST', match: /rpc\/store_ids_in_category/, body: [storeRow.id] },
      { match: /undal_stores\?/, body: [storeRow] },
    ]);
    const response = await app.fetch(get(`/stores?categoryId=${CATEGORY_ID}`));
    expect(response.status).toBe(200);

    // The query string is percent-encoded, so decode before asserting on the
    // filter's contents — `id=in.(%2244...%22)` is the same filter as
    // `id=in.("44...")` and a test that cannot see that is testing encoding.
    const listCall = requests.find((entry) => /undal_stores\?/.test(entry.url));
    const query = decodeURIComponent(listCall?.url ?? '');
    expect(query).toContain(`id=in.(${storeRow.id})`);
    // The regression this guards: a subquery is not expressible in the filter
    // grammar, and PostgREST answered it with a 400. Scope the check to the
    // filter — the URL legitimately says `select=` for the column list.
    expect(query).not.toContain('id=in.(select');
  });
});

describe('/stores/:id', () => {
  it('404s a store that does not exist', async () => {
    const response = await buildApp([{ match: /undal_stores\?/, body: [] }]).fetch(
      get('/stores/11111111-1111-4111-8111-111111111111'),
    );
    expect(response.status).toBe(404);
  });

  it('404s a store that exists but is not approved', async () => {
    // A pending store must be indistinguishable from a missing one to a
    // customer: otherwise the URL leaks which competitors just applied.
    const response = await buildApp([
      {
        match: /undal_stores\?/,
        body: [
          {
            id: 's1', name: 'Pending', type: 'restaurant', logo_url: '', cover_url: '',
            avg_rating: '0', rating_count: 0, lat: 24.8, lng: 91.8, prep_base_min: 20,
            status: 'pending', description: '', phone: '', address: '',
            schedule: {}, on_demand_only: false,
          },
        ],
      },
    ]).fetch(get('/stores/11111111-1111-4111-8111-111111111111'));
    expect(response.status).toBe(404);
  });
});

describe('/stores/:id/menu', () => {
  it('returns available items with their categories', async () => {
    const response = await buildApp([
      {
        match: /undal_menu_items/,
        body: [
          {
            id: 'm1', store_id: 's1', name: 'Beef Biryani', description: '',
            price_poisha: 25000, image_url: '', available: true,
            updated_at: '2026-12-01T00:00:00+06:00',
          },
        ],
      },
      { match: /undal_menu_item_categories/, body: [{ item_id: 'm1', category_id: 'c1' }] },
    ]).fetch(get('/stores/11111111-1111-4111-8111-111111111111/menu'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data[0]).toMatchObject({ name: 'Beef Biryani', pricePoisha: 25000, categoryIds: ['c1'] });
  });
});

describe('createDeps', () => {
  it('builds a service client and a user client from the environment', () => {
    const deps = createDeps(env);
    expect(deps.service).toBeInstanceOf(SupabaseClient);
    // A user client must carry the caller's token, never the service key.
    expect(deps.as('caller-token')).toBeInstanceOf(SupabaseClient);
  });

  it('refuses to start without the service key', () => {
    expect(() =>
      createDeps({ ...env, SUPABASE_SERVICE_ROLE_KEY: '' } as Env),
    ).toThrow(/SERVICE_ROLE_KEY/);
  });
});
