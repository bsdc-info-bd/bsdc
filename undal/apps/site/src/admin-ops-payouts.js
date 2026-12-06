/**
 * Payouts — R39's money-out queue.
 *
 * A third operations script, for the same reason there is a second: `admin-ops-cash.js`
 * is about cash coming *in* and this is money going *out*, and the two have different
 * evidence (a TxID the rider sent, a TxID the platform sent).
 *
 * Two things are deliberately the server's, not this file's:
 *
 *   * **the buttons.** Every row arrives with the actions *this* reader may take, computed
 *     from the same rule the constraint enforces. A screen that re-derived them would offer
 *     the approver a "pay" button and then explain the refusal after they had typed a
 *     transaction id.
 *   * **the amount.** A payout is raised from ledger rows; there is no field here to type a
 *     sum into, because a form with an amount field is a form that pays a typo.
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
  /* The queue                                                                */
  /* ------------------------------------------------------------------------ */

  function loadPayouts() {
    return api('/admin/payouts')
      .then(function (response) {
        renderPayouts(response.payouts || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderPayouts(rows) {
    var list = document.getElementById('payout-list');
    if (!list) return;
    list.textContent = '';

    if (!rows.length) {
      // Not "nothing is wrong": nothing is *owed*. The distinction matters on a quiet day.
      showEmpty('payout-empty', text('admin.payouts.empty'));
      return;
    }
    hideEmpty('payout-empty');

    for (var i = 0; i < rows.length; i += 1) {
      list.appendChild(payoutRow(rows[i]));
    }
  }

  function payoutRow(row) {
    var node = el('li', 'queue__row');

    var headline = el('span', 'queue__why');
    headline.textContent =
      text('admin.payouts.payee', {
        kind: text(row.payeeKind === 'vendor' ? 'admin.payouts.vendor' : 'admin.payouts.rider'),
        uid: row.payeeUid,
      }) +
      ' \u00B7 ' +
      money(row.amountPoisha);
    node.appendChild(headline);

    node.appendChild(el('span', 'pill', text('admin.payouts.status.' + row.status)));

    node.appendChild(
      el(
        'span',
        'queue__where',
        text('admin.payouts.account', {
          method: row.method,
          ref: row.accountRef || '\u2014',
        }),
      ),
    );

    // Two names, because four eyes is the rule a reader of this screen most needs to see.
    node.appendChild(
      el('span', 'queue__where', text('admin.payouts.raised', { uid: row.requestedBy })),
    );
    if (row.approvedBy) {
      node.appendChild(el('span', 'queue__where', text('admin.payouts.approved', { uid: row.approvedBy })));
    }
    if (row.transactionId) {
      node.appendChild(el('span', 'queue__wait', text('admin.payouts.txid', { id: row.transactionId })));
    }
    if (row.reason) {
      node.appendChild(el('span', 'queue__where', row.reason));
    }

    // The server said what this reader may do. Draw exactly that, and nothing inferred.
    var actions = el('div', 'queue__actions');
    for (var i = 0; i < row.actions.length; i += 1) {
      actions.appendChild(actionButton(row, row.actions[i]));
    }
    if (row.actions.length) node.appendChild(actions);

    return node;
  }

  function actionButton(row, action) {
    var button = el('button', 'button button--quiet', text('admin.payouts.action.' + action));
    button.type = 'button';
    button.addEventListener('click', function () {
      var payload = { action: action };

      if (action === 'pay') {
        var txid = window.prompt(text('admin.payouts.txid.hint'), '');
        if (txid === null) return;
        // The server wants a string a person can read back on a bank statement; refusing
        // here saves a round trip and says the same sentence.
        if (txid.trim().length < 4) {
          say(text('admin.payouts.txid.short'), true);
          return;
        }
        payload.transactionId = txid.trim();
      }

      if (action === 'reject') {
        var reason = window.prompt(text('admin.payouts.reason.hint'), '');
        if (reason === null) return;
        if (reason.trim().length < 5) {
          say(text('admin.payouts.reason.short'), true);
          return;
        }
        payload.reason = reason.trim();
      }

      button.disabled = true;
      api('/admin/payouts/' + row.id + '/move', { method: 'POST', body: payload })
        .then(function () {
          say(text('admin.payouts.action.' + action) + ' \u2014 ' + money(row.amountPoisha), false);
          return loadPayouts();
        })
        .catch(function (error) {
          say(error.message || text('error.network'), true);
          button.disabled = false;
        });
    });
    return button;
  }

  /* ------------------------------------------------------------------------ */
  /* What a payee is owed                                                     */
  /* ------------------------------------------------------------------------ */

  function loadBalance() {
    var kind = document.getElementById('payout-kind');
    var uidInput = document.getElementById('payout-uid');
    var uid = uidInput ? uidInput.value.trim() : '';
    if (!uid) {
      say(text('admin.payouts.uid.needed'), true);
      return Promise.resolve();
    }

    return api(
      '/admin/payouts/balance?payeeKind=' +
        encodeURIComponent(kind ? kind.value : 'rider') +
        '&payeeUid=' +
        encodeURIComponent(uid),
    )
      .then(function (balance) {
        renderBalance(balance, uid);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderBalance(balance, uid) {
    var box = document.getElementById('payout-balance');
    if (!box) return;
    box.textContent = '';
    hideEmpty('payout-nothing');

    if (!balance.outstandingPoisha) {
      // An empty ledger is a fact about the ledger, not a failure to read it.
      showEmpty('payout-nothing', text('admin.payouts.nothing', { uid: uid }));
      return;
    }

    var row = el('li', 'queue__row');
    row.appendChild(
      el('span', 'queue__why', text('admin.payouts.owed', { uid: uid, amount: money(balance.outstandingPoisha) })),
    );
    row.appendChild(
      el('span', 'queue__where', text('admin.payouts.rows', { count: num(balance.ledgerIds.length) })),
    );

    // The ledger rows travel into the raise form as a hidden value: the operator picked a
    // payee, and the rows are what the platform says the payee is owed. Asking them to paste
    // uuid[] into a text field is how a payout settles the wrong delivery.
    var raise = el('button', 'button button--quiet', text('admin.payouts.raise'));
    raise.type = 'button';
    raise.addEventListener('click', function () {
      raise.disabled = true;
      var method = document.getElementById('payout-method');
      var account = document.getElementById('payout-account');
      api('/admin/payouts', {
        method: 'POST',
        body: {
          payeeKind: document.getElementById('payout-kind').value,
          payeeUid: uid,
          ledgerIds: balance.ledgerIds,
          method: method ? method.value : 'bkash',
          accountRef: account ? account.value.trim() : '',
        },
      })
        .then(function () {
          say(text('admin.payouts.raised.done'), false);
          box.textContent = '';
          return loadPayouts();
        })
        .catch(function (error) {
          say(error.message || text('error.network'), true);
          raise.disabled = false;
        });
    });

    var actions = el('div', 'queue__actions');
    actions.appendChild(raise);
    row.appendChild(actions);
    box.appendChild(row);
  }

  common.register(['payouts'], function () {
    return loadPayouts();
  });

  var lookUp = document.getElementById('payout-lookup');
  if (lookUp) {
    lookUp.addEventListener('click', function (event) {
      event.preventDefault();
      loadBalance();
    });
  }
})();
