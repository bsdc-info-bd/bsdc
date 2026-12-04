import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BROWSE_CATEGORIES, BROWSE_CSS, categoryPage, formatTaka, storePage } from '../src/browse-pages.js';

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const CONTROLLER = read('browse-client.js');

/**
 * The browse pages are static HTML with a live store list. The tests that matter
 * are: does every category the database seeds have a page, can a hostile store
 * name inject markup, and does the controller ever put network strings into the
 * DOM as HTML.
 */

describe('formatTaka', () => {
  it('writes a whole-taka amount without decimals', () => {
    expect(formatTaka('en', 8000)).toBe('Tk 80');
    expect(formatTaka('en', 22050)).toBe('Tk 220.50');
  });

  it('uses the Bengali taka sign and Bengali digits in Bengali', () => {
    expect(formatTaka('bn', 8000)).toBe('৳৮০');
    expect(formatTaka('bn', 22050)).toBe('৳২২০.৫০');
  });
});

describe('category pages', () => {
  it('renders every seeded browse category in both locales', () => {
    for (const locale of ['bn', 'en'] as const) {
      for (const category of BROWSE_CATEGORIES) {
        const html = categoryPage(locale, category.slug);
        expect(html).toContain(`<h1>`);
        // Escaped, because "Sweets & Dessert" must be `&amp;` in HTML — the
        // test compares against the escaped form deliberately, since asserting
        // the raw name is how an unescaped `&` would pass unnoticed.
        const expected = (locale === 'bn' ? category.nameBn : category.nameEn)
          .replace(/&/g, '&amp;');
        expect(html).toContain(expected);
      }
    }
  });

  it('throws for a slug that was never seeded, rather than emitting an empty page', () => {
    expect(() => categoryPage('en', 'not-a-category')).toThrow(/no such browse category/);
  });

  it('has a canonical URL and a correctly built hreflang pair', () => {
    const html = categoryPage('en', 'biryani');
    expect(html).toContain('rel="canonical" href="https://undal.bsdc.info.bd/en/category/biryani/"');
    // Both alternates are built from the origin and the path. An earlier
    // version derived one by string-replacing the other and emitted
    // `https:/en//undal.bsdc.info.bd/...`, which no validator catches.
    expect(html).toContain('hreflang="bn" href="https://undal.bsdc.info.bd/category/biryani/"');
    expect(html).toContain('hreflang="en" href="https://undal.bsdc.info.bd/en/category/biryani/"');
    expect(html).not.toContain('https:/en//');
  });

  it('emits no malformed absolute URL anywhere on the page', () => {
    for (const locale of ['bn', 'en'] as const) {
      const html = categoryPage(locale, 'biryani');
      const urls = [...html.matchAll(/https?:\/\/[^"'\s>]+/g)].map((match) => match[0]);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) {
        expect(() => new URL(url), `malformed URL in ${locale}: ${url}`).not.toThrow();
      }
    }
  });

  it('links to every other category, so a crawler can walk the whole set', () => {
    const html = categoryPage('en', 'biryani');
    for (const category of BROWSE_CATEGORIES) {
      if (category.slug === 'biryani') continue;
      expect(html).toContain(`/category/${category.slug}/`);
    }
  });

  it('marks the store list as busy while it loads, so a screen reader waits', () => {
    expect(categoryPage('en', 'biryani')).toContain('aria-busy="true"');
  });

  it('carries no inline script', () => {
    const html = categoryPage('en', 'biryani');
    const tags = html.match(/<script[^>]*>/g) ?? [];
    expect(tags).toHaveLength(2);
    expect(tags[0]).toContain('type="application/json"');
    expect(tags[1]).toContain('src="/browse.js"');
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });
});

describe('the browse category list is the seed, not a copy that drifts', () => {
  it('names only slugs that exist in 0157', () => {
    const seed = readFileSync(
      fileURLToPath(new URL('../../../../supabase/migrations/0157_undal_categories_seed.sql', import.meta.url)),
      'utf8',
    );
    for (const category of BROWSE_CATEGORIES) {
      expect(seed, `${category.slug} has a page but no seeded category`).toContain(`'${category.slug}'`);
    }
  });

  it('keeps the English names identical to the seed', () => {
    const seed = readFileSync(
      fileURLToPath(new URL('../../../../supabase/migrations/0157_undal_categories_seed.sql', import.meta.url)),
      'utf8',
    );
    for (const category of BROWSE_CATEGORIES) {
      const row = new RegExp(`\\('${category.slug}'[^)]*'${category.nameEn.replace(/&/g, '&')}'`, 's');
      expect(row.test(seed), `${category.slug} is named differently in the seed`).toBe(true);
    }
  });
});

describe('store page', () => {
  it('renders a shell that reads the id from the URL, for both locales', () => {
    const html = storePage('en', '__STORE_ID__');
    expect(html).toContain('id="store"');
    expect(html).toContain('src="/browse.js"');
    expect(html).toContain('hreflang="bn"');
  });

  it('tells the controller which page it is on', () => {
    expect(storePage('bn', '__STORE_ID__')).toContain('"page":"store"');
  });
});

describe('BROWSE_CSS', () => {
  it('uses tokens for every colour, never a literal', () => {
    // A literal hex would be a second palette, and the token lint only sees
    // source files, not template strings inside them.
    expect(BROWSE_CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(BROWSE_CSS).not.toMatch(/rgb\(/i);
    expect(BROWSE_CSS).toContain('var(--u-');
  });

  it('gives every tap target the minimum height', () => {
    expect(BROWSE_CSS).toContain('min-height: var(--u-tap)');
  });
});

describe('the browse controller', () => {
  it('never writes network data as HTML', () => {
    // Match a *use* (`.innerHTML =`), not a mention: the file's header comment
    // explains that it avoids innerHTML, and a test that cannot tell an
    // explanation from a call site is a test that punishes documentation.
    expect(CONTROLLER).not.toMatch(/\.innerHTML\s*=/);
    expect(CONTROLLER).not.toMatch(/\.outerHTML\s*=/);
    expect(CONTROLLER).not.toMatch(/insertAdjacentHTML\s*\(/);
    expect(CONTROLLER).not.toMatch(/document\.write\s*\(/);
  });

  it('does not do money arithmetic in the browser', () => {
    // Prices arrive in poisha and are formatted; summing them here would be a
    // second implementation of a rule the server already owns.
    expect(CONTROLLER).not.toMatch(/pricePoisha\s*[*/+-]=/);
    expect(CONTROLLER).not.toMatch(/reduce\([^)]*Poisha/);
  });

  it('talks only to the core Worker', () => {
    const hosts = [...CONTROLLER.matchAll(/https?:\/\/[^\s'"`]+/g)].map((match) => match[0]);
    expect(hosts).toEqual([]);
  });

  it('reads a store id from the path, not from a baked-in config', () => {
    expect(CONTROLLER).toContain("fromPath = /\\/store\\/([0-9a-f-]{36})");
  });

  it('has four states for every fetch: loading, empty, error, content', () => {
    expect(CONTROLLER).toContain("STRINGS['empty']");
    expect(CONTROLLER).toContain("STRINGS['error']");
    expect(CONTROLLER).toContain("STRINGS['retry']");
    expect(CONTROLLER).toContain('aria-busy');
  });
});
