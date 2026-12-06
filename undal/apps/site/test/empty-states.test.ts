/**
 * The empty-state gate.
 *
 * `docs/undal/README.md` §2.4: every screen with nothing on it renders a
 * designed sentence. Four rounds of review had "verified" that by reading the
 * copy — and `empty.invoices.rider` and `empty.invoices.vendor` were written in
 * Response 3 and rendered by nothing until Response 28 built the earnings page.
 *
 * The list now lives in `@undal/shared-ui` as data, and this file is what turns
 * it into a rule:
 *
 *   1. every key in the list exists in **both** catalogues;
 *   2. the two languages are actually different (a copied English string is an
 *      untranslated screen, which reads to a Bengali customer as a bug);
 *   3. the module that claims to render it exists;
 *   4. the module actually *names the key* — a source read, which is the only
 *      way to see it without a browser;
 *   5. and the negative: a key whose name begins `empty.` that this list does
 *      not have is a state with no owner.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EMPTY_STATES, messageKeys, messages } from '@undal/shared-ui';

const UNDAL_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const url = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const read = (relative: string) => readFileSync(`${UNDAL_ROOT}${relative}`, 'utf8');

/** Every key whose name marks it as an empty state. */
const emptyKeysInCatalogues = () =>
  messageKeys('en').filter((key) => key.startsWith('empty.') || key === 'checkout.empty');

describe('every empty state is declared, translated and rendered', () => {
  it('has a state for every screen, and no duplicate keys', () => {
    const keys = EMPTY_STATES.map((state) => state.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThanOrEqual(9);
  });

  it('names a key that both catalogues actually have', () => {
    const english = new Set(messageKeys('en'));
    const bengali = new Set(messageKeys('bn'));
    for (const state of EMPTY_STATES) {
      expect(english.has(state.key), `missing en: ${state.key}`).toBe(true);
      expect(bengali.has(state.key), `missing bn: ${state.key}`).toBe(true);
    }
  });

  it('is written twice, not copied', () => {
    for (const state of EMPTY_STATES) {
      const en = messages.en[state.key as keyof typeof messages.en];
      const bn = messages.bn[state.key as keyof typeof messages.bn];
      expect(en.length, state.key).toBeGreaterThan(10);
      expect(bn, `${state.key} is still English in the Bengali catalogue`).not.toBe(en);
      // Bengali copy contains Bengali. This catches a half-translated row that is
      // not identical to the English only because a word was changed.
      expect(/[\u0980-\u09FF]/.test(bn), `${state.key} has no Bengali script`).toBe(true);
    }
  });

  it('is rendered by a file that exists and names the key', () => {
    for (const state of EMPTY_STATES) {
      // `renderedBy` is relative to `undal/`, which is what `UNDAL_ROOT` is.
      const path = state.renderedBy;
      expect(existsSync(`${UNDAL_ROOT}${path}`), `${state.key}: ${path} does not exist`).toBe(true);
      expect(read(path).includes(state.key), `${state.key} is not named in ${path}`).toBe(true);
    }
  });

  it('leaves no empty-state key without an owner', () => {
    const declared = new Set(EMPTY_STATES.map((state) => state.key));
    // `empty.vendors.body` is the second line of a state whose first line is
    // `empty.vendors.title` — one state, two keys, both rendered on the same page.
    // Named here rather than skipped silently.
    const hints = new Set(['empty.vendors.body']);
    const orphans = emptyKeysInCatalogues().filter((key) => !declared.has(key) && !hints.has(key));
    expect(orphans).toEqual([]);
  });
});

describe('the earnings page', () => {
  it('ships in both languages with the two invoice sentences', async () => {
    const { billingPage } = await import('../src/billing-pages.js');
    for (const locale of ['bn', 'en'] as const) {
      const html = billingPage(locale);
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toContain('id="undal-page-config"');
      // Both travel: the controller chooses by the caller's kind, so neither can
      // be dropped at build time without a screen losing its empty state.
      expect(html).toContain(locale === 'bn' ? 'প্রথম ইনভয়েস' : 'Your first invoice arrives');
    }
  });

  it('is noindex, because an invoice list is nobody else\'s business', async () => {
    const { billingPage } = await import('../src/billing-pages.js');
    expect(billingPage('en')).toContain('name="robots" content="noindex"');
  });

  it('links the two same-origin assets the build writes', async () => {
    const { billingPage } = await import('../src/billing-pages.js');
    const html = billingPage('en');
    expect(html).toContain('href="/billing.css"');
    expect(html).toContain('src="/billing.js"');
    expect(html).not.toMatch(/<script[^>]+src="http/);
  });

  it('computes no money: the controller divides once and does nothing else', () => {
    const source = read(BILLING_CLIENT);
    // Exactly one division, in the formatter, and no arithmetic operator touching
    // a poisha value anywhere else.
    const divisions = source.match(/\/ 100/g) ?? [];
    expect(divisions).toHaveLength(1);
    expect(source).not.toMatch(/netPoisha\s*[+\-*/]/);
    expect(source).not.toContain('innerHTML');
  });
});

const BILLING_CLIENT = 'apps/site/src/billing-client.js';
