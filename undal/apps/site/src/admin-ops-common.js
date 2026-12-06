/**
 * The operator desk's shared plumbing: the token, the status line, and money.
 *
 * In its own file so that the pricing/moderation half and the cases/cash half can
 * both use it without either owning it. The money formatter is the piece worth
 * reading: integer poisha in, lakh-grouped Bengali taka out, and `—` for an amount
 * that is missing rather than zero.
 */
(function () {
  'use strict';

  var BENGALI = '\u09E6\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF';

  function pickConfig() {
    var node = document.getElementById('undal-page-config');
    if (!node) return {};
    try {
      return JSON.parse(node.textContent || '{}');
    } catch (_error) {
      return {};
    }
  }

  var config = pickConfig();
  var ENDPOINT = config.endpoint || '';
  var STRINGS = config.strings || {};
  var LOCALE = config.locale || 'bn';

  function num(value) {
    var text = String(value === null || value === undefined ? 0 : value);
    if (LOCALE !== 'bn') return text;
    return text.replace(/[0-9]/g, function (digit) {
      return BENGALI.charAt(Number(digit));
    });
  }

  function text(key, params) {
    var template = STRINGS[key];
    if (template === undefined) return key;
    return String(template).replace(/\{(\w+)\}/g, function (_match, name) {
      var value = params && params[name];
      return value === undefined ? '{' + name + '}' : String(value);
    });
  }

  /**
   * Integer poisha → the numeral an operator reads.
   *
   * Lakh grouping for Bengali (`১,২৪,০৫০`), because that is how a day's takings
   * are written locally and `124,050` reads as a foreign number. The paisa are
   * dropped when whole: a delivery fee is never fractional and trailing zeros cost
   * a glance on every row.
   */
  function money(poisha) {
    if (poisha === null || poisha === undefined) return '\u2014';
    var value = Number(poisha);
    if (!isFinite(value)) return '\u2014';

    var negative = value < 0;
    var absolute = Math.abs(value);
    var whole = Math.floor(absolute / 100);
    var paisa = absolute % 100;

    var digits = String(whole);
    var last = digits.slice(-3);
    var rest = digits.slice(0, -3);
    var grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last : last;

    var shown = grouped;
    if (paisa !== 0) shown += '.' + (paisa < 10 ? '0' : '') + String(paisa);

    return (negative ? '-' : '') + (LOCALE === 'bn' ? '\u09F3' : 'Tk ') + num(shown);
  }

  /** Whole taka, for a value the engine quotes in BDT. */
  function takaFromBdt(bdt) {
    if (bdt === null || bdt === undefined) return '\u2014';
    return (LOCALE === 'bn' ? '\u09F3' : 'Tk ') + num(String(bdt));
  }

  function agoFrom(seconds) {
    if (seconds === null || seconds === undefined) return '\u2014';
    if (seconds < 60) return num(Math.round(seconds)) + (LOCALE === 'bn' ? ' \u09B8\u09C7' : 's');
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return num(minutes) + (LOCALE === 'bn' ? ' \u09AE\u09BF' : 'm');
    var hours = Math.floor(minutes / 60);
    var rest = minutes % 60;
    return (
      num(hours) +
      (LOCALE === 'bn' ? ' \u0998' : 'h') +
      (rest ? ' ' + num(rest) + (LOCALE === 'bn' ? ' \u09AE\u09BF' : 'm') : '')
    );
  }

  function api(path, options) {
    var token = sessionStorage.getItem('undal.token');
    if (!token) return Promise.reject(new Error('session'));
    var opts = options || {};
    return fetch(ENDPOINT + '/v1' + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }).then(function (response) {
      return response.json().then(function (body) {
        if (response.status === 401) {
          sessionStorage.removeItem('undal.token');
          throw new Error('session');
        }
        if (!response.ok) {
          var failure = new Error((body.error && body.error.message) || text('error.network'));
          failure.status = response.status;
          throw failure;
        }
        return body;
      });
    });
  }

  var statusEl = document.getElementById('status');
  var statusTimer = null;
  function say(message, isError) {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.hidden = false;
    statusEl.setAttribute('data-kind', isError ? 'error' : 'ok');
    if (statusTimer) window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(function () {
      statusEl.hidden = true;
    }, isError ? 9000 : 4500);
  }

  function el(tag, className, value) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function showEmpty(id, message) {
    var node = document.getElementById(id);
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
  }

  function hideEmpty(id) {
    var node = document.getElementById(id);
    if (node) node.hidden = true;
  }


  /**
   * A loader registry, so two files can contribute views to one dispatcher.
   *
   * The panel's tab switcher calls `window.UndalAdminOps.load(view)` and does not
   * know which file owns which view. A direct assignment in the second file would
   * overwrite the first file's handler and silently break the pricing tab.
   */
  var handlers = {};

  function register(views, handler) {
    for (var i = 0; i < views.length; i += 1) handlers[views[i]] = handler;
  }

  function dispatch(view) {
    var handler = handlers[view];
    return handler ? handler(view) : Promise.resolve();
  }

  window.UndalOpsCommon = {
    register: register,
    dispatch: dispatch,
    num: num,
    text: text,
    money: money,
    takaFromBdt: takaFromBdt,
    agoFrom: agoFrom,
    api: api,
    say: say,
    el: el,
    showEmpty: showEmpty,
    hideEmpty: hideEmpty,
    config: config,
  };
})();
