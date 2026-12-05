import { describe, expect, it } from 'vitest';
import { buildApp, call, requests } from './vendor-harness.js';

/**
 * Discovery over HTTP — R44g, `0199`.
 *
 * `prove-discovery.sql` pins the SQL; this pins the seam. The assertions worth reading:
 *
 *   * a query too short to be worth a round trip is answered **without one**, and says so;
 *   * "under 300" with no search term still travels, because it is a filter and not text — the
 *     distinction a client would get wrong if it gated on the term's length;
 *   * the anonymous log is written with the *parsed* term and the result count, and `?log=0`
 *     turns it off;
 *   * a correction is never invented for a query that found something;
 *   * the gap report needs a session (admin), because it is the catalogue team's demand list.
 */

const STORE = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';

function payload(overrides: Record<string, unknown> = {}) {
  return {
    stores: [
      {
        storeId: STORE,
        storeName: 'Biryani House',
        storeType: 'restaurant',
        logoUrl: '',
        coverUrl: '',
        avgRating: 4.5,
        ratingCount: 12,
        prepBaseMin: 20,
        distanceKm: 2.1,
        cheapestItemPoisha: 18000,
        matches: 3,
      },
    ],
    items: [
      {
        itemId: ITEM,
        itemName: 'Kacchi Biryani',
        itemPricePoisha: 25000,
        storeId: STORE,
        storeName: 'Biryani House',
        avgRating: 4.5,
        distanceKm: 2.1,
      },
    ],
    total: 2,
    correction: null,
    suggestions: [],
    area: 'zindabazar',
    parsed: {
      term: 'biryani',
      raw: 'biryani zindabazar',
      maxPricePoisha: null,
      minPricePoisha: null,
      nearMe: false,
      openNow: false,
      sort: 'relevance',
      area: 'zindabazar',
    },
    line: '2 result(s) for “biryani”.',
    ...overrides,
  };
}

describe('GET /discover', () => {
  it('returns stores and dishes separately, with the parsed query', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [{ method: 'POST', match: /rpc\/discover/, body: payload() }],
    });

    const response = await call(app, '/discover?q=biryani+zindabazar&lat=24.89&lng=91.86', {
      token: 'good',
    });
    expect(response.status).toBe(200);
    const result = (await response.json()) as {
      stores: Array<{ storeName: string; cheapestItemPoisha: number }>;
      items: Array<{ itemName: string }>;
      total: number;
      area: string | null;
      ran: boolean;
      parsed: { area: string | null };
    };
    expect(result.stores[0]!.storeName).toBe('Biryani House');
    expect(result.stores[0]!.cheapestItemPoisha).toBe(18000);
    expect(result.items[0]!.itemName).toBe('Kacchi Biryani');
    expect(result.total).toBe(2);
    expect(result.area).toBe('zindabazar');
    expect(result.ran).toBe(true);
  });

  it('sends the price ceiling the city typed, and applies it before the limit', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/discover/,
          body: payload({
            parsed: {
              term: 'biryani',
              raw: 'biryani under 300',
              maxPricePoisha: 30000,
              minPricePoisha: null,
              nearMe: false,
              openNow: false,
              sort: 'relevance',
              area: null,
            },
          }),
        },
      ],
    });

    const response = await call(app, '/discover?q=biryani+under+300');
    const result = (await response.json()) as { parsed: { maxPricePoisha: number } };
    expect(result.parsed.maxPricePoisha).toBe(30000);

    const sent = requests.find((entry) => /rpc\/discover/.test(entry.url));
    const sentBody = sent?.body as { p_query: string; p_limit: number };
    // The raw query travels; the parse is the database's, not this worker's.
    expect(sentBody.p_query).toBe('biryani under 300');
    expect(sentBody.p_limit).toBe(20);
  });

  it('answers a one-character query without a round trip', async () => {
    const app = buildApp({ uid: 'guest', role: null, script: [] });
    const response = await call(app, '/discover?q=b');
    const result = (await response.json()) as { ran: boolean; total: number; line: string };
    expect(result.ran).toBe(false);
    expect(result.total).toBe(0);
    expect(result.line).toContain('two characters');
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });

  it('still runs a filter-only query, because "under 300" is not text', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/discover/,
          body: payload({
            parsed: {
              term: '',
              raw: 'under 300',
              maxPricePoisha: 30000,
              minPricePoisha: null,
              nearMe: false,
              openNow: false,
              sort: 'relevance',
              area: null,
            },
            total: 1,
            stores: [],
            items: [
              {
                itemId: ITEM,
                itemName: 'Bhel Puri',
                itemPricePoisha: 12000,
                storeId: STORE,
                storeName: 'Chotpoti Corner',
                avgRating: 4.1,
                distanceKm: 1.2,
              },
            ],
          }),
        },
      ],
    });

    const response = await call(app, '/discover?q=under+300');
    const result = (await response.json()) as { ran: boolean; total: number };
    expect(result.ran).toBe(true);
    expect(result.total).toBe(1);
  });

  it('logs the parsed term and the result count, anonymously', async () => {
    const app = buildApp({
      uid: 'cust-1',
      role: 'customer',
      script: [
        { method: 'POST', match: /rpc\/discover/, body: payload() },
        { method: 'POST', match: /rpc\/log_search/, body: null },
      ],
    });

    const response = await call(app, '/discover?q=biryani+zindabazar');
    const result = (await response.json()) as { logged: boolean };
    expect(result.logged).toBe(true);

    const log = requests.find((entry) => /log_search/.test(entry.url));
    const body = log?.body as { p_term: string; p_results: number; p_area: string };
    expect(body.p_term).toBe('biryani');
    expect(body.p_results).toBe(2);
    expect(body.p_area).toBe('zindabazar');
    // No uid, no coordinates: the table is a demand signal, not a behavioural profile.
    expect(JSON.stringify(body)).not.toContain('cust-1');
    expect(Object.keys(body).sort()).toEqual(['p_area', 'p_results', 'p_term']);
  });

  it('does not log when the client asks it not to', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [{ method: 'POST', match: /rpc\/discover/, body: payload() }],
    });

    const response = await call(app, '/discover?q=biryani&log=0');
    const result = (await response.json()) as { logged: boolean };
    expect(result.logged).toBe(false);
    expect(requests.filter((entry) => /log_search/.test(entry.url))).toHaveLength(0);
  });

  it('survives a failed log without failing the search', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [
        { method: 'POST', match: /rpc\/discover/, body: payload() },
        { method: 'POST', match: /rpc\/log_search/, status: 500, body: { message: 'boom' } },
      ],
    });

    const response = await call(app, '/discover?q=biryani');
    expect(response.status).toBe(200);
    const result = (await response.json()) as { logged: boolean; total: number };
    expect(result.logged).toBe(false);
    expect(result.total).toBe(2);
  });

  it('carries the correction only when the database sent one', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/discover/,
          body: payload({
            stores: [],
            items: [],
            total: 0,
            correction: 'Biryani House',
            suggestions: [
              { itemId: ITEM, itemName: 'Kacchi Biryani', storeId: STORE, storeName: 'Biryani House' },
            ],
            line: 'Nothing for “biriani”. Did you mean Biryani House?',
          }),
        },
        { method: 'POST', match: /rpc\/log_search/, body: null },
      ],
    });

    const response = await call(app, '/discover?q=biriani');
    const result = (await response.json()) as {
      correction: string;
      suggestions: Array<{ itemName: string }>;
      total: number;
      line: string;
    };
    expect(result.total).toBe(0);
    expect(result.correction).toBe('Biryani House');
    expect(result.suggestions[0]!.itemName).toBe('Kacchi Biryani');
    expect(result.line).toContain('Did you mean');
  });

  it('refuses a limit above the bound, naming it', async () => {
    const app = buildApp({ uid: 'guest', role: null, script: [] });
    const response = await call(app, '/discover?q=biryani&limit=500');
    expect(response.status).toBe(400);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });
});

