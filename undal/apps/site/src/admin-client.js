/**
 * Operations panel controller — served as `/admin.js`.
 *
 * One page, three views, one slide-over. The rules this file follows:
 *
 *   1. **The server decides who may act.** `GET /admin/rbac` is called before
 *      anything is drawn; a control whose capability is absent is never rendered.
 *      Hiding a button is not authorization (the Worker re-checks and the database
 *      re-checks again), but drawing a button that will 403 is a lie told to the
 *      person on the other end of the phone.
 *   2. **A zero is drawn as a zero.** Every KPI card is written from the response
 *      object, including the ones that are `0`. There is no `if (value)` anywhere
 *      near a number, because that is how "0 orders" becomes a blank card that
 *      looks like a failed request.
 *   3. **A failed write is not a silent one.** Every intervention reports either
 *      the server's message or a success line with the time; nothing closes on an
 *      optimistic assumption.
 *   4. **The slide-over is a `<dialog>`.** Backdrop, focus trap and Escape come from
 *      the platform rather than from hand-rolled key handling.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';
  var CAPS = config.capabilities || {};

  var capabilities = [];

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

  /** Bengali digits in Bengali, Latin elsewhere. Prices stay tabular either way. */
  function num(value) {
    var text = String(value === null || value === undefined ? 0 : value);
    if (LOCALE !== 'bn') return text;
    return text.replace(/[0-9]/g, function (digit) {
      return BENGALI.charAt(Number(digit));
    });
  }

  function taka(poisha) {
    if (poisha === null || poisha === undefined) return '—';
    var amount = poisha / 100;
    var text = amount % 1 === 0 ? String(amount) : amount.toFixed(2);
    if (LOCALE !== 'bn') return 'Tk ' + num(text);
    return '৳' + num(text);
  }

  /** `2 min ago` style distances, in the reading direction of the locale. */
  function duration(ms) {
    var minutes = Math.max(0, Math.floor(ms / 60000));
    if (minutes < 60) return num(minutes) + (LOCALE === 'bn' ? ' মিনিট' : ' min');
    var hours = Math.floor(minutes / 60);
    var rest = minutes % 60;
    if (LOCALE === 'bn') return num(hours) + ' ঘ ' + num(rest) + ' মি';
    return hours + 'h ' + rest + 'm';
  }

  /** `HH:MM` in the operator's own zone, because they read it on a wall clock. */
  function clockTime(iso) {
    if (!iso) return '—';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '—';
    var hh = date.getHours();
    var mm = date.getMinutes();
    var text = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    return num(text);
  }

  function text(key, params) {
    var template = STRINGS[key];
    if (template === undefined) return key;
    return String(template).replace(/\{(\w+)\}/g, function (_match, name) {
      var value = params && params[name];
      return value === undefined ? '{' + name + '}' : String(value);
    });
  }

  function can(capability) {
    return capabilities.indexOf(capability) !== -1;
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
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }).then(function (response) {
      return response.json().then(
        function (body) {
          if (response.status === 401) {
            sessionStorage.removeItem('undal.token');
            window.location.href = '/signin/';
            throw new Error('session');
          }
          if (!response.ok) {
            var failure = new Error(
              (body.error && body.error.message) || STRINGS['error.network'] || 'Failed',
            );
            failure.status = response.status;
            throw failure;
          }
          return body;
        },
        function () {
          throw new Error(STRINGS['error.network'] || 'Failed');
        },
      );
    });
  }

  var stateEl = document.getElementById('state');
  var mainEl = document.getElementById('main');
  var statusEl = document.getElementById('status');
  var whoEl = document.getElementById('who');
  var slideEl = document.getElementById('slide');
  var slideBody = document.getElementById('slide-body');

  var statusTimer = null;
  function say(message, isError) {
    statusEl.textContent = message;
    statusEl.hidden = false;
    statusEl.setAttribute('data-kind', isError ? 'error' : 'ok');
    if (statusTimer) window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(function () {
      statusEl.hidden = true;
    }, isError ? 9000 : 4000);
  }

  /** Build an element. Text always goes through `textContent`, never `innerHTML`. */
  function el(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined && content !== null) node.textContent = String(content);
    return node;
  }

  /* --------------------------------- boot --------------------------------- */

  api('/admin/rbac')
    .then(function (me) {
      capabilities = me.capabilities || [];
      stateEl.hidden = true;
      if (capabilities.length === 0) {
        // Signed in, but not an operator. Say so instead of drawing an empty panel.
        stateEl.textContent = STRINGS['admin.notAdmin'] || 'Not an operations account.';
        stateEl.hidden = false;
        return;
      }
      mainEl.hidden = false;
      whoEl.textContent = (me.role || '') + ' · ' + (me.uid || '');
      whoEl.hidden = false;
      wireTabs();
      showView('overview');
      return refreshOverview();
    })
    .catch(function (error) {
      stateEl.textContent =
        error && error.message === 'session'
          ? STRINGS['admin.signIn'] || 'Sign in first.'
          : (error && error.message) || STRINGS['error.network'] || 'Failed';
      stateEl.hidden = false;
    });

  /* --------------------------------- tabs --------------------------------- */

  // The four R20 views are lazily loaded by `admin-ops-client.js`, which is a
  // second script: the panel's own file stays under its line budget, and a panel
  // that never opens the pricing tab never fetches the pricing table.
  var TABS = [
    'overview', 'tower', 'pricing', 'moderation', 'disputes', 'cash', 'payouts', 'statements', 'audit',
  ];
  var loaded = {};

  function wireTabs() {
    var buttons = document.querySelectorAll('.ops__tab');
    for (var index = 0; index < buttons.length; index += 1) {
      buttons[index].addEventListener('click', function (event) {
        showView(event.currentTarget.getAttribute('data-view'));
      });
    }
  }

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

    if (view === 'overview') refreshOverview();
    if (view === 'tower' && !loaded.tower) refreshTower();
    if (view === 'audit' && !loaded.audit) refreshAudit();
    // The R20 views are owned by the companion script; if it failed to load, the
    // tab still switches and the section says nothing rather than breaking the page.
    if (window.UndalAdminOps && ['pricing', 'moderation', 'disputes', 'cash', 'payouts'].indexOf(view) !== -1) {
      window.UndalAdminOps.load(view);
    }
    // A9's statements are their own script: rendering a document is a write with a retry, and
    // the money-out queue that shares this tab strip has no business owning Cloudinary.
    if (view === 'statements' && window.UndalStatements) {
      window.UndalStatements.load();
    }
  }

  /* -------------------------------- overview ------------------------------- */

  function refreshOverview() {
    return api('/admin/overview')
      .then(renderOverview)
      .catch(function (error) {
        say(error.message || STRINGS['error.network'], true);
      });
  }

  function renderOverview(data) {
    var kpis = data.kpis;
    document.getElementById('overview-window').textContent = text('admin.overview.window', {
      time: clockTime(data.windowStart),
      zone: data.timeZone,
    });

    var list = document.getElementById('kpis');
    list.textContent = '';

    // Order matters: the operator's eye lands on the first three.
    var cards = [
      { label: text('admin.kpi.orders'), value: num(kpis.ordersToday) },
      { label: text('admin.kpi.gmv'), value: taka(kpis.gmvTodayPoisha) },
      {
        label: text('admin.kpi.delivered'),
        value: num(kpis.deliveredToday),
        note: text('admin.kpi.onTimeOf', {
          onTime: num(kpis.onTimeToday),
          delivered: num(kpis.deliveredToday),
        }),
      },
      {
        label: text('admin.kpi.exceptions'),
        value: num(kpis.exceptions),
        alert: kpis.exceptions > 0,
      },
      { label: text('admin.kpi.riders'), value: num(kpis.ridersOnShift) },
      { label: text('admin.kpi.pendingStores'), value: num(kpis.pendingStores) },
      { label: text('admin.kpi.pendingKyc'), value: num(kpis.pendingKyc) },
      { label: text('admin.kpi.disputes'), value: num(kpis.openDisputes) },
    ];

    for (var index = 0; index < cards.length; index += 1) {
      var card = cards[index];
      var item = el('li', 'kpi');
      if (card.alert) item.setAttribute('data-alert', 'true');
      item.appendChild(el('span', 'kpi__label', card.label));
      item.appendChild(el('span', 'kpi__value', card.value));
      if (card.note) item.appendChild(el('span', 'kpi__note', card.note));
      list.appendChild(item);
    }

    // The line that makes a quiet day legible as a measurement rather than a bug.
    var zeroNote = document.getElementById('zero-note');
    zeroNote.hidden = !(kpis.ordersToday === 0 && kpis.exceptions === 0);
    list.setAttribute('aria-busy', 'false');

    var queue = document.getElementById('queue');
    queue.textContent = '';
    var rows = data.exceptionQueue || [];
    document.getElementById('queue-empty').hidden = rows.length > 0;

    for (var q = 0; q < rows.length; q += 1) {
      var row = rows[q];
      var button = el('button', 'queue__row');
      button.type = 'button';
      button.setAttribute('data-order', row.order_id);
      button.appendChild(
        el('span', 'queue__why', text('admin.queue.reason.' + row.reason) || row.reason),
      );
      button.appendChild(
        el('span', 'queue__wait', text('admin.queue.waiting', { minutes: num(row.minutes_waiting) })),
      );
      button.appendChild(
        el(
          'span',
          'queue__where',
          (row.order_number || '') + ' · ' + (row.store_name || '') + ' · ' + taka(row.total_poisha),
        ),
      );
      button.addEventListener('click', openOrder(row.order_id));
      var holder = el('li');
      holder.appendChild(button);
      queue.appendChild(holder);
    }
  }

  /* --------------------------------- tower -------------------------------- */

  function refreshTower() {
    var button = document.getElementById('tower-refresh');
    button.disabled = true;
    return api('/admin/tower')
      .then(function (data) {
        loaded.tower = true;
        renderTower(data);
      })
      .catch(function (error) {
        say(error.message || STRINGS['error.network'], true);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function renderTower(data) {
    document.getElementById('tower-refreshed').textContent = text('admin.tower.refreshed', {
      time: clockTime(data.generatedAt),
    });

    var list = document.getElementById('tower');
    list.textContent = '';
    var orders = data.orders || [];
    document.getElementById('tower-empty').hidden = orders.length > 0;

    for (var index = 0; index < orders.length; index += 1) {
      var order = orders[index];
      var button = el('button', 'tower__row');
      button.type = 'button';
      button.setAttribute('data-order', order.id);
      if (order.overdueAccept) button.setAttribute('data-overdue', 'true');

      button.appendChild(el('span', 'tower__ref', order.orderNumber + ' · ' + taka(order.totalPoisha)));
      button.appendChild(
        el('span', 'tower__still', text('admin.tower.still', { minutes: num(order.minutesStill) })),
      );
      button.appendChild(
        el(
          'span',
          'tower__store',
          (order.storeName || '') + ' · ' + order.address,
        ),
      );

      var meta = el('span', 'tower__meta');
      var status = el('span', 'pill', order.status.replace(/_/g, ' '));
      meta.appendChild(status);
      if (order.overdueAccept) {
        meta.appendChild(document.createTextNode(' · ' + text('admin.tower.overdueAccept')));
      } else if (order.secondsToAccept !== null && order.secondsToAccept !== undefined) {
        meta.appendChild(
          document.createTextNode(
            ' · ' + text('admin.tower.seconds', { seconds: num(order.secondsToAccept) }),
          ),
        );
      }
      meta.appendChild(
        document.createTextNode(
          ' · ' +
            (order.riderUid
              ? text('admin.tower.rider') + ' ' + order.riderUid
              : text('admin.tower.noRider')),
        ),
      );
      button.appendChild(meta);

      button.addEventListener('click', openOrder(order.id));
      var holder = el('li');
      holder.appendChild(button);
      list.appendChild(holder);
    }
  }

  document.getElementById('tower-refresh').addEventListener('click', function () {
    refreshTower();
  });

  /* --------------------------------- audit -------------------------------- */

  var auditCursor = null;

  function refreshAudit(reset) {
    var query = document.getElementById('audit-q').value.trim();
    var path = '/admin/audit?limit=50';
    if (query) path += '&q=' + encodeURIComponent(query);
    if (!reset && auditCursor) path += '&before=' + encodeURIComponent(auditCursor);

    return api(path)
      .then(function (page) {
        loaded.audit = true;
        var list = document.getElementById('audit-list');
        if (reset) list.textContent = '';

        var entries = page.entries || [];
        for (var index = 0; index < entries.length; index += 1) {
          list.appendChild(logRow(entries[index]));
        }

        document.getElementById('audit-empty').hidden = list.children.length > 0;
        auditCursor = page.nextBefore;
        document.getElementById('audit-more').hidden = !page.hasMore;
      })
      .catch(function (error) {
        say(error.message || STRINGS['error.network'], true);
      });
  }

  function logRow(entry) {
    var item = el('li', 'log__row');
    item.appendChild(el('span', 'log__action', entry.action));
    item.appendChild(
      el(
        'span',
        'log__meta',
        clockTime(entry.createdAt) +
          ' · ' +
          text('admin.audit.actor', { uid: entry.actorUid || '—' }) +
          ' · ' +
          text('admin.audit.entity', { entity: entry.entity, id: entry.entityId || '—' }),
      ),
    );
    if (entry.after) {
      var after = el('pre', 'log__json', JSON.stringify(entry.after));
      item.appendChild(after);
    }
    return item;
  }

  document.getElementById('audit-search').addEventListener('submit', function (event) {
    event.preventDefault();
    auditCursor = null;
    refreshAudit(true);
  });

  document.getElementById('audit-more').addEventListener('click', function () {
    refreshAudit(false);
  });

  /* ------------------------------ slide-over ------------------------------ */

  function openOrder(orderId) {
    return function () {
      api('/admin/orders/' + orderId)
        .then(renderOrder)
        .catch(function (error) {
          say(error.message || STRINGS['error.network'], true);
        });
    };
  }

  function renderOrder(order) {
    slideBody.textContent = '';

    var close = el('button', 'slide__close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', function () {
      slideEl.close();
    });
    slideBody.appendChild(close);

    var title = el('h2', null, text('admin.order.title', { number: order.orderNumber }));
    title.id = 'slide-title';
    slideBody.appendChild(title);

    var summary = el('div', 'log__row');
    summary.appendChild(el('span', 'log__action', order.status.replace(/_/g, ' ')));
    summary.appendChild(el('span', 'log__meta', taka(order.totalPoisha) + ' · ' + order.paymentMethod));
    summary.appendChild(el('span', 'log__meta', (order.storeName || '') + ' · ' + order.address));
    slideBody.appendChild(summary);

    /* history */
    var historyTitle = el('h3', null, text('admin.order.history'));
    slideBody.appendChild(historyTitle);
    if (!order.history.length) {
      slideBody.appendChild(el('p', 'ops__sub', text('admin.order.noHistory')));
    } else {
      var historyList = el('ul', 'slide__history');
      for (var index = 0; index < order.history.length; index += 1) {
        var step = order.history[index];
        var row = el('li', 'slide__step');
        row.appendChild(el('strong', null, step.fromStatus + ' → ' + step.toStatus));
        row.appendChild(
          el(
            'span',
            null,
            (step.actorUid || text('admin.order.systemActor')) +
              (step.reason ? ' · ' + step.reason : ''),
          ),
        );
        row.appendChild(el('time', null, clockTime(step.createdAt)));
        historyList.appendChild(row);
      }
      slideBody.appendChild(historyList);
    }

    /* operator actions */
    var actsTitle = el('h3', null, text('admin.order.interventions'));
    slideBody.appendChild(actsTitle);
    if (!order.interventions.length) {
      slideBody.appendChild(el('p', 'ops__sub', text('admin.order.noInterventions')));
    } else {
      var actList = el('ul', 'slide__history');
      for (var a = 0; a < order.interventions.length; a += 1) {
        var act = order.interventions[a];
        var actRow = el('li', 'slide__step');
        actRow.appendChild(el('strong', null, act.action));
        actRow.appendChild(el('span', null, act.actorUid || text('admin.order.systemActor')));
        actRow.appendChild(el('time', null, clockTime(act.createdAt)));
        actList.appendChild(actRow);
      }
      slideBody.appendChild(actList);
    }

    /* disputes */
    var disTitle = el('h3', null, text('admin.order.disputes'));
    slideBody.appendChild(disTitle);
    if (!order.disputes.length) {
      slideBody.appendChild(el('p', 'ops__sub', text('admin.order.noDisputes')));
    } else {
      var disList = el('ul', 'slide__history');
      for (var d = 0; d < order.disputes.length; d += 1) {
        var dispute = order.disputes[d];
        var disRow = el('li', 'slide__step');
        disRow.appendChild(el('strong', null, dispute.status));
        disRow.appendChild(el('span', null, dispute.resolution || '—'));
        disRow.appendChild(el('time', null, clockTime(dispute.createdAt)));
        disList.appendChild(disRow);
      }
      slideBody.appendChild(disList);
    }

    /* actions */
    if (can(CAPS.intervene) || can(CAPS.refund)) {
      slideBody.appendChild(actions(order));
    }

    if (typeof slideEl.showModal === 'function') slideEl.showModal();
    else slideEl.setAttribute('open', 'open');
  }

  function actions(order) {
    var wrap = el('div', 'act');

    var live = ['placed', 'confirmed', 'preparing'].indexOf(order.status) !== -1;
    var canRefund = order.refundable && can(CAPS.refund);
    var canCancel = live && can(CAPS.intervene);

    if (canCancel || canRefund) {
      wrap.appendChild(el('h3', null, text('admin.action.reason')));
      wrap.appendChild(el('p', 'field__hint', text('admin.action.reason.hint')));
    } else if (order.status !== 'delivered') {
      wrap.appendChild(el('p', 'ops__sub', text('admin.action.refundNeedsDelivered')));
    }

    var reason = document.createElement('textarea');
    reason.className = 'field__input';
    reason.rows = 3;
    reason.setAttribute('aria-label', text('admin.action.reason'));

    var amountWrap = null;
    var amount = null;
    if (canRefund) {
      amountWrap = el('label', 'field');
      amountWrap.appendChild(el('span', 'field__label', text('admin.action.amount')));
      amount = document.createElement('input');
      amount.type = 'number';
      amount.className = 'field__input';
      amount.min = '1';
      amount.step = '1';
      // Priced in taka in the UI, sent in poisha, because the API speaks poisha and
      // an operator thinks in taka. The conversion happens once, here.
      amount.value = String(Math.round(order.totalPoisha / 100));
      amountWrap.appendChild(amount);
    }

    if (canCancel || canRefund) wrap.appendChild(reason);
    if (amountWrap) wrap.appendChild(amountWrap);

    var row = el('div', 'act__row');

    if (canCancel) {
      var cancelButton = el('button', 'button danger', text('admin.action.cancel'));
      cancelButton.type = 'button';
      cancelButton.addEventListener('click', function () {
        submit(cancelButton, '/admin/orders/' + order.id + '/cancel', {
          reason: reason.value.trim(),
          expect: order.status,
        });
      });
      row.appendChild(cancelButton);
    }

    var advance = ['placed', 'confirmed', 'preparing'].indexOf(order.status) !== -1;
    if (advance && can(CAPS.intervene)) {
      var advanceButton = el('button', 'button', text('admin.action.advance'));
      advanceButton.type = 'button';
      advanceButton.addEventListener('click', function () {
        submit(advanceButton, '/admin/orders/' + order.id + '/advance', {
          reason: reason.value.trim(),
          expect: order.status,
        });
      });
      row.appendChild(advanceButton);
    }

    if (canRefund && amount) {
      var refundButton = el('button', 'button danger', text('admin.action.confirmRefund'));
      refundButton.type = 'button';
      refundButton.addEventListener('click', function () {
        submit(refundButton, '/admin/orders/' + order.id + '/refund', {
          amountPoisha: Math.round(Number(amount.value) * 100),
          reason: reason.value.trim(),
        });
      });
      row.appendChild(refundButton);
    }

    if (row.children.length) wrap.appendChild(row);
    return wrap;
  }

  function submit(button, path, payload) {
    button.disabled = true;
    api(path, { method: 'POST', body: payload })
      .then(function () {
        say(text('admin.action.done'), false);
        slideEl.close();
        // The tower and the overview are both now stale, and an operator who does
        // not see the row move will act again.
        loaded.tower = false;
        refreshOverview();
        if (document.getElementById('view-tower').hidden === false) refreshTower();
      })
      .catch(function (error) {
        say(error.message || STRINGS['error.network'], true);
      })
      .then(function () {
        button.disabled = false;
      });
  }
})();
