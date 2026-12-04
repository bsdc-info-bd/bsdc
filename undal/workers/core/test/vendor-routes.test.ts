import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, Router, SupabaseClient, type TokenClaims } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import { adminRoutes, vendorRoutes } from '../src/routes/vendor.js';

/**
 * Store, menu, category and upload routes against a scripted PostgREST.
 *
 * The tests that matter are the refusals: a second vendor editing someone
 * else's menu, a customer reaching a vendor route, a cycle in the category
 * tree, and an oversized "KYC document" that must be rejected before any
 * signature is minted.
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

interface Scripted {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  match: RegExp;
  body: unknown;
  status?: number;
}

/** The store every fixture belongs to; `owned-by-other` is the intruder's. */
const STORE = '11111111-1111-4111-8111-111111111111';
const OTHER_STORE = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';

function storeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: STORE,
    owner_uid: 'vend-1',
    type: 'restaurant',
    status: 'pending',
    name: 'Rahman Kitchen',
    description: '',
    logo_url: '',
    cover_url: '',
    lat: 24.8949,
    lng: 91.8687,
    address: 'Zindabazar, Sylhet',
    phone: '01711111111',
    prep_base_min: 20,
    schedule: {},
    on_demand_only: false,
    avg_rating: 0,
    rating_count: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const validSchedule = {
  mon: { open: true, from: '09:00', to: '22:00' },
  tue: { open: true, from: '09:00', to: '22:00' },
  wed: { open: true, from: '09:00', to: '22:00' },
  thu: { open: true, from: '09:00', to: '22:00' },
  fri: { open: true, from: '09:00', to: '22:00' },
  sat: { open: false, from: '09:00', to: '22:00' },
  sun: { open: false, from: '09:00', to: '22:00' },
};

const draft = {
  name: 'Rahman Kitchen',
  type: 'restaurant',
  description: 'Home-style Sylheti food',
  phone: '01711111111',
  address: 'Zindabazar, Sylhet',
  coordinate: { lat: 24.8949, lng: 91.8687 },
  schedule: validSchedule,
  categoryIds: ['44444444-4444-4444-8444-444444444444'],
  onDemandOnly: false,
  prepBaseMinutes: 20,
  logoUrl: '',
  coverUrl: '',
};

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

function buildApp(options: { uid?: string; role?: Role | null; script: Scripted[] }) {
  stub(options.script);
  const service = new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
  const role = options.role === undefined ? 'vendor' : options.role;
  const deps = depsFrom(env, service, {
    verify: verifyAs(options.uid ?? 'vend-1'),
    loadRole: async () => role,
  });

  const vendor = vendorRoutes(deps);
  const admin = adminRoutes(deps);

  const router = new Router()
    .get('/vendor/stores', vendor.listStores, { roles: ['vendor', 'admin'] })
    .post('/vendor/stores', vendor.createStore, { roles: ['vendor', 'admin'] })
    .get('/vendor/stores/:id', vendor.getStore, { roles: ['vendor', 'admin'] })
    .patch('/vendor/stores/:id', vendor.updateStore, { roles: ['vendor', 'admin'] })
    .get('/vendor/stores/:id/menu', vendor.listMenu, { roles: ['vendor', 'admin'] })
    .post('/vendor/stores/:id/menu', vendor.addMenuItem, { roles: ['vendor', 'admin'] })
    .patch('/vendor/menu/:itemId', vendor.updateMenuItem, { roles: ['vendor', 'admin'] })
    .delete('/vendor/menu/:itemId', vendor.removeMenuItem, { roles: ['vendor', 'admin'] })
    .get('/vendor/stores/:id/statement', vendor.statement, { roles: ['vendor', 'admin'] })
    .get('/vendor/kyc', vendor.myKyc, { roles: ['vendor', 'rider'] })
    .post('/me/uploads/sign', vendor.signUpload)
    .get('/admin/categories', admin.allCategories, { roles: ['admin'] })
    .post('/admin/categories', admin.createCategory, { roles: ['admin'] })
    .patch('/admin/categories/:id', admin.updateCategory, { roles: ['admin'] })
    .delete('/admin/categories/:id', admin.deleteCategory, { roles: ['admin'] })
    .post('/admin/stores/:id/decision', admin.decideStore, { roles: ['admin'] });

  return createWorker({ name: 'core', version: '0.1.0', router, auth: deps.auth });
}

