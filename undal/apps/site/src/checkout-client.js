/**
 * Undal checkout controller — served as `/checkout.js`.
 *
 * The money on this page is the server's. Every number is formatted from a poisha
 * value `POST /checkout/quote` returned; nothing here adds, multiplies or rounds.
 * That is deliberate: a second implementation of the total is a second answer to
 * "what does this cost", and the two disagree at the worst moment.
 *
 * The client token is generated once, on page load. Two taps on "Place order"
 * send the same token, and the database's unique index turns the second into
 * "here is your order" instead of a second order.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';
  var METHODS = config.paymentMethods || [];

  /**
   * One token per checkout screen.
   *
   * `crypto.randomUUID` is available in every browser that can run this file and
   * in none of the old ones that cannot run `fetch` either, so the fallback is
   * only for an ancient WebView and is still 32 random-ish hex characters.
   */
  var CLIENT_TOKEN = (function () {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.prototype.map
      .call(bytes, function (byte) {
        return ('0' + byte.toString(16)).slice(-2);
      })
      .join('');
  })();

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

  /** `৳` and Bengali digits in Bengali; `Tk` in English. Formatting only. */
  function taka(poisha) {
    if (poisha === null || poisha === undefined) return '—';
    var amount = poisha / 100;
    var text = amount % 1 === 0 ? String(amount) : amount.toFixed(2);
    if (LOCALE !== 'bn') return 'Tk ' + text;
    return '৳' + text.replace(/[0-9]/g, function (digit) {
      return BENGALI.charAt(Number(digit));
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function show(node, message, kind) {
    if (!node) return;
    node.textContent = message;
    if (kind) node.setAttribute('data-kind', kind);
    node.hidden = false;
  }

  function clear(node) {
    if (node) node.hidden = true;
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
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (response) {
      return response.json().then(function (body) {
        if (response.status === 401) {
          sessionStorage.removeItem('undal.token');
          window.location.href = '/signin/';
          throw new Error('session');
        }
        if (!response.ok) {
          var failure = new Error((body.error && body.error.message) || STRINGS['error']);
          failure.status = response.status;
          failure.code = body.error && body.error.code;
          throw failure;
        }
        return body;
      });
    });
  }

  /* ------------------------------ checkout -------------------------------- */

  function controllerCheckout() {
    var linesEl = document.getElementById('lines');
    if (!linesEl) return;

    var cartState = document.getElementById('cart-state');
    var cartHint = document.getElementById('cart-hint');
    var deliverySection = document.getElementById('delivery-section');
    var quoteSection = document.getElementById('quote-section');
    var doneSection = document.getElementById('done-section');
    var addressSelect = document.getElementById('address');
    var noAddress = document.getElementById('no-address');
    var totalsEl = document.getElementById('totals');
    var quoteNote = document.getElementById('quote-note');
    var placeButton = document.getElementById('place');
    var status = document.getElementById('status');
    var noteInput = document.getElementById('note');

    var state = { cart: null, quote: null, quoteIssuedAt: 0 };

    function renderMethods() {
      var host = document.getElementById('payment-methods');
      if (!host) return;
      host.textContent = '';
      METHODS.forEach(function (method, index) {
        var label = el('label', 'choice');
        var input = el('input');
        input.type = 'radio';
        input.name = 'payment';
        input.value = method.id;
        // Cash on delivery is the default because it is how most orders in this
        // market are actually paid.
        if (method.id === 'cod' || index === 0) input.checked = method.id === 'cod' || index === 0;
        label.appendChild(input);
        label.appendChild(el('span', null, method.label));
        host.appendChild(label);
      });
    }

    function renderLines(cart) {
      linesEl.textContent = '';
      cart.lines.forEach(function (line) {
        var row = el('li', 'line');
        row.setAttribute('data-available', line.available ? 'true' : 'false');

        var body = el('div');
        body.appendChild(el('span', 'line__name', line.name || STRINGS['soldOut']));
        var meta = el('span', 'line__meta', line.qty + ' × ' + taka(line.unitPricePoisha));
        if (!line.available) {
          meta.textContent += ' — ' + STRINGS['soldOut'];
        }
        body.appendChild(meta);
        row.appendChild(body);

        row.appendChild(el('span', 'line__total', taka(line.lineTotalPoisha)));

        var remove = el('button', null, STRINGS['remove']);
        remove.type = 'button';
        remove.addEventListener('click', function () {
          remove.disabled = true;
          api('/cart/items/' + encodeURIComponent(line.itemId), { method: 'DELETE' })
            .then(function (next) {
              state.cart = next;
              paint();
            })
            .catch(function (error) {
              show(status, error.message || STRINGS['error'], 'error');
              remove.disabled = false;
            });
        });
        row.appendChild(remove);
        linesEl.appendChild(row);
      });
    }

    function renderTotals(quote) {
      totalsEl.textContent = '';
      function row(label, value, role) {
        var dt = el('dt', null, label);
        var dd = el('dd', null, value);
        if (role) {
          dt.setAttribute('data-role', role);
          dd.setAttribute('data-role', role);
        }
        totalsEl.appendChild(dt);
        totalsEl.appendChild(dd);
      }

      row(STRINGS['subtotal'], taka(quote.subtotalPoisha));
      if (quote.discountPoisha > 0) row(STRINGS['discount'], '− ' + taka(quote.discountPoisha));
      if (quote.smallOrderFeePoisha > 0) row(STRINGS['smallFee'], taka(quote.smallOrderFeePoisha));
      row(STRINGS['delivery'], taka(quote.deliveryFeePoisha));
      row(STRINGS['total'], taka(quote.totalPoisha), 'total');
    }

    /** Ask for a quote; the button stays disabled until one exists. */
    function refreshQuote() {
      if (!state.cart || !state.cart.canCheckout) return;
      var addressId = addressSelect.value;
      if (!addressId) return;

      state.quote = null;
      if (placeButton) placeButton.disabled = true;
      clear(quoteNote);

      api('/checkout/quote', { method: 'POST', body: { addressId: addressId, promoId: null } })
        .then(function (quote) {
          state.quote = quote;
          state.quoteIssuedAt = Date.now();
          if (quoteSection) quoteSection.hidden = false;
          renderTotals(quote);
          if (placeButton) {
            placeButton.disabled = false;
            placeButton.textContent = STRINGS['place'];
          }
        })
        .catch(function (error) {
          if (quoteSection) quoteSection.hidden = true;
          show(status, error.message || STRINGS['error'], 'error');
        });
    }

    function paint() {
      var cart = state.cart;
      if (!cart) return;

      if (cart.lines.length === 0) {
        linesEl.textContent = '';
        if (cartState) cartState.textContent = STRINGS['empty'] + ' ' + STRINGS['emptyHint'];
        if (deliverySection) deliverySection.hidden = true;
        if (quoteSection) quoteSection.hidden = true;
        return;
      }

      if (cartState) cartState.hidden = true;
      renderLines(cart);

      // `stale` and `blockedReason` are the server's words, shown as they arrive.
      // Re-wording them here would mean the checkout button and the endpoint
      // could disagree about whether an order may be placed.
      if (cart.stale) {
        show(cartHint, STRINGS['stale'], 'warn');
      } else if (!cart.canCheckout && cart.blockedReason) {
        show(cartHint, cart.blockedReason, 'warn');
      } else {
        clear(cartHint);
      }

      if (deliverySection) deliverySection.hidden = false;
      if (cart.canCheckout) refreshQuote();
      else if (quoteSection) quoteSection.hidden = true;
    }

    function load() {
      if (cartState) {
        cartState.hidden = false;
        cartState.textContent = STRINGS['loading'];
      }

      Promise.all([api('/cart'), api('/me/addresses').catch(function () { return { data: [] }; })])
        .then(function (results) {
          state.cart = results[0];

          var addresses = (results[1] && results[1].data) || [];
          addressSelect.textContent = '';
          addresses.forEach(function (address) {
            var option = el('option', null, (address.nickname || address.label) + ' — ' + address.address);
            option.value = address.id;
            addressSelect.appendChild(option);
          });

          if (addresses.length === 0) {
            if (noAddress) noAddress.hidden = false;
            addressSelect.disabled = true;
          } else {
            if (noAddress) noAddress.hidden = true;
            addressSelect.disabled = false;
            // A default address is the answer most people want; picking it for
            // them is one less tap on a phone.
            var preferred = addresses.filter(function (address) {
              return address.isDefault || address.is_default;
            })[0];
            if (preferred) addressSelect.value = preferred.id;
          }

          paint();
        })
        .catch(function (error) {
          if (cartState) cartState.textContent = error.message || STRINGS['error'];
        });
    }

    function place() {
      var chosen = document.querySelector('input[name=payment]:checked');

      if (!state.quote) {
        show(status, STRINGS['needAddress'], 'error');
        return;
      }

      placeButton.disabled = true;
      placeButton.textContent = STRINGS['placing'];
      clear(status);

      api('/orders', {
        method: 'POST',
        body: {
          storeId: state.cart.storeId,
          items: state.cart.lines.map(function (line) {
            return { itemId: line.itemId, qty: line.qty };
          }),
          addressId: addressSelect.value,
          paymentMethod: chosen ? chosen.value : 'cod',
          promoId: state.quote.promoId || null,
          note: noteInput ? noteInput.value.trim() : '',
          clientToken: CLIENT_TOKEN
        }
      })
        .then(function (result) {
          if (deliverySection) deliverySection.hidden = true;
          if (quoteSection) quoteSection.hidden = true;
          linesEl.textContent = '';
          if (doneSection) {
            doneSection.hidden = false;
            var body = document.getElementById('done-body');
            if (body) {
              body.textContent = STRINGS['placed'] + ' ' + taka(result.order.total_poisha) + '.';
            }
          }
        })
        .catch(function (error) {
          placeButton.disabled = false;
          placeButton.textContent = STRINGS['place'];

          // A quote that no longer matches is a 409 with the new numbers. The
          // honest response is to re-quote and show the difference, not to
          // retry with the old total.
          if (error.status === 409) {
            show(status, STRINGS['priceChanged'], 'error');
            refreshQuote();
            return;
          }
          show(status, error.message || STRINGS['error'], 'error');
        });
    }

    renderMethods();
    if (addressSelect) addressSelect.addEventListener('change', refreshQuote);
    if (placeButton) placeButton.addEventListener('click', place);

    load();
  }

  /* ----------------------------- order history ---------------------------- */

  function controllerOrders() {
    var list = document.getElementById('orders');
    if (!list) return;
    var stateEl = document.getElementById('state');
    var status = document.getElementById('status');

    function render() {
      list.setAttribute('aria-busy', 'true');
      api('/orders?limit=20')
        .then(function (body) {
          list.setAttribute('aria-busy', 'false');
          var orders = body.data || [];
          if (stateEl) stateEl.hidden = true;

          if (orders.length === 0) {
            if (stateEl) {
              stateEl.hidden = false;
              // "You have not ordered yet" is a different sentence from "your cart
              // is empty", and until R28 both screens used the cart's.
              stateEl.textContent = STRINGS['ordersEmpty'] || STRINGS['empty'];
            }
            return;
          }

          orders.forEach(function (order) {
            var item = el('li');
            var link = el('a', 'order');
            link.href = '/orders/';

            var left = el('div');
            left.appendChild(el('span', null, STRINGS[order.status] || order.status));
            left.appendChild(el('span', 'order__meta', order.delivery_address));
            link.appendChild(left);
            link.appendChild(el('span', 'order__total', taka(order.total_poisha)));

            item.appendChild(link);
            list.appendChild(item);
          });
        })
        .catch(function (error) {
          list.setAttribute('aria-busy', 'false');
          show(status, error.message || STRINGS['error'], 'error');
        });
    }

    render();
  }

  var controllers = { checkout: controllerCheckout, orders: controllerOrders };
  var start = controllers[config.page];
  if (start) start();
})();
