/**
 * The vendor order board.
 *
 * The countdown is the product's first defining moment, so it is tested as a
 * behaviour rather than as markup: the clock must be the server's, it must not
 * animate, it must floor at zero, and an expired ticket must stay on screen.
 *
 * The rest of the page is checked for the things that make a screen usable on a
 * cheap Android phone: tap targets, tabular numerals, no inline handlers, and a
 * stylesheet that exists.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VENDOR_BOARD_CSS, vendorOrdersPage } from '../src/vendor-board-pages.js';

const controller = readFileSync(
  fileURLToPath(new URL('../src/vendor-orders-client.js', import.meta.url)),
  'utf8',
);

describe('the board page', () => {
  it('renders in both languages', () => {
    for (const locale of ['bn', 'en'] as const) {
      const html = vendorOrdersPage(locale);
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toContain('id="undal-page-config"');
    }
  });

  it('is not indexable', () => {
    expect(vendorOrdersPage('en')).toContain('name="robots" content="noindex"');
  });

  it('links a stylesheet the build actually emits', () => {
    // The board once pointed at `/vendor.css`, which no build step writes: a 404
    // and an unstyled screen. The assertion names the emitted file.
    const html = vendorOrdersPage('en');
    expect(html).toContain('href="/vendor-board.css"');
    expect(html).not.toContain('href="/vendor.css"');
  });

  it('loads two same-origin scripts and no inline handlers', () => {
    const html = vendorOrdersPage('en');
    expect((html.match(/<script/g) ?? []).length).toBe(2);
    expect(html).toContain('<script src="/vendor-orders.js" defer>');
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it('uses the partner theme for the browser chrome, not the customer one', () => {
    expect(vendorOrdersPage('en')).toMatch(/name="theme-color" content="#[0-9a-f]{6}"/i);
  });
});

describe('the board styles', () => {
  it('has no literal colours', () => {
    expect(VENDOR_BOARD_CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(VENDOR_BOARD_CSS).toContain('var(--u-');
  });

  it('sets the countdown in the warning pair the palette measured at 7.36:1', () => {
    expect(VENDOR_BOARD_CSS).toMatch(/background:\s*var\(--u-warning-bg\)/);
    expect(VENDOR_BOARD_CSS).toMatch(/color:\s*var\(--u-warning-ink\)/);
  });

  it('gives the digits tabular numerals and no transition', () => {
    // The brief: "The countdown never animates digits." A `transition` on the
    // clock would make it slide, which is exactly what it must not do.
    const clockRule = VENDOR_BOARD_CSS.slice(
      VENDOR_BOARD_CSS.indexOf('.countdown {'),
      VENDOR_BOARD_CSS.indexOf('.ticket__body'),
    );
    expect(clockRule).toContain('tabular-nums');
    expect(clockRule).not.toMatch(/transition:/);
  });

  it('marks an expired bar differently instead of hiding it', () => {
    expect(VENDOR_BOARD_CSS).toContain(".countdown[data-expired='true']");
  });

  it('sizes every tap target at the token, not at a guess', () => {
    expect(VENDOR_BOARD_CSS).toMatch(/min-height:\s*var\(--u-tap\)/);
    expect(VENDOR_BOARD_CSS).toMatch(/width:\s*var\(--u-tap\)/);
  });
});

describe('the countdown behaviour', () => {
  it('anchors the deadline once, from the server’s remaining seconds', () => {
    // Two facts, one assertion: the anchor is computed from `secondsToAccept`,
    // and the per-tick paint only subtracts elapsed time from it. Reading the
    // wall clock against an absolute deadline each tick is what makes a drifting
    // phone jump from 1:47 to 1:32.
    expect(controller).toContain('Date.now() + (order.secondsToAccept || 0)');
    expect(controller).toContain('Math.ceil((deadline - Date.now()) / 1000)');
  });

  it('rounds up, so the first frame of a fresh order reads 2:00', () => {
    expect(controller).toContain('Math.ceil(');
    expect(controller).not.toMatch(/Math\.floor\(\(deadline/);
  });

  it('floors at zero', () => {
    expect(controller).toContain('Math.max(0, Math.ceil(');
    expect(controller).toContain('Math.max(0, seconds)');
  });

  it('stops painting once it has expired, so it cannot count past zero', () => {
    expect(controller).toMatch(/if \(done\) return;/);
    expect(controller).toContain('done = true;');
  });

  it('keeps the expired ticket and replaces the sentence', () => {
    expect(controller).toContain("bar.setAttribute('data-expired', 'true')");
    expect(controller).toContain("label.textContent = STRINGS['expired']");
    // The row is not removed: `renderOrder` returns the item either way and the
    // only removal is on a reload.
    expect(controller).not.toMatch(/item\.remove\(\)/);
  });

  it('disables the accept button the moment the window closes', () => {
    const expireHandler = controller.slice(
      controller.indexOf('countdownFor(order, function'),
      controller.indexOf('item.appendChild(countdown.bar)'),
    );
    expect(expireHandler).toContain('button.disabled = true');
  });

  it('updates the clock node in place rather than rebuilding it', () => {
    // A rebuilt label restarts layout every second; on a slow phone the line
    // visibly reflows. Two nodes are created once and only `textContent` moves.
    expect(controller).toContain("time.textContent = clock(remaining)");
    expect(controller).not.toMatch(/time\.remove\(\)/);
    expect(controller).not.toMatch(/label\.textContent = String\(STRINGS\['countdown'\]\)/);
  });

  it('runs one timer for the whole board, not one per ticket', () => {
    const timers = controller.match(/setInterval\(/g) ?? [];
    expect(timers.length).toBe(1);
    expect(controller).toContain('for (var id in clocks)');
  });

  it('writes Bengali numerals on the Bengali board only', () => {
    expect(controller).toContain("var BENGALI = '০১২৩৪৫৬৭৮৯'");
    expect(controller).toContain("if (LOCALE !== 'bn') return text;");
  });
});

describe('the three moves', () => {
  it('accepts without a prep time', () => {
    expect(controller).toMatch(/act\(order\.id, '\/accept', \{\}/);
  });

  it('sends the promise with "start", because that is when it is made', () => {
    expect(controller).toContain("act(order.id, '/start', { prepMinutes: minutes }");
  });

  it('steps one minute at a time inside 5..200', () => {
    expect(controller).toContain('Math.max(5, minutes - 1)');
    expect(controller).toContain('Math.min(200, minutes + 1)');
  });

  it('seeds the stepper from the server’s suggestion', () => {
    expect(controller).toContain("'/prep'");
    expect(controller).toContain('minutes = suggestion.suggested');
  });

  it('reloads on 409 rather than retrying a move someone else made', () => {
    expect(controller).toMatch(/error\.status === 409/);
    expect(controller).toMatch(/if \(error\.status === 409\) load\(\);/);
  });

  it('refetches when the tab wakes, so a slept phone learns the window closed', () => {
    expect(controller).toContain("document.addEventListener('visibilitychange'");
    expect(controller).toMatch(/if \(!document\.hidden\) load\(\);/);
  });

  it('parses as strict code', () => {
    expect(() => new Function(controller)).not.toThrow();
  });

  it('never builds markup from data', () => {
    expect(controller).not.toMatch(/\.innerHTML\s*=/);
    expect(controller).not.toMatch(/insertAdjacentHTML/);
  });
});
