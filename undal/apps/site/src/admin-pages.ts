/**
 * The operations panel — A1 overview, A3 live tower, A7 audit & disputes.
 *
 * One static page, three views, because the operator's job is one job: look at
 * what is broken, open the order, act, and be able to prove what you did. Three
 * separate pages would mean three refreshes and no shared context.
 *
 * Design decisions that come straight from `07` §4.4:
 *
 *   * **A1 — "No data today → explicit zero, not blank."** Every KPI is a card
 *     with a number in it from the first paint. When the value is zero the card
 *     says `0` and the page adds one line explaining that zero is a real reading,
 *     so a quiet morning and a failed fetch are visibly different.
 *   * **A3 — the tower is sorted by how long an order has been still**, and the
 *     row that has been still longest is at the top. That is the order an operator
 *     needs, and it is not the order any database index gives by default.
 *   * **A3 — "refund requires dispute record."** The refund control is disabled
 *     unless the order is delivered, and the reason field is mandatory because the
 *     dispute record is built out of it.
 *   * **A7 — the log is searchable and immutable.** There is no edit and no delete
 *     control anywhere on the page, and the copy says so, because an operator who
 *     believes there is one will ask for it every week.
 *
 * The page is `noindex` and has no navigation to it from the public site: it is a
 * staff tool, and a link is an invitation.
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
    'admin.nav.overview',
    'admin.nav.tower',
    'admin.nav.audit',
    'admin.nav.map',
    'admin.nav.insight',
    'admin.nav.pricing',
    'admin.nav.moderation',
    'admin.nav.disputes',
    'admin.nav.cash',
    'admin.pricing.title',
    'admin.pricing.sub',
    'admin.pricing.preview.title',
    'admin.pricing.source.rule',
    'admin.pricing.source.paused',
    'admin.pricing.source.default',
    'admin.pricing.preview.none',
    'admin.pricing.preview.save',
    'admin.pricing.preview.dismiss',
    'admin.pricing.value',
    'admin.pricing.money.hint',
    'admin.pricing.saved',
    'admin.moderation.title',
    'admin.moderation.sub',
    'admin.moderation.approve',
    'admin.moderation.reject',
    'admin.moderation.reason',
    'admin.moderation.reason.hint',
    'admin.moderation.selected',
    'admin.moderation.waiting',
    'admin.moderation.bulk.done',
    'admin.moderation.bulk.partial',
    'admin.moderation.docs',
    'admin.menu.title',
    'admin.menu.sub',
    'admin.menu.unlist',
    'admin.menu.zero',
    'admin.menu.change',
    'admin.disputes.title',
    'admin.disputes.sub',
    'admin.disputes.filter',
    'admin.disputes.all',
    'admin.disputes.open',
    'admin.disputes.investigating',
    'admin.disputes.resolved',
    'admin.disputes.move',
    'admin.disputes.refunded',
    'admin.disputes.note',
    'admin.disputes.note.hint',
    'admin.cash.title',
    'admin.cash.sub',
    'admin.cash.amount',
    'admin.cash.txid',
    'admin.cash.sender',
    'admin.cash.verify',
    'admin.cash.reject',
    'admin.cash.approved',
    'admin.cash.empty',
    'admin.overview.title',
    'admin.overview.window',
    'admin.kpi.orders',
    'admin.kpi.gmv',
    'admin.kpi.delivered',
    'admin.kpi.onTime',
    'admin.kpi.pendingStores',
    'admin.kpi.pendingKyc',
    'admin.kpi.disputes',
    'admin.kpi.riders',
    'admin.kpi.exceptions',
    'admin.kpi.onTimeOf',
    'admin.zero',
    'admin.queue.title',
    'admin.queue.empty',
    'admin.queue.reason.overdue_accept',
    'admin.queue.reason.stuck_prep',
    'admin.queue.reason.unassigned_ready',
    'admin.queue.reason.delivery_overdue',
    'admin.queue.waiting',
    'admin.tower.title',
    'admin.tower.subtitle',
    'admin.tower.empty',
    'admin.tower.still',
    'admin.tower.refresh',
    'admin.tower.refreshed',
    'admin.tower.overdueAccept',
    'admin.tower.seconds',
    'admin.tower.rider',
    'admin.tower.noRider',
    'admin.order.title',
    'admin.order.history',
    'admin.order.interventions',
    'admin.order.disputes',
    'admin.order.noHistory',
    'admin.order.noInterventions',
    'admin.order.noDisputes',
    'admin.order.systemActor',
    'admin.action.cancel',
    'admin.action.advance',
    'admin.action.refund',
    'admin.action.reason',
    'admin.action.reason.hint',
    'admin.action.confirmCancel',
    'admin.action.confirmRefund',
    'admin.action.amount',
    'admin.action.notAllowed',
    'admin.action.done',
    'admin.action.refundNeedsDelivered',
    'admin.audit.title',
    'admin.audit.subtitle',
    'admin.audit.search',
    'admin.audit.search.hint',
    'admin.audit.empty',
    'admin.audit.more',
    'admin.audit.actor',
    'admin.audit.entity',
    'admin.signIn',
    'admin.notAdmin',
    'app.name',
    'state.loading',
    'error.network',
    'action.retry',
  ] as const;

  const out: Record<string, string> = {};
  for (const key of keys) out[key] = t(locale, key as Parameters<typeof t>[1]);
  return out;
}

export function adminPage(locale: Locale): string {
  const config = {
    page: 'admin',
    locale,
    endpoint: WORKER_ORIGINS.admin,
    strings: strings(locale),
    // The controls this page will offer if the account holds them. The server is
    // still the authority; this list exists so a hidden button is not mistaken
    // for a permission.
    capabilities: {
      intervene: 'order.intervene',
      refund: 'order.refund',
      audit: 'audit.read',
    },
  };
  // `<` escaped so a `</script>` in a future string cannot close the block.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(t(locale, 'admin.name'))} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.partner}">
<meta name="undal-firebase" content="__FIREBASE_PROJECT_ID__">
<meta name="undal-apitoken" content="__FIREBASE_API_KEY__">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/admin.css">
</head>
<body class="ops">
<a class="skip" href="#main">${escapeHtml(t(locale, 'a11y.skipToContent' as Parameters<typeof t>[1]))}</a>

<p class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</p>

<main id="main" class="ops__main" hidden>
  <header class="ops__head">
    <h1>${escapeHtml(t(locale, 'admin.name'))}</h1>
    <p class="ops__who" id="who" hidden></p>
  </header>

  <nav class="ops__tabs" aria-label="${escapeHtml(t(locale, 'admin.name'))}">
    <button type="button" class="ops__tab" data-view="overview" aria-current="page">${escapeHtml(
      t(locale, 'admin.nav.overview'),
    )}</button>
    <button type="button" class="ops__tab" data-view="tower">${escapeHtml(
      t(locale, 'admin.nav.tower'),
    )}</button>
    <button type="button" class="ops__tab" data-view="pricing">${escapeHtml(
      t(locale, 'admin.nav.pricing'),
    )}</button>
    <button type="button" class="ops__tab" data-view="moderation">${escapeHtml(
      t(locale, 'admin.nav.moderation'),
    )}</button>
    <button type="button" class="ops__tab" data-view="disputes">${escapeHtml(
      t(locale, 'admin.nav.disputes'),
    )}</button>
    <button type="button" class="ops__tab" data-view="cash">${escapeHtml(
      t(locale, 'admin.nav.cash'),
    )}</button>
    <button type="button" class="ops__tab" data-view="payouts">${escapeHtml(
      t(locale, 'admin.nav.payouts'),
    )}</button>
    <button type="button" class="ops__tab" data-view="statements">${escapeHtml(
      t(locale, 'admin.nav.statements'),
    )}</button>
    <button type="button" class="ops__tab" data-view="audit">${escapeHtml(
      t(locale, 'admin.nav.audit'),
    )}</button>
    <!-- A2 is its own document: it is full-screen, it holds a page-long-lived
         state (the fence being drawn), and an operator keeps it on a second
         monitor. Making it a fourth tab would either unmount a half-drawn fence
         on every tab switch or keep a 15 s poll running behind the audit log. -->
    <a class="ops__tab ops__tab--link" href="/admin/map/">${escapeHtml(
      t(locale, 'admin.nav.map'),
    )}</a>
    <!-- R41: reports are their own document for the same reason the map is — they are read
         after a day has ended, by somebody who is not watching the tower. -->
    <a class="ops__tab ops__tab--link" href="/admin/insight/">${escapeHtml(
      t(locale, 'admin.nav.insight'),
    )}</a>
  </nav>

  <!-- A1 ---------------------------------------------------------------- -->
  <section id="view-overview" class="ops__view" aria-labelledby="overview-title">
    <div class="ops__viewhead">
      <h2 id="overview-title">${escapeHtml(t(locale, 'admin.overview.title'))}</h2>
      <p class="ops__window" id="overview-window"></p>
    </div>

    <ul class="kpis" id="kpis" aria-busy="true"></ul>
    <p class="ops__zero" id="zero-note" hidden>${escapeHtml(t(locale, 'admin.zero'))}</p>

    <h3 class="ops__sub">${escapeHtml(t(locale, 'admin.queue.title'))}</h3>
    <p class="state" id="queue-empty" hidden>${escapeHtml(t(locale, 'admin.queue.empty'))}</p>
    <ul class="queue" id="queue"></ul>
  </section>

  <!-- A3 ---------------------------------------------------------------- -->
  <section id="view-tower" class="ops__view" aria-labelledby="tower-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="tower-title">${escapeHtml(t(locale, 'admin.tower.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.tower.subtitle'))}</p>
      </div>
      <button type="button" class="button button--quiet" id="tower-refresh">${escapeHtml(
        t(locale, 'admin.tower.refresh'),
      )}</button>
    </div>
    <p class="ops__window" id="tower-refreshed" aria-live="polite"></p>
    <p class="state" id="tower-empty" hidden>${escapeHtml(t(locale, 'admin.tower.empty'))}</p>
    <ul class="tower" id="tower"></ul>
  </section>

  <!-- A7 ---------------------------------------------------------------- -->
  <section id="view-audit" class="ops__view" aria-labelledby="audit-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="audit-title">${escapeHtml(t(locale, 'admin.audit.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.audit.subtitle'))}</p>
      </div>
    </div>
    <form class="ops__search" id="audit-search" role="search">
      <label class="field__label" for="audit-q">${escapeHtml(t(locale, 'admin.audit.search'))}</label>
      <p class="field__hint">${escapeHtml(t(locale, 'admin.audit.search.hint'))}</p>
      <input class="field__input" type="search" id="audit-q" name="q" autocomplete="off">
    </form>
    <p class="state" id="audit-empty" hidden>${escapeHtml(t(locale, 'admin.audit.empty'))}</p>
    <ul class="log" id="audit-list"></ul>
    <button type="button" class="button button--quiet" id="audit-more" hidden>${escapeHtml(
      t(locale, 'admin.audit.more'),
    )}</button>
  </section>

  <!-- A5 — pricing ------------------------------------------------------ -->
  <section id="view-pricing" class="ops__view" aria-labelledby="pricing-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="pricing-title">${escapeHtml(t(locale, 'admin.pricing.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.pricing.sub'))}</p>
      </div>
    </div>
    <!-- The preview panel is deliberately above the table: the question an
         operator has is "what does this do", and a form that saves before it
         answers is a form that makes them guess. -->
    <div class="preview" id="preview" hidden>
      <h3 class="preview__title">${escapeHtml(t(locale, 'admin.pricing.preview.title'))}</h3>
      <p class="preview__sample" id="preview-sample"></p>
      <dl class="preview__grid" id="preview-grid"></dl>
      <p class="preview__verdict" id="preview-verdict" aria-live="polite"></p>
    </div>
    <ul class="pricing" id="pricing-list" aria-live="polite"></ul>
    <p class="ops__zero" id="pricing-empty" hidden></p>
  </section>

  <!-- A4 — moderation ---------------------------------------------------- -->
  <section id="view-moderation" class="ops__view" aria-labelledby="moderation-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="moderation-title">${escapeHtml(t(locale, 'admin.moderation.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.moderation.sub'))}</p>
      </div>
      <div class="bulkbar" id="bulkbar" hidden>
        <span class="bulkbar__count" id="bulk-count"></span>
        <button type="button" class="button" id="bulk-approve">${escapeHtml(
          t(locale, 'admin.moderation.approve'),
        )}</button>
        <button type="button" class="button button--quiet" id="bulk-reject">${escapeHtml(
          t(locale, 'admin.moderation.reject'),
        )}</button>
      </div>
    </div>
    <ul class="queue" id="kyc-list" aria-live="polite"></ul>
    <p class="ops__zero" id="kyc-empty" hidden></p>

    <h3 class="ops__subhead">${escapeHtml(t(locale, 'admin.menu.title'))}</h3>
    <p class="ops__sub">${escapeHtml(t(locale, 'admin.menu.sub'))}</p>
    <ul class="queue" id="menu-list" aria-live="polite"></ul>
    <p class="ops__zero" id="menu-empty" hidden></p>
  </section>

  <!-- A7's dispute half -------------------------------------------------- -->
  <section id="view-disputes" class="ops__view" aria-labelledby="disputes-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="disputes-title">${escapeHtml(t(locale, 'admin.disputes.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.disputes.sub'))}</p>
      </div>
      <label class="filter">
        <span class="field__label">${escapeHtml(t(locale, 'admin.disputes.filter'))}</span>
        <select class="field__input" id="dispute-filter">
          <option value="">${escapeHtml(t(locale, 'admin.disputes.all'))}</option>
          <option value="open">${escapeHtml(t(locale, 'admin.disputes.open'))}</option>
          <option value="investigating">${escapeHtml(t(locale, 'admin.disputes.investigating'))}</option>
          <option value="resolved">${escapeHtml(t(locale, 'admin.disputes.resolved'))}</option>
        </select>
      </label>
    </div>
    <ul class="queue" id="dispute-list" aria-live="polite"></ul>
    <p class="ops__zero" id="dispute-empty" hidden></p>
  </section>

  <!-- A6 — cash ---------------------------------------------------------- -->
  <section id="view-cash" class="ops__view" aria-labelledby="cash-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="cash-title">${escapeHtml(t(locale, 'admin.cash.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.cash.sub'))}</p>
      </div>
    </div>
    <ul class="queue" id="cash-list" aria-live="polite"></ul>
    <p class="ops__zero" id="cash-empty" hidden></p>
  </section>

  <!-- A8 — money out --------------------------------------------------- -->
  <section id="view-payouts" class="ops__view" aria-labelledby="payouts-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="payouts-title">${escapeHtml(t(locale, 'admin.payouts.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.payouts.sub'))}</p>
      </div>
    </div>
    <!-- Said once, at the top, rather than discovered as an error on the third click. -->
    <p class="ops__sub">${escapeHtml(t(locale, 'admin.payouts.foureyes'))}</p>

    <div class="payout__lookup">
      <label class="filter">
        <span class="field__label">${escapeHtml(t(locale, 'admin.payouts.kind.label'))}</span>
        <select class="field__input" id="payout-kind">
          <option value="rider">${escapeHtml(t(locale, 'admin.payouts.rider'))}</option>
          <option value="vendor">${escapeHtml(t(locale, 'admin.payouts.vendor'))}</option>
        </select>
      </label>
      <label class="filter">
        <span class="field__label">${escapeHtml(t(locale, 'admin.payouts.uid.label'))}</span>
        <input class="field__input" id="payout-uid" type="text" autocomplete="off" spellcheck="false" />
      </label>
      <label class="filter">
        <span class="field__label">${escapeHtml(t(locale, 'admin.payouts.method.label'))}</span>
        <select class="field__input" id="payout-method">
          <option value="bkash">bKash</option>
          <option value="nagad">Nagad</option>
          <option value="bank">Bank</option>
        </select>
      </label>
      <label class="filter">
        <span class="field__label">${escapeHtml(t(locale, 'admin.payouts.account.label'))}</span>
        <input class="field__input" id="payout-account" type="text" autocomplete="off" spellcheck="false" />
      </label>
      <button type="button" class="button" id="payout-lookup">${escapeHtml(
        t(locale, 'admin.payouts.lookup'),
      )}</button>
    </div>

    <ul class="queue" id="payout-balance" aria-live="polite"></ul>
    <p class="ops__zero" id="payout-nothing" hidden></p>
    <ul class="queue" id="payout-list" aria-live="polite"></ul>
    <p class="ops__zero" id="payout-empty" hidden></p>
  </section>

  <!-- A9 — the weekly statements --------------------------------------- -->
  <section id="view-statements" class="ops__view" aria-labelledby="statements-title" hidden>
    <div class="ops__viewhead">
      <div>
        <h2 id="statements-title">${escapeHtml(t(locale, 'admin.statements.title'))}</h2>
        <p class="ops__sub">${escapeHtml(t(locale, 'admin.statements.sub'))}</p>
      </div>
      <div class="ops__actions">
        <button type="button" class="button" id="statements-render-all">${escapeHtml(
          t(locale, 'admin.statements.render.all'),
        )}</button>
      </div>
    </div>

    <div class="payout__lookup">
      <label class="filter">
        <span class="field__label">${escapeHtml(t(locale, 'admin.payouts.kind.label'))}</span>
        <select class="field__input" id="statements-kind">
          <option value="pending">${escapeHtml(t(locale, 'admin.payouts.status.pending'))}</option>
          <option value="verified">${escapeHtml(t(locale, 'admin.payouts.status.verified'))}</option>
          <option value="paid">${escapeHtml(t(locale, 'admin.payouts.status.paid'))}</option>
          <option value="rejected">${escapeHtml(t(locale, 'admin.payouts.status.rejected'))}</option>
        </select>
      </label>
    </div>

    <ul class="queue" id="statements-list" aria-live="polite"></ul>
    <p class="ops__zero" id="statements-empty" hidden></p>
  </section>

  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
</main>

<!-- The slide-over. A dialog rather than a route: an operator inspecting the
     fourth order in a row should not lose the tower behind it. -->
<dialog class="slide" id="slide" aria-labelledby="slide-title">
  <div class="slide__body" id="slide-body"></div>
</dialog>

<script type="application/json" id="undal-page-config">${json}</script>
<script src="/admin.js" defer></script>
<!-- A4, A5, A6 and A7's case list, in their own file: the panel's own script is at
     its line budget, and these four views are only fetched when opened. -->
<script src="/admin-ops-common.js" defer></script>
<script src="/admin-ops.js" defer></script>
<script src="/admin-ops-cash.js" defer></script>
<!-- A8. Money out is its own file: cash-in and cash-out have different evidence, and this
     one is only loaded when the payouts tab is opened. -->
<script src="/admin-ops-payouts.js" defer></script>
<!-- Statement documents: the file a partner downloads. Its own file because rendering is a
     write with a retry, and a retry belongs beside the list it retries, not in the panel. -->
<script src="/admin-ops-statements.js" defer></script>
</body>
</html>
`;
}

/** The panel's chrome. Tokens only — the palette lives in `tokens.css`. */
export const ADMIN_CSS = `/* Operations panel. */
.ops { background: var(--u-paper); min-height: 100dvh; }
.ops__main { max-width: 68rem; margin: 0 auto; padding: var(--u-4) var(--u-4) var(--u-8); }

.ops__head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--u-3); }
.ops__head h1 { font-family: var(--u-font-display); font-size: 1.5rem; margin: 0; }
.ops__who { margin: 0; color: var(--u-ink-soft); font-size: .875rem; }

.ops__tabs {
  display: flex; gap: var(--u-1); margin: var(--u-4) 0 0;
  border-bottom: 1px solid var(--u-line);
  overflow-x: auto;
}
.ops__tab {
  min-height: var(--u-tap); padding: 0 var(--u-3);
  background: none; border: 0; border-bottom: 2px solid transparent;
  font: inherit; color: var(--u-ink-soft); cursor: pointer; white-space: nowrap;
}
.ops__tab[aria-current='page'] { color: var(--u-ink); border-bottom-color: var(--u-ink); font-weight: 600; }
.ops__tab--link { text-decoration: none; }

.ops__view { padding-top: var(--u-4); }
/* The payouts lookup: four labelled fields and a button, wrapping on a narrow
   screen rather than pushing the queue sideways. */
.payout__lookup {
  display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--u-2);
  margin: var(--u-3) 0;
}
.payout__lookup .filter { flex: 1 1 10rem; min-width: 0; }
/* Wrap because the head is a title and a control side by side; below the width where
   both fit, the control goes under the title instead of pushing the page sideways. The
   children may shrink (min-width: 0) — a flex item's floor is its content otherwise. */
.ops__viewhead {
  display: flex; align-items: flex-start; justify-content: space-between;
  gap: var(--u-3); flex-wrap: wrap;
}
.ops__viewhead > * { min-width: 0; }
.ops__viewhead h2 { font-family: var(--u-font-display); font-size: 1.125rem; margin: 0; }
.ops__sub { color: var(--u-ink-soft); font-size: .875rem; margin: var(--u-1) 0 0; }
.ops__window { color: var(--u-ink-soft); font-size: .8125rem; margin: var(--u-2) 0 0; }
.ops__zero { color: var(--u-ink-soft); font-size: .875rem; margin: var(--u-3) 0 0; }

/* Every KPI is a card with a number in it, including when the number is 0. */
.kpis {
  list-style: none; margin: var(--u-4) 0 0; padding: 0;
  display: grid; gap: var(--u-3);
  grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
}
.kpi {
  background: var(--u-surface); border: 1px solid var(--u-line);
  border-radius: var(--u-r-md); padding: var(--u-3);
}
.kpi__label { display: block; color: var(--u-ink-soft); font-size: .8125rem; }
.kpi__value {
  display: block; margin-top: var(--u-1);
  font-size: 1.625rem; font-weight: 700; font-variant-numeric: tabular-nums;
  letter-spacing: -.01em;
}
.kpi__note { display: block; margin-top: var(--u-1); color: var(--u-ink-soft); font-size: .75rem; }
.kpi[data-alert='true'] { border-color: var(--u-warning-ink); }
.kpi[data-alert='true'] .kpi__value { color: var(--u-warning-ink); }

.queue, .tower { list-style: none; margin: var(--u-3) 0 0; padding: 0; display: grid; gap: var(--u-2); }
.queue__row {
  display: grid; grid-template-columns: 1fr auto; gap: var(--u-2) var(--u-3);
  align-items: baseline;
  background: var(--u-surface); border: 1px solid var(--u-warning-ink);
  border-radius: var(--u-r-md); padding: var(--u-3);
  text-align: left; font: inherit; color: inherit; cursor: pointer;
  width: 100%;
}
.queue__why { font-weight: 600; }
.queue__where { color: var(--u-ink-soft); font-size: .875rem; }
.queue__wait { font-variant-numeric: tabular-nums; color: var(--u-warning-ink); font-weight: 600; }

.tower__row {
  background: var(--u-surface); border: 1px solid var(--u-line);
  border-radius: var(--u-r-md);
  display: grid; grid-template-columns: 1fr auto; gap: var(--u-2) var(--u-3);
  align-items: baseline; padding: var(--u-3);
  text-align: left; font: inherit; color: inherit; cursor: pointer; width: 100%;
}
.tower__row:hover { border-color: var(--u-line-strong); }
.tower__ref { font-weight: 700; font-variant-numeric: tabular-nums; }
.tower__store { color: var(--u-ink-soft); font-size: .875rem; }
.tower__meta { color: var(--u-ink-soft); font-size: .875rem; }
.tower__still { font-variant-numeric: tabular-nums; font-weight: 600; }
.tower__row[data-overdue='true'] { border-color: var(--u-warning-ink); }
.tower__row[data-overdue='true'] .tower__still { color: var(--u-warning-ink); }

.pill {
  display: inline-block; padding: 0 var(--u-2); border-radius: var(--u-r-pill);
  background: var(--u-paper); border: 1px solid var(--u-line);
  font-size: .75rem; color: var(--u-ink-soft); text-transform: capitalize;
}

.log { list-style: none; margin: var(--u-3) 0 0; padding: 0; display: grid; gap: var(--u-2); }
.log__row {
  background: var(--u-surface); border: 1px solid var(--u-line);
  border-radius: var(--u-r-sm); padding: var(--u-2) var(--u-3);
  display: grid; gap: var(--u-1);
}
.log__action { font-weight: 600; }
.log__meta { color: var(--u-ink-soft); font-size: .8125rem; font-variant-numeric: tabular-nums; }
.log__json {
  font-family: var(--u-font-mono, ui-monospace, monospace); font-size: .75rem;
  color: var(--u-ink-soft); margin: 0; overflow-wrap: anywhere;
}

/* A5's pricing table: one row per rule, with the source shown. */
.pricing { list-style: none; margin: var(--u-4) 0 0; padding: 0; display: grid; gap: var(--u-2); }
.pricing__row {
  background: var(--u-surface); border: 1px solid var(--u-line);
  border-radius: var(--u-r-md); padding: var(--u-3);
  display: grid; grid-template-columns: 1fr auto; gap: var(--u-2) var(--u-3);
  align-items: center;
}
.pricing__row[data-source='paused'] { border-style: dashed; }
.pricing__label { font-weight: 600; }
.pricing__key {
  font-family: var(--u-font-mono, ui-monospace, monospace);
  color: var(--u-ink-soft); font-size: .75rem;
}
.pricing__value { font-variant-numeric: tabular-nums; font-weight: 700; text-align: end; }
.pricing__source { font-size: .75rem; color: var(--u-ink-soft); }
.pricing__source[data-source='rule'] { color: var(--u-success); }
.pricing__row[data-source='paused'] .pricing__source { color: var(--u-warning-ink); }
.pricing__actions { display: flex; gap: var(--u-2); justify-content: flex-end; grid-column: 1 / -1; }

.preview {
  background: var(--u-surface); border: 1px solid var(--u-accent);
  border-radius: var(--u-r-md); padding: var(--u-3); margin-top: var(--u-3);
}
.preview__title { margin: 0; font-size: .9375rem; }
.preview__sample { margin: var(--u-1) 0 var(--u-2); color: var(--u-ink-soft); font-size: .8125rem; }
.preview__grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
  gap: var(--u-2); margin: 0;
}
.preview__grid dt { color: var(--u-ink-soft); font-size: .75rem; }
.preview__grid dd {
  margin: 0; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 1rem;
}
.preview__grid dd[data-delta='up'] { color: var(--u-warning-ink); }
.preview__grid dd[data-delta='down'] { color: var(--u-success); }
.preview__verdict { margin: var(--u-2) 0 0; font-size: .875rem; }

.bulkbar {
  display: flex; align-items: center; gap: var(--u-2); flex-wrap: wrap;
  padding: var(--u-2) var(--u-3); border-radius: var(--u-r-pill);
  background: var(--u-warning-bg); color: var(--u-warning-ink);
}
.bulkbar__count { font-variant-numeric: tabular-nums; font-weight: 600; }
.ops__subhead { font-family: var(--u-font-display); font-size: 1rem; margin: var(--u-5) 0 0; }

/* A check per row, so a bulk decision is a set the operator built by hand. */
.queue__pick {
  display: flex; align-items: center; gap: var(--u-2);
  grid-column: 1 / -1; border-top: 1px dashed var(--u-line); padding-top: var(--u-2);
}
.queue__pick input { width: 1.25rem; height: 1.25rem; accent-color: var(--u-accent); }
.queue__actions { display: flex; gap: var(--u-2); grid-column: 1 / -1; flex-wrap: wrap; }
.filter {
  display: grid; gap: var(--u-1);
  /* Was min-width: 10rem — a floor that outgrows the 50 px viewport the brief names,
     because a floor is a floor no matter how wide the screen is. A control that cannot
     shrink is a page that scrolls sideways on the smallest phone, so the bar shrinks and
     the label wraps. */
  min-width: 0; flex: 1 1 8rem;
}

/* The slide-over. Full-bleed on a phone, a side panel above 40rem. */
.slide {
  border: 0; padding: 0; background: transparent;
  margin: 0 0 0 auto; height: 100dvh; max-height: 100dvh; width: min(34rem, 100vw);
}
.slide::backdrop { background: var(--u-scrim); }
.slide__body {
  background: var(--u-paper); height: 100%; overflow-y: auto;
  padding: var(--u-4); display: grid; gap: var(--u-4); align-content: start;
}
.slide__close {
  justify-self: end; min-height: var(--u-tap); min-width: var(--u-tap);
  background: none; border: 1px solid var(--u-line-strong);
  border-radius: var(--u-r-pill); font-size: 1.125rem; cursor: pointer; color: inherit;
}
.slide h2 { font-family: var(--u-font-display); font-size: 1.25rem; margin: 0; }
.slide h3 { font-size: .9375rem; margin: 0 0 var(--u-2); }
.slide__history { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--u-2); }
.slide__step { border-left: 2px solid var(--u-line); padding-left: var(--u-3); font-size: .875rem; }
.slide__step strong { display: block; }
.slide__step time, .slide__step span { color: var(--u-ink-soft); font-size: .8125rem; }

.act { display: grid; gap: var(--u-2); border-top: 1px solid var(--u-line); padding-top: var(--u-3); }
.act__row { display: flex; gap: var(--u-2); flex-wrap: wrap; }
.act__row .button { min-height: var(--u-tap); flex: 1 1 auto; }
.danger { color: var(--u-warning-ink); border-color: var(--u-warning-ink); }

@media (max-width: 40rem) {
  .slide { width: 100vw; height: 100dvh; }
  .queue__row, .tower__row { grid-template-columns: 1fr; }
}
`;