const call = (
  app: { fetch: (request: Request) => Promise<Response> },
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
) =>
  app.fetch(
    new Request(`https://core.api.undal.bsdc.info.bd/v1${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${init.token ?? 'good'}`,
        'Content-Type': 'application/json',
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('vendor stores', () => {
  it('creates a store as pending and returns the schedule verdict', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [] },
        { method: 'GET', match: /undal_categories/, body: [{ id: '44444444-4444-4444-8444-444444444444' }] },
        { method: 'POST', match: /undal_stores/, body: [storeRow()] },
        { method: 'POST', match: /undal_store_categories/, body: [] },
      ],
    });

    const response = await call(app, '/vendor/stores', { method: 'POST', body: draft });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { scheduleVerdict: { valid: boolean } };
    expect(payload.scheduleVerdict.valid).toBe(true);
  });

  it('still creates the store when the hours are too short, and says why', async () => {
    const thin = { mon: { open: true, from: '09:00', to: '11:00' } };
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [] },
        { method: 'GET', match: /undal_categories/, body: [{ id: '44444444-4444-4444-8444-444444444444' }] },
        { method: 'POST', match: /undal_stores/, body: [storeRow()] },
        { method: 'POST', match: /undal_store_categories/, body: [] },
      ],
    });

    const response = await call(app, '/vendor/stores', {
      method: 'POST',
      body: { ...draft, schedule: { ...validSchedule, ...thin } },
    });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      scheduleVerdict: { valid: boolean; problems: Array<{ code: string }> };
    };
    expect(payload.scheduleVerdict.valid).toBe(false);
    expect(payload.scheduleVerdict.problems.length).toBeGreaterThan(0);
  });

  it('refuses a logo that was not uploaded through Undal', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [] },
        { method: 'GET', match: /undal_categories/, body: [{ id: '44444444-4444-4444-8444-444444444444' }] },
      ],
    });

    const response = await call(app, '/vendor/stores', {
      method: 'POST',
      body: { ...draft, logoUrl: 'https://example.com/logo.png' },
    });
    expect(response.status).toBe(400);
    const payload = (await response.json()) as { error: { message: string } };
    expect(payload.error.message).toMatch(/uploaded through Undal/i);
  });

  it('does not show a vendor someone else’s store', async () => {
    const app = buildApp({
      script: [{ method: 'GET', match: /undal_stores/, body: [storeRow({ owner_uid: 'vend-2' })] }],
    });
    const response = await call(app, `/vendor/stores/${STORE}`);
    expect(response.status).toBe(403);
  });

  it('keeps a customer out of the vendor surface entirely', async () => {
    const app = buildApp({ role: 'customer', script: [{ match: /undal_stores/, body: [storeRow()] }] });
    const response = await call(app, '/vendor/stores');
    expect(response.status).toBe(403);
  });
});

