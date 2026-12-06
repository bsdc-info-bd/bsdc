/**
 * Command map formatting — digits, money and elapsed time.
 *
 * Three rules, all of them BD-specific and all of them things that look like
 * styling choices and are not:
 *
 *   * **Bengali digits when the page is Bengali.** `০১২৩৪৫৬৭৮৯`. An operator
 *     scanning a count of riders reads the numeral they read everywhere else; a
 *     mixed list is a list that has to be translated in the head.
 *   * **Money is stored in poisha and shown in taka.** Every total in the platform
 *     is an integer of poisha (`07` §2: no floats, no rounding drift at the 1-paisa
 *     boundary). This file is the *only* place in the operator surface where that
 *     integer becomes a decimal, and it does so by integer division and a two-digit
 *     remainder — not by `toFixed` on a float that was already wrong.
 *   * **Age is coarse, then coarser.** Under a minute it is seconds; above that it
 *     is whole minutes. "1m 43s" invites arithmetic; "1m" tells an operator whether
 *     a rider is fresh or gone.
 */
(function () {
  'use strict';

  var BENGALI = '\u09E6\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF';

  var config = { locale: 'bn', strings: {} };

  function configure(next) {
    if (next) {
      config.locale = next.locale || 'bn';
      config.strings = next.strings || {};
    }
  }

  function num(value) {
    var text = String(value === null || value === undefined ? 0 : value);
    if (config.locale !== 'bn') return text;
    return text.replace(/[0-9]/g, function (digit) {
      return BENGALI.charAt(Number(digit));
    });
  }

  function text(key, params) {
    var template = config.strings[key];
    if (template === undefined) return key;
    return String(template).replace(/\{(\w+)\}/g, function (_match, name) {
      var value = params && params[name];
      return value === undefined ? '{' + name + '}' : String(value);
    });
  }

  /**
   * Integer poisha → a display string.
   *
   * `124050` becomes `৳১,২৪০.৫০` in Bengali and `Tk 1,240.50` in English. Grouping
   * is the South Asian lakh/crore style for Bengali (`১,২৪০` is one thousand two
   * hundred forty; `১,২৪,০৫০` would be one lakh twenty-four thousand) — the grouping
   * matters once an operator reads a day's takings, so it is applied properly rather
   * than left to `toLocaleString`, which varies by ICU build in the Workers runtime.
   *
   * A negative amount is possible in the data — a refund can exceed a delivery fee —
   * and keeps its sign. `—` (em dash) is "no value", which is not the same as zero:
   * a COD total of ৳0 is a real order, a missing total is a broken join.
   */
  function taka(poisha) {
    if (poisha === null || poisha === undefined || Number.isNaN(Number(poisha))) return '—';

    var value = Number(poisha);
    var negative = value < 0;
    var absolute = Math.abs(value);

    var whole = Math.floor(absolute / 100);
    var paisa = absolute % 100;

    var grouped = String(whole).replace(/^(\d+?)((?:,\d\d\d)*)$/, function (_m, lead, tail) {
      return lead + tail;
    });

    // South Asian grouping: last three digits, then pairs. `1234567` -> `12,34,567`.
    var digits = String(whole);
    var last = digits.slice(-3);
    var rest = digits.slice(0, -3);
    if (rest) {
      rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
      grouped = rest + ',' + last;
    } else {
      grouped = last;
    }

    var shown = String(grouped);
    if (paisa !== 0) shown += '.' + (paisa < 10 ? '0' : '') + String(paisa);

    var rendered = num(shown);
    var prefix = config.locale === 'bn' ? '\u09F3' : 'Tk ';
    return (negative ? '-' : '') + prefix + rendered;
  }

  function agoFrom(seconds) {
    if (seconds === null || seconds === undefined) return text('map.never');
    if (seconds < 60) return num(Math.round(seconds)) + (config.locale === 'bn' ? ' \u09B8\u09C7' : 's');
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return num(minutes) + (config.locale === 'bn' ? ' \u09AE\u09BF' : 'm');
    // Over an hour a rider is not "90m stale", they are "1h 30m" — the only place
    // two units earn their keep, because a stale rider from the start of the shift
    // is a different problem from one who dropped off ten minutes ago.
    var hours = Math.floor(minutes / 60);
    var remainder = minutes % 60;
    return num(hours) + (config.locale === 'bn' ? ' \u0998' : 'h') + (remainder ? ' ' + num(remainder) + (config.locale === 'bn' ? ' \u09AE\u09BF' : 'm') : '');
  }

  window.UndalFmt = {
    configure: configure,
    num: num,
    text: text,
    taka: taka,
    agoFrom: agoFrom,
  };
})();
