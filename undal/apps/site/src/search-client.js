/**
 * Search controller — served as `/search.js`.
 *
 * The query is the URL. A search that only lives in an input is a search that cannot be
 * shared, bookmarked or reloaded, and in this market a recommendation arrives as a link.
 * So: typing updates `?q=`, submitting pushes a history entry, and a `popstate` re-runs.
 *
 * Two rules from `browse-client.js` hold here too, for the same reasons:
 *   * **no HTML from the network** — every vendor string is written with `textContent`;
 *   * **no arithmetic on money** — the server sends poisha, this file formats it.
 *
 * One rule is new here. The **two sections** are drawn separately and never merged: a store
 * result is a destination and a dish result is a choice, and a single ranked list would put a
 * mediocre kitchen above the exact dish somebody typed. The Worker's ranking decides the order
 * *within* a section; this file decides nothing.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';
  var PREFIX = LOCALE === 'en' ? '/en' : '';

  var input = document.getElementById('search-input');
  var form = document.getElementById('search-form');
  var hint = document.getElementById('search-hint');
  var empty = document.getElementById('search-empty');
  var storesSection = document.getElementById('search-stores-section');
  var itemsSection = document.getElementById('search-items-section');
  var storesList = document.getElementById('search-stores');
  var itemsList = document.getElementById('search-items');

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

  /** `৳` for Bengali, `Tk` for English. Mirrors the page builders, digit for digit. */
  function taka(poisha) {
    var amount = Number(poisha) / 100;
    var text = amount % 1 === 0 ? String(amount) : amount.toFixed(2);
    if (LOCALE !== 'bn') return 'Tk ' + text;
    return '৳' + text.replace(/[0-9]/g, function (digit) {
      return '০১২৩৪৫৬৭৮৯'.charAt(Number(digit));
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function say(message) {
    if (!hint) return;
    hint.textContent = message || '';
    hint.hidden = !message;
  }

  function api(path) {
    return fetch(ENDPOINT + '/v1' + path, { headers: { Accept: 'application/json' } }).then(function (
      response,
    ) {
      if (!response.ok) throw new Error(STRINGS['error']);
      return response.json();
    });
  }

  /* --------------------------------- rows --------------------------------- */

  function storeRow(hit) {
    var row = el('li', 'search__row');
    var link = el('a');
    link.href = PREFIX + '/store/' + hit.storeId + '/';

    if (hit.logoUrl) {
      var logo = el('img');
      logo.src = hit.logoUrl;
      logo.alt = '';
      logo.loading = 'lazy';
      logo.decoding = 'async';
      link.appendChild(logo);
    }

    link.appendChild(el('span', 'search__name', hit.storeName));
    link.appendChild(
      el(
        'span',
        'search__meta',
        Number(hit.avgRating).toFixed(1) +
          ' ★ · ' +
          hit.prepBaseMin +
          ' ' +
          STRINGS['minutes'] +
          (hit.distanceKm === null ? '' : ' · ' + hit.distanceKm + ' km'),
      ),
    );

    row.appendChild(link);
    return row;
  }

  function itemRow(hit) {
    var row = el('li', 'search__row');
    var link = el('a');
    link.href = PREFIX + '/store/' + hit.storeId + '/';

    link.appendChild(el('span', 'search__name', hit.itemName));
    // The kitchen is part of the answer: the same dish at two kitchens is two decisions, and
    // a result that named only the dish would make the customer tap twice to find out where.
    link.appendChild(el('span', 'search__meta', hit.storeName));
    row.appendChild(link);

    if (hit.itemPricePoisha !== null && hit.itemPricePoisha !== undefined) {
      row.appendChild(el('span', 'search__price', taka(hit.itemPricePoisha)));
    }
    return row;
  }

  /* -------------------------------- search -------------------------------- */

  function clearResults() {
    if (storesList) storesList.textContent = '';
    if (itemsList) itemsList.textContent = '';
    if (storesSection) storesSection.hidden = true;
    if (itemsSection) itemsSection.hidden = true;
    if (empty) empty.hidden = true;
  }

  function render(result) {
    clearResults();
    say('');

    var stores = result.stores || [];
    var items = result.items || [];

    if (!result.ran) {
      // The same threshold the Worker applies, said out loud instead of as a spinner that
      // never resolves.
      say(STRINGS['short']);
      return;
    }

    if (stores.length === 0 && items.length === 0) {
      if (empty) {
        empty.textContent = STRINGS['nothing'] + ' ' + STRINGS['nothingHint'];
        empty.hidden = false;
      }
      return;
    }

    if (stores.length && storesList && storesSection) {
      stores.forEach(function (hit) {
        storesList.appendChild(storeRow(hit));
      });
      storesSection.hidden = false;
    }

    if (items.length && itemsList && itemsSection) {
      items.forEach(function (hit) {
        itemsList.appendChild(itemRow(hit));
      });
      itemsSection.hidden = false;
    }
  }

  function run(term, push) {
    var query = String(term || '').trim();

    if (push) {
      var next = window.location.pathname + (query ? '?q=' + encodeURIComponent(query) : '');
      window.history.pushState({ q: query }, '', next);
    }

    if (query.length < 2) {
      clearResults();
      say(query.length ? STRINGS['short'] : '');
      return Promise.resolve();
    }

    return api('/search?q=' + encodeURIComponent(query))
      .then(render)
      .catch(function () {
        clearResults();
        say(STRINGS['error']);
      });
  }

  function currentTerm() {
    var match = /[?&]q=([^&]*)/.exec(window.location.search);
    return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : '';
  }

  /* -------------------------------- wiring -------------------------------- */

  if (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      run(input ? input.value : '', true);
    });
  }

  // Typing re-runs, but only once the query is long enough to be worth a request — the same
  // rule the Worker applies, so a two-character query is never sent and then refused.
  var timer = null;
  if (input) {
    input.addEventListener('input', function () {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(function () {
        run(input.value, false);
      }, 250);
    });
  }

  window.addEventListener('popstate', function (event) {
    var term = (event.state && event.state.q) || currentTerm();
    if (input) input.value = term;
    run(term, false);
  });

  var initial = currentTerm();
  if (input) input.value = initial;
  if (initial) run(initial, false);

  /* Exported for the test harness only; the browser ignores this. */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { taka: taka };
  }
})();