describe('menu', () => {
  it('refuses a write to another vendor’s store', async () => {
    const app = buildApp({
      script: [{ method: 'GET', match: /undal_stores/, body: [storeRow({ id: OTHER_STORE, owner_uid: 'vend-2' })] }],
    });

    const response = await call(app, `/vendor/stores/${OTHER_STORE}/menu`, {
      method: 'POST',
      body: { name: 'Tehari', pricePoisha: 18000 },
    });
    expect(response.status).toBe(403);
  });

  it('refuses an unknown category on a new item', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
        { method: 'GET', match: /undal_categories/, body: [] },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/menu`, {
      method: 'POST',
      body: {
        name: 'Tehari',
        pricePoisha: 18000,
        categoryIds: ['44444444-4444-4444-8444-444444444444'],
      },
    });
    expect(response.status).toBe(400);
  });

  it('archives rather than deletes an item', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
        {
          method: 'GET',
          match: /undal_menu_items/,
          body: [
            {
              id: ITEM,
              store_id: STORE,
              name: 'Tehari',
              description: '',
              price_poisha: 18000,
              image_url: '',
              available: true,
              updated_at: '2026-01-01T00:00:00.000Z',
            },
          ],
        },
        { method: 'GET', match: /undal_menu_item_categories/, body: [] },
        { method: 'PATCH', match: /undal_menu_items/, body: [{ id: ITEM, available: false }] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}`, { method: 'DELETE' });
    expect(response.status).toBe(200);

    const patch = requests.find((entry) => entry.method === 'PATCH');
    expect(patch?.body).toEqual({ available: false });
    expect(requests.some((entry) => entry.method === 'DELETE' && /undal_menu_items/.test(entry.url))).toBe(false);
  });

  it('rejects a partial update that would leave the item price-less', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
        {
          method: 'GET',
          match: /undal_menu_items/,
          body: [
            {
              id: ITEM,
              store_id: STORE,
              name: 'Tehari',
              description: '',
              price_poisha: 18000,
              image_url: '',
              available: true,
              updated_at: '2026-01-01T00:00:00.000Z',
            },
          ],
        },
        { method: 'GET', match: /undal_menu_item_categories/, body: [] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}`, {
      method: 'PATCH',
      body: { pricePoisha: 0 },
    });
    expect(response.status).toBe(400);
  });
});

describe('category administration', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: '55555555-5555-4555-8555-555555555555',
    parent_id: null,
    slug: 'fuchka',
    name_bn: 'চটপটি',
    name_en: 'Chotpoti',
    sort: 10,
    active: true,
    ...overrides,
  });

  it('creates a category', async () => {
    const app = buildApp({
      role: 'admin',
      script: [
        { method: 'GET', match: /slug=eq\.fuchka/, body: [] },
        { method: 'POST', match: /undal_categories/, body: [row()] },
      ],
    });

    const response = await call(app, '/admin/categories', {
      method: 'POST',
      body: { slug: 'fuchka', nameBn: 'চটপটি', nameEn: 'Chotpoti', sort: 10 },
    });
    expect(response.status).toBe(201);
  });

  it('refuses a duplicate slug', async () => {
    const app = buildApp({
      role: 'admin',
      script: [{ method: 'GET', match: /slug=eq\.fuchka/, body: [{ id: row().id }] }],
    });

    const response = await call(app, '/admin/categories', {
      method: 'POST',
      body: { slug: 'fuchka', nameBn: 'চটপটি', nameEn: 'Chotpoti' },
    });
    expect(response.status).toBe(409);
  });

  it('refuses a slug that is not an identifier', async () => {
    const app = buildApp({ role: 'admin', script: [] });
    const response = await call(app, '/admin/categories', {
      method: 'POST',
      body: { slug: 'Fuchka Sizzle!', nameBn: 'চটপটি', nameEn: 'Chotpoti' },
    });
    expect(response.status).toBe(400);
  });

  it('refuses to make a category its own parent', async () => {
    const app = buildApp({
      role: 'admin',
      script: [{ method: 'GET', match: /undal_categories\?.*id=eq\.5555/, body: [row()] }],
    });
    const response = await call(app, `/admin/categories/${row().id}`, {
      method: 'PATCH',
      body: { parentId: row().id },
    });
    expect(response.status).toBe(409);
  });

  it('refuses a parent that would swallow the category', async () => {
    // fuchka → a → b, and we try to put a under fuchka: a is already the parent
    // of fuchka's child, so the walk from `a` must meet `fuchka`.
    const app = buildApp({
      role: 'admin',
      script: [
        {
          method: 'GET',
          match: /undal_categories\?.*id=eq\.5555/,
          body: [row()],
        },
        {
          method: 'GET',
          match: /id=eq\.6666/,
          body: [row({ id: '66666666-6666-4666-8666-666666666666', parent_id: '55555555-5555-4555-8555-555555555555' })],
        },
      ],
    });

    const response = await call(app, '/admin/categories/55555555-5555-4555-8555-555555555555', {
      method: 'PATCH',
      body: { parentId: '66666666-6666-4666-8666-666666666666' },
    });
    expect(response.status).toBe(409);
  });

  it('deactivates a category that still has vendors instead of deleting it', async () => {
    const app = buildApp({
      role: 'admin',
      script: [
        { method: 'GET', match: /undal_categories\?.*id=eq\.5555/, body: [row()] },
        { method: 'GET', match: /parent_id=eq\.5555/, body: [] },
        { method: 'GET', match: /undal_store_categories/, body: [{ store_id: STORE }] },
        { method: 'PATCH', match: /undal_categories/, body: [row({ active: false })] },
      ],
    });

    const response = await call(app, '/admin/categories/55555555-5555-4555-8555-555555555555', {
      method: 'DELETE',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: false, deactivated: true });
    expect(requests.some((entry) => entry.method === 'DELETE')).toBe(false);
  });

  it('keeps a vendor out of the category admin', async () => {
    const app = buildApp({ role: 'vendor', script: [] });
    const response = await call(app, '/admin/categories');
    expect(response.status).toBe(403);
  });
});

describe('uploads', () => {
  const sign = (body: Record<string, unknown>) =>
    call(buildApp({ script: [] }), '/me/uploads/sign', { method: 'POST', body });

  it('routes a KYC document to a signed Cloudinary upload', async () => {
    const response = await sign({ purpose: 'kyc_document', contentType: 'image/jpeg', bytes: 2_000_000 });
    expect(response.status).toBe(200);
    const target = (await response.json()) as { host: string; fields: Record<string, string> };
    expect(target.host).toBe('cloudinary');
    expect(target.fields.folder).toBe('undal/kyc_document');
    expect(target.fields.signature).toMatch(/^[a-f0-9]{40}$/);
    // The secret must never be echoed back to the browser.
    expect(JSON.stringify(target)).not.toContain('cloud-secret');
  });

  it('routes a logo to imgbb with the key in the body, not the URL', async () => {
    const response = await sign({ purpose: 'store_logo', contentType: 'image/png', bytes: 300_000 });
    const target = (await response.json()) as {
      host: string;
      endpoint: string;
      fields: Record<string, string>;
    };
    expect(target.host).toBe('imgbb');
    expect(target.fields.key).toBe('imgbb-key');
    expect(target.endpoint).not.toContain('imgbb-key');
  });

  it('refuses a 40 MB document before minting a signature', async () => {
    const response = await sign({
      purpose: 'kyc_document',
      contentType: 'image/jpeg',
      bytes: 40 * 1024 * 1024,
    });
    // 422, not 400: the request is well-formed, the file is simply too big —
    // which is a rule the client must explain to the user, not a parse error.
    expect(response.status).toBe(422);
    // No upload target was built, so no credentials were touched.
    expect(requests).toHaveLength(0);
  });

  it('refuses a PDF masquerading as a photo', async () => {
    // A disallowed type is a 400: the request itself is malformed, unlike a
    // legitimate JPEG that happens to be too large.
    const response = await sign({ purpose: 'kyc_document', contentType: 'application/pdf', bytes: 1000 });
    expect(response.status).toBe(400);
  });
});

describe('admin store decisions', () => {
  it('will not approve a store whose hours are too short', async () => {
    const app = buildApp({
      role: 'admin',
      script: [
        {
          method: 'GET',
          match: /undal_stores/,
          body: [storeRow({ schedule: { mon: { open: true, from: '09:00', to: '10:00' } } })],
        },
      ],
    });

    const response = await call(app, `/admin/stores/${STORE}/decision`, {
      method: 'POST',
      body: { decision: 'approve' },
    });
    expect(response.status).toBe(409);
    const payload = (await response.json()) as { error: { message: string } };
    expect(payload.error.message).toMatch(/minimum is 5/i);
  });
});

/**
 * `GET /vendor/stores/:id` — the shopfront, with what it trades in.
 *
 * The categories are the reason this test exists. `PATCH` with `categoryIds` *replaces*
 * the set, so a profile screen that could not read it would show an empty field and
 * wipe the taxonomy the first time a vendor saved their phone number.
 */
describe('a store read back with its categories', () => {
  it('answers the categories in the order the vendor chose them', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores\?/, body: [storeRow()] },
        {
          method: 'GET',
          match: /undal_store_categories/,
          // Deliberately out of alphabetical order: the join table's order is the
          // vendor's, and a `Map` built from the category read must not re-sort it.
          body: [
            { category_id: 'cat-biryani' },
            { category_id: 'cat-kebab' },
          ],
        },
        {
          method: 'GET',
          match: /undal_categories\?/,
          body: [
            { id: 'cat-kebab', name: 'Kebab' },
            { id: 'cat-biryani', name: 'Biryani' },
          ],
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}`);
    expect(response.status).toBe(200);

    const payload = (await response.json()) as {
      id: string;
      categories: Array<{ id: string; name: string }>;
    };
    expect(payload.id).toBe(STORE);
    expect(payload.categories.map((category) => category.name)).toEqual(['Biryani', 'Kebab']);
  });

  it('answers an empty list for a store with no categories, not a 404', async () => {
    // A newly created store has none until the vendor picks them, and `single` in the
    // PostgREST call would have turned "no rows" into a 406 the screen cannot render.
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores\?/, body: [storeRow()] },
        { method: 'GET', match: /undal_store_categories/, body: [] },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { categories: unknown[] };
    expect(payload.categories).toEqual([]);
  });

  it('skips a link whose category has been deleted, rather than returning a hole', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores\?/, body: [storeRow()] },
        {
          method: 'GET',
          match: /undal_store_categories/,
          body: [{ category_id: 'cat-biryani' }, { category_id: 'cat-deleted' }],
        },
        {
          method: 'GET',
          match: /undal_categories\?/,
          body: [{ id: 'cat-biryani', name: 'Biryani' }],
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}`);
    const payload = (await response.json()) as { categories: Array<{ name: string }> };
    expect(payload.categories).toEqual([{ id: 'cat-biryani', name: 'Biryani' }]);
  });

  it('refuses another vendor reading it', async () => {
    const app = buildApp({
      script: [{ method: 'GET', match: /undal_stores\?/, body: [{ ...storeRow(), owner_uid: 'someone-else' }] }],
    });
    const response = await call(app, `/vendor/stores/${STORE}`);
    expect(response.status).toBe(403);
  });
});

/**
 * `GET /vendor/stores/:id/statement` — the fourth vendor tab.
 *
 * The route is thin on purpose: the arithmetic lives in `invoices.ts` (tested on its
 * own), and this suite only proves the *wiring* — the default date, the ownership
 * check the router's role guard does not perform, and the shape the app parses.
 */
describe('the vendor statement route', () => {
  it('answers the most recent statement when no date is asked for', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores\?/, body: [storeRow()] },
        {
          method: 'GET',
          match: /undal_ledger/,
          body: [
            { order_id: 'o1', kind: 'sale', amount_poisha: 50_000 },
            { order_id: 'o1', kind: 'commission', amount_poisha: -7_500 },
            { order_id: 'o1', kind: 'tax', amount_poisha: -2_500 },
          ],
        },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/statement`);
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      kind: string;
      netPoisha: number;
      orderCount: number;
      residualPoisha: number;
      periodStartDate: string;
      periodEndDate: string;
    };
    expect(body.kind).toBe('vendor_saturday');
    expect(body.netPoisha).toBe(40_000);
    expect(body.orderCount).toBe(1);
    // A statement that does not reconcile must never reach a screen.
    expect(body.residualPoisha).toBe(0);
    expect(body.periodEndDate < body.periodStartDate).toBe(false);
  });

  it('honours an explicit Saturday', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores\?/, body: [storeRow()] },
        { method: 'GET', match: /undal_ledger/, body: [] },
      ],
    });

    const response = await call(app, `/vendor/stores/${STORE}/statement?date=2026-12-05`);
    const body = (await response.json()) as { periodStartDate: string; periodEndDate: string };
    expect(body.periodEndDate).toBe('2026-12-04');
    expect(body.periodStartDate).toBe('2026-11-28');
  });

  it('refuses a date that is not a Saturday', async () => {
    const app = buildApp({
      script: [{ method: 'GET', match: /undal_stores\?/, body: [storeRow()] }],
    });
    const response = await call(app, `/vendor/stores/${STORE}/statement?date=2026-12-03`);
    expect(response.status).toBe(400);
  });

  it('refuses another vendor’s store', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_stores\?/, body: [{ ...storeRow(), owner_uid: 'someone-else' }] },
      ],
    });
    const response = await call(app, `/vendor/stores/${STORE}/statement?date=2026-12-05`);
    expect(response.status).toBe(403);
  });
});
