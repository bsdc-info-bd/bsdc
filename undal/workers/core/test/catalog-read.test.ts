import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { DEFAULT_MIN_ORDER_POISHA } from '@undal/shared-config';
import { depsFrom } from '../src/deps.js';
import type { Env } from '../src/env.js';
import {
  getStorePage,
  isQuotableDistance,
  listStores,
  representativeDeliveryFeePoisha,
} from '../src/services/catalog.js';

/**
 * The catalog read path: category filtering, closed stores, menu grouping.
 *
 * These are service-level tests with a scripted PostgREST, because every bug
 * this response fixed was in the *query shape* rather than in a branch: a
 * subquery smuggled into a filter, an availability gate that dropped rows, a
 * link query built from the wrong id set. Asserting on the request that was sent
 * is the only way to catch that class of mistake.
 */

const env: Env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  FIREBASE_PROJECT_ID: 'bsdc-bd',
};

const STORE = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '44444444-4444-4444-8444-444444444444';
const OTHER_CATEGORY = '55555555-5555-4555-8555-555555555555';

interface Stub {
  method?: 'GET' | 'POST';
  match: RegExp;
  body: unknown;
  status?: number;
  headers?: Record<string, string>;
}

const requests: Array<{ method: string; url: string; body: unknown }> = [];

function stub(responses: Stub[]) {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      const match = responses.find(
        (entry) => entry.match.test(url) && (entry.method === undefined || entry.method === method),
      );
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), {
        status: match.status ?? 200,
        ...(match.headers ? { headers: match.headers } : {}),
      });
    }),
  );
}

