/**
 * The exception strip — Response 38.
 *
 * The map answers *where*; this file answers *what is wrong*, which is the question an
 * operator opening the page after a phone call actually has. It is a separate script for the
 * same reason the arithmetic is: it is a unit that can be read (and, at 700 lines, the
 * controller could no longer hold it).
 *
 * Two decisions live here:
 *
 *   1. **A failed read is not a clean board.** `unknown` is a distinct sentence from `none`,
 *      because a monitoring screen that says "nothing is wrong" when its own request failed
 *      is the one wrong answer it can give.
 *   2. **The strip is ordered by the server.** Severity and age are the platform's judgement,
 *      already made in `undal.fleet_anomalies`; re-sorting here would be a second opinion
 *      that drifts from the pager on the first refactor.
 */
(function () {
  'use strict';

  function text(key) {
    return (window.UndalStrings && window.UndalStrings[key]) || key;
  }

  function fmt(key, values) {
    var out = text(key);
    for (var name in values) {
      if (Object.prototype.hasOwnProperty.call(values, name)) {
        out = out.replace('{' + name + '}', String(values[name]));
      }
    }
    return out;
  }

  /**
   * R38: the exceptions and the per-fence supply, on the same tick as the map.
   *
   * Fetched in parallel and *tolerated individually*: a failing anomaly read must not blank
   * the map an operator is using to find a rider. The two extras therefore resolve to `null`
   * on failure and the strip says nothing rather than saying "nothing is wrong", which is the
   * one wrong answer a monitoring screen can give.
   */
  function refreshExtras(api, state, render, selectRider, selectOrder, geo) {
    var anomalies = api('/admin/fleet/anomalies').catch(function () {
      return null;
    });
    var zones = api('/admin/fleet/zones').catch(function () {
      return null;
    });
    return Promise.all([anomalies, zones]).then(function (results) {
      state.anomalies = results[0];
      state.zoneSupply = results[1];
      renderExceptions(state);
    });
  }

  /** The strip above the map: what is wrong, worst first, and how many pages there are. */
  function renderExceptions(state) {
    var host = document.getElementById('exceptions');
    if (!host) return;

    var list = (state.anomalies && state.anomalies.anomalies) || [];
    host.textContent = '';

    if (!state.anomalies) {
      host.setAttribute('data-state', 'unknown');
      host.textContent = text('map.exceptions.unknown');
      return;
    }

    host.setAttribute('data-state', state.anomalies.pages > 0 ? 'page' : list.length ? 'warn' : 'ok');
    var head = document.createElement('p');
    head.className = 'exceptions-head';
    head.textContent = list.length
      ? fmt.text('map.exceptions.count', { pages: state.anomalies.pages, total: list.length })
      : text('map.exceptions.none');
    host.appendChild(head);

    for (var i = 0; i < list.length && i < 6; i += 1) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'exception exception-' + list[i].severity;
      row.setAttribute('data-kind', list[i].kind);
      row.setAttribute('data-entity', list[i].entityId);
      row.textContent = list[i].detail;
      row.addEventListener('click', focusAnomaly(list[i], state, render, selectRider, selectOrder, geo));
      host.appendChild(row);
    }
  }

  /** Clicking an exception selects the thing it is about, on the map and in the panel. */
  function focusAnomaly(anomaly, state, render, selectRider, selectOrder, geo) {
    return function () {
      var map = state.map;
      if (!map) return;
      var i;
      if (anomaly.kind === 'rider_stationary') {
        for (i = 0; i < map.riders.length; i += 1) {
          if (map.riders[i].uid === anomaly.entityId) return selectRider(map.riders[i], false)();
        }
      }
      if (anomaly.kind === 'order_late') {
        for (i = 0; i < map.orders.length; i += 1) {
          if (map.orders[i].orderId === anomaly.entityId) return selectOrder(map.orders[i], false)();
        }
      }
      // A vendor anomaly has no rider or order to select: say where it is instead, so the
      // click still does something rather than looking broken.
      if (anomaly.lat !== null && anomaly.lng !== null) {
        state.frame = geo.frameFor([{ lat: anomaly.lat, lng: anomaly.lng }], 0.02);
        render(state.map);
      }
    };
  }

  window.UndalExceptionStrip = { refreshExtras: refreshExtras, render: renderExceptions };
})();
