/**
 * The command map — A2, as `07` §4.4 describes it: full-screen, with vehicle
 * SVGs, polygon geofencing and templates.
 *
 * Three decisions shape the page, and each is a constraint rather than a taste:
 *
 *   1. **The map is a projection, not an iframe.** An embedded third-party map
 *      (Leaflet, Mapbox) is 150 kB of JavaScript and a network dependency on a
 *      screen an operator keeps open all day, in a country where the office
 *      connection drops. Instead the tiles are CSS `background-image`s on a grid,
 *      the riders are SVG elements positioned by a Web Mercator projection, and
 *      everything works — riders, clusters, fences, the inspector — with **no
 *      tiles at all**. The map is the decoration; the overlay is the product.
 *
 *   2. **A stale dot is drawn, and drawn differently.** A2's "stale rider (no
 *      point in 60 s)" is a first-class state: hollow ring, dashed, with the age
 *      beside it. Hiding it would make the fleet look smaller than it is, which is
 *      exactly the moment an operator needs the truth.
 *
 *   3. **An offline cluster is a cluster, not an absence.** Riders who all stopped
 *      reporting in the same place are a dead zone — a black spot, a building with
 *      no signal, a group who went home. The cluster says "{count} riders, all
 *      stale" rather than fading out of the list.
 *
 * The projection is the same arithmetic the route layer uses to convert a tap on
 * the map into a coordinate, so a fence drawn on the screen lands where the
 * operator pointed. It lives in `command-map-client.js` and is pinned by a test.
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
    'app.name',
    'state.loading',
    'error.network',
    'action.retry',
    'map.title',
    'map.subtitle',
    'map.live',
    'map.stale',
    'map.cluster',
    'map.cluster.offline',
    'map.cluster.busy',
    'map.riders',
    'map.orders',
    'map.zones',
    'map.noRiders',
    'map.noOrders',
    'map.noZones',
    'map.selectEntity',
    'map.inspecting',
    'map.lastSeen',
    'map.never',
    'map.ordersCarried',
    'map.zone.none',
    'map.zone.riders',
    'map.zone.orders',
    'map.zone.draw',
    'map.zone.template',
    'map.zone.name',
    'map.zone.name.hint',
    'map.zone.save',
    'map.zone.cancel',
    'map.zone.edit',
    'map.zone.remove',
    'map.zone.deactivate',
    'map.zone.instructions',
    'map.zone.corners',
    'map.zone.overlap',
    'map.zone.tooFew',
    'map.zone.outside',
    'map.zone.saved',
    'map.zone.activate',
    'map.zone.inactive',
    'map.zone.deleted',
    'map.zone.hasRiders',
    'map.tiles',
    'map.tiles.off',
    'map.legend',
    'map.legend.motorbike',
    'map.legend.bicycle',
    'map.legend.idle',
    'map.legend.busy',
    'map.legend.stale',
    'map.exceptions',
    'map.exceptions.none',
    'map.exceptions.unknown',
    'map.exceptions.count',
  ] as const;

  const out: Record<string, string> = {};
  for (const key of keys) out[key] = t(locale, key as Parameters<typeof t>[1]);
  return out;
}

export function commandMapPage(locale: Locale): string {
  const config = {
    page: 'command-map',
    locale,
    endpoint: WORKER_ORIGINS.admin,
    strings: strings(locale),
    /** Refresh cadence. The rider heartbeat is 2 s; the map is a *reader*. */
    refreshMs: 15_000,
    /** Tile host is a build-time placeholder so CI can build without a key. */
    tiles: '__UNDAL_TILE_URL__',
  };
  // The tile template is substituted by `build.ts` through `configure()`, which
  // rewrites the HTML. It has to be a *string* in the JSON so the placeholder can
  // survive `JSON.stringify` and be replaced afterwards; an empty template is a
  // supported build, not a broken one.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(t(locale, 'map.title'))} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.partner}">
<meta name="undal-firebase" content="__FIREBASE_PROJECT_ID__">
<meta name="undal-apitoken" content="__FIREBASE_API_KEY__">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/command-map.css">
</head>
<body class="map">
<a class="skip" href="#main">${escapeHtml(t(locale, 'admin.name'))}</a>

<p class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</p>

