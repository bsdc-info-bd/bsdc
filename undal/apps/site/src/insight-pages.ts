/**
 * Insight — the operator's sixth document, and R41's screen.
 *
 * The operations panel answers "what is happening now": orders, riders, cash, payouts. This one
 * answers "what happened, and is the machine keeping its promises", which is a different reader on
 * a different day. It is a page rather than an eighth tab because it holds five views that each
 * own a table, and because an operator reads it while a meeting is happening — a tab switch that
 * silently refetched the live tower behind it would be the wrong kind of surprise.
 *
 * Three decisions, and each is a consequence of a defect that this page exists to make visible:
 *
 *   1. **The window is a control, not a query string.** A report that silently means "last seven
 *      days" is read as "this is the truth"; a report that shows its own two dates can be argued
 *      with. The server refuses a backwards range and anything past 92 days, and the page says
 *      which of the two it refused.
 *
 *   2. **The footer is the sum of the rows above it.** Every total on this page is computed by the
 *      Worker from the same rows it sent — never by a second query and never by this file. A
 *      screen that adds up its own table can disagree with the table.
 *
 *   3. **A zero is drawn as a zero, and an empty queue says why.** "Nothing dead" and "the outbox
 *      could not be read" are different sentences, and only one of them is good news.
 *
 * The copy is in `admin-strings.ts` with every other operator string, in both languages.
 */
import { WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function strings(locale: Locale): Record<string, string> {
  const keys = [
    'admin.name',
    'admin.notAdmin',
    'admin.signIn',
    'insight.title',
    'insight.sub',
    'insight.window.from',
    'insight.window.to',
    'insight.window.apply',
    'insight.window.hint',
    'insight.window.bad',
    'insight.tabs.revenue',
    'insight.tabs.stores',
    'insight.tabs.retention',
    'insight.tabs.outbox',
    'insight.tabs.settlements',
    'insight.revenue.title',
    'insight.revenue.sub',
    'insight.revenue.day',
    'insight.revenue.zone',
    'insight.revenue.orders',
    'insight.revenue.gmv',
    'insight.revenue.delivery',
    'insight.revenue.commission',
    'insight.revenue.take',
    'insight.revenue.totals',
    'insight.revenue.none',
    'insight.revenue.zone.none',
    'insight.stores.title',
    'insight.stores.sub',
    'insight.stores.name',
    'insight.stores.orders',
    'insight.stores.delivered',
    'insight.stores.cancel',
    'insight.stores.prepare',
    'insight.stores.rating',
    'insight.stores.gmv',
    'insight.stores.none',
    'insight.stores.noRating',
    'insight.retention.title',
    'insight.retention.sub',
    'insight.retention.cohort',
    'insight.retention.size',
    'insight.retention.week',
    'insight.retention.none',
    'insight.outbox.title',
    'insight.outbox.sub',
    'insight.outbox.pending',
    'insight.outbox.inflight',
    'insight.outbox.dead',
    'insight.outbox.sentHour',
    'insight.outbox.oldest',
    'insight.outbox.letters',
    'insight.outbox.empty',
    'insight.outbox.kind',
    'insight.outbox.attempts',
    'insight.outbox.error',
    'insight.outbox.page',
    'insight.outbox.calm',
    'insight.jobs.title',
    'insight.jobs.sub',
    'insight.jobs.name',
    'insight.jobs.holder',
    'insight.jobs.held',
    'insight.jobs.free',
    'insight.jobs.last',
    'insight.jobs.runs',
    'insight.jobs.never',
    'insight.settle.title',
    'insight.settle.sub',
    'insight.settle.button',
    'insight.settle.confirm',
    'insight.settle.hint',
    'insight.settle.created',
    'insight.settle.exists',
    'insight.settle.none',
    'insight.settle.window',
    'insight.settle.lines',
    'insight.settle.gross',
    'insight.settle.net',
    'insight.settle.source',
    'error.network',
    'state.loading',
  ] as const;

  const out: Record<string, string> = {};
  for (const key of keys) out[key] = t(locale, key as Parameters<typeof t>[1]);
  return out;
}

export function insightPage(locale: Locale): string {
  const config = {
    page: 'insight',
    locale,
    endpoint: WORKER_ORIGINS.admin,
    strings: strings(locale),
    /**
     * The window the page opens on.
     *
     * Yesterday, in Dhaka terms, rather than "the last seven days": the first question an
     * operator asks on this page is "did yesterday settle", and a window that ends *now* would
     * include a half-finished day and under-report it.
     */
    days: 1,
  };
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(t(locale, 'insight.title'))} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.partner}">
<meta name="undal-firebase" content="__FIREBASE_PROJECT_ID__">
<meta name="undal-apitoken" content="__FIREBASE_API_KEY__">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/admin.css">
<link rel="stylesheet" href="/insight.css">
</head>
<body class="ops">
<a class="skip" href="#main">${escapeHtml(t(locale, 'admin.name'))}</a>

<p class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</p>

