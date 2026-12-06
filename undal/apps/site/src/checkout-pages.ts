/**
 * Checkout — prerendered shell, live cart.
 *
 * This page is where Undal's money becomes real, so the markup is deliberately
 * boring and the behaviour is in `checkout.js`. Three rules the page follows:
 *
 *   * **No total is computed in the browser.** Every number on this page came
 *     from `POST /checkout/quote`, which is the same code path that charges. The
 *     page formats poisha and nothing else.
 *   * **The confirm button is disabled with a reason, never merely disabled.**
 *     `canCheckout` and `blockedReason` arrive with the cart, so a customer whose
 *     basket is 12 taka short sees why before tapping.
 *   * **The client token is generated per page load.** It is what makes a
 *     double-tap on 30-second 3G one order; generating it on submit would defeat
 *     the purpose, because two taps would make two tokens.
 */
import { WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The four payment methods, in the brief's order. COD is the default. */
export const PAYMENT_METHODS = ['cod', 'bkash', 'nagad', 'bank'] as const;

const PAYMENT_LABEL: Record<(typeof PAYMENT_METHODS)[number], Record<Locale, string>> = {
  cod: { bn: 'ক্যাশ অন ডেলিভারি', en: 'Cash on delivery' },
  bkash: { bn: 'বিকাশ', en: 'bKash' },
  nagad: { bn: 'নগদ', en: 'Nagad' },
  bank: { bn: 'ব্যাংক ট্রান্সফার', en: 'Bank transfer' },
};

function strings(locale: Locale): Record<string, string> {
  return {
    empty: t(locale, 'checkout.empty'),
    emptyHint: t(locale, 'checkout.empty.hint'),
    // Two states share this page: an empty cart (`checkout.empty`) and an empty
    // order history (`empty.orders.customer`). The history has its own sentence
    // because "your cart is empty" is not what a customer with no orders has.
    ordersEmpty: t(locale, 'empty.orders.customer'),
    notificationsEmpty: t(locale, 'empty.notifications'),
    browse: t(locale, 'checkout.browse'),
    loading: t(locale, 'state.loading'),
    error: t(locale, 'error.network'),
    retry: t(locale, 'action.retry'),
    stale: t(locale, 'checkout.stale'),
    soldOut: t(locale, 'checkout.soldOut'),
    remove: t(locale, 'checkout.remove'),
    subtotal: t(locale, 'checkout.subtotal'),
    discount: t(locale, 'checkout.discount'),
    smallFee: t(locale, 'checkout.smallFee'),
    delivery: t(locale, 'checkout.delivery'),
    total: t(locale, 'checkout.total'),
    payWith: t(locale, 'checkout.payWith'),
    place: t(locale, 'checkout.place'),
    placing: t(locale, 'checkout.placing'),
    placed: t(locale, 'checkout.placed'),
    address: t(locale, 'checkout.address'),
    addressHint: t(locale, 'checkout.address.hint'),
    noAddress: t(locale, 'checkout.noAddress'),
    addAddress: t(locale, 'checkout.addAddress'),
    note: t(locale, 'checkout.note'),
    noteHint: t(locale, 'checkout.note.hint'),
    priceChanged: t(locale, 'checkout.priceChanged'),
    quoteExpired: t(locale, 'checkout.quoteExpired'),
    myOrders: t(locale, 'checkout.myOrders'),
    minutes: locale === 'bn' ? 'মিনিট' : 'min',
    // The order-status labels travel as text, because the history controller
    // renders them directly and `t()` is a build-time function.
    'order.status.placed': t(locale, 'order.status.placed'),
    'order.status.confirmed': t(locale, 'order.status.confirmed'),
    'order.status.preparing': t(locale, 'order.status.preparing'),
    'order.status.ready': t(locale, 'order.status.ready'),
    'order.status.rider_assigned': t(locale, 'order.status.riderAssigned'),
    'order.status.picked_up': t(locale, 'order.status.pickedUp'),
    'order.status.on_the_way': t(locale, 'order.status.onTheWay'),
    'order.status.delivered': t(locale, 'order.status.delivered'),
    'order.status.cancelled': t(locale, 'order.status.cancelled'),
    'order.status.refunded': t(locale, 'order.status.refunded'),
  };
}

function shell(options: {
  locale: Locale;
  title: string;
  body: string;
  page: 'checkout' | 'orders';
  extra: Record<string, unknown>;
}): string {
  const config = {
    page: options.page,
    locale: options.locale,
    endpoint: WORKER_ORIGINS.core,
    strings: strings(options.locale),
    paymentMethods: PAYMENT_METHODS.map((id) => ({
      id,
      label: PAYMENT_LABEL[id][options.locale],
    })),
    ...options.extra,
  };
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${options.locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(options.title)}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.ink}">
<meta name="undal-firebase" content="__FIREBASE_PROJECT_ID__">
<meta name="undal-apitoken" content="__FIREBASE_API_KEY__">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/auth.css">
<link rel="stylesheet" href="/checkout.css">
</head>
<body>
<main class="auth checkout">
  <a class="auth__brand" href="${options.locale === 'en' ? '/en/' : '/'}">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(options.locale, 'app.name'))}</span>
  </a>
