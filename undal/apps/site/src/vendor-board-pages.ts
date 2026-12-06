/**
 * The vendor order board — V3, the 2-minute countdown.
 *
 * This page is the product's first defining moment. A kitchen has two minutes to
 * accept an order before the platform cancels it as `vendor_device_unreachable`,
 * and the brief is specific about how that is shown:
 *
 *   * a persistent bar: "1:47 left — accept this order", ink on warning;
 *   * the remaining time never animates — digits change once a second, in
 *     tabular numerals, so the line does not jitter on a phone held at arm's
 *     length over a wok;
 *   * at 0:00 the order does not vanish. The row stays and says it was cancelled,
 *     because a row that disappears reads as a bug and a row that explains itself
 *     reads as a rule.
 *
 * Everything else on the page is deliberately plain: prep-time `+`/`−`, the
 * three moves, and the store's own on-time record. The colour is all in the
 * countdown, which is the only thing on this screen a vendor must not miss.
 */
import { WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function strings(locale: Locale): Record<string, string> {
  return {
    title: t(locale, 'vendor.board.title'),
    empty: t(locale, 'vendor.board.empty'),
    closed: t(locale, 'vendor.board.closed'),
    accept: t(locale, 'vendor.board.accept'),
    start: t(locale, 'vendor.board.start'),
    ready: t(locale, 'vendor.board.ready'),
    prep: t(locale, 'vendor.board.prep'),
    prepHint: t(locale, 'vendor.board.prep.hint'),
    decrease: t(locale, 'vendor.board.prep.decrease'),
    increase: t(locale, 'vendor.board.prep.increase'),
    shortened: t(locale, 'vendor.board.shortened'),
    shortenedHint: t(locale, 'vendor.board.shortened.hint'),
    onTimeNone: t(locale, 'vendor.board.onTime.none'),
    newOrder: t(locale, 'vendor.board.newOrder'),
    cod: t(locale, 'vendor.board.cod'),
    paid: t(locale, 'vendor.board.paid'),
    yourPromise: t(locale, 'vendor.board.yourPromise'),
    overdue: t(locale, 'vendor.board.overdue'),
    countdown: t(locale, 'vendor.countdown'),
    expired: t(locale, 'vendor.countdown.expired'),
    loading: t(locale, 'state.loading'),
    error: t(locale, 'error.network'),
  };
}

export function vendorOrdersPage(locale: Locale): string {
  const config = {
    page: 'vendor-orders',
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
<title>${escapeHtml(t(locale, 'vendor.board.title'))} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.partner}">
<meta name="undal-firebase" content="__FIREBASE_PROJECT_ID__">
<meta name="undal-apitoken" content="__FIREBASE_API_KEY__">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/vendor-board.css">
</head>
<body class="board">
<main class="board__main">
  <header class="board__head">
    <h1>${escapeHtml(t(locale, 'vendor.board.title'))}</h1>
    <p class="board__record" id="record" hidden></p>
  </header>

  <p class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</p>
  <ul class="tickets" id="tickets" aria-busy="true"></ul>

  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
</main>
<script type="application/json" id="undal-page-config">${json}</script>
<script src="/vendor-orders.js" defer></script>
</body>
</html>
`;
}

/** The board's chrome. Tokens only — the palette lives in `tokens.css`. */
export const VENDOR_BOARD_CSS = `/* Vendor order board. */
.board { background: var(--u-paper); min-height: 100dvh; }
.board__main { max-width: 46rem; margin: 0 auto; padding: var(--u-4) var(--u-4) var(--u-6); }

.board__head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--u-3); }
.board__head h1 { font-family: var(--u-font-display); font-size: 1.375rem; margin: 0; }
.board__record { margin: 0; color: var(--u-ink-soft); font-size: .875rem; }

.tickets { list-style: none; margin: var(--u-4) 0 0; padding: 0; display: grid; gap: var(--u-3); }

.ticket {
  background: var(--u-surface);
  border: 1px solid var(--u-line);
  border-radius: var(--u-r-md);
  overflow: hidden;
}
.ticket[data-urgent='true'] { border-color: var(--u-warning-ink); }

/*
 * The countdown bar. Warning ink on warning background — 7.36:1, from the
 * palette's own comment on that pair. Tabular numerals and no transition: the
 * digits change once a second and must not slide while a vendor is reading them
 * across a kitchen.
 */
.countdown {
  display: flex; align-items: center; justify-content: space-between; gap: var(--u-3);
  padding: var(--u-2) var(--u-3);
  background: var(--u-warning-bg);
  color: var(--u-warning-ink);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.countdown[data-expired='true'] {
  background: var(--u-paper);
  color: var(--u-ink-soft);
  font-weight: 500;
}
.countdown__time { font-variant-numeric: tabular-nums; letter-spacing: .02em; }

.ticket__body { padding: var(--u-3); display: grid; gap: var(--u-2); }
.ticket__top { display: flex; justify-content: space-between; align-items: baseline; gap: var(--u-3); }
.ticket__total { font-weight: 700; font-variant-numeric: tabular-nums; }
.ticket__meta { color: var(--u-ink-soft); font-size: .875rem; }
.ticket__address { font-size: .9375rem; }

.promise { color: var(--u-ink-soft); font-size: .875rem; }
.promise[data-overdue='true'] { color: var(--u-warning-ink); font-weight: 600; }

.actions { display: flex; gap: var(--u-2); flex-wrap: wrap; }
.actions .button { flex: 1 1 auto; min-height: var(--u-tap); }

/* The prep stepper. One minute per tap, exactly as the brief says. */
.stepper { display: flex; align-items: center; gap: var(--u-2); }
.stepper button {
  width: var(--u-tap); height: var(--u-tap);
  font-size: 1.25rem; line-height: 1;
  border-radius: var(--u-r-pill);
  border: 1px solid var(--u-line-strong);
  background: var(--u-surface); color: inherit; cursor: pointer;
}
.stepper output {
  min-width: 5ch; text-align: center;
  font-weight: 700; font-variant-numeric: tabular-nums;
}
.stepper .label { color: var(--u-ink-soft); font-size: .875rem; }
`;