<main id="main" class="map__main" hidden>
  <header class="map__head">
    <div>
      <h1>${escapeHtml(t(locale, 'map.title'))}</h1>
      <p class="map__sub">${escapeHtml(t(locale, 'map.subtitle'))}</p>
    </div>
    <div class="map__actions">
      <button type="button" class="button" id="zone-draw">${escapeHtml(t(locale, 'map.zone.draw'))}</button>
      <label class="map__template">
        <span class="field__label">${escapeHtml(t(locale, 'map.zone.template'))}</span>
        <select class="field__input" id="zone-template">
          <option value="">—</option>
        </select>
      </label>
    </div>
  </header>

  <!-- R38: what is wrong, above what is where. An operator opening this page after a
       phone call reads the top of this strip before they look at a single dot. -->
  <section class="exceptions" id="exceptions" data-state="unknown" aria-live="polite">
    <p class="exceptions-head">${escapeHtml(t(locale, 'map.exceptions.unknown'))}</p>
  </section>

  <div class="map__layout">
    <!-- The stage. Tiles are decoration; the overlay is the product. -->
    <section class="stage" id="stage" aria-label="${escapeHtml(t(locale, 'map.title'))}">
      <div class="stage__tiles" id="tiles" aria-hidden="true"></div>
      <svg class="stage__overlay" id="overlay" viewBox="0 0 1000 700" preserveAspectRatio="xMidYMid slice"
           role="img" aria-label="${escapeHtml(t(locale, 'map.title'))}">
        <g id="layer-zones"></g>
        <g id="layer-orders"></g>
        <g id="layer-riders"></g>
        <g id="layer-draft"></g>
      </svg>
      <p class="stage__notice" id="tiles-off" hidden>${escapeHtml(t(locale, 'map.tiles.off'))}</p>
      <p class="stage__hint" id="draft-hint" hidden>${escapeHtml(t(locale, 'map.zone.instructions'))}</p>
    </section>

    <!-- The inspector. Always present, so a list view exists when tiles do not. -->
    <aside class="panel" aria-label="${escapeHtml(t(locale, 'map.selectEntity'))}">
      <!-- Built by the client from the same strings the marks use, so a state can
           never appear on the map without a row explaining it. -->
      <div class="legend" id="legend"></div>
      <div class="panel__tabs" role="tablist">
        <button type="button" class="panel__tab" data-panel="riders" aria-current="page" role="tab">
          ${escapeHtml(t(locale, 'map.riders'))} <span class="count" id="count-riders">0</span>
        </button>
        <button type="button" class="panel__tab" data-panel="orders" role="tab">
          ${escapeHtml(t(locale, 'map.orders'))} <span class="count" id="count-orders">0</span>
        </button>
        <button type="button" class="panel__tab" data-panel="zones" role="tab">
          ${escapeHtml(t(locale, 'map.zones'))} <span class="count" id="count-zones">0</span>
        </button>
      </div>

      <ul class="panel__list" id="panel-riders" role="tabpanel"></ul>
      <ul class="panel__list" id="panel-orders" role="tabpanel" hidden></ul>
      <ul class="panel__list" id="panel-zones" role="tabpanel" hidden></ul>
    </aside>
  </div>

  <!-- The fence editor, a sheet over the stage rather than a separate page. -->
  <dialog class="fence" id="fence">
    <form method="dialog" class="fence__body" id="fence-form">
      <h2 id="fence-title">${escapeHtml(t(locale, 'map.zone.draw'))}</h2>
      <label class="field">
        <span class="field__label">${escapeHtml(t(locale, 'map.zone.name'))}</span>
        <span class="field__hint">${escapeHtml(t(locale, 'map.zone.name.hint'))}</span>
        <input class="field__input" type="text" id="fence-name" maxlength="80" required>
      </label>
      <p class="fence__status" id="fence-status" aria-live="polite"></p>
      <div class="fence__actions">
        <button type="submit" class="button" id="fence-save">${escapeHtml(t(locale, 'map.zone.save'))}</button>
        <button type="button" class="button button--quiet" id="fence-cancel">${escapeHtml(
          t(locale, 'map.zone.cancel'),
        )}</button>
      </div>
    </form>
  </dialog>

  <p id="status" class="status" role="status" aria-live="polite" hidden></p>
</main>

<script type="application/json" id="undal-page-config">${json}</script>
<script src="/command-map-geo.js" defer></script>
  <script src="/command-map-fmt.js" defer></script>
  <script src="/command-map-draw.js" defer></script>
  <script src="/command-map-panel.js" defer></script>
  <script src="/command-map-exceptions.js" defer></script>
  <script src="/command-map.js" defer></script>