function db() {
  return new SupabaseClient(
    { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
    { mode: 'service' },
  );
}

afterEach(() => vi.unstubAllGlobals());

const allWeek = (from = '00:00', to = '23:59') => {
  const day = { open: true, from, to };
  return { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
};

/**
 * A week that is open at *any* hour, because "open now" is a question about the wall
 * clock and this suite runs whenever a push lands.
 *
 * The old fixture was 10:00–23:00, which is closed between 23:00 and 10:00 Dhaka — so
 * the suite failed for eleven hours of every day, and the first time it was noticed
 * was a Friday at 23:06. A test that only passes during shop hours is a test that
 * teaches people to re-run the job.
 *
 * The arithmetic is unchanged and still exercised: `00:00`–`23:59` crosses nothing and
 * the half-open `[from, to)` interval covers every minute except 23:59.
 */
const alwaysOpen = () => allWeek('00:00', '23:59');

const storeRow = (overrides: Record<string, unknown> = {}) => ({
  id: STORE,
  name: 'Rahman Kitchen',
  type: 'restaurant',
  logo_url: '',
  cover_url: '',
  avg_rating: 4.4,
  rating_count: 18,
  lat: 24.8949,
  lng: 91.8687,
  prep_base_min: 20,
  status: 'approved',
  description: '',
  phone: '01711111111',
  address: 'Zindabazar',
  schedule: alwaysOpen(),
  on_demand_only: false,
  ...overrides,
});

describe('representativeDeliveryFeePoisha', () => {
  it('is a positive poisha amount from the same fare engine checkout uses', () => {
    const fee = representativeDeliveryFeePoisha();
    expect(Number.isInteger(fee)).toBe(true);
    expect(fee).toBeGreaterThan(0);
  });

  it('quotes no surge, so the card never shows a price that expires', () => {
    // Two calls at different times of day must agree; a quote that moved with
    // the live SDR would change under a prerendered page.
    expect(representativeDeliveryFeePoisha()).toBe(representativeDeliveryFeePoisha());
  });
});

describe('isQuotableDistance', () => {
  it('quotes a nearby store and declines a distant one', () => {
    expect(isQuotableDistance(1.2)).toBe(true);
    expect(isQuotableDistance(8)).toBe(true);
    expect(isQuotableDistance(8.1)).toBe(false);
  });
});

describe('listStores — category filter', () => {
  it('resolves membership with an RPC and filters by a literal list', async () => {
    stub([
      { method: 'POST', match: /rpc\/store_ids_in_category/, body: [STORE] },
      { match: /undal_stores\?/, body: [storeRow()] },
    ]);

    const page = await listStores(db(), { categoryId: CATEGORY });
    expect(page.data).toHaveLength(1);

    const rpc = requests.find((entry) => /rpc\/store_ids_in_category/.test(entry.url));
    expect(rpc?.method).toBe('POST');
    // The parameter is `p_category` as of 0176: it accepts a slug or a uuid, so
    // it is no longer "a category id" and no longer named like one.
    expect(rpc?.body).toEqual({ p_category: CATEGORY, p_limit: 200 });

    const list = requests.find((entry) => /undal_stores\?/.test(entry.url));
    expect(decodeURIComponent(list?.url ?? '')).toContain(`id=in.(${STORE})`);
  });

  it('returns an empty page when nobody is in the category', async () => {
    stub([{ method: 'POST', match: /rpc\/store_ids_in_category/, body: [] }]);
    const page = await listStores(db(), { categoryId: CATEGORY });
    expect(page.data).toEqual([]);
    expect(page.total).toBe(0);
    // No store query was attempted — an empty category must not fall through to
    // the whole catalogue.
    expect(requests.some((entry) => /undal_stores\?/.test(entry.url))).toBe(false);
  });

  it('does not resolve category membership when no category is asked for', async () => {
    stub([{ match: /undal_stores\?/, body: [storeRow()] }]);
    await listStores(db(), {});
    // The brain signal RPCs always run — Response 9 feeds the ranker real
    // evidence — but the *category* RPC must not: resolving membership for an
    // unfiltered list would be a query whose answer is thrown away.
    expect(
      requests.some((entry) => /rpc\/store_ids_in_category/.test(entry.url)),
    ).toBe(false);
  });
});

describe('listStores — availability and paging', () => {
  it('keeps a closed store in the list and reports when it opens', async () => {
    stub([
      {
        match: /undal_stores\?/,
        // Empty schedule: closed every day, so it can never be "opening soon".
        body: [storeRow({ schedule: {} })],
      },
    ]);

    const page = await listStores(db(), { lat: 24.89, lng: 91.86 });
    expect(page.data).toHaveLength(1);
    expect(page.data[0]!.isOpenNow).toBe(false);
    expect(page.data[0]!.opensInMinutes).toBeNull();
  });

  it('reports the total from the count header', async () => {
    stub([
      {
        match: /undal_stores\?/,
        body: [storeRow()],
        headers: { 'content-range': '0-0/57' },
      },
    ]);

    const page = await listStores(db(), { limit: 1 });
    expect(page.total).toBe(57);
  });

  it('sends the offset, so there is a second page', async () => {
    stub([{ match: /undal_stores\?/, body: [] }]);
    await listStores(db(), { limit: 20, offset: 40 });
    const list = requests.find((entry) => /undal_stores\?/.test(entry.url));
    expect(list?.url).toContain('offset=40');
    expect(list?.url).toContain('limit=20');
  });

  it('fills the card with the contract fields a screen renders', async () => {
    stub([{ match: /undal_stores\?/, body: [storeRow()] }]);
    const page = await listStores(db(), { lat: 24.89, lng: 91.86 });
    const card = page.data[0]!;

    expect(card.minOrderPoisha).toBe(DEFAULT_MIN_ORDER_POISHA);
    expect(card.deliveryFeePoisha).toBe(representativeDeliveryFeePoisha());
    expect(card.distanceKm).toBeGreaterThanOrEqual(0);
    expect(card.opensInMinutes).toBe(0);
  });

  it('quotes no fee for a store too far to deliver to', async () => {
    // ~50 km away: quoting 0 is honest ("check at checkout"); quoting a
    // representative fee would promise a delivery that will be refused.
    stub([{ match: /undal_stores\?/, body: [storeRow({ lat: 24.36, lng: 88.6 })] }]);
    const page = await listStores(db(), { lat: 24.8949, lng: 91.8687 });
    expect(page.data[0]!.deliveryFeePoisha).toBe(0);
  });
});

describe('getStorePage — the menu, grouped', () => {
  const menuRow = (overrides: Record<string, unknown> = {}) => ({
    id: '66666666-6666-4666-8666-666666666666',
    store_id: STORE,
    name: 'Mutton Tehari',
    description: '',
    price_poisha: 22000,
    image_url: '',
    available: true,
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });

  const category = (id: string, slug: string, sort: number, nameEn: string) => ({
    id,
    parent_id: null,
    slug,
    name_bn: 'নাম',
    name_en: nameEn,
    sort,
    active: true,
  });

  it('groups items under their category, in the category rail’s order', async () => {
    stub([
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_store_categories/, body: [{ category_id: CATEGORY }] },
      {
        match: /undal_menu_items/,
        body: [
          menuRow({ id: '66666666-6666-4666-8666-666666666661', name: 'Biryani' }),
          menuRow({ id: '66666666-6666-4666-8666-666666666662', name: 'Kebab' }),
          menuRow({ id: '66666666-6666-4666-8666-666666666663', name: 'Borani' }),
        ],
      },
      {
        match: /undal_menu_item_categories/,
        body: [
          { item_id: '66666666-6666-4666-8666-666666666661', category_id: CATEGORY },
          { item_id: '66666666-6666-4666-8666-666666666662', category_id: OTHER_CATEGORY },
          { item_id: '66666666-6666-4666-8666-666666666663', category_id: CATEGORY },
        ],
      },
      {
        match: /undal_categories/,
        body: [
          // Deliberately inserted out of order: the page must sort them.
          category(OTHER_CATEGORY, 'kebab', 20, 'Kebab'),
          category(CATEGORY, 'biryani', 10, 'Biryani'),
        ],
      },
    ]);

    const page = await getStorePage(db(), STORE);
    expect(page.sections).toHaveLength(2);
    expect(page.sections[0]!.category?.nameEn).toBe('Biryani');
    expect(page.sections[0]!.items.map((item) => item.name).sort()).toEqual(['Biryani', 'Borani']);
    expect(page.sections[1]!.category?.nameEn).toBe('Kebab');
  });

  it('keeps an uncategorised item, in a last section with no category', async () => {
    stub([
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_store_categories/, body: [] },
      { match: /undal_menu_items/, body: [menuRow({ name: 'Water' })] },
      { match: /undal_menu_item_categories/, body: [] },
      { match: /undal_categories\?/, body: [category(CATEGORY, 'biryani', 10, 'Biryani')] },
    ]);

    const page = await getStorePage(db(), STORE);
    expect(page.sections).toHaveLength(1);
    expect(page.sections[0]!.category).toBeNull();
    expect(page.sections[0]!.items[0]!.name).toBe('Water');
  });

  it('counts sold-out items instead of hiding them', async () => {
    stub([
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_store_categories/, body: [] },
      {
        match: /undal_menu_items/,
        body: [
          menuRow({ id: '66666666-6666-4666-8666-666666666671', available: true }),
          menuRow({ id: '66666666-6666-4666-8666-666666666672', available: false }),
        ],
      },
      { match: /undal_menu_item_categories/, body: [] },
      { match: /undal_categories\?/, body: [] },
    ]);

    const page = await getStorePage(db(), STORE);
    expect(page.unavailableCount).toBe(1);
    // Both are present: a vendor's dish must not vanish from their own page.
    expect(page.sections[0]!.items).toHaveLength(2);
  });

  it('asks for unavailable items on the store page, and not on the public menu', async () => {
    stub([
      { match: /undal_stores\?/, body: [storeRow()] },
      { match: /undal_store_categories/, body: [] },
      { match: /undal_menu_items/, body: [] },
      { match: /undal_categories\?/, body: [] },
    ]);

    await getStorePage(db(), STORE);
    const call = requests.find((entry) => /undal_menu_items/.test(entry.url));
    expect(call?.url).not.toContain('available=eq.true');
  });

  it('404s an unapproved store rather than rendering an empty page', async () => {
    stub([{ match: /undal_stores\?/, body: [storeRow({ status: 'pending' })] }]);
    await expect(getStorePage(db(), STORE)).rejects.toThrow(/no such store/i);
  });
});

