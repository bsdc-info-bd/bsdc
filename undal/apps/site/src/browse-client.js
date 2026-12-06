/**
 * Undal browse controller — served as `/browse.js`.
 *
 * Two page types, one file: the category listing and the store menu. Both are
 * prerendered shells; this fills them from `core.api`, which is also what the
 * Android app calls, so the web and the app cannot disagree about a store's
 * hours or a dish's price.
 *
 * Rules followed here, all of them testable:
 *
 *   * **No HTML from the network.** Store names, descriptions and prices arrive
 *     from vendors, so every value goes through `textContent` or a `createElement`
 *     attribute setter. `innerHTML` appears nowhere in this file, and a test
 *     asserts that.
 *   * **No price arithmetic in the browser.** The server sends poisha; the only
 *     thing this file does to a number is format it, with the same rule the
 *     server uses.
 *   * **A failure is a sentence, not a blank page.** Every fetch has a state:
 *     loading, empty, error-with-retry, or content.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  // The store shell is one file served for every `/store/<id>` (see `_redirects`),
  // so the id comes from the URL rather than from the page config — otherwise
  // every store would render whichever id the build happened to bake in.
  if (config.page === 'store') {
    var fromPath = /\/store\/([0-9a-f-]{36})(?:\/|$)/i.exec(window.location.pathname);
    if (fromPath) config.storeId = fromPath[1];
    if (!config.storeId) return;
  }

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';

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

  /** `৳` for Bengali, `Tk` for English. Mirrors `formatTaka` in the page builder. */
  function taka(poisha) {
    var amount = poisha / 100;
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

  function api(path) {
    return fetch(ENDPOINT + '/v1' + path, {
      headers: { Accept: 'application/json' }
    }).then(function (response) {
      if (!response.ok) {
        var failure = new Error(response.status === 404 ? 'not found' : STRINGS['error']);
        failure.status = response.status;
        throw failure;
      }
      return response.json();
    });
  }

  function get(path, fallback) {
    return path.split('.').reduce(function (node, key) {
      return node && typeof node === 'object' ? node[key] : undefined;
    }, fallback);
  }

  function stateNode(message, kind, onRetry) {
    var node = el('li', 'state', message);
    if (kind) node.setAttribute('data-kind', kind);
    if (onRetry) {
      var button = el('button', 'btn btn--ghost', STRINGS['retry']);
      button.type = 'button';
      button.addEventListener('click', onRetry);
      node.appendChild(button);
    }
    return node;
  }

  /* ---------------------------- category listing --------------------------- */

  function storeCard(store) {
    var link = el('a', 'card');
    link.href = (LOCALE === 'en' ? '/en' : '') + '/store/' + store.id + '/';
    link.setAttribute('data-open', store.isOpenNow ? 'true' : 'false');

    if (store.coverUrl) {
      var cover = el('img', 'card__cover');
      cover.src = store.coverUrl;
      cover.alt = '';
      cover.loading = 'lazy';
      cover.decoding = 'async';
      link.appendChild(cover);
    } else {
      var placeholder = el('div', 'card__cover');
      placeholder.setAttribute('aria-hidden', 'true');
      link.appendChild(placeholder);
    }

    var body = el('div', 'card__body');
    body.appendChild(el('span', 'card__name', store.name));

    var meta = el('span', 'card__meta');
    meta.appendChild(el('span', null, Number(store.rating).toFixed(1) + ' ★ (' + store.ratingCount + ')'));
    meta.appendChild(el('span', null, store.distanceKm + ' km'));
    meta.appendChild(el('span', null, store.prepMinutes + ' ' + STRINGS['minutes']));
    if (store.deliveryFeePoisha > 0) {
      meta.appendChild(el('span', null, STRINGS['delivery'] + ' ' + taka(store.deliveryFeePoisha)));
    }
    body.appendChild(meta);

    if (!store.isOpenNow) {
      var status = el('span', 'card__badge');
      status.setAttribute('data-open', 'false');
      status.textContent =
        store.opensInMinutes === null
          ? STRINGS['closed']
          : String(STRINGS['opensIn']).replace('{minutes}', String(store.opensInMinutes));
      body.appendChild(status);
    }

    link.appendChild(body);
    return link;
  }

  function controllerCategory() {
    var list = document.getElementById('stores');
    var state = document.getElementById('state');
    var count = document.getElementById('count');
    if (!list) return;

    function render() {
      list.setAttribute('aria-busy', 'true');
      list.textContent = '';
      if (state) state.hidden = true;

      // `counts=1` is not asked for: the rail on the home screen shows counts,
      // this page shows the stores themselves, and a second query for a number
      // nobody reads is a query nobody should pay for.
      api('/stores?categoryId=' + encodeURIComponent(config.categorySlug) + '&limit=60')
        .then(function (body) {
          var stores = body.data || [];
          list.setAttribute('aria-busy', 'false');

          if (stores.length === 0) {
            list.appendChild(stateNode(STRINGS['empty'] + ' ' + STRINGS['emptyHint']));
            if (count) count.textContent = '';
            return;
          }

          if (count) {
            count.textContent = body.total + ' ' + STRINGS['stores'];
          }
          stores.forEach(function (store) {
            var item = el('li');
            item.appendChild(storeCard(store));
            list.appendChild(item);
          });
        })
        .catch(function () {
          list.setAttribute('aria-busy', 'false');
          list.appendChild(stateNode(STRINGS['error'], 'error', render));
        });
    }

    render();
  }

  /* ------------------------------- store page ------------------------------ */

  function statusLine(store) {
    var node = document.getElementById('store-status');
    if (!node) return;
    node.textContent = store.isOpenNow
      ? ''
      : store.opensInMinutes === null
        ? STRINGS['closed']
        : String(STRINGS['opensIn']).replace('{minutes}', String(store.opensInMinutes));
    node.setAttribute('data-open', store.isOpenNow ? 'true' : 'false');
  }

  function renderSections(sections) {
    var container = document.getElementById('sections');
    if (!container) return;
    container.textContent = '';

    var total = 0;
    sections.forEach(function (section) {
      var items = section.items || [];
      total += items.length;

      var heading = el(
        'h2',
        'section__title',
        section.category ? (LOCALE === 'bn' ? section.category.nameBn : section.category.nameEn) : STRINGS['noItems']
      );
      container.appendChild(heading);

      var list = el('ul', 'items');
      items.forEach(function (item) {
        var row = el('li', 'item');
        row.setAttribute('data-available', item.available ? 'true' : 'false');

        var left = el('div');
        left.appendChild(el('span', 'item__name', item.name));
        if (item.description) left.appendChild(el('p', 'item__desc', item.description));
        if (!item.available) left.appendChild(el('span', 'item__soldout', STRINGS['soldOut']));
        row.appendChild(left);
        row.appendChild(el('span', 'item__price', taka(item.pricePoisha)));
        list.appendChild(row);
      });
      container.appendChild(list);
    });

    var empty = document.getElementById('state');
    if (total === 0 && empty) {
      empty.textContent = STRINGS['empty'];
      empty.hidden = false;
    }
  }

  function controllerStore() {
    var title = document.getElementById('store-name');
    var meta = document.getElementById('store-meta');
    var hero = document.getElementById('store-hero');
    var state = document.getElementById('state');
    if (!title) return;

    function render() {
      if (state) state.hidden = true;

      api('/stores/' + encodeURIComponent(config.storeId) + '/page')
        .then(function (page) {
          var store = page.store;
          document.title = store.name + ' — ' + document.title.split('—').pop().trim();
          title.textContent = store.name;

          if (hero && store.coverUrl) {
            hero.textContent = '';
            var image = el('img');
            image.src = store.coverUrl;
            image.alt = '';
            image.decoding = 'async';
            hero.appendChild(image);
          }

          if (meta) {
            meta.textContent = '';
            meta.appendChild(el('span', null, Number(store.rating).toFixed(1) + ' ★ (' + store.ratingCount + ')'));
            meta.appendChild(el('span', null, store.prepMinutes + ' ' + STRINGS['minutes']));
            meta.appendChild(el('span', null, STRINGS['minOrder'] + ' ' + taka(store.minOrderPoisha)));
            if (store.deliveryFeePoisha > 0) {
              meta.appendChild(el('span', null, STRINGS['delivery'] + ' ' + taka(store.deliveryFeePoisha)));
            }
          }

          statusLine(store);
          renderSections(page.sections || []);

          var soldOut = document.getElementById('sold-out-note');
          if (soldOut && page.unavailableCount > 0) {
            soldOut.textContent = page.unavailableCount + ' ' + STRINGS['soldOut'];
            soldOut.hidden = false;
          }

          document.getElementById('store').setAttribute('aria-busy', 'false');
        })
        .catch(function (error) {
          document.getElementById('store').setAttribute('aria-busy', 'false');
          // A store that is pending, suspended, or simply not there is a 404 and
          // gets the same answer: this page does not exist. Distinguishing them
          // would tell a stranger which vendors were rejected.
          title.textContent = error.status === 404 ? STRINGS['empty'] : STRINGS['error'];
          if (state && error.status !== 404) {
            state.textContent = STRINGS['error'];
            state.hidden = false;
            var retry = el('button', 'btn btn--ghost', STRINGS['retry']);
            retry.type = 'button';
            retry.addEventListener('click', render);
            state.appendChild(retry);
          }
        });
    }

    render();
  }

  var controllers = { category: controllerCategory, store: controllerStore };
  var start = controllers[config.page];
  if (start) start();

  /* Exported for the test harness only; the browser ignores this. */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { taka: taka };
  }
})();