${options.body}
</main>
<script type="application/json" id="undal-page-config">${json}</script>
<script src="/checkout.js" defer></script>
</body>
</html>
`;
}

export function checkoutPage(locale: Locale): string {
  const body = `
  <h1>${escapeHtml(t(locale, 'checkout.title'))}</h1>

  <section id="cart-section" aria-busy="true">
    <p class="state" id="cart-state">${escapeHtml(t(locale, 'state.loading'))}</p>
    <ul class="lines" id="lines"></ul>
    <p class="hint" id="cart-hint" hidden></p>
  </section>

  <section class="panel" id="delivery-section" hidden>
    <h2>${escapeHtml(t(locale, 'checkout.address'))}</h2>
    <p class="field__hint">${escapeHtml(t(locale, 'checkout.address.hint'))}</p>
    <label class="field">
      <span class="u-sr-only">${escapeHtml(t(locale, 'checkout.address'))}</span>
      <select id="address"></select>
    </label>
    <p class="field__hint" id="no-address" hidden>
      ${escapeHtml(t(locale, 'checkout.noAddress'))}
      <a href="/account/">${escapeHtml(t(locale, 'checkout.addAddress'))}</a>
    </p>

    <fieldset class="field">
      <legend>${escapeHtml(t(locale, 'checkout.payWith'))}</legend>
      <div id="payment-methods" class="choices"></div>
    </fieldset>

    <label class="field">
      <span>${escapeHtml(t(locale, 'checkout.note'))}</span>
      <input id="note" maxlength="300" autocomplete="off">
      <span class="field__hint">${escapeHtml(t(locale, 'checkout.note.hint'))}</span>
    </label>
  </section>

  <section class="panel" id="quote-section" hidden>
    <dl class="totals" id="totals"></dl>
    <p class="hint" id="quote-note" role="status" aria-live="polite"></p>
    <button type="button" class="button" id="place" disabled>
      ${escapeHtml(t(locale, 'checkout.place'))}
    </button>
  </section>

  <section class="panel" id="done-section" hidden>
    <h2>${escapeHtml(t(locale, 'checkout.placed'))}</h2>
    <p id="done-body"></p>
    <a class="button button--quiet" href="/orders/">${escapeHtml(t(locale, 'checkout.myOrders'))}</a>
  </section>

  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
  `;

  return shell({
    locale,
    title: t(locale, 'checkout.title'),
    body,
    page: 'checkout',
    extra: {},
  });
}

export function ordersPage(locale: Locale): string {
  const body = `
  <h1>${escapeHtml(t(locale, 'checkout.myOrders'))}</h1>
  <p class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</p>
  <ul class="orders" id="orders" aria-busy="true"></ul>
  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
  `;

  return shell({
    locale,
    title: t(locale, 'checkout.myOrders'),
    body,
    page: 'orders',
    extra: {},
  });
}

/** Checkout chrome. Tokens only. */
export const CHECKOUT_CSS = `/* Checkout and order history. */
.checkout { max-width: 40rem; }
.checkout h1 { font-family: var(--u-font-display); margin-bottom: var(--u-4); }

.lines { list-style: none; margin: 0 0 var(--u-4); padding: 0; display: grid; gap: var(--u-2); }
.line {
  display: grid; grid-template-columns: 1fr auto auto; gap: var(--u-3); align-items: center;
  padding: var(--u-3); border-radius: var(--u-r-md);
  background: var(--u-surface); border: 1px solid var(--u-line);
}
.line[data-available='false'] { opacity: .6; }
.line__name { font-weight: 600; }
.line__meta { color: var(--u-ink-soft); font-size: .875rem; }
.line__total { font-weight: 600; white-space: nowrap; }
.line button {
  min-height: var(--u-tap); padding: 0 var(--u-3);
  border-radius: var(--u-r-pill); border: 1px solid var(--u-line-strong);
  background: transparent; color: inherit; font: inherit; cursor: pointer;
}

.panel { margin-bottom: var(--u-5); }
.panel h2 { font-family: var(--u-font-display); font-size: 1.0625rem; margin: 0 0 var(--u-2); }

.choices { display: grid; gap: var(--u-2); margin-top: var(--u-2); }
@media (min-width: 30em) { .choices { grid-template-columns: repeat(2, 1fr); } }
.choice {
  display: flex; align-items: center; gap: var(--u-2);
  min-height: var(--u-tap); padding: 0 var(--u-3);
  border: 1px solid var(--u-line-strong); border-radius: var(--u-r-md);
  cursor: pointer;
}
.choice:has(input:checked) { border-color: var(--u-ink); background: var(--u-surface); }

.totals { margin: 0 0 var(--u-4); display: grid; grid-template-columns: 1fr auto; gap: var(--u-2); }
.totals dt { color: var(--u-ink-soft); }
.totals dd { margin: 0; text-align: end; font-variant-numeric: tabular-nums; }
.totals dt[data-role='total'], .totals dd[data-role='total'] {
  font-weight: 700; color: var(--u-ink); padding-top: var(--u-2); border-top: 1px solid var(--u-line);
}
.totals dd[data-role='total'] { font-size: 1.125rem; }

.hint { color: var(--u-ink-soft); font-size: .875rem; }
.hint[data-kind='warn'] { color: var(--u-ink); font-weight: 600; }

.orders { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--u-2); }
.order {
  display: flex; justify-content: space-between; gap: var(--u-3);
  padding: var(--u-3); border-radius: var(--u-r-md);
  background: var(--u-surface); border: 1px solid var(--u-line);
  text-decoration: none; color: inherit;
}
.order__meta { color: var(--u-ink-soft); font-size: .875rem; }
.order__total { font-weight: 600; white-space: nowrap; }
`;
