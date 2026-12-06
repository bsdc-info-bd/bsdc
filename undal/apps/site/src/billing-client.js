/**
 * Earnings controller — served as `/billing.js`.
 *
 * Three rules, all of them the same rule applied to money:
 *
 *   * **No arithmetic.** `netPoisha` is formatted by dividing by 100 once; the
 *     invoice was issued in SQL and this file has no opinion about it.
 *   * **The empty state knows who is reading.** A rider's first invoice arrives
 *     on Friday and a kitchen's on Saturday, so the sentence comes from the
 *     caller's role rather than from a guess made at build time.
 *   * **A missing document is not an error.** The cron issues the invoice and the
 *     PDF is attached a moment later, so `pdfUrl: ''` prints a sentence, not a
 *     dead button.
 */
(function () {
  'use strict';

  function readConfig() {
    var node = document.getElementById('undal-page-config');
    if (!node) return null;
    try {
      return JSON.parse(node.textContent || '{}');
    } catch (_error) {
      return null;
    }
  }

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';

  function text(key, params) {
    var template = STRINGS[key];
    if (typeof template !== 'string') return key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, function (_match, name) {
      return params[name] === undefined ? '{' + name + '}' : String(params[name]);
    });
  }

  function el(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined && content !== null) node.textContent = String(content);
    return node;
  }

  /** `৳105` / `Tk 105` — the same formatter the store page uses. */
  function money(poisha) {
    var amount = Number(poisha) / 100;
    var body = amount % 1 === 0 ? String(amount) : amount.toFixed(2);
    if (LOCALE !== 'bn') return 'Tk ' + body;
    return '৳' + body.replace(/[0-9]/g, function (digit) {
      return '০১২৩৪৫৬৭৮৯'.charAt(Number(digit));
    });
  }

  /** `2026-11-27` → `27 Nov 2026`, in the caller's language. */
  function day(iso) {
    var parts = String(iso || '').slice(0, 10).split('-');
    if (parts.length !== 3) return String(iso || '');
    return LOCALE === 'bn' ? parts[2] + '/' + parts[1] + '/' + parts[0] : parts[2] + ' ' + monthName(parts[1]) + ' ' + parts[0];
  }

  function monthName(number) {
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[Number(number) - 1] || number;
  }

  function statusEl() {
    return document.getElementById('status');
  }

  function say(message) {
    var node = statusEl();
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
  }

  function renderEmpty(list, kind) {
    var key = kind === 'vendor_saturday' ? 'empty.invoices.vendor' : 'empty.invoices.rider';
    var item = el('li', 'state', text(key));
    list.appendChild(item);
  }

  function renderInvoice(row) {
    var item = el('li', 'invoice');

    var head = el('div', 'invoice__head');
    head.appendChild(
      el('span', 'invoice__period', text('period', { from: day(row.periodStart), to: day(row.periodEnd) })),
    );
    head.appendChild(el('span', 'invoice__net', money(row.netPoisha)));
    item.appendChild(head);

    var meta = el('div', 'invoice__meta');
    var parts = [text('orders', { count: row.orderCount })];
    if (row.storeName) parts.push(row.storeName);
    meta.textContent = parts.join(' · ');
    item.appendChild(meta);

    var state = el('span', 'invoice__state', text('status.' + row.status));
    state.setAttribute('data-status', row.status);
    item.appendChild(state);

    if (row.pdfUrl) {
      var link = el('a', 'invoice__attach', text('attach'));
      link.href = row.pdfUrl;
      link.rel = 'noopener';
      item.appendChild(link);
    } else {
      item.appendChild(el('span', 'invoice__meta', text('noDocument')));
    }

    return item;
  }

  function render(rows, kind) {
    var list = document.getElementById('invoices');
    var state = document.getElementById('state');
    if (!list) return;

    list.textContent = '';
    list.setAttribute('aria-busy', 'false');
    if (state) state.hidden = true;

    if (!rows.length) {
      renderEmpty(list, kind);
      return;
    }

    rows.forEach(function (row) {
      list.appendChild(renderInvoice(row));
    });
  }

  function load() {
    var list = document.getElementById('invoices');
    var state = document.getElementById('state');
    if (list) list.setAttribute('aria-busy', 'true');
    if (state) {
      state.hidden = false;
      state.textContent = text('loading');
    }

    fetch(ENDPOINT + '/v1/me/invoices', {
      headers: { Accept: 'application/json' },
      credentials: 'omit'
    })
      .then(function (response) {
        if (response.status === 401 || response.status === 403) {
          // An invoice list needs a session. The sign-in page returns here.
          window.location.href = '/signin/?next=/earnings/';
          return null;
        }
        if (!response.ok) throw new Error(text('error'));
        return response.json();
      })
      .then(function (body) {
        if (!body) return;
        var rows = body.data || [];
        // The kind of the newest invoice is the honest guess for an empty list:
        // a rider has only rider invoices, a kitchen only vendor ones.
        render(rows, rows.length ? rows[0].kind : body.kind);
      })
      .catch(function () {
        if (state) {
          state.hidden = false;
          state.textContent = text('error');
        }
        say(text('error'));
      });
  }

  load();
})();
