/**
 * Vendor order board controller — served as `/vendor-orders.js`.
 *
 * The countdown is the reason this file exists. Two decisions matter:
 *
 *   1. **The clock is the server's.** Each ticket carries `accept_by` and a
 *      `secondsToAccept` measured when the board was fetched; this file anchors
 *      that to `Date.now()` once and counts down from the anchor. It never reads
 *      the deadline and the local clock together per tick, which is what produces
 *      the "1:47, 1:47, 1:32" jump when a phone's clock drifts.
 *   2. **Expiry is shown, not enforced.** A row that reaches 0:00 says so and
 *      disables its button. The platform cancels it; the screen only reports it.
 *      Enforcement lives in the database, where a phone in airplane mode cannot
 *      reach.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';

  var STORE_KEY = 'undal.vendorStore';

  /* ------------------------------- plumbing ------------------------------- */

  function readConfig() {
    var node = document.getElementById('undal-page-config');
    if (!node) return null;
    try {
      return JSON.parse(node.textContent || '{}');
    } catch (_error) {
      return null;
    }
  }

  var BENGALI = '০১২৩৪৫৬৭৮৯';

  /** `৳` and Bengali digits in Bengali; `Tk` in English. Formatting only. */
  function taka(poisha) {
    if (poisha === null || poisha === undefined) return '—';
    var amount = poisha / 100;
    var text = amount % 1 === 0 ? String(amount) : amount.toFixed(2);
    if (LOCALE !== 'bn') return 'Tk ' + text;
    return '৳' + text.replace(/[0-9]/g, function (digit) {
      return BENGALI.charAt(Number(digit));
    });
  }

  /**
   * `1:47`, and `০:৪৭` in Bengali.
   *
   * Uses `Math.ceil` on the remaining seconds so the first render of a fresh
   * 120-second order reads `2:00` and not `1:59` — the number a vendor sees must
   * never be lower than the time they actually have.
   */
  function clock(seconds) {
    var safe = Math.max(0, seconds);
    var minutes = Math.floor(safe / 60);
    var rest = safe % 60;
    var text = minutes + ':' + (rest < 10 ? '0' : '') + rest;
    if (LOCALE !== 'bn') return text;
    return text.replace(/[0-9]/g, function (digit) {
      return BENGALI.charAt(Number(digit));
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function show(node, message, kind) {
    if (!node) return;
    node.textContent = message;
    if (kind) node.setAttribute('data-kind', kind);
    node.hidden = false;
  }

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
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (response) {
      return response.json().then(function (body) {
        if (response.status === 401) {
          sessionStorage.removeItem('undal.token');
          window.location.href = '/signin/';
          throw new Error('session');
        }
        if (!response.ok) {
          var failure = new Error((body.error && body.error.message) || STRINGS['error']);
          failure.status = response.status;
          throw failure;
        }
        return body;
      });
    });
  }

  /* -------------------------------- board --------------------------------- */

  var ticketsEl = document.getElementById('tickets');
  var stateEl = document.getElementById('state');
  var statusEl = document.getElementById('status');
  var recordEl = document.getElementById('record');

  /** orderId → { el: HTMLElement, deadline: number|null, expire } */
  var clocks = {};
  var storeId = sessionStorage.getItem(STORE_KEY);
  var showingClosed = false;

  function renderRecord(stats) {
    if (!recordEl) return;
    if (!stats || !stats.totalPreps) {
      recordEl.textContent = STRINGS['onTimeNone'];
      recordEl.hidden = false;
      return;
    }
    if (stats.onTimeRatio === null) {
      recordEl.textContent = STRINGS['onTimeNone'];
      recordEl.hidden = false;
      return;
    }
    recordEl.textContent = String(STRINGS['onTime'])
      .replace('{ratio}', Math.round(stats.onTimeRatio * 100))
      .replace('{count}', stats.totalPreps);
    recordEl.hidden = false;
  }

  function loadStats() {
    if (!storeId) return;
    api('/vendor/stores/' + encodeURIComponent(storeId) + '/prep-stats')
      .then(renderRecord)
      .catch(function () {
        /* The record is an ornament; a board that cannot show it is still a board. */
      });
  }

  /** One ticket's countdown bar. */
  function countdownFor(order, onExpire) {
    var bar = el('div', 'countdown');

    if (order.status !== 'placed' || order.acceptExpired) {
      bar.setAttribute('data-expired', 'true');
      bar.appendChild(el('span', null, STRINGS['expired']));
      return { bar: bar, tick: function () {} };
    }

    /*
     * Two nodes, never rebuilt: the clock, and the sentence around it. Replacing
     * the whole label each second would restart its layout and, on a slow phone,
     * make the line visibly reflow while a vendor is reading it.
     */
    var label = el('span');
    var time = el('span', 'countdown__time');
    label.appendChild(time);
    label.appendChild(el('span', null, ' — ' + String(STRINGS['countdown']).replace('{time}', '').trim()));
    bar.appendChild(label);

    var deadline = Date.now() + (order.secondsToAccept || 0);
    var done = false;

    function paint() {
      if (done) return;
      var remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      time.textContent = clock(remaining);

      if (remaining === 0) {
        done = true;
        bar.setAttribute('data-expired', 'true');
        // The row stays and says what happened: a ticket that disappears reads
        // as a bug, and this one is a rule the vendor needs to learn.
        label.textContent = STRINGS['expired'];
        if (onExpire) onExpire();
      }
    }

    paint();
    return { bar: bar, tick: paint };
  }

  function actionButton(order) {
    if (order.status === 'placed') {
      var accept = el('button', 'button', STRINGS['accept']);
      accept.type = 'button';
      if (order.acceptExpired) {
        accept.disabled = true;
        return accept;
      }
      accept.addEventListener('click', function () {
        act(order.id, '/accept', {}, accept);
      });
      return accept;
    }

    if (order.status === 'confirmed') {
      return prepPicker(order);
    }

    if (order.status === 'preparing') {
      var ready = el('button', 'button', STRINGS['ready']);
      ready.type = 'button';
      ready.addEventListener('click', function () {
        act(order.id, '/ready', {}, ready);
      });
      return ready;
    }

    return null;
  }

  /** The prep stepper, seeded from the server's suggestion. */
  function prepPicker(order) {
    var wrap = el('div');
    var heading = el('p', 'promise', STRINGS['prep']);
    wrap.appendChild(heading);

    var row = el('div', 'stepper');

    var less = el('button');
    less.type = 'button';
    less.textContent = '−';
    less.setAttribute('aria-label', STRINGS['decrease']);

    var value = el('output');

    var more = el('button');
    more.type = 'button';
    more.textContent = '+';
    more.setAttribute('aria-label', STRINGS['increase']);

    var minutes = 20;

    function paint() {
      value.textContent = String(minutes) + ' ' + (LOCALE === 'bn' ? 'মিনিট' : 'min');
    }

    less.addEventListener('click', function () {
      minutes = Math.max(5, minutes - 1);
      paint();
    });
    more.addEventListener('click', function () {
      minutes = Math.min(200, minutes + 1);
      paint();
    });

    paint();
    row.appendChild(less);
    row.appendChild(value);
    row.appendChild(more);
    wrap.appendChild(row);
    wrap.appendChild(el('p', 'ticket__meta', STRINGS['prepHint']));

    var start = el('button', 'button', STRINGS['start']);
    start.type = 'button';
    start.addEventListener('click', function () {
      // The number travels with the move that makes it the promise.
      act(order.id, '/start', { prepMinutes: minutes }, start);
    });
    wrap.appendChild(start);

    api('/vendor/orders/' + encodeURIComponent(order.id) + '/prep')
      .then(function (suggestion) {
        minutes = suggestion.suggested;
        paint();
      })
      .catch(function () {
        /* Keep the fallback; the vendor can always step it themselves. */
      });

    return wrap;
  }

  function renderOrder(order) {
    var item = el('li', 'ticket');
    item.setAttribute('data-urgent', order.status === 'placed' && !order.acceptExpired ? 'true' : 'false');

    var countdown = countdownFor(order, function () {
      var button = item.querySelector('button');
      if (button) button.disabled = true;
      var urgent = item.querySelector('.actions .button');
      if (urgent) urgent.disabled = true;
    });
    item.appendChild(countdown.bar);

    var body = el('div', 'ticket__body');

    var top = el('div', 'ticket__top');
    top.appendChild(el('span', 'ticket__total', taka(order.total_poisha)));
    top.appendChild(
      el(
        'span',
        'ticket__meta',
        order.payment_method === 'cod' ? STRINGS['cod'] : STRINGS['paid']
      )
    );
    body.appendChild(top);

    body.appendChild(el('p', 'ticket__address', order.delivery_address));

    if (order.prep_minutes) {
      body.appendChild(
        el(
          'p',
          'promise',
          String(STRINGS['yourPromise']).replace('{minutes}', order.prep_minutes)
        )
      );
    }

    var actions = el('div', 'actions');
    var button = actionButton(order);
    if (button) actions.appendChild(button);
    body.appendChild(actions);

    item.appendChild(body);

    if (order.status === 'placed' && order.secondsToAccept !== null) {
      clocks[order.id] = countdown.tick;
    }
    return item;
  }

  function act(orderId, path, body, button) {
    if (button) button.disabled = true;
    api('/vendor/orders/' + encodeURIComponent(orderId) + path, {
      method: 'POST',
      body: body
    })
      .then(function () {
        delete clocks[orderId];
        load();
      })
      .catch(function (error) {
        if (button) button.disabled = false;
        show(statusEl, error.message || STRINGS['error'], 'error');
        // A 409 means someone else moved it — the platform expired it, or another
        // device accepted. Reloading is the honest response.
        if (error.status === 409) load();
      });
  }

  function load() {
    if (!storeId) {
      // A vendor may own several stores; the board is per store and the choice
      // is remembered, so a reload does not send them back to a picker.
      api('/vendor/stores')
        .then(function (body) {
          var stores = body.data || [];
          if (stores.length === 0) {
            if (stateEl) stateEl.textContent = STRINGS['empty'];
            return;
          }
          storeId = stores[0].id;
          sessionStorage.setItem(STORE_KEY, storeId);
          load();
        })
        .catch(function (error) {
          if (stateEl) stateEl.textContent = error.message || STRINGS['error'];
        });
      return;
    }

    var query = '?storeId=' + encodeURIComponent(storeId) + (showingClosed ? '&all=1' : '');

    api('/vendor/orders' + query)
      .then(function (body) {
        var orders = body.data || [];
        for (var id in clocks) delete clocks[id];
        ticketsEl.textContent = '';
        ticketsEl.setAttribute('aria-busy', 'false');

        if (orders.length === 0) {
          if (stateEl) {
            stateEl.hidden = false;
            stateEl.textContent = STRINGS['empty'];
          }
          return;
        }
        if (stateEl) stateEl.hidden = true;

        orders.forEach(function (order) {
          ticketsEl.appendChild(renderOrder(order));
        });

        loadStats();
      })
      .catch(function (error) {
        ticketsEl.setAttribute('aria-busy', 'false');
        if (stateEl) stateEl.textContent = error.message || STRINGS['error'];
      });
  }

  /**
   * One timer for the whole board.
   *
   * Not one interval per ticket: ten open orders would mean ten timers drifting
   * against each other, and the browser throttles background tabs anyway. One
   * tick repaints every visible countdown from its own deadline, so they cannot
   * disagree.
   */
  setInterval(function () {
    for (var id in clocks) {
      if (Object.prototype.hasOwnProperty.call(clocks, id)) clocks[id]();
    }
  }, 1000);

  // Refetch when the tab comes back — a phone that slept through the window
  // should learn that the window closed, not resume a stale countdown.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) load();
  });

  load();
})();