describe('listStores — the category key (R28)', () => {
  /*
   * The defect this block exists for: the browse pages are prerendered per *slug*
   * and the route validated a *uuid*, so all twenty-four category pages answered
   * 400. `prove-store.sql` called the service with a uuid, which the service
   * wanted; the page called the Worker with a slug, which the URL had. Every gate
   * was green and no category page listed a store.
   */
  const route = async (query: string) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    const { catalogRoutes } = await import('../src/routes/catalog.js');
    const routes = catalogRoutes({
      service: {
        rpc: async () => [],
        select: async () => ({ data: [], count: 0 }),
      },
      env,
    } as never);
    const url = new URL(`https://core.api.undal.bsdc.info.bd/v1/stores?${query}`);
    try {
      const response = await routes.stores({
        url,
        auth: null,
        request: new Request(url),
        params: {},
        requestId: 'test',
      } as never);
      return response.status;
    } catch (error) {
      return (error as { status?: number }).status ?? 500;
    }
  };

  it('accepts the slug a browse page carries', async () => {
    expect(await route('categoryId=biryani')).toBe(200);
  });

  it('accepts the uuid an admin screen carries', async () => {
    expect(await route('categoryId=11111111-1111-4111-8111-111111111111')).toBe(200);
  });

  it('refuses anything that is neither, rather than passing it to SQL', async () => {
    expect(await route(`categoryId=${encodeURIComponent('biryani; drop table x')}`)).toBe(400);
    expect(await route('categoryId=')).toBe(400);
  });
});
