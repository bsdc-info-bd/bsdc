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

function supabaseStub(responses: Array<{ match: RegExp; body: unknown; status?: number }>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const match = responses.find((entry) => entry.match.test(url));
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: match.status ?? 200 });
    }),
  );
  return { calls };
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

function buildApp(responses: Array<{ match: RegExp; body: unknown; status?: number }>) {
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

  it('returns an empty list, not an error, when no store is open', async () => {
    // The zero-mock rule: an empty area is a designed state.
    const response = await buildApp([
      {
        match: /undal_stores\?/,
        body: [{ ...storeRow, schedule: { mon: { open: false, from: '09:00', to: '17:00' } } }],
      },
    ]).fetch(get('/stores?lat=24.89&lng=91.86'));
    const body = (await response.json()) as { data: unknown[] };
    expect(body.data).toEqual([]);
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