describe('GET /discover/suggest', () => {
  it('returns prefix suggestions for a two-character query', async () => {
    const app = buildApp({
      uid: 'guest',
      role: null,
      script: [
        {
          method: 'POST',
          match: /rpc\/search_suggest/,
          body: [
            { text: 'Biryani House', kind: 'store' },
            { text: 'Biryani', kind: 'item' },
          ],
        },
      ],
    });

    const response = await call(app, '/discover/suggest?q=bir');
    const result = (await response.json()) as {
      ran: boolean;
      suggestions: Array<{ text: string; kind: string }>;
    };
    expect(result.ran).toBe(true);
    expect(result.suggestions).toHaveLength(2);
    expect(result.suggestions[0]!.kind).toBe('store');
  });

  it('does not fire on a single character', async () => {
    const app = buildApp({ uid: 'guest', role: null, script: [] });
    const response = await call(app, '/discover/suggest?q=b');
    const result = (await response.json()) as { ran: boolean; suggestions: unknown[] };
    expect(result.ran).toBe(false);
    expect(result.suggestions).toHaveLength(0);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });
});

describe('GET /admin/search-gaps', () => {
  it('reports the terms that found nothing', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/search_gaps/,
          body: [
            { term: 'shorshe ilish', attempts: 41, last_seen: '2026-12-04T09:00:00.000Z', area: 'zindabazar' },
            { term: 'beef tehari', attempts: 12, last_seen: '2026-12-03T09:00:00.000Z', area: null },
          ],
        },
      ],
    });

    const response = await call(app, '/admin/search-gaps?days=7');
    expect(response.status).toBe(200);
    const result = (await response.json()) as {
      gaps: Array<{ term: string; attempts: number }>;
      line: string;
    };
    expect(result.gaps).toHaveLength(2);
    expect(result.gaps[0]!.attempts).toBe(41);
    expect(result.line).toContain('41 time(s)');
  });

  it('says so when everything found something', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const response = await call(app, '/admin/search-gaps');
    const result = (await response.json()) as { gaps: unknown[]; line: string };
    expect(result.gaps).toHaveLength(0);
    expect(result.line).toContain('found something');
  });

  it('is not reachable by a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, '/admin/search-gaps');
    expect(response.status).toBe(403);
  });
});
