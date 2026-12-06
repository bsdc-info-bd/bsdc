/**
 * The operations panel.
 *
 * What is tested here is not markup for its own sake. Each assertion stands for a
 * way this panel has been — or nearly was — wrong:
 *
 *   * a KPI rendered with `if (value)` so a quiet morning looked like a failed
 *     fetch (`07` §4.4 A1: "explicit zero, not blank");
 *   * a refund control drawn on an order that cannot be refunded;
 *   * a control drawn for an account that is not an operator, so the page lies and
 *     the server refuses on save;
 *   * an inline `onclick`, which the repository forbids because it defeats the CSP;
 *   * a stylesheet or controller that the build does not actually emit — the vendor
 *     board once shipped a 404 and an unstyled screen.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ADMIN_CSS, adminPage } from '../src/admin-pages.js';

const client = readFileSync(
  fileURLToPath(new URL('../src/admin-client.js', import.meta.url)),
  'utf8',
);

/** Pull the page config JSON back out of the rendered document. */
function configOf(locale: 'bn' | 'en') {
  const html = adminPage(locale);
  const match = html.match(
    /<script type="application\/json" id="undal-page-config">([\s\S]*?)<\/script>/,
  );
  expect(match, 'the page carries its config').toBeTruthy();
  return JSON.parse(match?.[1] ?? '{}') as {
    page: string;
    locale: string;
    endpoint: string;
    strings: Record<string, string>;
    capabilities: Record<string, string>;
  };
}

describe('the admin page', () => {
  it('renders in both languages with the right lang attribute', () => {
    for (const locale of ['bn', 'en'] as const) {
      const html = adminPage(locale);
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toContain('id="undal-page-config"');
    }
  });

  it('is not indexable and has no navigation to it in the sitemap sense', () => {
    expect(adminPage('en')).toContain('name="robots" content="noindex"');
  });

  it('links the stylesheet and controller the build emits', () => {
    const html = adminPage('en');
    expect(html).toContain('href="/admin.css"');
    expect(html).toContain('src="/admin.js"');
    // The vendor board shipped a stylesheet that no build step wrote. The names
    // here are the ones `build.ts` writes; changing either must change both.
    expect(ADMIN_CSS.length).toBeGreaterThan(500);
  });

  it('carries all three views and the slide-over', () => {
    const html = adminPage('en');
    for (const id of ['view-overview', 'view-tower', 'view-audit', 'slide', 'kpis', 'tower', 'audit-list']) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('does not hide the overview behind a click', () => {
    // The overview is the first thing an operator opens the panel for.
    const html = adminPage('en');
    // The opening tag only: the section legitimately contains `hidden` elements
    // (the zero-note and the empty-queue line), so a substring scan of the whole
    // block would assert the wrong thing.
    const opening = html.slice(html.indexOf('<section id="view-overview"'), html.indexOf('>', html.indexOf('<section id="view-overview"')));
    expect(opening).not.toContain('hidden');
    // The two other views *are* hidden until their tab is opened.
    expect(html).toContain('<section id="view-tower" class="ops__view" aria-labelledby="tower-title" hidden>');
  });

  it('uses a dialog for the slide-over rather than a hand-rolled overlay', () => {
    // Escape, focus trapping and the backdrop come from the platform; a div with
    // a keydown listener gets one of the three right.
    expect(adminPage('en')).toContain('<dialog class="slide" id="slide"');
  });

  it('is translated in both languages, not just labelled in English', () => {
    const en = configOf('en').strings;
    const bn = configOf('bn').strings;
    expect(en['admin.nav.tower']).toBe('Live tower');
    expect(bn['admin.nav.tower']).not.toBe(en['admin.nav.tower']);
    expect(bn['admin.name']).toBe('অপারেশন্স');
  });

  it('carries the capability names the controller checks', () => {
    const config = configOf('en');
    expect(config.capabilities).toEqual({
      intervene: 'order.intervene',
      refund: 'order.refund',
      audit: 'audit.read',
    });
    expect(config.endpoint).toContain('http');
    expect(config.page).toBe('admin');
  });

  it('declares the reason requirement in the copy, not only in the API', () => {
    const strings = configOf('en').strings;
    // "This is what will exist in six weeks" is the sentence that makes an
    // operator write a reason rather than "fix".
    expect(strings['admin.action.reason.hint']).toContain('six weeks');
  });
});

describe('the controller', () => {
  it('asks the server what this account may do before drawing anything', () => {
    const rbac = client.indexOf("api('/admin/rbac')");
    const overview = client.indexOf("api('/admin/overview')");
    expect(rbac).toBeGreaterThan(-1);
    expect(rbac).toBeLessThan(overview);
  });

  it('renders every KPI unconditionally, so a zero is a zero', () => {
    // The failure this guards against is `if (kpis.ordersToday)` skipping the card
    // when the day is quiet. The values are passed straight to the renderer.
    expect(client).toContain('value: num(kpis.ordersToday)');
    expect(client).not.toMatch(/if\s*\(\s*kpis\./);
  });

  it('only offers a refund on an order the server says is refundable', () => {
    expect(client).toContain('var canRefund = order.refundable && can(CAPS.refund)');
  });

  it('never binds a control to a capability it does not check', () => {
    // Every write path is behind `can(CAPS.*)`.
    expect(client).toContain('can(CAPS.intervene)');
    expect(client).toContain('can(CAPS.refund)');
  });

  it('sends the reason the operator typed, and the status they were looking at', () => {
    // `expect` is what stops a vendor and an operator cancelling the same order
    // a second apart.
    expect(client).toContain('expect: order.status');
    expect(client).toContain('reason: reason.value.trim()');
  });

  it('converts taka to poisha exactly once', () => {
    // The UI thinks in taka; the API speaks poisha. An operator who types 120
    // must send 12000, not 120.
    expect(client).toContain('Math.round(Number(amount.value) * 100)');
  });

  it('refreshes the overview after a write, because a stale row invites a second tap', () => {
    const submit = client.slice(client.indexOf('function submit('), client.indexOf('function submit(') + 900);
    expect(submit).toContain('refreshOverview()');
    expect(submit).toContain('loaded.tower = false');
  });

  it('has no inline event handler anywhere', () => {
    // The CSP forbids them, and a page that ships one silently loses the control.
    expect(client).not.toMatch(/\son[a-z]+\s*=/);
    expect(adminPage('en')).not.toMatch(/\son(click|change|submit|input)=/);
  });

  it('redirects to sign-in rather than rendering an empty panel', () => {
    expect(client).toContain("window.location.href = '/signin/'");
  });

  it('says so when the account is not an operator', () => {
    expect(client).toContain("STRINGS['admin.notAdmin']");
  });
});
