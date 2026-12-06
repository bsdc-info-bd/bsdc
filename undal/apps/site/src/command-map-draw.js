/**
 * Command map drawing — the overlay layers.
 *
 * Every function here takes data and a frame and returns or appends SVG. None of
 * them fetch, and none of them decide what the data means: three rules of
 * representation, and they are the whole file —
 *
 *   1. **A stale mark is drawn, never dropped.** A rider with no position in 60 s
 *      is the state A2 exists to surface. A map that hid stale riders would make
 *      the fleet look smaller than it is at exactly the moment an operator needs
 *      the truth, so staleness is an attribute on the group, not a filter.
 *
 *   2. **A cluster is drawn instead of its members.** Six riders in one building
 *      are one disc with "6", not six marks on top of each other. The disc differs
 *      by state: all-stale is a dead zone (a basement, a black spot, a group who
 *      went home) and all-busy is a restaurant rush.
 *
 *   3. **A mark is a path, not an emoji.** An emoji renders differently on every
 *      operating system and every font fallback; a rider mark has to be the same
 *      shape in Chrome on Windows and on a phone in the field.
 */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var geo = window.UndalGeo;

  function svg(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
      }
    }
    return node;
  }

  function path(points) {
    return points
      .map(function (point) {
        return point.x.toFixed(1) + ',' + point.y.toFixed(1);
      })
      .join(' ');
  }

  /* --------------------------------- fences -------------------------------- */

  function drawZones(host, zones, frame) {
    host.textContent = '';

    for (var i = 0; i < zones.length; i += 1) {
      var zone = zones[i];
      if (zone.polygon.length < 3) continue;

      var shape = svg('polygon', {
        points: path(zone.polygon.map(function (corner) {
          return frame.project({ lat: corner[1], lng: corner[0] });
        })),
        class: 'zone-shape',
      });
      // A deactivated fence is dashed and unfilled: still visible, because it still
      // explains why a rider three streets away has no zone.
      shape.setAttribute('data-active', String(zone.active));
      shape.setAttribute('data-zone', zone.id);
      host.appendChild(shape);

      var centre = frame.project(zoneCentre(zone.polygon));
      var label = svg('text', {
        x: centre.x,
        y: centre.y,
        class: 'zone-label',
        'text-anchor': 'middle',
      });
      label.textContent = zone.name;
      host.appendChild(label);
    }
  }

  /** The centroid of the corners — good enough for a label, and cheap. */
  function zoneCentre(polygon) {
    var lat = 0;
    var lng = 0;
    for (var i = 0; i < polygon.length; i += 1) {
      lat += polygon[i][1];
      lng += polygon[i][0];
    }
    return { lat: lat / polygon.length, lng: lng / polygon.length };
  }

  /* --------------------------------- orders -------------------------------- */

  function drawOrders(host, orders, frame, onSelect) {
    host.textContent = '';

    for (var i = 0; i < orders.length; i += 1) {
      var order = orders[i];
      if (order.storeLat === null || order.dropLat === null) continue;

      var from = frame.project({ lat: order.storeLat, lng: order.storeLng });
      var to = frame.project({ lat: order.dropLat, lng: order.dropLng });

      host.appendChild(
        svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: 'order-line' }),
      );

      var pin = svg('circle', { cx: to.x, cy: to.y, r: 5, class: 'order-pin' });
      // Twenty minutes is the line an operator acts on: an order still in a bag
      // that long is the one they are looking for, so the pin fills with warning ink.
      pin.setAttribute('data-overdue', String(order.minutesStill >= 20));
      pin.setAttribute('data-order', order.orderId);
      host.appendChild(pin);

      var hit = svg('circle', { cx: to.x, cy: to.y, r: 18, class: 'order-hit' });
      hit.addEventListener('click', onSelect(order));
      host.appendChild(hit);
    }
  }

  /* --------------------------------- riders -------------------------------- */

  function drawRiders(host, map, frame, onSelectRider, onSelectCluster) {
    host.textContent = '';

    // Clusters of more than one first, and each clustered rider is then skipped
    // below, so a group of six does not become six overlapping marks.
    var clustered = {};
    for (var i = 0; i < map.clusters.length; i += 1) {
      var cluster = map.clusters[i];
      if (cluster.count < 2) continue;
      for (var k = 0; k < cluster.uids.length; k += 1) clustered[cluster.uids[k]] = true;
      drawCluster(host, cluster, frame, onSelectCluster);
    }

    for (var j = 0; j < map.riders.length; j += 1) {
      var rider = map.riders[j];
      // Never-reported riders have no coordinate at all; they are in the list, with
      // "never" beside them, and there is nothing to draw.
      if (rider.lat === null) continue;
      if (clustered[rider.uid]) continue;
      drawRider(host, rider, frame, onSelectRider);
    }
  }

  function drawCluster(host, cluster, frame, onSelect) {
    var at = frame.project({ lat: cluster.lat, lng: cluster.lng });
    var group = svg('g', { class: 'cluster' });
    group.setAttribute('data-stale', String(cluster.stale));
    group.setAttribute('data-busy', String(cluster.busy > 0));

    group.appendChild(svg('circle', { cx: at.x, cy: at.y, r: 22, class: 'cluster__ring' }));
    group.appendChild(svg('circle', { cx: at.x, cy: at.y, r: 14, class: 'cluster__disc' }));

    var count = svg('text', { x: at.x, y: at.y + 4, class: 'cluster__count' });
    // Bengali digits, because the operator reads Bengali and a list of mixed
    // numerals is a list that needs translating in the head.
    count.textContent = window.UndalFmt.num(cluster.count);
    group.appendChild(count);

    var hit = svg('circle', { cx: at.x, cy: at.y, r: 26, class: 'cluster__hit' });
    hit.addEventListener('click', function () {
      onSelect(cluster);
    });
    group.appendChild(hit);

    host.appendChild(group);
  }

  function drawRider(host, rider, frame, onSelect) {
    var at = frame.project({ lat: rider.lat, lng: rider.lng });

    var group = svg('g', { class: 'rider' });
    group.setAttribute('data-stale', String(rider.stale));
    group.setAttribute('data-busy', String(rider.activeOrders > 0));

    // A motorbike is a low body with two wheels; a bicycle is two thin circles and a
    // frame. Distinguishable at 14 px, which is the size they are drawn.
    var mark =
      rider.vehicleMode === 'bicycle'
        ? svg('path', {
            d: 'M -7 4 a 4 4 0 1 0 8 0 a 4 4 0 1 0 -8 0 M 3 4 a 4 4 0 1 0 8 0 a 4 4 0 1 0 -8 0 M 1 4 L 4 -3 L 8 4 M 4 -3 L 7 -3',
            class: 'rider__mark',
            fill: 'none',
            transform: 'translate(' + at.x + ' ' + at.y + ') scale(1.1)',
          })
        : svg('path', {
            d: 'M -9 4 h 18 a 3 3 0 0 0 0 -6 h -8 l -3 -4 h -4 l 3 4 h -6 z',
            class: 'rider__mark',
            transform: 'translate(' + at.x + ' ' + at.y + ') scale(1.2)',
          });
    group.appendChild(mark);

    var hit = svg('circle', { cx: at.x, cy: at.y, r: 16, class: 'rider__hit' });
    hit.addEventListener('click', function () {
      onSelect(rider);
    });
    group.appendChild(hit);

    host.appendChild(group);
  }

  /* --------------------------------- draft --------------------------------- */

  /**
   * The fence being drawn. Fewer than three corners is a polyline, three or more is
   * a closed polygon — drawn before it is saved, so an operator sees the shape they
   * are about to create rather than a number in a form.
   */
  function drawDraft(host, corners, frame) {
    host.textContent = '';
    if (!corners || !corners.length) return;

    var points = path(
      corners.map(function (corner) {
        return frame.project({ lat: corner[1], lng: corner[0] });
      }),
    );

    if (corners.length >= 3) {
      host.appendChild(svg('polygon', { points: points, class: 'zone-draft' }));
    } else {
      host.appendChild(svg('polyline', { points: points, class: 'zone-draft', fill: 'none' }));
    }

    for (var i = 0; i < corners.length; i += 1) {
      var corner = frame.project({ lat: corners[i][1], lng: corners[i][0] });
      host.appendChild(svg('circle', { cx: corner.x, cy: corner.y, r: 6, class: 'zone-corner' }));
    }
  }

  /**
   * The legend, built from the same vocabulary the marks use.
   *
   * Built rather than written into the page for one reason: a legend that lists a
   * motorbike and a bicycle but not "stale" quietly teaches an operator that hollow
   * means nothing. Every state the drawing can produce is here, so adding a state
   * without a row is visible in review.
   */
  function drawLegend(host, text) {
    if (!host) return;
    host.textContent = '';

    var heading = document.createElement('p');
    heading.className = 'legend__title';
    heading.textContent = text('map.legend');
    host.appendChild(heading);

    var entries = [
      { mark: 'rider', state: 'live', label: text('map.legend.motorbike') },
      { mark: 'rider', state: 'stale', label: text('map.legend.stale') },
      { mark: 'rider', state: 'busy', label: text('map.legend.busy') },
      { mark: 'rider', state: 'idle', label: text('map.legend.idle') },
      { mark: 'bicycle', state: 'live', label: text('map.legend.bicycle') },
    ];

    for (var i = 0; i < entries.length; i += 1) {
      var item = document.createElement('span');
      item.className = 'legend__item';
      item.setAttribute('data-mark', entries[i].mark);
      item.setAttribute('data-state', entries[i].state);

      var swatch = document.createElement('span');
      swatch.className = 'legend__swatch';
      swatch.setAttribute('aria-hidden', 'true');
      item.appendChild(swatch);

      var label = document.createElement('span');
      label.textContent = entries[i].label;
      item.appendChild(label);

      host.appendChild(item);
    }
  }

  window.UndalDraw = {
    svg: svg,
    drawZones: drawZones,
    drawOrders: drawOrders,
    drawRiders: drawRiders,
    drawDraft: drawDraft,
    drawLegend: drawLegend,
    zoneCentre: zoneCentre,
    geo: geo,
  };
})();
