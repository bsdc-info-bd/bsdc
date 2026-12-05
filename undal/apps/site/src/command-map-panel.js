/**
 * Command map inspector — the list view.
 *
 * **This is not a fallback, it is half the product.** A2's map is one way to read
 * the fleet; the list is the other, and it is the one that works when the tiles do
 * not load, on a phone, with a screen reader, and when an operator is looking for
 * one rider by name rather than scanning a city. So the panel is a sibling of the
 * stage, not a child of it, and it renders from the same payload.
 *
 * The sorting is the part worth arguing about:
 *
 *   * **Riders: carrying an order first, then stale, then freshest.** An operator
 *     opening this list is usually asking "who can take this", so idle-and-live
 *     would be the useful order — except that a rider carrying three orders is the
 *     one whose delay someone is about to call about. Carrying first, then healthy
 *     before stale, then by recency: the top of the list is who to ring.
 *   * **Orders: as the server sends them** (still-live, oldest first). Re-sorting
 *     here would hide the server's decision, and the server's decision is the one
 *     that matches A3's tower.
 *   * **Zones: as stored.** Bounded by the fence editor, and reordering them would
 *     make the list jump under the cursor while a fence is being drawn.
 */
(function () {
  'use strict';

  function formatOptions(text, num, taka, agoFrom) {
    return { text: text, num: num, taka: taka, agoFrom: agoFrom };
  }

  function emptyRow(message) {
    var item = document.createElement('li');
    var p = document.createElement('p');
    p.className = 'panel__empty';
    p.textContent = message;
    item.appendChild(p);
    return item;
  }

  function row(className) {
    var node = document.createElement('button');
    node.type = 'button';
    node.className = className || 'panel__row';
    return node;
  }

  function line(className, value) {
    var span = document.createElement('span');
    span.className = className;
    span.textContent = value;
    return span;
  }

  /* --------------------------------- riders -------------------------------- */

  function renderRiders(host, riders, fmt, handlers) {
    host.textContent = '';
    if (!riders.length) {
      host.appendChild(emptyRow(fmt.text('map.noRiders')));
      return;
    }

    var sorted = riders.slice().sort(function (a, b) {
      if ((b.activeOrders > 0) !== (a.activeOrders > 0)) return b.activeOrders > 0 ? 1 : -1;
      if (a.stale !== b.stale) return a.stale ? 1 : -1;
      return (a.ageSeconds === null ? -1 : a.ageSeconds) - (b.ageSeconds === null ? -1 : b.ageSeconds);
    });

    for (var i = 0; i < sorted.length; i += 1) {
      var rider = sorted[i];
      var node = row();
      node.setAttribute('data-rider', rider.uid);

      node.appendChild(
        line(
          'panel__title',
          (rider.vehicleMode === 'bicycle' ? fmt.text('map.legend.bicycle') : fmt.text('map.legend.motorbike')) +
            ' · ' +
            rider.uid,
        ),
      );

      node.appendChild(
        line(
          'panel__meta',
          [
            rider.zoneName || fmt.text('map.zone.none'),
            rider.activeOrders > 0
              ? fmt.text('map.ordersCarried', { count: fmt.num(rider.activeOrders) })
              : fmt.text('map.legend.idle'),
          ].join(' · '),
        ),
      );

      // The rating is here rather than in the map because it is a number an
      // operator acts on before assigning a high-value order, and a mark on a map
      // cannot show it. A rider with no ratings yet shows nothing rather than 0.0.
      if (rider.avgRating !== null && rider.avgRating !== undefined) {
        node.appendChild(line('panel__meta', '★ ' + fmt.num(rider.avgRating.toFixed(1))));
      }

      if (rider.stale) {
        node.appendChild(
          line(
            'panel__flag',
            rider.observedAt === null
              ? fmt.text('map.never')
              : fmt.text('map.lastSeen', { age: fmt.agoFrom(rider.ageSeconds) }),
          ),
        );
      }

      node.addEventListener('click', handlers.rider(rider, true));
      wrap(host, node);
    }
  }

  /* --------------------------------- orders -------------------------------- */

  function renderOrders(host, orders, fmt, handlers) {
    host.textContent = '';
    if (!orders.length) {
      host.appendChild(emptyRow(fmt.text('map.noOrders')));
      return;
    }

    for (var i = 0; i < orders.length; i += 1) {
      var order = orders[i];
      var node = row();
      node.setAttribute('data-order', order.orderId);

      // Cash on delivery is the default here, so the total is the thing the rider
      // is carrying in hand. It is shown as money, not as poisha: the integer is
      // the storage unit, not the reading unit.
      node.appendChild(line('panel__title', order.orderNumber + ' · ' + fmt.taka(order.totalPoisha)));
      node.appendChild(
        line('panel__meta', order.storeName + ' · ' + order.status.replace(/_/g, ' ')),
      );

      if (order.minutesStill >= 20) {
        node.appendChild(line('panel__flag', fmt.text('map.lastSeen', { age: fmt.agoFrom(order.minutesStill * 60) })));
      }

      node.addEventListener('click', handlers.order(order, true));
      wrap(host, node);
    }
  }

  /* --------------------------------- zones --------------------------------- */

  function renderZones(host, zones, fmt, handlers, selectedId) {
    host.textContent = '';
    if (!zones.length) {
      host.appendChild(emptyRow(fmt.text('map.noZones')));
      return;
    }

    for (var i = 0; i < zones.length; i += 1) {
      var zone = zones[i];
      var node = row();
      node.setAttribute('data-zone', zone.id);
      if (zone.id === selectedId) node.setAttribute('aria-selected', 'true');

      node.appendChild(line('panel__title', zone.name));
      node.appendChild(
        line(
          'panel__meta',
          fmt.text('map.zone.riders', { riders: fmt.num(zone.ridersInside) }) +
            ' · ' +
            fmt.text('map.zone.orders', { orders: fmt.num(zone.ordersInside) }) +
            ' · ' +
            fmt.text('map.zone.corners', { count: fmt.num(zone.corners) }),
        ),
      );

      if (zone.active === false) node.appendChild(line('panel__flag', fmt.text('map.zone.inactive')));

      node.appendChild(zoneActions(zone, fmt, handlers));
      node.addEventListener('click', function (event) {
        // The row is click-to-edit; the buttons inside it are their own actions and
        // must not also open the fence editor.
        if (event.target.closest('.panel__actions')) return;
        handlers.edit(zone);
      });

      wrap(host, node);
    }
  }

  /**
   * Reactivate / remove, on the row.
   *
   * **Deactivate before remove, and the server enforces the order.** A zone with
   * riders standing in it cannot be deleted — the database refuses with a foreign
   * key, on purpose: a rider whose only zone vanished has no area to be dispatched
   * in, and would silently become un-dispatchable. Deactivating keeps the polygon
   * for the audit trail and stops it tagging new positions. So delete is offered,
   * and when the server says no the row says "deactivate it instead" rather than
   * showing a raw 23503.
   */
  function zoneActions(zone, fmt, handlers) {
    var actions = document.createElement('span');
    actions.className = 'panel__actions';

    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'panel__action';
    toggle.textContent = zone.active ? fmt.text('map.zone.deactivate') : fmt.text('map.zone.activate');
    toggle.addEventListener('click', function () {
      toggle.disabled = true;
      handlers.toggle(zone, !zone.active, function () {
        toggle.disabled = false;
      });
    });
    actions.appendChild(toggle);

    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'panel__action panel__action--danger';
    remove.textContent = fmt.text('map.zone.remove');
    remove.addEventListener('click', function () {
      remove.disabled = true;
      handlers.remove(zone, function () {
        remove.disabled = false;
      });
    });
    actions.appendChild(remove);

    return actions;
  }

  function wrap(host, node) {
    var holder = document.createElement('li');
    holder.appendChild(node);
    host.appendChild(holder);
  }

  window.UndalPanel = {
    formatOptions: formatOptions,
    renderRiders: renderRiders,
    renderOrders: renderOrders,
    renderZones: renderZones,
    emptyRow: emptyRow,
  };
})();
