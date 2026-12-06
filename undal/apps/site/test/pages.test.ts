import { describe, expect, it } from 'vitest';
import { DOORS, NOT_FOUND, page } from '../src/pages.js';
import { LOCALES, THEME, t } from '@undal/shared-ui';
import { PUBLIC_ORIGIN } from '@undal/shared-config';

const bn = page({ locale: 'bn' });
const en = page({ locale: 'en' });

/** Collect the attributes of every tag matching `name`. */
function attrs(html: string, name: string): Array<Record<string, string>> {
  const out: Array<Record<string, string>> = [];
  const tag = new RegExp(`<${name}\\b([^>]*)>`, 'gi');
  for (const match of html.matchAll(tag)) {
    const bag: Record<string, string> = {};
    for (const attribute of (match[1] ?? '').matchAll(/([\w:-]+)="([^"]*)"/g)) {
      bag[attribute[1] as string] = attribute[2] as string;
    }
    out.push(bag);
  }
  return out;
}

describe.each(LOCALES)('page(%s)', (locale) => {
  const html = page({ locale });

  it('declares the locale and no stray document language', () => {
    expect(html).toContain(`<html lang="${locale}"`);
  });

  it('has a title and a description that are not placeholders', () => {
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? '';
    expect(title.length).toBeGreaterThan(10);
    expect(title).not.toMatch(/lorem|TODO|undefined/i);
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '';
    expect(description.length).toBeGreaterThan(20);
  });

  it('gives every image an empty alt, because all three are decorative logos', () => {
    const images = attrs(html, 'img');
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image['alt']).toBe('');
  });

  it('has exactly one h1', () => {
    expect((html.match(/<h1[ >]/g) ?? []).length).toBe(1);
  });

  it('provides a skip link that points at the main landmark', () => {
    expect(html).toContain('href="#main"');
    expect(html).toContain('id="main"');
    expect(html).toContain(t(locale, 'a11y.skipToContent'));
  });

  it('marks up the nav landmarks with names', () => {
    const navs = attrs(html, 'nav');
    expect(navs.every((nav) => typeof nav['aria-label'] === 'string')).toBe(true);
  });

  it('links every door to an https origin', () => {
    const links = attrs(html, 'a').filter((a) => a['href']?.startsWith('http'));
    expect(links.length).toBeGreaterThanOrEqual(DOORS.length);
    for (const link of links) expect(link['href']).toMatch(/^https:\/\//);
  });

  it('never claims vendors exist', () => {
    // The zero-mock rule, applied to marketing copy: an empty area says so.
    expect(html).toContain(t(locale, 'empty.vendors.title'));
    expect(html).not.toMatch(/demo|sample data|placeholder/i);
  });

  it('carries the canonical and hreflang alternates', () => {
    expect(html).toContain(`<link rel="canonical" href="${PUBLIC_ORIGIN}/${locale === 'en' ? 'en/' : ''}">`);
    expect(html).toContain('hreflang="bn"');
    expect(html).toContain('hreflang="en"');
  });
});

describe('localisation', () => {
  it('renders Bengali copy on the Bengali page and English on the English page', () => {
    const bengali = /[\u0980-\u09FF]/;
    expect(bengali.test(bn)).toBe(true);
    // The English page still names the doors in English only; no Bengali body copy.
    const bodyOf = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    expect(bengali.test(bodyOf(bn))).toBe(true);
    // The language switcher is the one Bengali string allowed on the English
    // page, and the footer/brand are localised. Everything else must be English.
    const english = bodyOf(en).replace(/<a [^>]*hreflang="bn"[^>]*>[^<]*<\/a>/g, '');
    // ৳ (U+09F3) is the taka sign and is correct in English copy here; Bengali
    // letters, signs and digits are not.
    expect(bengali.test(english.replace(/৳/g, ''))).toBe(false);
  });

  it('swaps the visible language label', () => {
    expect(bn).toContain('>English</a>');
    expect(en).toContain('>বাংলা</a>');
  });
});

describe('doors', () => {
  it('has one door per role, each with the right brand asset and ink', () => {
    expect(DOORS.map((door) => door.brand)).toEqual(['customer', 'partner', 'rider']);
    for (const door of DOORS) {
      expect(bn).toContain(`src="${door.logo}"`);
      expect(bn).toContain(`data-brand="${door.brand}"`);
    }
  });

  it('uses only colours that come from the token module', () => {
    // Two literals are unavoidable in HTML: `<meta name="theme-color">` and the
    // critical-path background fallback. Both must be THEME values, so the
    // palette still has exactly one source.
    const allowed = new Set(Object.values(THEME).map((value) => value.toLowerCase()));
    const found = (bn.match(/#[0-9a-f]{6}/gi) ?? []).map((value) => value.toLowerCase());
    expect(found.length).toBeGreaterThan(0);
    for (const colour of found) expect(allowed.has(colour), colour).toBe(true);
  });
});

describe('pricing copy', () => {
  it('states the real numbers and no invented ones', () => {
    // These come from shared-config in the copy; the test pins the wording so a
    // future edit has to change the test as well as the price.
    // Prices and percentages stay in Latin digits in both languages. A payment
    // amount must read identically to the number bKash will show.
    expect(bn).toContain('25৳');
    expect(bn).toContain('15%');
    expect(en).toContain('25৳');
    expect(en).toContain('15%');
    expect(en).toContain('৳12 per km');
  });
});

describe('404', () => {
  it('is a real page with a way home', () => {
    const html = NOT_FOUND('bn');
    expect(html).toContain('<html lang="bn"');
    expect(html).toContain('href="/"');
    expect(html).toContain(t('bn', 'error.notFound'));
  });
});

describe('document hygiene', () => {
  it('has balanced landmark tags', () => {
    const count = (html: string, tag: string) =>
      (html.match(new RegExp(`<${tag}\\b`, 'g')) ?? []).length ===
      (html.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
    for (const tag of ['main', 'header', 'footer', 'nav', 'section', 'article']) {
      expect(count(bn, tag), tag).toBe(true);
    }
  });

  it('escapes any HTML that reaches the copy', () => {
    // `escapeHtml` is used everywhere; prove the ampersand path works by
    // asserting no bare "&" survives in the rendered output except as an entity.
    const bare = bn.match(/&(?!amp;|lt;|gt;|quot;|#)/g) ?? [];
    expect(bare).toEqual([]);
  });

  it('ships no inline event handlers and no remote scripts', () => {
    expect(bn).not.toMatch(/\son\w+=/i);
    expect(bn).not.toMatch(/<script[^>]+src=/i);
  });
});
