/**
 * Earnings — the page `GET /me/invoices` has answered for since Response 23 and
 * no surface ever showed.
 *
 * A rider finishes a Friday shift; the invoice is issued by the cron, a PDF is
 * rendered and attached — and the only way to see any of it was the admin queue.
 * Two string keys (`empty.invoices.rider`, `empty.invoices.vendor`) were written
 * in Response 3 for exactly this screen and had never been rendered by anything;
 * `packages/shared-ui/src/empty-states.ts` is the list that noticed.
 *
 * The page is one shell for both audiences: the Worker decides what the caller
 * may see, and the page prints what it is given. Nothing here computes money —
 * `netPoisha` arrives from the invoice row, which the database issued.
 */
import { WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function strings(locale: Locale): Record<string, string> {
  return {
    title: t(locale, 'billing.title'),
    subtitle: t(locale, 'billing.sub'),
    period: t(locale, 'billing.period'),
    net: t(locale, 'billing.net'),
    orders: t(locale, 'billing.orders'),
    attach: t(locale, 'billing.attach'),
    noDocument: t(locale, 'billing.noDocument'),
    loading: t(locale, 'state.loading'),
    error: t(locale, 'error.network'),
    retry: t(locale, 'action.retry'),
    // Both empty states travel: the controller picks by the caller's role, which
    // it learns from the same response, so a rider never reads "Saturday".
    'empty.invoices.rider': t(locale, 'empty.invoices.rider'),
    'empty.invoices.vendor': t(locale, 'empty.invoices.vendor'),
    'status.pending': t(locale, 'billing.status.pending'),
    'status.verified': t(locale, 'billing.status.verified'),
    'status.paid': t(locale, 'billing.status.paid'),
    'status.rejected': t(locale, 'billing.status.rejected'),
  };
}

export function billingPage(locale: Locale): string {
  const config = {
    page: 'billing',
    locale,
    endpoint: WORKER_ORIGINS.core,
    strings: strings(locale),
  };
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(t(locale, 'billing.title'))} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.ink}">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/billing.css">
</head>
<body>
<main class="billing">
  <a class="billing__brand" href="${locale === 'en' ? '/en/' : '/'}">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(locale, 'app.name'))}</span>
  </a>
  <h1>${escapeHtml(t(locale, 'billing.title'))}</h1>
  <p class="billing__sub">${escapeHtml(t(locale, 'billing.sub'))}</p>

  <p class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</p>
  <ul class="invoices" id="invoices" aria-busy="true"></ul>
  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
</main>
<script type="application/json" id="undal-page-config">${json}</script>
<script src="/billing.js" defer></script>
</body>
</html>
`;
}

/** Earnings chrome. Tokens only, so the palette still has one source. */
export const BILLING_CSS = `/* Earnings: one invoice a week. */
.billing { max-width: 44rem; margin: 0 auto; padding: var(--u-4) var(--u-4) var(--u-10); }
.billing__brand {
  display: inline-flex; align-items: center; gap: var(--u-2);
  color: inherit; text-decoration: none; font-weight: 600; margin-bottom: var(--u-5);
}
.billing__brand img { border-radius: var(--u-r-sm); }
.billing h1 { font-family: var(--u-font-display); margin: 0 0 var(--u-2); }
.billing__sub { color: var(--u-ink-soft); margin: 0 0 var(--u-5); }

.invoices { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--u-3); }
.invoice {
  display: grid; gap: var(--u-2);
  padding: var(--u-4); border-radius: var(--u-r-md);
  background: var(--u-surface); border: 1px solid var(--u-line);
}
.invoice__head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--u-3); }
.invoice__period { font-weight: 600; }
.invoice__net { font-variant-numeric: tabular-nums; font-weight: 600; }
.invoice__meta { color: var(--u-ink-soft); font-size: .875rem; }
.invoice__state { font-size: .875rem; }
.invoice__state[data-status='paid'] { color: var(--u-success); }
.invoice__state[data-status='rejected'] { color: var(--u-danger); }
.invoice__attach {
  justify-self: start;
  min-height: var(--u-tap); padding: 0 var(--u-3);
  border-radius: var(--u-r-pill); border: 1px solid var(--u-line-strong);
  background: transparent; color: inherit; font: inherit; cursor: pointer;
}
`;
