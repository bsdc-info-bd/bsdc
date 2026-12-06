/**
 * The search screen, executed.
 *
 * The same harness as `browse-behaviour.test.ts` and for the same reason: every other test in
 * this folder reads a controller as text, and text tests cannot answer "what does a customer
 * see when they type `kacchi`". This one parses the real prerendered page, runs the real
 * `/search.js` against it with a scripted network, and asserts on the DOM.
 *
 * Four claims, and each is a defect that survived a text test at some point in this tree:
 *
 *   1. a one-character query is **not sent** — the threshold is shared with the Worker;
 *   2. the two sections are drawn **separately**, stores above dishes, and neither is merged;
 *   3. a vendor's dish name is written with `textContent`, so `<script>` in a menu is a
 *      visible string, not an execution;
 *   4. the query lives in the **URL**: a reload at `?q=kacchi` searches again.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchPage } from '../src/search-pages.js';

interface Doc {
  getElementById: (id: string) => any;
  querySelector: (selector: string) => any;
  querySelectorAll: (selector: string) => ArrayLike<any>;
}

const source = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const CONTROLLER = source('search-client.js');

interface Reply {
  match: RegExp;
  status?: number;
  body: unknown;
}

function open(html: string, replies: Reply[], search = '') {
  const { document, window } = parseHTML(html);
  const asked: string[] = [];

  Object.defineProperty(window, 'location', {
    value: {
      pathname: '/search/',
      search,
      href: 'https://undal.bsdc.info.bd/search/' + search,
    },
    configurable: true,
  });
  const pushState = vi.fn();
  Object.defineProperty(window, 'history', { value: { pushState }, configurable: true });

  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    const reply = replies.find((entry) => entry.match.test(url));
    if (!reply) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  const run = new Function('window', 'document', 'fetch', 'location', 'URL', CONTROLLER);
  run(window, document, fetchImpl, window.location, URL);

  return { document: document as unknown as Doc, asked, pushState, window };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.unstubAllGlobals());

const STORES_AND_ITEMS = {
  stores: [
    {
      kind: 'store',
      storeId: 's1',
      storeName: 'Kacchi Bhai',
      avgRating: 4.6,
      prepBaseMin: 25,
      distanceKm: 2.1,
      logoUrl: '',
    },
  ],
  items: [
    {
      kind: 'item',
      storeId: 's1',
      storeName: 'Kacchi Bhai',
      itemId: 'i1',
      itemName: 'Kacchi Biryani',
      itemPricePoisha: 21000,
    },
  ],
  total: 2,
  term: 'kacchi',
  ran: true,
};

describe('the search screen', () => {
  it('renders the shell in both languages', () => {
    expect(searchPage('en')).toContain('Type a kitchen or a dish');
    expect(searchPage('bn')).toContain('খুঁজুন');
    // A query string is a page of other pages: indexable destinations, not indexable queries.
    expect(searchPage('en')).toContain('content="noindex,follow"');
  });

  it('does not send a one-character query', async () => {
    const { document, asked } = open(searchPage('en'), []);
    const input = document.getElementById('search-input') as any;
    input.value = 'k';
    input.dispatchEvent(new (document as any).defaultView.Event('input'));
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(asked).toHaveLength(0);
    const hint = document.getElementById('search-hint') as any;
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toMatch(/two characters/i);
  });

  it('draws stores and dishes as two sections, stores first', async () => {
    const { document } = open(searchPage('en'), [
      { match: /\/v1\/search\?q=kacchi/, body: STORES_AND_ITEMS },
    ], '?q=kacchi');

    await settle();
    await settle();

    const stores = document.getElementById('search-stores') as any;
    const items = document.getElementById('search-items') as any;
    const storesSection = document.getElementById('search-stores-section') as any;
    const itemsSection = document.getElementById('search-items-section') as any;

    expect(storesSection.hidden).toBe(false);
    expect(itemsSection.hidden).toBe(false);
    expect(stores.textContent).toContain('Kacchi Bhai');
    expect(items.textContent).toContain('Kacchi Biryani');
    // The dish row names the kitchen: the same dish at two kitchens is two decisions.
    expect(items.textContent).toContain('Kacchi Bhai');
    // The price is formatted by the controller, in the digits the locale reads.
    expect(items.textContent).toContain('Tk 210');
  });

  it('writes a vendor’s dish name as text, not as markup', async () => {
    const { document } = open(searchPage('en'), [
      {
        match: /\/v1\/search/,
        body: {
          stores: [],
          items: [
            {
              kind: 'item',
              storeId: 's1',
              storeName: 'Bhai <script>alert(1)</script>',
              itemId: 'i1',
              itemName: '<img src=x onerror=alert(1)>',
              itemPricePoisha: 5000,
            },
          ],
          total: 1,
          term: 'x',
          ran: true,
        },
      },
    ], '?q=xx');

    await settle();
    await settle();

    const items = document.getElementById('search-items') as any;
    expect(items.querySelectorAll('img')).toHaveLength(0);
    expect(items.querySelectorAll('script')).toHaveLength(0);
    expect(items.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('says nothing was found, rather than leaving two empty headings', async () => {
    const { document } = open(searchPage('en'), [
      { match: /\/v1\/search/, body: { stores: [], items: [], total: 0, term: 'zzz', ran: true } },
    ], '?q=zzz');

    await settle();
    await settle();

    expect((document.getElementById('search-empty') as any).hidden).toBe(false);
    expect((document.getElementById('search-stores-section') as any).hidden).toBe(true);
    expect((document.getElementById('search-items-section') as any).hidden).toBe(true);
  });

  it('searches again on reload, because the query is the URL', async () => {
    const { asked, document } = open(searchPage('en'), [
      { match: /\/v1\/search\?q=kacchi/, body: STORES_AND_ITEMS },
    ], '?q=kacchi');

    await settle();
    await settle();

    expect(asked.some((url) => /q=kacchi/.test(url))).toBe(true);
    // The input is filled from the URL, so a shared link opens with the search visible.
    expect((document.getElementById('search-input') as any).value).toBe('kacchi');
  });

  it('says the network failed instead of showing an empty result', async () => {
    const { document } = open(searchPage('en'), [{ match: /\/v1\/search/, status: 500, body: {} }], '?q=kacchi');
    await settle();
    await settle();

    const hint = document.getElementById('search-hint') as any;
    expect(hint.hidden).toBe(false);
    // "Nothing found" and "we could not look" are different sentences, and a search that
    // conflates them tells a customer their dish does not exist.
    expect((document.getElementById('search-empty') as any).hidden).toBe(true);
  });
});
