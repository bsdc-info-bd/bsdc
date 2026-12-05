/**
 * Insight — the reporting page's controller: the window, revenue, kitchens, cohorts and
 * settlements.
 *
 * The queue and its dead letters live in `insight-health.js`: reliability is read on a different
 * cadence from money, and one file that did both would be the file nobody reads.
 *
 * Three rules:
 *
 *   1. **The window is real.** Two `<input type="date">` fields, converted to an instant with the
 *      UTC+06 offset the platform runs on, and converted *inclusively*: "1 to 1 November" means
 *      that whole day, not an empty hour. The end is clamped to now, because a window that ends
 *      in the future is refused by the database and there is no reason to ask it.
 *   2. **The footer is drawn from the response's totals**, which the Worker summed from the rows
 *      it sent. This file never adds up its own table.
 *   3. **A settlement that already exists is a success.** The server answers 200 with
 *      `created: false`; the screen says "already settled" and does not colour it red.
 */
(function () {
  'use strict';

  var common = window.UndalOpsCommon;
  var num = common.num;
  var text = common.text;
  var money = common.money;
  var api = common.api;
  var say = common.say;
  var el = common.el;
  var showEmpty = common.showEmpty;
  var hideEmpty = common.hideEmpty;

  var config = common.config || {};
  var LOCALE = config.locale || 'bn';
  var TZ = '+06:00';
  var MAX_DAYS = 92;

  /* ------------------------------------------------------------------------ */
  /* The window                                                               */
  /* ------------------------------------------------------------------------ */

  var windowRange = { from: '', to: '' };

  /** `YYYY-MM-DD` → the instant that day starts in Dhaka. */
  function dayStart(dateText) {
    return new Date(dateText + 'T00:00:00' + TZ);
  }

  /**
   * The two instants the API is asked for, from the two days the operator typed.
   *
   * `to` is the *next* day's midnight, so a single-day window covers that day rather than its
   * first instant — and it is clamped to now, because the database refuses a future end and a
   * button that always fails on "today" is a button an operator stops pressing.
   */
  function resolveWindow() {
    var fromInput = document.getElementById('window-from');
    var toInput = document.getElementById('window-to');
    if (!fromInput || !toInput || !fromInput.value || !toInput.value) return null;

    var from = dayStart(fromInput.value);
    var toEnd = dayStart(toInput.value);
    toEnd.setDate(toEnd.getDate() + 1);

    var now = new Date();
    var to = toEnd.getTime() > now.getTime() ? now : toEnd;

    if (isNaN(from.getTime()) || to.getTime() <= from.getTime()) {
      say(text('insight.window.bad'), true);
      return null;
    }
    if (to.getTime() - from.getTime() > MAX_DAYS * 86400000) {
      say(text('insight.window.bad'), true);
      return null;
    }
    return { from: from.toISOString(), to: to.toISOString() };
  }

  function query() {
    return '?from=' + encodeURIComponent(windowRange.from) + '&to=' + encodeURIComponent(windowRange.to);
  }

  function setWindow() {
    var next = resolveWindow();
    if (!next) return false;
    windowRange = next;
    return true;
  }

  /** Seed the fields: the last `config.days` days, ending today. */
  function seedWindow() {
    var toInput = document.getElementById('window-to');
    var fromInput = document.getElementById('window-from');
    if (!toInput || !fromInput) return;

    var today = new Date();
    var start = new Date(today.getTime() - (config.days || 1) * 86400000);
    toInput.value = isoDay(today);
    fromInput.value = isoDay(start);
    setWindow();
  }

  /** A `Date` as the `YYYY-MM-DD` a date input wants, in Dhaka. */
  function isoDay(date) {
    var shifted = new Date(date.getTime() + 6 * 3600000);
    return shifted.toISOString().slice(0, 10);
  }

  /* ------------------------------------------------------------------------ */
  /* Revenue                                                                  */
  /* ------------------------------------------------------------------------ */

  function loadRevenue() {
    return api('/admin/analytics/revenue' + query())
      .then(renderRevenue)
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderRevenue(report) {
    var body = document.getElementById('revenue-body');
    var foot = document.getElementById('revenue-foot');
    if (!body || !foot) return;
    body.textContent = '';
    foot.textContent = '';

    var rows = report.rows || [];
    if (!rows.length) {
      showEmpty('revenue-empty', text('insight.revenue.none'));
      return;
    }
    hideEmpty('revenue-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var tr = el('tr');
      tr.appendChild(el('td', '', row.day));
      tr.appendChild(
        el('td', '', row.zoneName || text('insight.revenue.zone.none')),
      );
      tr.appendChild(el('td', 'insight__num', num(row.orders)));
      tr.appendChild(el('td', 'insight__num', money(row.subtotalPoisha)));
      tr.appendChild(el('td', 'insight__num', money(row.deliveryPoisha)));
      tr.appendChild(el('td', 'insight__num', money(row.commissionPoisha)));
      tr.appendChild(el('td', 'insight__num', num(row.takeRatePct) + '%'));
      body.appendChild(tr);
    }

    // The footer is the response's totals. Not a sum of the cells above it.
    var totals = report.totals || {};
    var total = el('tr');
    total.appendChild(el('td', '', text('insight.revenue.totals')));
    total.appendChild(el('td', '', ''));
    total.appendChild(el('td', 'insight__num', num(totals.orders)));
    total.appendChild(el('td', 'insight__num', money(totals.subtotalPoisha)));
    total.appendChild(el('td', 'insight__num', money(totals.deliveryPoisha)));
    total.appendChild(el('td', 'insight__num', money(totals.commissionPoisha)));
    total.appendChild(el('td', 'insight__num', num(totals.takeRatePct) + '%'));
    foot.appendChild(total);
  }

  /* ------------------------------------------------------------------------ */
  /* Kitchens                                                                 */
  /* ------------------------------------------------------------------------ */

  function loadStores() {
    return api('/admin/analytics/stores' + query())
      .then(function (response) {
        renderStores(response.stores || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderStores(rows) {
    var body = document.getElementById('stores-body');
    if (!body) return;
    body.textContent = '';

    if (!rows.length) {
      showEmpty('stores-empty', text('insight.stores.none'));
      return;
    }
    hideEmpty('stores-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var tr = el('tr');
      tr.appendChild(el('td', '', row.storeName));
      tr.appendChild(el('td', 'insight__num', num(row.orders)));
      tr.appendChild(el('td', 'insight__num', num(row.delivered)));
      tr.appendChild(el('td', 'insight__num', num(row.cancelRatePct) + '%'));
      // A kitchen with no accepted order in the window has no median; `—` is not zero.
      tr.appendChild(
        el(
          'td',
          'insight__num',
          row.prepareSeconds ? Math.round(row.prepareSeconds / 60) + ' ' + (LOCALE === 'bn' ? 'মি' : 'min') : '—',
        ),
      );
      tr.appendChild(el('td', 'insight__num', money(row.revenuePoisha)));
      tr.appendChild(
        el('td', 'insight__num', row.rating ? num(row.rating.toFixed ? row.rating.toFixed(1) : row.rating) : text('insight.stores.noRating')),
      );
      // A cancelled order is a fact about the kitchen, but a row with no deliveries at all is a
      // row that cannot be ranked — drawn muted so the table is read in the right order.
      if (!row.delivered) tr.setAttribute('data-muted', 'true');
      body.appendChild(tr);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Cohorts                                                                  */
  /* ------------------------------------------------------------------------ */

  function loadRetention() {
    return api('/admin/analytics/retention?weeks=8')
      .then(function (response) {
        renderRetention(response.cohorts || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderRetention(rows) {
    var body = document.getElementById('retention-body');
    if (!body) return;
    body.textContent = '';

    if (!rows.length) {
      showEmpty('retention-empty', text('insight.retention.none'));
      return;
    }
    hideEmpty('retention-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var tr = el('tr');
      tr.appendChild(el('td', '', row.cohortWeek));
      tr.appendChild(el('td', 'insight__num', num(row.cohortSize)));

      var cell = el('td');
      // The bar's width is the retention itself, so a decaying cohort is a shape and not a
      // column of percentages somebody has to plot in their head.
      var pct = Math.max(0, Math.min(100, Number(row.retentionPct) || 0));
      var bar = el('span', 'cohort__bar');
      bar.style.width = Math.round(pct * 0.9) + 'px';
      cell.appendChild(bar);
      cell.appendChild(
        el(
          'span',
          'cohort__pct',
          (row.weekOffset === 0 ? '' : '+' + num(row.weekOffset) + (LOCALE === 'bn' ? ' সপ্তাহ · ' : 'w · ')) +
            num(row.retentionPct) +
            '%',
        ),
      );
      tr.appendChild(cell);
      body.appendChild(tr);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Settlements                                                              */
  /* ------------------------------------------------------------------------ */

  function loadSettlements() {
    return api('/admin/settlements')
      .then(function (response) {
        renderSettlements(response.runs || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  /** `2026-11-01T18:00:00Z` → `১ নভে` style, in the reader's own zone. */
  function shortDate(iso) {
    if (!iso) return '—';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '—';
    var day = date.getDate();
    var month = date.getMonth() + 1;
    return num(day) + '/' + num(month);
  }

  function renderSettlements(runs) {
    var body = document.getElementById('settlements-body');
    if (!body) return;
    body.textContent = '';

    if (!runs.length) {
      showEmpty('settlements-empty', text('insight.settle.none'));
      return;
    }
    hideEmpty('settlements-empty');

    for (var i = 0; i < runs.length; i += 1) {
      var run = runs[i];
      var tr = el('tr');
      tr.appendChild(el('td', '', shortDate(run.periodStart) + ' → ' + shortDate(run.periodEnd)));
      tr.appendChild(el('td', '', run.source));
      tr.appendChild(el('td', 'insight__num', num(run.lines)));
      tr.appendChild(el('td', 'insight__num', money(run.grossPoisha)));
      tr.appendChild(el('td', 'insight__num', money(run.netPoisha)));
      body.appendChild(tr);
    }
  }

  function settleNow() {
    if (!windowRange.from) {
      say(text('insight.window.bad'), true);
      return;
    }
    if (!window.confirm(text('insight.settle.confirm'))) return;

    var button = document.getElementById('settle-button');
    if (button) button.disabled = true;

    api('/admin/settlements', {
      method: 'POST',
      body: { from: windowRange.from, to: windowRange.to },
    })
      .then(function (response) {
        // `created: false` is the correct answer for a clicked-twice window, and it is said
        // in a neutral voice — a red banner here would train an operator to ignore red.
        say(response.created ? text('insight.settle.created') : text('insight.settle.exists'), false);
        return loadSettlements();
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      })
      .then(function () {
        if (button) button.disabled = false;
      });
  }

  /* ------------------------------------------------------------------------ */
  /* Tabs                                                                     */
  /* ------------------------------------------------------------------------ */

  var TABS = ['revenue', 'stores', 'retention', 'outbox', 'settlements'];

  function showView(view) {
    if (TABS.indexOf(view) === -1) return;
    for (var index = 0; index < TABS.length; index += 1) {
      var section = document.getElementById('view-' + TABS[index]);
      if (section) section.hidden = TABS[index] !== view;
    }
    var tabs = document.querySelectorAll('.ops__tab');
    for (var i = 0; i < tabs.length; i += 1) {
      var own = tabs[i].getAttribute('data-view') === view;
      if (own) tabs[i].setAttribute('aria-current', 'page');
      else tabs[i].removeAttribute('aria-current');
    }
    // The window control is about money and cohorts; the queue is read "now".
    var form = document.getElementById('window-form');
    if (form) form.hidden = view === 'outbox';

    if (window.UndalOpsCommon) window.UndalOpsCommon.dispatch(view);
  }

  function wireTabs() {
    var buttons = document.querySelectorAll('.ops__tab');
    for (var index = 0; index < buttons.length; index += 1) {
      buttons[index].addEventListener('click', function (event) {
        showView(event.currentTarget.getAttribute('data-view'));
      });
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Boot                                                                     */
  /* ------------------------------------------------------------------------ */

  api('/admin/rbac')
    .then(function (me) {
      var capabilities = me.capabilities || [];
      var state = document.getElementById('state');
      if (!capabilities.length) {
        if (state) {
          state.textContent = text('admin.notAdmin');
          state.hidden = false;
        }
        return;
      }
      document.getElementById('main').hidden = false;
      if (state) state.hidden = true;
      var who = document.getElementById('who');
      if (who) {
        who.textContent = (me.role || '') + ' · ' + (me.uid || '');
        who.hidden = false;
      }

      seedWindow();
      wireTabs();

      var form = document.getElementById('window-form');
      if (form) {
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          if (!setWindow()) return;
          // Re-read the view that is open, and only that one: a report the operator is not
          // looking at is a request nobody asked for.
          var open = document.querySelector('.ops__tab[data-view][aria-current="page"]');
          var view = open ? open.getAttribute('data-view') : 'revenue';
          window.UndalOpsCommon.dispatch(view);
        });
      }

      var settle = document.getElementById('settle-button');
      if (settle) settle.addEventListener('click', settleNow);

      showView('revenue');
    })
    .catch(function (error) {
      var state = document.getElementById('state');
      if (!state) return;
      state.textContent =
        error && error.message === 'session'
          ? text('admin.signIn')
          : (error && error.message) || text('error.network');
      state.hidden = false;
    });

  // Registered through the shared registry so `insight-health.js` can add the queue view to the
  // same dispatcher without either file overwriting the other.
  common.register(['revenue', 'stores', 'retention', 'settlements'], function (view) {
    if (view === 'revenue') return loadRevenue();
    if (view === 'stores') return loadStores();
    if (view === 'retention') return loadRetention();
    return loadSettlements();
  });
})();
