/**
 * Cases and cash — A7's dispute list and A6's remittance queue.
 *
 * A second script because the first file reached the line budget, and the seam is
 * the operator's own: pricing and moderation are decisions about *what the platform
 * will allow next*, and these two are about money that has already moved. Both
 * sections register themselves on `window.UndalAdminOps.load`, which the panel's
 * tab switcher calls; neither runs until its tab is opened.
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

  /* ------------------------------------------------------------------------ */
  /* A7 — cases                                                               */
  /* ------------------------------------------------------------------------ */

  function loadDisputes() {
    var filter = document.getElementById('dispute-filter');
    var status = filter ? filter.value : '';
    var path = '/admin/disputes' + (status ? '?status=' + encodeURIComponent(status) : '');
    return api(path)
      .then(function (response) {
        renderDisputes(response.data || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderDisputes(rows) {
    var list = document.getElementById('dispute-list');
    if (!list) return;
    list.textContent = '';

    if (!rows.length) {
      showEmpty('dispute-empty', text('admin.disputes.sub'));
      return;
    }
    hideEmpty('dispute-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var node = el('li', 'queue__row');
      node.appendChild(el('span', 'queue__why', row.orderNumber + ' \u00B7 ' + row.storeName));
      node.appendChild(el('span', 'pill', row.status));
      node.appendChild(el('span', 'queue__where', row.resolution.slice(0, 120)));
      if (row.refundPoisha > 0) {
        node.appendChild(
          el('span', 'queue__wait', text('admin.disputes.refunded', { amount: money(row.refundPoisha) })),
        );
      }

      // Only a case that can still move offers a move. Resolved and closed are
      // terminal, and a button that always refuses is worse than no button.
      if (row.status === 'open' || row.status === 'investigating') {
        var actions = el('div', 'queue__actions');
        var next = row.status === 'open' ? 'investigating' : 'resolved';
        actions.appendChild(moveButton(row, next));
        node.appendChild(actions);
      }

      list.appendChild(node);
    }
  }

  function moveButton(row, next) {
    var button = el('button', 'button button--quiet', text('admin.disputes.move') + ' ' + next);
    button.type = 'button';
    button.addEventListener('click', function () {
      var resolution = '';
      if (next === 'resolved') {
        var answer = window.prompt(text('admin.disputes.note.hint'), '');
        if (answer === null) return;
        resolution = answer;
      }
      button.disabled = true;
      api('/admin/disputes/' + row.id + '/move', {
        method: 'POST',
        body: { status: next, resolution: resolution },
      })
        .then(function () {
          say(text('admin.disputes.move') + ' ' + next, false);
          return loadDisputes();
        })
        .catch(function (error) {
          say(error.message || text('error.network'), true);
          button.disabled = false;
        });
    });
    return button;
  }

  /* ------------------------------------------------------------------------ */
  /* A6 — cash                                                                */
  /* ------------------------------------------------------------------------ */

  function loadCash() {
    return api('/admin/remittances')
      .then(function (response) {
        renderCash(response.data || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderCash(rows) {
    var list = document.getElementById('cash-list');
    if (!list) return;
    list.textContent = '';

    if (!rows.length) {
      showEmpty('cash-empty', text('admin.cash.empty'));
      return;
    }
    hideEmpty('cash-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var node = el('li', 'queue__row');
      node.appendChild(el('span', 'queue__why', row.riderUid));
      node.appendChild(
        el('span', 'queue__wait', text('admin.cash.amount', { amount: money(row.cashPoisha) })),
      );
      node.appendChild(el('span', 'queue__where', text('admin.cash.txid') + ': ' + (row.bkashTxid || '\u2014')));
      if (row.senderName || row.senderNumber) {
        node.appendChild(
          el(
            'span',
            'queue__where',
            text('admin.cash.sender', { name: row.senderName || '\u2014', number: row.senderNumber || '\u2014' }),
          ),
        );
      }

      var actions = el('div', 'queue__actions');
      actions.appendChild(remitButton(row, 'approved'));
      actions.appendChild(remitButton(row, 'rejected'));
      node.appendChild(actions);

      list.appendChild(node);
    }
  }

  function remitButton(row, decision) {
    var label = decision === 'approved' ? text('admin.cash.verify') : text('admin.cash.reject');
    var button = el('button', 'button button--quiet', label);
    button.type = 'button';
    button.addEventListener('click', function () {
      var reason = '';
      if (decision === 'rejected') {
        var answer = window.prompt(text('admin.moderation.reason.hint'), '');
        if (answer === null) return;
        reason = answer;
      }
      button.disabled = true;
      api('/admin/remittances/' + row.id + '/decide', {
        method: 'POST',
        body: { decision: decision, reason: reason },
      })
        .then(function (result) {
          say(
            decision === 'approved'
              ? text('admin.cash.approved')
              : text('admin.cash.reject') + ' \u2014 ' + (result.shiftStatus || ''),
            decision !== 'approved',
          );
          return loadCash();
        })
        .catch(function (error) {
          say(error.message || text('error.network'), true);
          button.disabled = false;
        });
    });
    return button;
  }

  var loaded = {};

  common.register(['disputes', 'cash'], function (view) {
    if (loaded[view]) return Promise.resolve();
    loaded[view] = true;
    return view === 'disputes' ? loadDisputes() : loadCash();
  });

  var filter = document.getElementById('dispute-filter');
  if (filter) {
    // A filter change is an explicit re-read, not a first load, so it deliberately
    // bypasses the once-per-visit guard.
    filter.addEventListener('change', function () {
      loaded['disputes'] = true;
      loadDisputes();
    });
  }
})();