</body>
</html>
`;
}

/**
 * The map's chrome.
 *
 * The palette is tokens, as everywhere. Two additions matter: the stage has an
 * explicit `background` so an operating system that cannot paint tiles still
 * shows a legible surface, and the vehicle marks are `currentColor` so a stale
 * rider can be greyed by one attribute instead of a second SVG.
 */
export const COMMAND_MAP_CSS = `/* Command map. */
.map { background: var(--u-paper); min-height: 100dvh; }
.map__main { padding: var(--u-3) var(--u-4) var(--u-4); }

.map__head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--u-3); flex-wrap: wrap; }
.map__head h1 { font-family: var(--u-font-display); font-size: 1.375rem; margin: 0; }
.map__sub { color: var(--u-ink-soft); font-size: .875rem; margin: var(--u-1) 0 0; }
.map__actions { display: flex; gap: var(--u-2); align-items: flex-end; flex-wrap: wrap; }
.map__actions .button { min-height: var(--u-tap); }
.map__template { display: grid; gap: var(--u-1); }
.map__template .field__input { min-height: var(--u-tap); }

.map__layout {
  display: grid; gap: var(--u-3); margin-top: var(--u-3);
  grid-template-columns: minmax(0, 1fr);
}
/* The split view the brief asks for at 768 px and above: stage left, panel right. */
@media (min-width: 768px) {
  .map__layout { grid-template-columns: minmax(0, 1fr) 20rem; align-items: start; }
}

.stage {
  position: relative; overflow: hidden;
  background: var(--u-surface-2, var(--u-paper));
  border: 1px solid var(--u-line);
  border-radius: var(--u-r-md);
  aspect-ratio: 10 / 7;
  min-height: 22rem;
  touch-action: none;
}
.panel__actions { display: flex; gap: 4px; margin-inline-start: auto; }
.panel__action {
  font: inherit; font-size: .75rem; padding: 2px 8px; border-radius: 6px;
  border: 1px solid var(--u-line); background: transparent; color: var(--u-ink-soft); cursor: pointer;
}
.panel__action--danger { color: var(--u-danger); border-color: var(--u-danger); }
.panel__action:disabled { opacity: 0.5; cursor: default; }
.panel__row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; width: 100%; }

.legend {
  display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center;
  padding: 8px 12px; border-bottom: 1px solid var(--u-line); font-size: .75rem; color: var(--u-ink-soft);
}
.legend__title { width: 100%; margin: 0; font-size: .6875rem; text-transform: uppercase; letter-spacing: 0.06em; }
.legend__item { display: inline-flex; align-items: center; gap: 4px; }
.legend__swatch { width: 10px; height: 10px; border-radius: 50%; background: var(--u-ink-soft); }
.legend__item[data-mark='bicycle'] .legend__swatch { border-radius: 2px; }
.legend__item[data-state='stale'] .legend__swatch {
  background: transparent; border: 2px dashed var(--u-ink-faint);
}

/* Tiles are decorative. If they fail, the stage keeps its surface and the overlay
   still draws — which is the whole point of not embedding a map library. */
.stage {
  /* Translucent fills derived from the accent rather than hard-coded, so the dark
     theme inherits a correct colour without a second declaration. */
  --u-zone-fill: color-mix(in oklab, var(--u-accent) 8%, transparent);
  --u-zone-fill-strong: color-mix(in oklab, var(--u-accent) 12%, transparent);
}
.stage__tiles { position: absolute; inset: 0; background-color: var(--u-surface-2, var(--u-paper)); }
.stage__tiles[data-zoom] { background-repeat: repeat; background-size: 256px 256px; }
.stage__overlay { position: absolute; inset: 0; width: 100%; height: 100%; }
.stage__notice {
  position: absolute; inset-inline: var(--u-3); bottom: var(--u-3);
  margin: 0; padding: var(--u-2) var(--u-3);
  background: var(--u-warning-bg); color: var(--u-warning-ink);
  border-radius: var(--u-r-sm); font-size: .8125rem;
}
.stage__hint {
  position: absolute; inset-inline: var(--u-3); top: var(--u-3);
  margin: 0; padding: var(--u-2) var(--u-3);
  background: var(--u-surface); border: 1px solid var(--u-line);
  border-radius: var(--u-r-sm); font-size: .8125rem;
}
.stage[data-drawing='true'] { cursor: crosshair; }

