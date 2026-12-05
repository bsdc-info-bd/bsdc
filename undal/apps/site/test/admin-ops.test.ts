/**
 * The operator's second half, as the browser loads it.
 *
 * Three files, in three `<script>` tags, with no bundler — which means the failure
 * mode this test exists for is not a logic error but a **load-order** one: a
 * `window.UndalOpsCommon` that is `undefined` when the next file runs takes the
 * whole pricing tab down with a `TypeError` that the build cannot catch and the
 * typechecker never sees.
 *
 * The other assertion worth having is money. `money()` is the only place an
 * integer of poisha becomes something a person reads, and it is asserted against
 * the numbers an operator in Sylhet actually sees: a ৳250 delivery fee, a
 * ৳1,240.50 remittance, and a day's takings that crosses a lakh.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ADMIN_CSS, adminPage } from '../src/admin-pages.js';

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const commonSource = read('admin-ops-common.js');
const deskSource = read('admin-ops-client.js');
const cashSource = read('admin-ops-cash.js');
const payoutSource = read('admin-ops-payouts.js');

/**
 * A DOM small enough to be honest about: the three scripts are loaded in the order
 * the page loads them, against the same `window`, with `getElementById` returning
 * null for everything. That is exactly the state a script sees before the views
 * exist, so a file that touches an element at top level throws here the way it
 * would in a browser whose markup had drifted.
 */
function loadScripts() {
  const window: Record<string, unknown> = {};
  const document = {
    getElementById: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      className: '',
      textContent: '',
      appendChild: () => undefined,
      setAttribute: () => undefined,
      addEventListener: () => undefined,
    }),
    addEventListener: () => undefined,
  };
  const sessionStorage = { getItem: () => 'token', removeItem: () => undefined };

  const run = (source: string) =>
    new Function('window', 'document', 'sessionStorage', 'fetch', source)(
      window,
      document,
      sessionStorage,
      () => Promise.resolve(new Response('{}')),
    );

  for (const source of [commonSource, deskSource, cashSource, payoutSource]) run(source);
  return window;
}

