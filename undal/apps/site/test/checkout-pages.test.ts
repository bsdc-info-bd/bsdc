/**
 * Checkout page tests.
 *
 * The page's job is narrow and worth pinning down:
 *
 *   1. it never computes money — every displayed total is formatted from a
 *      server value, so a client-side arithmetic bug cannot invent a price;
 *   2. it explains a disabled "Place order" button instead of merely disabling
 *      it;
 *   3. it sends the *same* `clientToken` on every tap, which is the only reason
 *      a double submit becomes one order;
 *   4. it satisfies the CSP the site ships with — no inline handlers.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHECKOUT_CSS, PAYMENT_METHODS, checkoutPage, ordersPage } from '../src/checkout-pages.js';

const controller = readFileSync(
  fileURLToPath(new URL('../src/checkout-client.js', import.meta.url)),
  'utf8',
);

describe('checkout page', () => {
  it('renders in both languages and declares the right lang', () => {
    for (const locale of ['bn', 'en'] as const) {
      const html = checkoutPage(locale);
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toContain('id="undal-page-config"');
    }
  });

  it('is not indexable — a checkout page in a search result is a dead end', () => {
    expect(checkoutPage('en')).toContain('name="robots" content="noindex"');
    expect(ordersPage('en')).toContain('name="robots" content="noindex"');
  });

  it('loads exactly two scripts, both same-origin files', () => {
    const html = checkoutPage('en');
    const scripts = html.match(/<script/g) ?? [];
    // One config block, one controller. `script-src 'self'` would refuse a third.
    expect(scripts.length).toBe(2);
    expect(html).toContain('<script src="/checkout.js" defer>');
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it('embeds the payment methods, with cash on delivery present and first', () => {
    expect(PAYMENT_METHODS[0]).toBe('cod');
    const html = checkoutPage('bn');
    expect(html).toContain('"paymentMethods"');
    expect(html).toContain('bkash');
    expect(html).toContain('nagad');
    expect(html).toContain('bank');
  });

  it('labels the payment methods in the page language, not in English always', () => {
    const bn = checkoutPage('bn');
    expect(bn).toContain('ক্যাশ অন ডেলিভারি');
    expect(checkoutPage('en')).toContain('Cash on delivery');
  });

  it('carries no Bengali numerals into the English page', () => {
    expect(checkoutPage('en')).not.toMatch(/[০-৯]/);
  });

  it('points the controller at the core Worker', () => {
    expect(checkoutPage('en')).toMatch(/"endpoint":"https?:\/\/[^"]+"/);
  });

  it('gives the order history its own page and heading', () => {
    const html = ordersPage('en');
    expect(html).toContain('Your orders');
    expect(html).toContain('id="orders"');
    expect(html).toContain('/checkout.js');
  });

  it('has a totals list that starts empty — the server fills it', () => {
    // Nothing is hard-coded into the markup: an empty <dl> means a customer can
    // never see a price that the quote endpoint did not produce.
    expect(checkoutPage('en')).toContain('<dl class="totals" id="totals"></dl>');
  });

  it('starts the confirm button disabled and says why in the cart section', () => {
    expect(checkoutPage('en')).toMatch(/id="place" disabled/);
    expect(checkoutPage('en')).toContain('id="cart-hint"');
  });

  it('ships a stylesheet without literal hex colours', () => {
    expect(CHECKOUT_CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(CHECKOUT_CSS).toContain('var(--u-');
  });

  it('gives every tap target a minimum height', () => {
    // The remove button is the only one declared here; it uses the shared token.
    expect(CHECKOUT_CSS).toMatch(/min-height:\s*var\(--u-tap\)/);
  });
});

describe('checkout controller', () => {
  it('mints one client token per page load, not per submit', () => {
    // The token is created at module scope and referenced inside the submit
    // handler. If it moved into `place()`, two taps would make two orders.
    const mint = controller.indexOf('CLIENT_TOKEN =');
    const place = controller.indexOf('function place()');
    expect(mint).toBeGreaterThan(-1);
    expect(mint).toBeLessThan(place);
    const placeBody = controller.slice(place, controller.indexOf('renderMethods();', place));
    // Exactly one `clientToken:` in the submit path, and its value is the
    // module-level constant. (`\s*` would backtrack onto the space before the
    // value, so the check is written against the whole assignment.)
    const tokens = placeBody.match(/clientToken:\s*\S+/g) ?? [];
    expect(tokens).toEqual(['clientToken: CLIENT_TOKEN']);
  });

  it('formats poisha and never does arithmetic on money', () => {
    // `taka()` divides by 100 to display. Nothing else may touch a price: a
    // second total is a second answer to what the order costs.
    const money = controller.match(/\bpoisha\b\s*\/\s*100/gi) ?? [];
    expect(money.length).toBe(1);
    expect(controller).not.toMatch(/subtotalPoisha\s*[-+*/]/);
    expect(controller).not.toMatch(/totalPoisha\s*[-+*/]/);
  });

  it('renders the server\'s blockedReason verbatim', () => {
    expect(controller).toContain('show(cartHint, cart.blockedReason, \'warn\')');
  });

  it('gates the confirm button on a quote, not on the cart alone', () => {
    expect(controller).toContain('if (!state.quote)');
  });

  it('re-quotes after a 409 instead of retrying the stale total', () => {
    expect(controller).toMatch(/error\.status === 409/);
    expect(controller).toMatch(/refreshQuote\(\);/);
  });

  it('escapes nothing by hand — text goes in through textContent', () => {
    // `innerHTML` is how a vendor's store name becomes markup. The whole
    // controller builds nodes with `createElement` and assigns `textContent`.
    expect(controller).not.toMatch(/\.innerHTML\s*=/);
    expect(controller).not.toMatch(/insertAdjacentHTML/);
  });

  it('sends the bearer token and never a cookie', () => {
    expect(controller).toContain("Authorization: 'Bearer ' + token");
    expect(controller).not.toContain('credentials:');
  });

  it('redirects to sign-in on 401 rather than showing an empty cart', () => {
    expect(controller).toMatch(/response\.status === 401/);
    expect(controller).toContain("window.location.href = '/signin/'");
  });

  it('quotes in poisha from the core Worker, via a relative version path', () => {
    expect(controller).toContain("api('/checkout/quote'");
    expect(controller).toContain("api('/orders'");
    expect(controller).toContain("api('/cart'");
  });

  it('defaults to cash on delivery', () => {
    expect(controller).toMatch(/method\.id === 'cod'/);
  });

  it('parses as strict mode code with no stray syntax', () => {
    // A parse check: the file is served as-is, so a syntax error is a blank page.
    expect(() => new Function(controller)).not.toThrow();
  });
});
