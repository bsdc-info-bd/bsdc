/**
 * The browse controller, executed.
 *
 * Every other test in this folder reads `browse-client.js` as **text** and
 * asserts things about the source: that it contains no `innerHTML`, that it has
 * four states, that it builds a URL a particular way. All of that is worth
 * having and none of it is the question — the question is what a customer sees
 * on a page with no stores in it, and until Response 28 nothing could answer it
 * without a browser.
 *
 * So this file parses the real prerendered HTML with `linkedom`, runs the real
 * controller against it with a scripted `fetch`, and asserts on the **DOM** that
 * results. The controller is not mocked, the markup is the markup the build
 * writes, and the only fake is the network — which is the one thing a unit test
 * must fake and the one thing the zero-mock rule has always allowed inside a
 * test.
 *
 * It found the defect R28 exists for: `?categoryId=` carried the slug and the
 * Worker validated a uuid, so all twenty-four category pages were a 400.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { categoryPage, storePage } from '../src/browse-pages.js';

/**
 * The slice of `Document` this file uses.
 *
 * The site's `tsconfig` carries `lib: ["ES2022"]` and `types: ["node"]` — no DOM
 * lib, deliberately, so a page builder cannot reach for `window` at build time.
 * The test executes browser code, so it declares the four methods it needs rather
 * than pulling the whole DOM into every typecheck.
 */
interface Doc {
  getElementById: (id: string) => any;
  querySelector: (selector: string) => any;
  querySelectorAll: (selector: string) => ArrayLike<any>;
}

const source = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const CONTROLLER = source('browse-client.js');

/** One scripted response, matched by a regex against the request URL. */
interface Reply {
  match: RegExp;
  status?: number;
  body: unknown;
}

interface Asked {
  url: string;
}

/**
 * Run the page.
 *
 * `linkedom` gives a real parser and a real DOM without a browser: the tests have
 * no headless Chrome (none is installed here) and a jsdom dependency for four
 * assertions would be a worse trade than one 60 KB parser.
 */
function open(
  html: string,
  replies: Reply[],
  options: { pathname?: string; authenticated?: boolean } = {},
): { document: Doc; asked: Asked[]; Event: new (type: string) => unknown } {
  const { document, window } = parseHTML(html);
  const asked: Asked[] = [];

  if (options.pathname) {
    Object.defineProperty(window, 'location', {
      value: { pathname: options.pathname, href: 'https://undal.bsdc.info.bd' + options.pathname },
      configurable: true,
    });
  }

  // The *container's* array is read on every call, so a reply pushed after the
  // controller has started is visible to the retry it enables.
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    asked.push({ url });
    const reply = replies.find((entry) => entry.match.test(url));
    if (!reply) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  // The controller reads `document` and `window` from the global scope, exactly as
  // a `<script>` tag does. `new Function` gives it its own scope so two tests in
  // one file cannot leak state into each other.
  const run = new Function(
    'window',
    'document',
    'fetch',
    'location',
    'URL',
    `${CONTROLLER}`,
  );
  run(window, document, fetchImpl, window.location, URL);

  return {
    document: document as unknown as Doc,
    asked,
    Event: window.Event as unknown as new (type: string) => unknown,
  };
}