describe('the operator desk scripts', () => {
  it('load in dependency order without a bundler', () => {
    // Every file reads its dependency at load time; a reordered tag list is a
    // `TypeError` on the pricing tab and nothing else on the page notices.
    expect(() => loadScripts()).not.toThrow();
  });

  it('expose the shared plumbing the other two files read', () => {
    const window = loadScripts();
    const common = window['UndalOpsCommon'] as Record<string, unknown>;
    expect(common).toBeDefined();
    for (const key of ['num', 'text', 'money', 'agoFrom', 'api', 'say', 'register', 'dispatch']) {
      expect(typeof common[key], `UndalOpsCommon.${key}`).toBe('function');
    }
  });

  it('register all four views on one dispatcher', () => {
    // The bug this catches: a second file assigning `window.UndalAdminOps` wholesale
    // replaces the first file's loader, and the pricing tab silently stops loading.
    const window = loadScripts();
    const ops = window['UndalAdminOps'] as { load: (view: string) => Promise<unknown> };
    expect(typeof ops.load).toBe('function');

    // Unknown views resolve rather than throwing, because the panel calls `load`
    // for every tab it switches to.
    return expect(ops.load('overview')).resolves.toBeUndefined();
  });

  it('are one of each: no duplicated money formatter', () => {
    // Two implementations of poisha-to-taka is how one of them ends up missing the
    // lakh grouping and a day's takings reads as a foreign number.
    expect(deskSource).not.toContain('function money(');
    expect(cashSource).not.toContain('function money(');
    expect(payoutSource).not.toContain('function money(');
    expect(commonSource).toContain('function money(');
  });

  it('never call setInterval', () => {
    // These views change when someone acts on them. A poll would replace the row an
    // operator was about to click.
    for (const source of [commonSource, deskSource, cashSource, payoutSource]) {
      expect(source).not.toContain('window.setInterval');
    }
  });

  it('carry no inline handlers and no innerHTML', () => {
    // `innerHTML` with a vendor-supplied store name is how a menu item XSSes the
    // operator's session; every string in these files goes through `textContent`.
    for (const source of [commonSource, deskSource, cashSource, payoutSource]) {
      expect(source).not.toMatch(/\son[a-z]+\s*=\s*["']/);
      expect(source).not.toContain('.innerHTML');
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Money, as an operator reads it                                             */
/* -------------------------------------------------------------------------- */

describe('the money formatter', () => {
  /** Reach into the shared module's formatter without a DOM. */
  function moneyIn(poisha: number | null): string {
    const window = loadScripts();
    const common = window['UndalOpsCommon'] as { money: (value: number | null) => string };
    return common.money(poisha);
  }

  it('shows Bengali digits and a taka sign by default', () => {
    // The default locale is `bn`, which is what the platform serves first.
    expect(moneyIn(25000)).toBe('\u09F3\u09E8\u09EB\u09E6');
  });

  it('groups a day\u2019s takings the way they are written locally', () => {
    // 1,24,050 — a lakh-crossing number on a Friday. `124,050` reads as a foreign
    // figure to the person reconciling the cash.
    expect(moneyIn(12405000)).toBe('\u09F3\u09E7,\u09E8\u09EA,\u09E6\u09EB\u09E6');
  });

  it('keeps paisa when the amount is not whole', () => {
    expect(moneyIn(124050)).toBe('\u09F3\u09E7,\u09E8\u09EA\u09E6.\u09EB\u09E6');
  });

  it('distinguishes a missing amount from a zero one', () => {
    // A COD total of ৳0 is a real order; a missing total is a broken join, and the
    // difference decides whether an operator rings someone.
    expect(moneyIn(null)).toBe('\u2014');
    expect(moneyIn(0)).toBe('\u09F3\u09E6');
  });

  it('keeps a refund signed', () => {
    expect(moneyIn(-1500)).toBe('-\u09F3\u09E7\u09EB');
  });
});

/* -------------------------------------------------------------------------- */
/* The page                                                                   */
/* -------------------------------------------------------------------------- */

describe('the panel page', () => {
  it('carries all four R20 views and the R39 payouts view', () => {
    const html = adminPage('en');
    for (const view of ['pricing', 'moderation', 'disputes', 'cash', 'payouts']) {
      expect(html).toContain(`id="view-${view}"`);
      expect(html).toContain(`data-view="${view}"`);
      expect(html).toContain(`id="${view}-title"`);
    }
  });

  it('labels the pricing table and the bulk bar in both languages', () => {
    expect(adminPage('en')).toContain('Pricing rules');
    // Bengali `য়` is written two ways: precomposed U+09DF and the decomposed
    // `য` + nukta (U+09AF U+09BC). Same letter on screen, different bytes, so
    // this asserts against the codepoints the strings file actually ships.
    expect(adminPage('bn')).toContain('\u09ae\u09c2\u09b2\u09cd\u09af\u09c7\u09b0 \u09a8\u09bf\u09af\u09bc\u09ae');
    expect(adminPage('bn')).toContain('\u09A8\u09BF\u09B0\u09CD\u09AC\u09BE\u099A\u09BF\u09A4 approve');
  });

  it('loads the three desk scripts after the panel\u2019s own', () => {
    const html = adminPage('en');
    const panelAt = html.indexOf('src="/admin.js"');
    const commonAt = html.indexOf('src="/admin-ops-common.js"');
    const deskAt = html.indexOf('src="/admin-ops.js"');
    const cashAt = html.indexOf('src="/admin-ops-cash.js"');

    expect(panelAt).toBeGreaterThan(-1);
    expect(commonAt).toBeGreaterThan(panelAt);
    expect(deskAt).toBeGreaterThan(commonAt);
    expect(cashAt).toBeGreaterThan(deskAt);
    expect(html.indexOf('src="/admin-ops-payouts.js"')).toBeGreaterThan(cashAt);
  });

  it('offers no amount field on the payouts view', () => {
    // A payout's amount is the ledger's. A form with a sum in it is a form that pays a typo,
    // so the page must never give an operator somewhere to type one.
    expect(adminPage('en')).not.toMatch(/id="payout-amount"/);
    expect(payoutSource).not.toMatch(/amountPoisha\s*:/);
  });

  it('draws only the actions the server said the reader may take', () => {
    expect(payoutSource).toContain('row.actions');
    // No local re-derivation of the four-eyes rule: the sentence comes from the Worker.
    expect(payoutSource).not.toMatch(/requestedBy\s*===/);
    expect(payoutSource).not.toMatch(/approvedBy\s*===/);
  });

  it('styles the preview and the pricing rows', () => {
    // A preview that looks like the table it changes is a preview an operator
    // scrolls past.
    expect(ADMIN_CSS).toContain('.preview');
    expect(ADMIN_CSS).toContain('.pricing__row[data-source=\'paused\']');
    expect(ADMIN_CSS).toContain('.bulkbar');
  });
});

describe('the statements view (R45)', () => {
  const statements = read('admin-ops-statements.js');
  const html = adminPage('en');

  it('is a tab, and its script loads after the money-out queue', () => {
    expect(html).toContain('data-view="statements"');
    expect(html).toContain('id="view-statements"');
    expect(html.indexOf('src="/admin-ops-statements.js"')).toBeGreaterThan(
      html.indexOf('src="/admin-ops-payouts.js"'),
    );
  });

  it('renders one or everything missing, and never loops the upload in the browser', () => {
    expect(statements).toContain("'/render'");
    expect(statements).toContain("'/admin/invoices/render-pending'");
    // One request for the run: fifty Cloudinary uploads from a tab is a timeout, not a job.
    expect(statements).not.toMatch(/for\s*\([^)]*\)\s*\{[^}]*\/render/s);
  });

  it('asks whether the lines still add up, and says the difference when they do not', () => {
    expect(statements).toContain("'/check'");
    expect(statements).toContain('admin.statements.check.ok');
    expect(statements).toContain('admin.statements.check.bad');
    expect(statements).toContain('result.differencePoisha');
  });
});
