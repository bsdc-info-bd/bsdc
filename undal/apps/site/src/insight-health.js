/**
 * Insight — the reliability half: the outbox, its dead letters, and the job leases.
 *
 * Separate from `insight-client.js` because it answers a different question on a different
 * cadence. Money is read after a day has ended; the queue is read *now*, because the failure it
 * describes is currently happening. It is also the only view on this page that is not
 * window-scoped — a queue has no "period", it has a backlog.
 *
 * The one idea worth reading:
 *
 *   **A dead letter is the only state the outbox cannot recover from**, so it is the only number
 *   here drawn in the danger tone. Pending is not a fault (something is about to be sent); inflight
 *   is not a fault (something is being sent); dead is a message the platform has given up on, and
 *   the row beneath it says why — FCM's own words, truncated at write time.
 *
 * The lease table is the answer to "why did the sweep stop". A lease that is held with an expiry
 * in the past is an instance that died mid-run; a lease nobody ever took is a cron that is not
 * firing. Both look like "no recent activity" on a dashboard that only shows the last run, and
 * they need different phone calls.
 */
(function () {
  'use strict';

  var common = window.UndalOpsCommon;
  var num = common.num;
  var text = common.text;
  var api = common.api;
  var say = common.say;
  var el = common.el;
  var showEmpty = common.showEmpty;
  var hideEmpty = common.hideEmpty;

  var LOCALE = (common.config && common.config.locale) || 'bn';

  /** The five-minute rule the Worker's health verdict uses, restated for the page. */
  var OLDEST_PAGE_SECONDS = 300;
  var BACKLOG_PAGE = 500;

  /* ------------------------------------------------------------------------ */
  /* The queue                                                                */
  /* ------------------------------------------------------------------------ */

  function loadOutbox() {
    return Promise.all([api('/admin/outbox'), api('/admin/jobs')])
      .then(function (responses) {
        renderHealth((responses[0] && responses[0].health) || {});
        renderLetters((responses[0] && responses[0].deadLetters) || []);
        renderLeases((responses[1] && responses[1].leases) || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function kpi(label, value, tone) {
    var card = el('li', 'kpi');
    card.appendChild(el('p', 'kpi__label', label));
    card.appendChild(el('p', 'kpi__value', value));
    if (tone) card.setAttribute('data-tone', tone);
    return card;
  }

  function renderHealth(health) {
    var list = document.getElementById('outbox-kpis');
    if (!list) return;
    list.textContent = '';
    list.removeAttribute('aria-busy');

    list.appendChild(kpi(text('insight.outbox.pending'), num(health.pending || 0), health.pending > BACKLOG_PAGE ? 'bad' : ''));
    list.appendChild(kpi(text('insight.outbox.inflight'), num(health.inflight || 0)));
    list.appendChild(kpi(text('insight.outbox.dead'), num(health.dead || 0), health.dead ? 'bad' : ''));
    list.appendChild(kpi(text('insight.outbox.sentHour'), num(health.sentLastHour || 0)));

    var oldest = health.oldestPendingSeconds || 0;
    var verdict = document.getElementById('outbox-verdict');
    if (!verdict) return;

    // The same three rules the Worker's own health verdict applies, so the page and the alert
    // cannot disagree about whether the platform is well.
    var paging = (health.dead || 0) > 0 || oldest > OLDEST_PAGE_SECONDS || (health.pending || 0) > BACKLOG_PAGE;
    verdict.textContent = paging ? text('insight.outbox.page') : text('insight.outbox.calm');
    verdict.hidden = false;
    if (paging) verdict.setAttribute('data-kind', 'error');
    else verdict.removeAttribute('data-kind');
  }

  function renderLetters(letters) {
    var list = document.getElementById('outbox-letters');
    if (!list) return;
    list.textContent = '';

    if (!letters.length) {
      showEmpty('outbox-empty', text('insight.outbox.empty'));
      return;
    }
    hideEmpty('outbox-empty');

    for (var i = 0; i < letters.length; i += 1) {
      var row = letters[i];
      var item = el('li', 'queue__row');

      item.appendChild(el('span', 'queue__why', row.kind + ' · ' + row.channel));
      item.appendChild(
        el('span', 'pill', text('insight.outbox.attempts', { count: num(row.attempts) })),
      );
      item.appendChild(el('span', 'queue__where', row.dedupeKey));
      // FCM's words, never the message body: `last_error` is truncated at 300 characters at
      // write time, so nothing here can leak a customer's address.
      item.appendChild(el('span', 'queue__wait', text('insight.outbox.error', { error: row.lastError || '—' })));
      item.appendChild(el('span', 'queue__when', row.createdAt));
      list.appendChild(item);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* The leases                                                               */
  /* ------------------------------------------------------------------------ */

  function renderLeases(leases) {
    var list = document.getElementById('jobs-list');
    if (!list) return;
    list.textContent = '';

    if (!leases.length) {
      showEmpty('jobs-empty', text('insight.jobs.never'));
      return;
    }
    hideEmpty('jobs-empty');

    var now = Date.now();
    for (var i = 0; i < leases.length; i += 1) {
      var lease = leases[i];
      var item = el('li', 'queue__row');

      item.appendChild(el('span', 'queue__why', lease.name));
      item.appendChild(
        el('span', 'pill', lease.held ? text('insight.jobs.held') : text('insight.jobs.free')),
      );
      if (lease.holder) item.appendChild(el('span', 'queue__where', lease.holder));
      item.appendChild(
        el('span', 'queue__where', text('insight.jobs.runs', { count: num(lease.runs) })),
      );
      item.appendChild(
        el(
          'span',
          'queue__when',
          lease.lastRunAt ? text('insight.jobs.last', { time: lease.lastRunAt }) : text('insight.jobs.never'),
        ),
      );
      // A lease still held after its own expiry is the one shape that means "an instance died",
      // so it is flagged rather than merely listed. The clock is the browser's; the fact is the SQL.
      var expired = lease.held && lease.expiresAt && new Date(lease.expiresAt).getTime() < now;
      if (expired) {
        item.appendChild(el('span', 'queue__wait', LOCALE === 'bn' ? 'মেয়াদোত্তীর্ণ' : 'expired'));
      }
      if (lease.lastResult) item.appendChild(el('span', 'queue__where', lease.lastResult));

      list.appendChild(item);
    }
  }

  common.register(['outbox'], function () {
    return loadOutbox();
  });
})();
