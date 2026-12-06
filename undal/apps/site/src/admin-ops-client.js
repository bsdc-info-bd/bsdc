/**
 * The operator's second half — pricing, moderation, cases and cash.
 *
 * Loaded by `/admin.js` as a second script, and it owns four views. Three rules
 * shape all of them:
 *
 *   1. **A preview never saves.** A5's critical state is "change preview shows
 *      effect on a sample order", so typing a value runs a preview that writes
 *      nothing, and the Save button is a separate, deliberate tap. An operator who
 *      opens a preview and walks away has changed no fare.
 *   2. **Money is shown as money.** The API speaks integer poisha and BDT; this
 *      file is where that becomes `৳1,240.50` in Bengali digits. Every amount goes
 *      through `money()`, and nothing here does arithmetic on a float that has
 *      already been rounded.
 *   3. **A bulk decision reports what did not happen.** "40 approved" when three
 *      were refused is a lie an operator plans around, so the bar says both
 *      numbers and the refused rows stay in the list.
 *
 * It talks to the same core Worker as the rest of the panel, uses the same token
 * from `sessionStorage`, and never trusts a capability the page did not ask for.
 */
(function () {
  'use strict';

  var common = window.UndalOpsCommon;
  var num = common.num;
  var text = common.text;
  var money = common.money;
  var takaFromBdt = common.takaFromBdt;
  var agoFrom = common.agoFrom;
  var api = common.api;
  var say = common.say;
  var el = common.el;
  var showEmpty = common.showEmpty;
  var hideEmpty = common.hideEmpty;

  /* ------------------------------------------------------------------------ */
  /* A5 — pricing                                                             */
  /* ------------------------------------------------------------------------ */

  var pricing = { rows: [], draft: null, vehicle: 'motorbike' };

  /** A rule's value as an editable number and its unit, from the row's `kind`. */
  function ruleReading(row) {
    var value = row.value || {};
    if (row.kind === 'bdt') {
      return { raw: Number(value.bdt), unit: 'bdt', shown: takaFromBdt(value.bdt) };
    }
    if (row.kind === 'poisha') {
      return { raw: Number(value.poisha), unit: 'poisha', shown: money(value.poisha) };
    }
    return { raw: Number(value.value), unit: 'value', shown: num(value.value) };
  }

  function renderPricing(rows) {
    var list = document.getElementById('pricing-list');
    if (!list) return;
    list.textContent = '';
    pricing.rows = rows;

    if (!rows.length) {
      showEmpty('pricing-empty', text('admin.pricing.preview.none'));
      return;
    }
    hideEmpty('pricing-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var reading = ruleReading(row);
      var node = el('li', 'pricing__row');
      node.setAttribute('data-source', row.source);

      var left = el('div');
      left.appendChild(el('span', 'pricing__label', row.label));
      left.appendChild(el('span', 'pricing__key', row.key));
      node.appendChild(left);

      node.appendChild(el('span', 'pricing__value', reading.shown));
      node.appendChild(
        el('span', 'pricing__source', text('admin.pricing.source.' + row.source)),
      );

      var actions = el('div', 'pricing__actions');
      var edit = el('button', 'button button--quiet', text('admin.pricing.value'));
      edit.type = 'button';
      // The proposed value is the *current* one, so an operator changing the surge
      // cap from 2.2 starts at 2.2 rather than at an empty box that means zero.
      edit.addEventListener('click', previewFor(row, reading));
      actions.appendChild(edit);
      node.appendChild(actions);

      list.appendChild(node);
    }
  }

  function previewFor(row, reading) {
    return function () {
      var raw = window.prompt(row.label + ' \u2014 ' + text('admin.pricing.money.hint'), String(reading.raw));
      if (raw === null) return;
      var value = Number(raw);
      if (!isFinite(value)) {
        say(text('admin.pricing.money.hint'), true);
        return;
      }

      var proposed = {};
      proposed[reading.unit] = value;
      pricing.draft = { row: row, value: proposed, reading: reading };

      api(
        '/admin/pricing/' + encodeURIComponent(row.key) + '/preview',
        { method: 'POST', body: { value: proposed, vehicle: pricing.vehicle } },
      )
        .then(renderPreview)
        .catch(function (error) {
          say(error.message || text('error.network'), true);
        });
    };
  }

  /**
   * The preview, as four numbers and a verdict.
   *
   * The delta is shown per line rather than as one total because a change can move
   * the customer's fee and the platform's margin in opposite directions, and an
   * operator deciding about money needs both.
   */
  function renderPreview(preview) {
    var host = document.getElementById('preview');
    var grid = document.getElementById('preview-grid');
    var sample = document.getElementById('preview-sample');
    var verdict = document.getElementById('preview-verdict');
    if (!host || !grid || !sample || !verdict) return;

    host.hidden = false;
    grid.textContent = '';
    sample.textContent =
      num(preview.sample.distanceKm) +
      (LOCALE === 'bn' ? ' কিমি' : ' km') +
      ' \u00B7 ' +
      money(preview.sample.subtotalPoisha) +
      ' \u00B7 ' +
      preview.sample.vehicle;

    var lines = [
      {
        label: text('admin.pricing.preview.title'),
        before: preview.current,
        after: preview.proposed,
        delta: preview.delta.deliveryFeePoisha + preview.delta.smallOrderFeePoisha,
      },
    ];

    var delivery = preview.current.baseFarePoisha + preview.current.distanceFarePoisha;
    var proposedDelivery = preview.proposed.baseFarePoisha + preview.proposed.distanceFarePoisha;
    var rows = [
      { key: 'delivery', before: delivery, after: proposedDelivery },
      { key: 'smallOrderFeePoisha', before: preview.current.smallOrderFeePoisha, after: preview.proposed.smallOrderFeePoisha },
      { key: 'commissionPoisha', before: preview.current.commissionPoisha, after: preview.proposed.commissionPoisha },
      { key: 'taxPoisha', before: preview.current.taxPoisha, after: preview.proposed.taxPoisha },
    ];

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var dt = el('dt', '', row.key === 'delivery' ? text('admin.pricing.preview.title') : row.key);
      var dd = el('dd', '', money(row.before) + ' \u2192 ' + money(row.after));
      if (row.after > row.before) dd.setAttribute('data-delta', 'up');
      else if (row.after < row.before) dd.setAttribute('data-delta', 'down');
      grid.appendChild(dt);
      grid.appendChild(dd);
    }

    // The verdict is the sentence an operator repeats to their partner: what this
    // costs the customer, in taka, on an order they can picture.
    var delta = preview.delta.deliveryFeePoisha + preview.delta.smallOrderFeePoisha;
    verdict.textContent =
      delta === 0
        ? text('admin.pricing.preview.none')
        : money(delta) + (LOCALE === 'bn' ? ' পার্থক্য' : ' difference');

    grid.appendChild(el('dt', '', ''));
    var buttons = document.createElement('dd');
    var save = el('button', 'button', text('admin.pricing.preview.save'));
    save.type = 'button';
    save.addEventListener('click', saveDraft);
    buttons.appendChild(save);
    var dismiss = el('button', 'button button--quiet', text('admin.pricing.preview.dismiss'));
    dismiss.type = 'button';
    dismiss.addEventListener('click', function () {
      pricing.draft = null;
      host.hidden = true;
    });
    buttons.appendChild(dismiss);
    grid.appendChild(buttons);
    void lines;
  }

  function saveDraft() {
    if (!pricing.draft) return;
    var draft = pricing.draft;
    api('/admin/pricing/' + encodeURIComponent(draft.row.key), {
      method: 'PUT',
      body: { value: draft.value },
    })
      .then(function () {
        pricing.draft = null;
        document.getElementById('preview').hidden = true;
        say(text('admin.pricing.saved'), false);
        return loadPricing();
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function loadPricing() {
    return api('/admin/pricing').then(function (response) {
      renderPricing(response.data || []);
    });
  }

  /* ------------------------------------------------------------------------ */
  /* A4 — moderation                                                          */
  /* ------------------------------------------------------------------------ */

  var moderation = { queue: [], chosen: {}, flags: [] };

  function renderKyc(rows) {
    var list = document.getElementById('kyc-list');
    if (!list) return;
    list.textContent = '';
    moderation.queue = rows;
    moderation.chosen = {};

    if (!rows.length) {
      showEmpty('kyc-empty', text('admin.moderation.sub'));
      renderBulkBar();
      return;
    }
    hideEmpty('kyc-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var node = el('li', 'queue__row');

      node.appendChild(el('span', 'queue__why', row.uid + ' \u00B7 ' + row.kind));
      node.appendChild(el('span', 'queue__wait', agoFrom(row.waitingSeconds)));
      node.appendChild(
        el('span', 'queue__where', text('admin.moderation.docs', { count: num(row.docUrls.length) })),
      );

      var links = el('span', 'queue__where');
      for (var d = 0; d < row.docUrls.length; d += 1) {
        var link = document.createElement('a');
        link.href = row.docUrls[d];
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = LOCALE === 'bn' ? ' কাগজ ' + num(d + 1) : ' doc ' + num(d + 1);
        links.appendChild(link);
      }
      node.appendChild(links);

      var pick = el('label', 'queue__pick');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.setAttribute('data-kyc', row.id);
      box.addEventListener('change', function (event) {
        var id = event.currentTarget.getAttribute('data-kyc');
        if (event.currentTarget.checked) moderation.chosen[id] = true;
        else delete moderation.chosen[id];
        renderBulkBar();
      });
      pick.appendChild(box);
      pick.appendChild(el('span', '', row.uid));
      node.appendChild(pick);

      var actions = el('div', 'queue__actions');
      actions.appendChild(decisionButton(text('admin.moderation.approve'), row.id, 'approved', false));
      actions.appendChild(decisionButton(text('admin.moderation.reject'), row.id, 'rejected', true));
      node.appendChild(actions);

      list.appendChild(node);
    }
    renderBulkBar();
  }

  function decisionButton(label, id, decision, needsReason) {
    var button = el('button', 'button button--quiet', label);
    button.type = 'button';
    button.addEventListener('click', function () {
      var reason = '';
      if (needsReason) {
        var answer = window.prompt(text('admin.moderation.reason.hint'), '');
        if (answer === null) return;
        reason = answer;
      }
      button.disabled = true;
      api('/admin/kyc/' + id + '/decide', {
        method: 'POST',
        body: { decision: decision, reason: reason },
      })
        .then(function () {
          say(text('admin.moderation.bulk.done', { approved: num(1) }), false);
          return loadModeration();
        })
        .catch(function (error) {
          say(error.message || text('error.network'), true);
          button.disabled = false;
        });
    });
    return button;
  }

  function renderBulkBar() {
    var bar = document.getElementById('bulkbar');
    var count = document.getElementById('bulk-count');
    if (!bar || !count) return;
    var chosen = Object.keys(moderation.chosen).length;
    bar.hidden = chosen === 0;
    count.textContent = text('admin.moderation.selected', { count: num(chosen) });
  }

  function bulk(decision) {
    var ids = Object.keys(moderation.chosen);
    if (!ids.length) return;

    var reason = '';
    if (decision === 'rejected') {
      var answer = window.prompt(text('admin.moderation.reason.hint'), '');
      if (answer === null) return;
      reason = answer;
    }

    api('/admin/kyc/bulk', { method: 'POST', body: { ids: ids, decision: decision, reason: reason } })
      .then(function (result) {
        // Both numbers, always. A bulk action that reports only its successes is
        // the one an operator plans around and the one that hides a refusal.
        say(
          result.failed > 0
            ? text('admin.moderation.bulk.partial', {
                approved: num(result.approved),
                failed: num(result.failed),
              })
            : text('admin.moderation.bulk.done', { approved: num(result.approved) }),
          result.failed > 0,
        );
        return loadModeration();
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderMenu(rows) {
    var list = document.getElementById('menu-list');
    if (!list) return;
    list.textContent = '';
    moderation.flags = rows;

    if (!rows.length) {
      showEmpty('menu-empty', text('admin.menu.sub'));
      return;
    }
    hideEmpty('menu-empty');

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var node = el('li', 'queue__row');
      node.appendChild(el('span', 'queue__why', row.name));
      node.appendChild(el('span', 'queue__where', row.storeName));
      node.appendChild(
        el(
          'span',
          'queue__wait',
          row.flag === 'zero_price' ? text('admin.menu.zero') : text('admin.menu.change'),
        ),
      );
      node.appendChild(el('span', 'queue__where', money(row.pricePoisha)));

      var actions = el('div', 'queue__actions');
      var unlist = el('button', 'button button--quiet', text('admin.menu.unlist'));
      unlist.type = 'button';
      unlist.addEventListener('click', function () {
        var reason = window.prompt(text('admin.moderation.reason.hint'), '');
        if (reason === null) return;
        api('/admin/menu/' + row.itemId + '/unlist', { method: 'POST', body: { reason: reason } })
          .then(function () {
            say(text('admin.menu.unlist'), false);
            return loadModeration();
          })
          .catch(function (error) {
            say(error.message || text('error.network'), true);
          });
      });
      actions.appendChild(unlist);
      node.appendChild(actions);

      list.appendChild(node);
    }
  }

  function loadModeration() {
    return Promise.all([api('/admin/kyc/queue'), api('/admin/menu/flags')])
      .then(function (results) {
        renderKyc(results[0].data || []);
        renderMenu(results[1].data || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }
  /**
   * The panel's tab switcher calls this once per view.
   *
   * `loaded` is a visit cache, not a poll: these four screens change when someone
   * acts on them, so re-reading on every tab switch would replace the row an
   * operator was about to click.
   */
  var loaded = {};

  common.register(['pricing', 'moderation'], function (view) {
    if (loaded[view]) return Promise.resolve();
    loaded[view] = true;
    return view === 'pricing' ? loadPricing() : loadModeration();
  });

  var approve = document.getElementById('bulk-approve');
  if (approve) approve.addEventListener('click', function () { bulk('approved'); });
  var reject = document.getElementById('bulk-reject');
  if (reject) reject.addEventListener('click', function () { bulk('rejected'); });

  /* A7 and A6 register themselves from `admin-ops-cash.js`. The dispatcher lives in
     the common module so neither file can overwrite the other's views. */
  window.UndalAdminOps = {
    load: common.dispatch,
  };
})();