<main id="main" class="ops__main" hidden>
  <header class="ops__head">
    <div>
      <h1>${escapeHtml(t(locale, 'insight.title'))}</h1>
      <p class="ops__sub">${escapeHtml(t(locale, 'insight.sub'))}</p>
    </div>
    <p class="ops__who" id="who" hidden></p>
  </header>

  <!-- The window. Two dates and a button, because a report that cannot be questioned is a
       report that gets quoted. -->
  <form class="insight__window" id="window-form">
    <label class="filter">
      <span class="field__label">${escapeHtml(t(locale, 'insight.window.from'))}</span>
      <input class="field__input" id="window-from" type="date" required>
    </label>
    <label class="filter">
      <span class="field__label">${escapeHtml(t(locale, 'insight.window.to'))}</span>
      <input class="field__input" id="window-to" type="date" required>
    </label>
    <button type="submit" class="button" id="window-apply">${escapeHtml(
      t(locale, 'insight.window.apply'),
    )}</button>
    <p class="insight__hint" id="window-hint">${escapeHtml(t(locale, 'insight.window.hint'))}</p>
  </form>

  <nav class="ops__tabs" aria-label="${escapeHtml(t(locale, 'insight.title'))}">
    <button type="button" class="ops__tab" data-view="revenue" aria-current="page">${escapeHtml(
      t(locale, 'insight.tabs.revenue'),
    )}</button>
    <button type="button" class="ops__tab" data-view="stores">${escapeHtml(
      t(locale, 'insight.tabs.stores'),
    )}</button>
    <button type="button" class="ops__tab" data-view="retention">${escapeHtml(
      t(locale, 'insight.tabs.retention'),
    )}</button>
    <button type="button" class="ops__tab" data-view="outbox">${escapeHtml(
      t(locale, 'insight.tabs.outbox'),
    )}</button>
    <button type="button" class="ops__tab" data-view="settlements">${escapeHtml(
      t(locale, 'insight.tabs.settlements'),
    )}</button>
    <a class="ops__tab ops__tab--link" href="/admin/">${escapeHtml(t(locale, 'admin.name'))}</a>
  </nav>

  <!-- Revenue ------------------------------------------------------------- -->
  <section id="view-revenue" class="ops__view" aria-labelledby="revenue-title">
    <div class="ops__viewhead">
      <div>
        <h2 id="revenue-title">${escapeHtml(t(locale, 'insight.revenue.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'insight.revenue.sub'))}</p>
      </div>
    </div>
    <div class="insight__tablewrap">
      <table class="insight__table" id="revenue-table">
        <thead>
          <tr>
            <th scope="col">${escapeHtml(t(locale, 'insight.revenue.day'))}</th>
            <th scope="col">${escapeHtml(t(locale, 'insight.revenue.zone'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.revenue.orders'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.revenue.gmv'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.revenue.delivery'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.revenue.commission'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.revenue.take'))}</th>
          </tr>
        </thead>
        <tbody id="revenue-body"></tbody>
        <tfoot id="revenue-foot"></tfoot>
      </table>
    </div>
    <p class="ops__zero" id="revenue-empty" hidden></p>
  </section>

  <!-- Kitchens ------------------------------------------------------------ -->
  <section id="view-stores" class="ops__view" aria-labelledby="stores-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="stores-title">${escapeHtml(t(locale, 'insight.stores.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'insight.stores.sub'))}</p>
      </div>
    </div>
    <div class="insight__tablewrap">
      <table class="insight__table" id="stores-table">
        <thead>
          <tr>
            <th scope="col">${escapeHtml(t(locale, 'insight.stores.name'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.stores.orders'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.stores.delivered'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.stores.cancel'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.stores.prepare'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.stores.gmv'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.stores.rating'))}</th>
          </tr>
        </thead>
        <tbody id="stores-body"></tbody>
      </table>
    </div>
    <p class="ops__zero" id="stores-empty" hidden></p>
  </section>

  <!-- Cohorts ------------------------------------------------------------- -->
  <section id="view-retention" class="ops__view" aria-labelledby="retention-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="retention-title">${escapeHtml(t(locale, 'insight.retention.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'insight.retention.sub'))}</p>
      </div>
    </div>
    <div class="insight__tablewrap">
      <table class="insight__table" id="retention-table">
        <thead>
          <tr>
            <th scope="col">${escapeHtml(t(locale, 'insight.retention.cohort'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.retention.size'))}</th>
            <th scope="col">${escapeHtml(t(locale, 'insight.retention.week'))}</th>
          </tr>
        </thead>
        <tbody id="retention-body"></tbody>
      </table>
    </div>
    <p class="ops__zero" id="retention-empty" hidden></p>
  </section>

  <!-- The queue ----------------------------------------------------------- -->
  <section id="view-outbox" class="ops__view" aria-labelledby="outbox-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="outbox-title">${escapeHtml(t(locale, 'insight.outbox.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'insight.outbox.sub'))}</p>
      </div>
    </div>

    <ul class="kpis" id="outbox-kpis" aria-busy="true"></ul>
    <p class="insight__hint" id="outbox-verdict" hidden></p>

    <h3 class="insight__h3">${escapeHtml(t(locale, 'insight.outbox.letters'))}</h3>
    <ul class="queue" id="outbox-letters" aria-live="polite"></ul>
    <p class="ops__zero" id="outbox-empty" hidden></p>

    <h3 class="insight__h3">${escapeHtml(t(locale, 'insight.jobs.title'))}</h3>
    <p class="ops__sub">${escapeHtml(t(locale, 'insight.jobs.sub'))}</p>
    <ul class="queue" id="jobs-list" aria-live="polite"></ul>
    <p class="ops__zero" id="jobs-empty" hidden></p>
  </section>

  <!-- Settlements --------------------------------------------------------- -->
  <section id="view-settlements" class="ops__view" aria-labelledby="settlements-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="settlements-title">${escapeHtml(t(locale, 'insight.settle.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'insight.settle.sub'))}</p>
      </div>
      <button type="button" class="button" id="settle-button">${escapeHtml(
        t(locale, 'insight.settle.button'),
      )}</button>
    </div>
    <p class="insight__hint">${escapeHtml(t(locale, 'insight.settle.hint'))}</p>

    <div class="insight__tablewrap">
      <table class="insight__table" id="settlements-table">
        <thead>
          <tr>
            <th scope="col">${escapeHtml(t(locale, 'insight.settle.window'))}</th>
            <th scope="col">${escapeHtml(t(locale, 'insight.settle.source'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.settle.lines'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.settle.gross'))}</th>
            <th scope="col" class="insight__num">${escapeHtml(t(locale, 'insight.settle.net'))}</th>
          </tr>
        </thead>
        <tbody id="settlements-body"></tbody>
      </table>
    </div>
    <p class="ops__zero" id="settlements-empty" hidden></p>
  </section>

  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
</main>

<script type="application/json" id="undal-page-config">${json}</script>
<script src="/admin-ops-common.js" defer></script>
<script src="/insight.js" defer></script>
<script src="/insight-health.js" defer></script>
</body>
</html>
`;
}

/** The page's chrome. Tokens only, like every other screen. */
export const INSIGHT_CSS = `/* Insight. */
.ops__sub { color: var(--u-ink-soft); font-size: .875rem; margin: var(--u-1) 0 0; }

.insight__window {
  display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--u-2);
  margin: var(--u-3) 0 0; padding: var(--u-3);
  background: var(--u-surface); border: 1px solid var(--u-line); border-radius: var(--u-r-md);
}
.insight__window .button { min-height: var(--u-tap); }
.insight__hint {
  flex: 1 1 14rem; margin: 0; align-self: center;
  color: var(--u-ink-soft); font-size: .8125rem;
}
.insight__hint[data-kind='error'] { color: var(--u-danger, var(--u-warning-ink)); font-weight: 600; }

.insight__h3 {
  font-family: var(--u-font-display); font-size: 1rem; margin: var(--u-4) 0 var(--u-1);
}

/* A wide table on a narrow screen scrolls inside its own box, so the page itself
   never scrolls sideways — the numbers stay aligned enough to compare. */
.insight__tablewrap { overflow-x: auto; border: 1px solid var(--u-line); border-radius: var(--u-r-md); }
.insight__table { width: 100%; border-collapse: collapse; font-size: .875rem; }
.insight__table th, .insight__table td {
  padding: var(--u-2) var(--u-3); text-align: start; white-space: nowrap;
  border-bottom: 1px solid var(--u-line);
}
.insight__table thead th {
  background: var(--u-surface); color: var(--u-ink-soft);
  font-size: .75rem; text-transform: uppercase; letter-spacing: .04em; font-weight: 600;
}
.insight__table tbody tr:last-child td { border-bottom: 0; }
.insight__num { text-align: end; font-variant-numeric: tabular-nums; }
/* The footer is the total of the rows above it, and it is drawn as a total. */
.insight__table tfoot td {
  font-weight: 700; font-variant-numeric: tabular-nums;
  background: var(--u-surface); border-top: 2px solid var(--u-line-strong);
}
.insight__table tbody tr[data-muted='true'] td { color: var(--u-ink-soft); }

/* Cohorts: one bar per week, width = retention, so a decaying curve is a shape
   rather than a column of numbers. */
.cohort__bar {
  display: inline-block; height: .5rem; min-width: 2px;
  background: var(--u-accent); border-radius: var(--u-r-pill); vertical-align: middle;
}
.cohort__pct { font-variant-numeric: tabular-nums; margin-inline-start: .5rem; font-size: .8125rem; }

.kpis { display: grid; gap: var(--u-2); grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); margin: 0; padding: 0; list-style: none; }
.kpi { background: var(--u-surface); border: 1px solid var(--u-line); border-radius: var(--u-r-md); padding: var(--u-3); }
.kpi__label { margin: 0; color: var(--u-ink-soft); font-size: .75rem; text-transform: uppercase; letter-spacing: .04em; }
.kpi__value { margin: var(--u-1) 0 0; font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.kpi[data-tone='bad'] { border-color: var(--u-danger, var(--u-warning-ink)); }
.kpi[data-tone='bad'] .kpi__value { color: var(--u-danger, var(--u-warning-ink)); }
`;
