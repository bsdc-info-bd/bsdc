/**
 * Statements — A9, the weekly documents.
 *
 * The list is `GET /admin/invoices?status=`; the file is `POST /admin/invoices/:id/render`; and
 * the arithmetic question a dispute actually asks is `GET /admin/invoices/:id/check`.
 *
 * Three decisions this file makes, and why:
 *
 *   1. **"Render everything missing" is one call, not a loop here.** The run
 *      (`POST /admin/invoices/render-pending`) is sequential on the server and resumable, and a
 *      browser loop would open fifty Cloudinary uploads from one tab and time out at thirty.
 *   2. **A failed row stays on the list with the host's sentence.** The alternative — dropping it
 *      — is how a statement that never uploaded becomes a statement nobody renders.
 *   3. **`check` is a button, not an automatic read.** A statement's lines agree with the ledger
 *      or they do not; asking on every row would be a hundred queries per page for a question an
 *      operator asks about one row at a time.
 */
(function () {
  'use strict';

  var common = window.UndalOpsCommon;
  var text = common.text;
  var money = common.money;
  var api = common.api;
  var say = common.say;
  var el = common.el;
  var showEmpty = common.showEmpty;
  var hideEmpty = common.hideEmpty;

  var INVOICES = '/admin/invoices';

  function kindLabel(kind) {
    return text(
      kind === 'vendor_saturday' ? 'admin.statements.kind.vendor' : 'admin.statements.kind.rider',
    );
  }

  function load() {
    var select = document.getElementById('statements-kind');
    var status = select ? select.value : 'pending';
    return api(INVOICES + '?status=' + encodeURIComponent(status))
      .then(function (response) {
        render(response.data || []);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function render(rows) {
    var list = document.getElementById('statements-list');
    if (!list) return;
    list.textContent = '';

    if (!rows.length) {
      showEmpty('statements-empty', text('admin.statements.empty'));
      return;
    }
    hideEmpty('statements-empty');
    for (var i = 0; i < rows.length; i += 1) {
      list.appendChild(row(rows[i]));
    }
  }

  function row(invoice) {
    var node = el('li', 'queue__row');

    var headline = el('span', 'queue__why');
    headline.textContent = text('admin.statements.status', {
      status: text('admin.payouts.status.' + invoice.status),
      net: money(invoice.netPoisha),
      end: invoice.periodEnd,
    });
    node.appendChild(headline);

    var meta = el('span', 'queue__meta');
    meta.textContent =
      kindLabel(invoice.kind) +
      ' \u00B7 ' +
      (invoice.pdfUrl ? text('admin.statements.has.file') : text('admin.statements.no.file'));
    node.appendChild(meta);

    var actions = el('div', 'queue__actions');

    if (!invoice.pdfUrl) {
      actions.appendChild(
        button(text('admin.statements.render'), function () {
          renderOne(invoice, this);
        }),
      );
    } else {
      var open = el('a', 'button button--quiet');
      open.href = invoice.pdfUrl;
      open.rel = 'noopener noreferrer';
      open.target = '_blank';
      open.textContent = text('admin.statements.has.file');
      actions.appendChild(open);
    }

    actions.appendChild(
      button(text('admin.statements.check'), function () {
        check(invoice, node);
      }),
    );

    node.appendChild(actions);
    return node;
  }

  function button(label, onClick) {
    var node = el('button', 'button button--quiet');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click', onClick);
    return node;
  }

  function renderOne(invoice, control) {
    if (control) control.disabled = true;
    api(INVOICES + '/' + encodeURIComponent(invoice.id) + '/render', { method: 'POST' })
      .then(function () {
        say(text('admin.statements.render.done'));
        return load();
      })
      .catch(function (error) {
        say(error.message || text('admin.statements.render.failed'), true);
        if (control) control.disabled = false;
      });
  }

  function check(invoice, node) {
    api(INVOICES + '/' + encodeURIComponent(invoice.id) + '/check')
      .then(function (result) {
        var line = el('span', 'queue__meta');
        line.textContent = result.agrees
          ? text('admin.statements.check.ok')
          : text('admin.statements.check.bad', { diff: money(result.differencePoisha) });
        node.appendChild(line);
        say(line.textContent, !result.agrees);
      })
      .catch(function (error) {
        say(error.message || text('error.network'), true);
      });
  }

  function renderAll(control) {
    if (control) control.disabled = true;
    api('/admin/invoices/render-pending', { method: 'POST', body: { limit: 25 } })
      .then(function (run) {
        say(text('admin.statements.render.run', { n: run.rendered, failed: run.failed }), run.failed > 0);
        return load();
      })
      .catch(function (error) {
        say(error.message || text('admin.statements.render.failed'), true);
      })
      .then(function () {
        if (control) control.disabled = false;
      });
  }

  var all = document.getElementById('statements-render-all');
  if (all) all.addEventListener('click', function () { renderAll(all); });

  var kind = document.getElementById('statements-kind');
  if (kind) kind.addEventListener('change', load);

  // Loaded on first open of the tab, like the other three panels: a list nobody is looking at
  // is a query nobody needs.
  document.addEventListener('undal:view', function (event) {
    if (event && event.detail === 'statements') load();
  });

  window.UndalStatements = { load: load };
})();