/** Let every pending promise in the controller settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.unstubAllGlobals());

const STORE = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Rahman Kitchen',
  type: 'restaurant',
  coverUrl: '',
  avgRating: 4.4,
  ratingCount: 18,
  distanceKm: 1.2,
  prepMinutes: 20,
  deliveryFeePoisha: 4500,
  minOrderPoisha: 10000,
  isOpenNow: true,
  opensInMinutes: 0,
  rankScore: 80,
  reason: '',
};

describe('the category page, executed', () => {
  it('asks for the stores by the slug the page was built with', async () => {
    const { asked } = open(categoryPage('en', 'biryani'), [
      { match: /\/v1\/stores\?/, body: { data: [], total: 0 } },
    ]);
    await settle();

    expect(asked).toHaveLength(1);
    // The exported page and the controller have to agree about this string. They
    // did not: the page was built per slug and the route demanded a uuid.
    expect(asked[0]?.url).toContain('categoryId=biryani');
  });

  it('renders the designed empty state when the category has no store', async () => {
    const { document } = open(categoryPage('en', 'biryani'), [
      { match: /\/v1\/stores\?/, body: { data: [], total: 0 } },
    ]);
    await settle();

    const state = document.querySelector('#stores .state');
    expect(state).not.toBeNull();
    // The sentence a customer reads, not a class name.
    expect(state?.textContent).toContain('No vendors available in your area yet.');
    expect(document.getElementById('stores')?.getAttribute('aria-busy')).toBe('false');
  });

  it('renders one card per store and clears the busy flag', async () => {
    const { document } = open(categoryPage('en', 'biryani'), [
      { match: /\/v1\/stores\?/, body: { data: [STORE], total: 1 } },
    ]);
    await settle();

    const cards = document.querySelectorAll('#stores li');
    expect(cards).toHaveLength(1);
    expect(document.querySelector('.card__name')?.textContent).toBe('Rahman Kitchen');
    expect(document.getElementById('count')?.textContent).toBe('1 stores');
  });

  it('never puts a store name into the DOM as markup', async () => {
    const hostile = { ...STORE, name: '<img src=x onerror=alert(1)>Kitchen' };
    const { document } = open(categoryPage('en', 'biryani'), [
      { match: /\/v1\/stores\?/, body: { data: [hostile], total: 1 } },
    ]);
    await settle();

    // `textContent` is the only thing the controller sets, so the angle brackets
    // arrive as characters and the hostile name creates no element at all. (The
    // page's own `img` is the brand mark, so the assertion names the class the
    // hostile markup would have created.)
    expect(document.querySelectorAll('.card__cover img')).toHaveLength(0);
    expect(document.querySelectorAll('img[src="x"]')).toHaveLength(0);
    expect(document.querySelector('.card__name')?.textContent).toBe(
      '<img src=x onerror=alert(1)>Kitchen',
    );
  });

  it('offers a retry when the request fails, and a tap re-asks', async () => {
    const replies: Reply[] = [];
    const view = open(categoryPage('en', 'biryani'), replies);
    await settle();
    // Nothing matched, so the first attempt is the 404 fallback: a failure.
    expect(view.document.querySelector('#stores .state button')).not.toBeNull();

    // Now the network is back.
    replies.push({ match: /\/v1\/stores\?/, body: { data: [STORE], total: 1 } });

    const button = view.document.querySelector('#stores .state button') as unknown as {
      dispatchEvent: (event: unknown) => void;
    };
    button.dispatchEvent(new view.Event('click'));
    await settle();

    expect(view.document.querySelectorAll('#stores li')).toHaveLength(1);
    expect(view.document.querySelector('.card__name')?.textContent).toBe('Rahman Kitchen');
  });
});

describe('the store page, executed', () => {
  const page = (store: Record<string, unknown>, unavailableCount = 0) => ({
    store,
    sections: [
      {
        category: { id: 'c1', slug: 'biryani', nameBn: 'বিরিয়ানি', nameEn: 'Biryani' },
        items: [
          { id: 'i1', name: 'Mutton Biryani', description: 'Kacchi style', pricePoisha: 22000, available: true },
          { id: 'i2', name: 'Beef Tehari', description: '', pricePoisha: 18000, available: false },
        ],
      },
    ],
    unavailableCount,
  });

  it('fills the shell from one request, including the sold-out badge', async () => {
    const { document, asked } = open(
      storePage('en', STORE.id),
      [{ match: /\/page$/, body: page(STORE, 1) }],
      { pathname: `/store/${STORE.id}/` },
    );
    await settle();

    expect(asked[0]?.url).toContain(`/v1/stores/${STORE.id}/page`);
    expect(document.getElementById('store-name')?.textContent).toBe('Rahman Kitchen');
    expect(document.querySelectorAll('.item')).toHaveLength(2);
    expect(document.querySelector('.item[data-available="false"] .item__soldout')).not.toBeNull();
    expect(document.getElementById('sold-out-note')?.hidden).toBe(false);
    expect(document.getElementById('store')?.getAttribute('aria-busy')).toBe('false');
  });

  it('formats both prices from poisha and never computes a new one', async () => {
    const { document } = open(storePage('en', STORE.id), [{ match: /\/page$/, body: page(STORE) }], {
      pathname: `/store/${STORE.id}/`,
    });
    await settle();

    const prices = Array.from(document.querySelectorAll('.item__price') as ArrayLike<{ textContent: string }>).map(
      (node) => node.textContent,
    );
    expect(prices).toEqual(['Tk 220', 'Tk 180']);
  });

  it('renders a 404 as the empty state, not as a network error', async () => {
    const { document } = open(
      storePage('en', STORE.id),
      [{ match: /\/page$/, status: 404, body: { error: { code: 'NOT_FOUND' } } }],
      { pathname: `/store/${STORE.id}/` },
    );
    await settle();

    // A missing store is titled with the empty state and gets **no** retry
    // button: tapping it would ask the same 404 again.
    expect(document.getElementById('store-name')?.textContent).toContain(
      'No vendors available in your area yet.',
    );
    expect(document.querySelector('#state button')).toBeNull();
  });
});