/* Zones. */
.zone-shape { fill: var(--u-zone-fill); stroke: var(--u-accent); stroke-width: 2; }
.zone-shape[data-active='false'] { fill: none; stroke-dasharray: 6 4; opacity: .5; }
.zone-label {
  fill: var(--u-ink); font-size: .8125rem; font-weight: 600;
  paint-order: stroke; stroke: var(--u-paper); stroke-width: 3;
}
.zone-draft { fill: var(--u-zone-fill-strong); stroke: var(--u-accent); stroke-width: 2; stroke-dasharray: 5 4; }
.zone-corner { fill: var(--u-surface); stroke: var(--u-accent); stroke-width: 2; }

/* Riders. */
.rider { color: var(--u-ink); }
.rider[data-stale='true'] { color: var(--u-ink-soft); opacity: .65; }
.rider[data-busy='true'] { color: var(--u-accent); }
.rider__mark { stroke: var(--u-paper); stroke-width: 2; }
.rider[data-stale='true'] .rider__mark { fill: none; stroke-dasharray: 3 3; }
.rider__hit { fill: transparent; cursor: pointer; }

/* Clusters: a disc with the count, and a broken ring when everyone is stale. */
.cluster__disc { fill: var(--u-accent); }
.cluster[data-stale='true'] .cluster__disc { fill: var(--u-ink-soft); }
.cluster__count { fill: var(--u-paper); font-size: .875rem; font-weight: 700; text-anchor: middle; }
.cluster__ring { fill: none; stroke: var(--u-accent); stroke-width: 2; opacity: .35; }
.cluster[data-stale='true'] .cluster__ring { stroke: var(--u-ink-soft); stroke-dasharray: 5 5; }
.cluster__hit { fill: transparent; cursor: pointer; }

/* Orders: a pin from kitchen to drop. */
.order-line { stroke: var(--u-line-strong); stroke-width: 2; stroke-dasharray: 4 4; }
.order-pin { fill: var(--u-surface); stroke: var(--u-warning-ink); stroke-width: 2; }
.order-pin[data-overdue='true'] { fill: var(--u-warning-bg); }
.order-hit { fill: transparent; cursor: pointer; }

.panel {
  background: var(--u-surface); border: 1px solid var(--u-line);
  border-radius: var(--u-r-md); overflow: hidden;
}
.panel__tabs { display: flex; border-bottom: 1px solid var(--u-line); overflow-x: auto; }
.panel__tab {
  min-height: var(--u-tap); padding: 0 var(--u-3); background: none; border: 0;
  border-bottom: 2px solid transparent; font: inherit; color: var(--u-ink-soft);
  cursor: pointer; white-space: nowrap;
}
.panel__tab[aria-current='page'] { color: var(--u-ink); border-bottom-color: var(--u-ink); font-weight: 600; }
.count {
  display: inline-block; min-width: 1.5em; padding: 0 .35em;
  border-radius: var(--u-r-pill); background: var(--u-paper);
  font-variant-numeric: tabular-nums; font-size: .75rem; text-align: center;
}

.panel__list { list-style: none; margin: 0; padding: 0; max-height: 32rem; overflow-y: auto; }
.panel__row {
  display: grid; gap: 2px; width: 100%; padding: var(--u-2) var(--u-3);
  background: none; border: 0; border-bottom: 1px solid var(--u-line);
  text-align: left; font: inherit; color: inherit; cursor: pointer;
}
.panel__row:hover { background: var(--u-paper); }
.panel__row[aria-selected='true'] { background: var(--u-paper); box-shadow: inset 3px 0 0 var(--u-accent); }
.panel__title { font-weight: 600; font-variant-numeric: tabular-nums; }
.panel__meta { color: var(--u-ink-soft); font-size: .8125rem; }
.panel__empty { padding: var(--u-3); color: var(--u-ink-soft); font-size: .875rem; margin: 0; }
.panel__flag { color: var(--u-warning-ink); font-weight: 600; }

.fence { border: 0; padding: 0; border-radius: var(--u-r-md); max-width: 26rem; width: calc(100vw - 2rem); }
.fence::backdrop { background: var(--u-scrim); }
.fence__body { display: grid; gap: var(--u-3); padding: var(--u-4); background: var(--u-paper); }
.fence__body h2 { font-family: var(--u-font-display); font-size: 1.125rem; margin: 0; }
.fence__status { margin: 0; font-size: .875rem; color: var(--u-ink-soft); }
.fence__status[data-kind='error'] { color: var(--u-danger, var(--u-warning-ink)); font-weight: 600; }
.fence__actions { display: flex; gap: var(--u-2); flex-wrap: wrap; }
.fence__actions .button { flex: 1 1 auto; min-height: var(--u-tap); }
`;
