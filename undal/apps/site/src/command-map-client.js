/**
 * Command map controller — the state machine and the network.
 *
 * The page is five files, split by what each one can be tested without:
 *
 *   * `command-map-geo.js`   — pure coordinate arithmetic; no DOM at all.
 *   * `command-map-fmt.js`   — digits, taka and elapsed time; no DOM at all.
 *   * `command-map-draw.js`  — data → SVG; needs a DOM, fetches nothing.
 *   * `command-map-panel.js` — data → the inspector lists; needs a DOM, fetches nothing.
 *   * this file              — polling, the fence editor, and the two places a tap
 *                              becomes a coordinate.
 *
 * They are separate `<script>` files rather than one bundle because the site has no
 * bundler (by design — `9` documents why), and because the arithmetic is the part
 * that must be pinned by a test, so it has to be loadable on its own.
 *
 * Two pieces of state live here and nowhere else: the current **frame** (recomputed
 * per render, because the data changed, not the viewport) and the **draft fence**
 * (which must survive a poll — an operator can spend two minutes placing eight
 * corners, and a 15 s refresh that reset them would make the feature unusable).
 */
(function () {
  'use strict';

  var geo = window.UndalGeo;
  var drawing = window.UndalDraw;
  var panel = window.UndalPanel;
  var fmt = window.UndalFmt;

  var VIEW = geo.VIEW;

  function readConfig() {
    var node = document.getElementById('undal-page-config');
    if (!node) return null;
    try {
      return JSON.parse(node.textContent || '{}');
    } catch (_error) {
      return null;
    }
  }

  var config = readConfig() || {};
  var ENDPOINT = config.endpoint || '';
  var REFRESH_MS = config.refreshMs || 15000;
  var TILE_URL = config.tiles || '';

  fmt.configure({ locale: config.locale || 'bn', strings: config.strings || {} });

  var text = fmt.text;
  var num = fmt.num;
  var taka = fmt.taka;
  var agoFrom = fmt.agoFrom;

  /* -------------------------------- elements ------------------------------- */

  var stateEl = document.getElementById('state');
  var mainEl = document.getElementById('main');
  var statusEl = document.getElementById('status');
  var stageEl = document.getElementById('stage');
  var tilesEl = document.getElementById('tiles');
  var tilesOffEl = document.getElementById('tiles-off');
  var hintEl = document.getElementById('draft-hint');
  var fenceEl = document.getElementById('fence');
  var fenceForm = document.getElementById('fence-form');
  var fenceName = document.getElementById('fence-name');
  var fenceStatus = document.getElementById('fence-status');

  var layerZones = document.getElementById('layer-zones');
  var layerOrders = document.getElementById('layer-orders');
  var layerRiders = document.getElementById('layer-riders');
  var layerDraft = document.getElementById('layer-draft');

  /* -------------------------------- state ---------------------------------- */

  var state = {
    map: null,
    frame: null,
    selected: null,
    // The fence being drawn. Survives every poll.
    draft: null, // { id, name, corners: [[lng, lat], …] }
    // R38: the exception strip's last read. `null` means "not read", which the strip shows
    // as `unknown` rather than as a clean board.
    anomalies: null,
    zoneSupply: null,
    timer: null,
  };

  /* -------------------------------- status --------------------------------- */

  var statusTimer = null;
  function say(message, isError) {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.hidden = false;
    statusEl.setAttribute('data-kind', isError ? 'error' : 'ok');
    if (statusTimer) window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(function () {
      statusEl.hidden = true;
    }, isError ? 9000 : 4000);
  }

  /* -------------------------------- network -------------------------------- */

  /**
   * One call shape for every request.
   *
   * The token lives in `sessionStorage` and not `localStorage` on purpose: an
   * operator's console is often a shared machine in an office, and a token that
   * outlives the tab is a token the next person inherits. A 401 clears it and
   * sends the operator to sign-in rather than showing "unauthorised" over a map
   * that will never load.
   */
  function api(path, options) {
    var token = sessionStorage.getItem('undal.token');
    if (!token) {
      window.location.href = '/signin/';
      return Promise.reject(new Error('session'));
    }
    var opts = options || {};
    return fetch(ENDPOINT + '/v1' + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }).then(function (response) {
      return response.json().then(function (body) {
        if (response.status === 401) {
          sessionStorage.removeItem('undal.token');
          window.location.href = '/signin/';
          throw new Error('session');
        }
        if (!response.ok) {
          var failure = new Error((body.error && body.error.message) || text('error.network'));
          failure.status = response.status;
          throw failure;
        }
        return body;
      });
    });
  }

  /* ------------------------------- rendering ------------------------------- */

  function render(map) {
    state.map = map;

    // Frame everything that will be drawn. When nothing is live, frame the fences
    // instead — an empty map of the right city beats an empty map of nowhere.
    var points = [];
    var i;
    for (i = 0; i < map.riders.length; i += 1) {
      if (map.riders[i].lat !== null) points.push({ lat: map.riders[i].lat, lng: map.riders[i].lng });
    }
    for (i = 0; i < map.clusters.length; i += 1) {
      points.push({ lat: map.clusters[i].lat, lng: map.clusters[i].lng });
    }
    for (i = 0; i < map.orders.length; i += 1) {
      if (map.orders[i].storeLat !== null) points.push({ lat: map.orders[i].storeLat, lng: map.orders[i].storeLng });
      if (map.orders[i].dropLat !== null) points.push({ lat: map.orders[i].dropLat, lng: map.orders[i].dropLng });
    }
    if (!points.length) {
      for (i = 0; i < map.zones.length; i += 1) {
        points = points.concat(geo.cornersOf(map.zones[i].polygon));
      }
    }

    // **The frame is never recomputed while a fence is being drawn.** A corner
    // placed at the edge of the current frame must stay put; if a new rider appeared
    // and grew the frame, the operator's eight corners would slide under the cursor
    // and the ninth tap would land somewhere they did not point at.
    if (!state.frame || !state.draft) {
      state.frame = geo.frameFor(points, null);
    }

    renderTiles();
    drawing.drawZones(layerZones, map.zones, state.frame);
    drawing.drawOrders(layerOrders, map.orders, state.frame, selectOrder);
    drawing.drawRiders(layerRiders, map, state.frame, selectRider, selectCluster);
    drawing.drawDraft(layerDraft, state.draft ? state.draft.corners : null, state.frame);
    renderPanel();
  }

  function renderTiles() {
    if (!TILE_URL) {
      // No provider configured is a supported build, and the notice says what is
      // still true rather than what is missing.
      tilesEl.hidden = true;
      tilesOffEl.hidden = false;
      return;
    }
    var box = state.frame.box;

    // A single tile chosen to match the framed span, repeated as wallpaper. Not a
    // pyramid: the map is a backdrop for dots, one request cannot half-fail, and an
    // operator in Sylhet is paying per megabyte on a phone tether. The zoom is
    // chosen so 360/2^z is near the framed longitude span.
    var spanLng = Math.max(0.0001, box.east - box.west);
    var zoom = Math.max(1, Math.min(18, Math.round(Math.log2(360 / spanLng))));

    var centreLng = (box.east + box.west) / 2;
    var centreLat = (box.north + box.south) / 2;
    var n = Math.pow(2, zoom);
    var x = Math.floor(((centreLng + 180) / 360) * n);
    var latRad = (Math.max(-85, Math.min(85, centreLat)) * Math.PI) / 180;
    var y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);

    tilesEl.style.backgroundImage =
      'url("' +
      TILE_URL.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y)) +
      '")';
    tilesEl.setAttribute('data-zoom', String(zoom));
    tilesEl.hidden = false;
    tilesOffEl.hidden = true;
  }

  /* -------------------------------- panel ---------------------------------- */

  function renderPanel() {
    var map = state.map;
    document.getElementById('count-riders').textContent = num(map.riders.length);
    document.getElementById('count-orders').textContent = num(map.orders.length);
    document.getElementById('count-zones').textContent = num(map.zones.length);

    var handlers = {
      rider: selectRider,
      order: selectOrder,
      edit: openFenceForEdit,
      toggle: toggleZone,
      remove: removeZone,
    };

    panel.renderRiders(document.getElementById('panel-riders'), map.riders, fmt, handlers);
    panel.renderOrders(document.getElementById('panel-orders'), map.orders, fmt, handlers);
    panel.renderZones(
      document.getElementById('panel-zones'),
      map.zones,
      fmt,
      handlers,
      state.draft && state.draft.id,
    );
  }

  function markSelected(kind, id) {
    state.selected = { kind: kind, id: id };
    var rows = document.querySelectorAll('.panel__row');
    for (var i = 0; i < rows.length; i += 1) {
      var node = rows[i];
      var own =
        (kind === 'rider' && node.getAttribute('data-rider') === id) ||
        (kind === 'order' && node.getAttribute('data-order') === id) ||
        (kind === 'zone' && node.getAttribute('data-zone') === id);
      if (own) node.setAttribute('aria-selected', 'true');
      else node.removeAttribute('aria-selected');
    }
  }

  function selectRider(rider, fromList) {
    return function () {
      markSelected('rider', rider.uid);
      showPanel('riders');
      if (!fromList) {
        var list = document.getElementById('panel-riders');
        if (list) list.scrollIntoView({ block: 'nearest' });
      }
      say(
        (rider.stale && rider.observedAt === null
          ? text('map.never')
          : rider.stale
            ? text('map.lastSeen', { age: agoFrom(rider.ageSeconds) })
            : text('map.live')) +
          ' · ' +
          (rider.zoneName || text('map.zone.none')),
        false,
      );
    };
  }

  function selectOrder(order, fromList) {
    return function () {
      markSelected('order', order.orderId);
      showPanel('orders');
      if (!fromList) {
        var list = document.getElementById('panel-orders');
        if (list) list.scrollIntoView({ block: 'nearest' });
      }
      say(order.orderNumber + ' · ' + order.status.replace(/_/g, ' '), false);
    };
  }

  function selectCluster(cluster) {
    showPanel('riders');
    // Three situations that look identical as a number: every member stale is a
    // dead zone; every member busy is a restaurant rush; anything else is a count.
    var message;
    if (cluster.stale && !cluster.busy) message = text('map.cluster.offline', { count: num(cluster.count) });
    else if (cluster.busy === cluster.count) message = text('map.cluster.busy', { count: num(cluster.count) });
    else message = text('map.cluster', { count: num(cluster.count) });
    say(message, false);
  }

  function showPanel(name) {
    var tabs = document.querySelectorAll('.panel__tab');
    for (var i = 0; i < tabs.length; i += 1) {
      if (tabs[i].getAttribute('data-panel') === name) tabs[i].setAttribute('aria-current', 'page');
      else tabs[i].removeAttribute('aria-current');
    }
    var names = ['riders', 'orders', 'zones'];
    for (var j = 0; j < names.length; j += 1) {
      var el = document.getElementById('panel-' + names[j]);
      if (el) el.hidden = names[j] !== name;
    }
  }

  /* --------------------------------- boot ---------------------------------- */

  function boot() {
    api('/admin/rbac')
      .then(function (me) {
        var capabilities = me.capabilities || [];
        // What the page can show, asked before drawing: a store manager who reaches
        // `/admin/map/` by URL gets one sentence, not a map whose every request 403s.
        if (capabilities.indexOf('tower.read') === -1) {
          stateEl.textContent = config.strings['admin.notAdmin'] || 'Not an operations account.';
          return;
        }
        stateEl.hidden = true;
        mainEl.hidden = false;
        wire();
        return refresh();
      })
      .catch(function (error) {
        stateEl.textContent =
          error && error.message === 'session'
            ? config.strings['admin.signIn'] || 'Sign in first.'
            : (error && error.message) || text('error.network');
        stateEl.hidden = false;
      });
  }

  function refresh() {
    return api('/admin/map')
      .then(function (map) {
        render(map);
        var strip = window.UndalExceptionStrip;
        return strip
          ? strip.refreshExtras(api, state, render, selectRider, selectOrder, geo)
          : Promise.resolve();
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      })
      .then(function () {
        if (state.timer) window.clearTimeout(state.timer);
        // A chain of timeouts, not `setInterval`: a slow response must not stack a
        // second request on top of the first, and a tab left in the background all
        // afternoon must not build a queue of them.
        state.timer = window.setTimeout(refresh, REFRESH_MS);
      });
  }

  function wire() {
    var tabs = document.querySelectorAll('.panel__tab');
    for (var i = 0; i < tabs.length; i += 1) {
      tabs[i].addEventListener('click', function (event) {
        showPanel(event.currentTarget.getAttribute('data-panel'));
      });
    }

    document.getElementById('zone-draw').addEventListener('click', function () {
      startDrawing(null, '', null);
    });

    var templateSelect = document.getElementById('zone-template');
    api('/admin/zones/templates')
      .then(function (response) {
        var templates = response.data || [];
        for (var t = 0; t < templates.length; t += 1) {
          var option = document.createElement('option');
          option.value = templates[t].key;
          option.textContent = templates[t].label;
          option.setAttribute('data-polygon', JSON.stringify(templates[t].polygon));
          templateSelect.appendChild(option);
        }
      })
      .catch(function () {
        /* The picker is a convenience; drawing from scratch still works. */
      });

    templateSelect.addEventListener('change', function () {
      var option = templateSelect.options[templateSelect.selectedIndex];
      var raw = option ? option.getAttribute('data-polygon') : null;
      if (!raw) return;
      try {
        startDrawing(null, option.textContent || '', JSON.parse(raw));
      } catch (_error) {
        say(text('error.network'), true);
      }
      templateSelect.value = '';
    });

    stageEl.addEventListener('click', onStageClick);

    fenceForm.addEventListener('submit', function (event) {
      event.preventDefault();
      saveFence();
    });
    document.getElementById('fence-cancel').addEventListener('click', function () {
      stopDrawing();
      fenceEl.close();
    });

    drawing.drawLegend(document.getElementById('legend'), text);

    // A resize re-renders from the same data — the frame is in viewBox units, so the
    // projection does not change; only the marks' on-screen size does, which the
    // browser handles. Re-rendering is for the label positions, which are computed
    // from the frame rather than laid out by the browser.
    window.addEventListener('resize', function () {
      if (state.map) render(state.map);
    });
  }

  /* -------------------------------- drawing -------------------------------- */

  function startDrawing(id, name, polygon) {
    state.draft = { id: id, name: name || '', corners: polygon ? polygon.slice() : [] };
    stageEl.setAttribute('data-drawing', 'true');
    hintEl.hidden = false;
    fenceName.value = state.draft.name;
    fenceStatus.textContent = '';
    fenceStatus.removeAttribute('data-kind');
    if (state.frame) drawing.drawDraft(layerDraft, state.draft.corners, state.frame);
  }

  function stopDrawing() {
    state.draft = null;
    state.frame = null; // next poll re-frames the data
    stageEl.removeAttribute('data-drawing');
    hintEl.hidden = true;
    layerDraft.textContent = '';
    if (state.map) refresh();
  }

  function openFenceForEdit(zone) {
    startDrawing(zone.id, zone.name, zone.polygon);
    if (typeof fenceEl.showModal === 'function') fenceEl.showModal();
    else fenceEl.setAttribute('open', 'open');
  }

  /**
   * A tap on the stage becomes a coordinate.
   *
   * Two refusals happen here rather than at the server, and both use the server's
   * own words so an operator sees one sentence, not two:
   *
   *   * **Outside Bangladesh.** A tap on a tile that failed to load, or on the
   *     letterbox beside a wide map, must not produce a fence in another country.
   *     The bounding box is the same one `save_zone` enforces.
   *   * **Tapping the first corner again closes the shape.** A polygon needs an
   *     explicit "done"; a tenth corner on a nine-sided fence is a mis-tap.
   */
  function onStageClick(event) {
    if (!state.draft) return;

    var point = clientToGeo(event.clientX, event.clientY);
    if (!point) return;

    if (point.lng < 87 || point.lng > 94 || point.lat < 19 || point.lat > 28) {
      fenceStatus.textContent = text('map.zone.outside');
      fenceStatus.setAttribute('data-kind', 'error');
      return;
    }

    if (state.draft.corners.length >= 3) {
      var first = state.frame.project({ lat: state.draft.corners[0][1], lng: state.draft.corners[0][0] });
      var here = state.frame.project(point);
      // 18 viewBox units: about 25 m at the minimum span, so closing the shape takes
      // a deliberate tap on the corner rather than a near miss.
      if (Math.hypot(first.x - here.x, first.y - here.y) < 18) {
        openFenceSheet();
        return;
      }
    }

    state.draft.corners.push([point.lng, point.lat]);
    fenceStatus.textContent = text('map.zone.corners', { count: num(state.draft.corners.length) });
    fenceStatus.removeAttribute('data-kind');
    drawing.drawDraft(layerDraft, state.draft.corners, state.frame);
  }

  /**
   * Client coordinates → geography, honouring the `slice` crop.
   *
   * The overlay is `preserveAspectRatio="xMidYMid slice"`, so it is scaled to
   * **cover** the stage and the overflow is cropped, centred. Dividing by the
   * element's width would put the mark a few hundred metres east and further the
   * wider the monitor — the failure is invisible on a square window and obvious on a
   * 21:9 one.
   */
  function clientToGeo(clientX, clientY) {
    if (!state.frame) return null;
    var rect = stageEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    var scale = Math.max(rect.width / VIEW.width, rect.height / VIEW.height);
    var offsetX = (rect.width - VIEW.width * scale) / 2;
    var offsetY = (rect.height - VIEW.height * scale) / 2;

    return state.frame.unproject((clientX - rect.left - offsetX) / scale, (clientY - rect.top - offsetY) / scale);
  }

  function openFenceSheet() {
    if (!state.draft) return;
    if (state.draft.corners.length < 3) {
      fenceStatus.textContent = text('map.zone.tooFew');
      fenceStatus.setAttribute('data-kind', 'error');
      return;
    }

    var names = overlapsWith(state.draft.corners);
    if (names.length) {
      // A courtesy, not the guarantee: the server refuses the same overlap with the
      // same rule, and this only saves a round trip on a rural connection.
      fenceStatus.textContent = text('map.zone.overlap', { names: names.join(', ') });
      fenceStatus.setAttribute('data-kind', 'error');
    }

    if (typeof fenceEl.showModal === 'function') fenceEl.showModal();
    else fenceEl.setAttribute('open', 'open');
    fenceName.focus();
  }

  function overlapsWith(corners) {
    var zones = (state.map && state.map.zones) || [];
    var names = [];
    for (var i = 0; i < zones.length; i += 1) {
      if (state.draft && zones[i].id === state.draft.id) continue;
      if (geo.ringsOverlap(corners, zones[i].polygon)) names.push(zones[i].name);
    }
    return names;
  }

  /* --------------------------------- saving -------------------------------- */

  function saveFence() {
    if (!state.draft) return;

    var name = fenceName.value.trim();
    if (name.length < 2) {
      fenceStatus.textContent = text('map.zone.name');
      fenceStatus.setAttribute('data-kind', 'error');
      return;
    }
    if (state.draft.corners.length < 3) {
      fenceStatus.textContent = text('map.zone.tooFew');
      fenceStatus.setAttribute('data-kind', 'error');
      return;
    }

    var button = document.getElementById('fence-save');
    button.disabled = true;

    api('/admin/zones/' + (state.draft.id || 'new'), {
      method: 'PUT',
      body: { name: name, polygon: state.draft.corners },
    })
      .then(function () {
        fenceEl.close();
        stopDrawing();
        say(text('map.zone.saved'), false);
      })
      .catch(function (error) {
        fenceStatus.textContent = error.message || text('error.network');
        fenceStatus.setAttribute('data-kind', 'error');
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function toggleZone(zone, nextActive, reenable) {
    api('/admin/zones/' + zone.id, {
      method: 'PUT',
      body: { name: zone.name, polygon: zone.polygon, active: nextActive },
    })
      .then(function () {
        say(text('map.zone.saved'), false);
        return refresh();
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
        reenable();
      });
  }

  function removeZone(zone, reenable) {
    api('/admin/zones/' + zone.id, { method: 'DELETE' })
      .then(function () {
        say(text('map.zone.deleted'), false);
        return refresh();
      })
      .catch(function (error) {
        // The database refuses to delete a fence riders are standing in (23503), on
        // purpose. Say what to do instead of showing the code.
        var blocked = error.status === 409 || error.status === 23503 || /rider/i.test(error.message || '');
        say(blocked ? text('map.zone.hasRiders') : error.message || text('error.network'), true);
        reenable();
      });
  }

  if (config.endpoint) boot();

  /* The test harness reads this; the page never does. At the bottom, after every
     constant has a value — an earlier version exported from the top and handed the
     tests `undefined` for anything declared with `var`. */
  window.__undalCommandMap = {
    frameFor: geo.frameFor,
    mercatorY: geo.mercatorY,
    inverseMercatorY: geo.inverseMercatorY,
    pointInRing: geo.pointInRing,
    ringsOverlap: geo.ringsOverlap,
    VIEW: geo.VIEW,
    MIN_SPAN: geo.MIN_SPAN,
    clientToGeo: clientToGeo,
    taka: taka,
    agoFrom: agoFrom,
  };
})();
