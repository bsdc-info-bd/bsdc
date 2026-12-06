/**
 * Undal vendor controller — served as `/vendor.js`.
 *
 * Two screens: the store draft (with the weekly hours editor) and KYC documents.
 * No framework, no build step, no inline script — the page carries `script-src
 * 'self'` and this file is the whole of the behaviour.
 *
 * The hours rule is evaluated *here as well as* on the Worker. Not because the
 * browser is trusted — it is not, and the Worker re-checks — but because a
 * vendor who types 09:00–12:00 deserves to see "that day is under 4 hours"
 * before they press submit, not after. The logic below is a direct reading of
 * `validateSchedule` in `packages/shared-math/src/schedule.ts`, and
 * `vendor-client.test.ts` asserts the same cases both ways, so the two cannot
 * drift apart without a failing test.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};
  var DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];
  var MIN_DAY_MINUTES = 240;
  var MIN_DAYS = 5;
  var MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
  var ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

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

  function show(element, message, kind) {
    if (!element) return;
    element.textContent = message;
    if (kind) element.setAttribute('data-kind', kind);
    element.hidden = false;
  }

  function clear(element) {
    if (element) element.hidden = true;
  }

  function api(path, options) {
    var token = sessionStorage.getItem('undal.token');
    if (!token) {
      window.location.href = '/signin/';
      return Promise.reject(new Error('no session'));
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
          throw new Error((body.error && body.error.message) || STRINGS['errorGeneric']);
        }
        return body;
      });
    });
  }

  /* --------------------------- the hours rule ---------------------------- */

  /** `"09:30"` → 570. A malformed clock is `null`, never `NaN`. */
  function parseClock(value) {
    var match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  /**
   * Read the week from the form and evaluate it.
   *
   * Mirrors `validateSchedule`: a closed day contributes nothing; an open day
   * contributes its window, a window of zero length is a problem rather than a
   * silent zero, and `to <= from` is read as crossing midnight (a chotpoti
   * stall open 18:00–02:00 is a real business, not a typo).
   */
  function readWeek(form) {
    var week = {};
    var problems = {};

    DAYS.forEach(function (day) {
      var open = form['open-' + day].checked;
      var from = parseClock(form['from-' + day].value);
      var to = parseClock(form['to-' + day].value);
      week[day] = { open: open, from: from, to: to };

      if (!open) return;
      if (from === null || to === null) {
        problems[day] = STRINGS['problemBadClock'];
        return;
      }
      var minutes = to > from ? to - from : to === from ? 0 : 24 * 60 - from + to;
      week[day].minutes = minutes;
      if (minutes === 0) problems[day] = STRINGS['problemZero'];
      else if (minutes < MIN_DAY_MINUTES) problems[day] = STRINGS['problemShort'];
    });

    var openDays = DAYS.filter(function (day) {
      return week[day].open && !problems[day] && week[day].minutes > 0;
    }).length;
    var totalMinutes = DAYS.reduce(function (sum, day) {
      return sum + (week[day].open && !problems[day] ? week[day].minutes || 0 : 0);
    }, 0);

    return { week: week, problems: problems, openDays: openDays, totalMinutes: totalMinutes };
  }

  function clock(minutes) {
    var hours = Math.floor(minutes / 60);
    var rest = minutes % 60;
    return (hours < 10 ? '0' : '') + hours + ':' + (rest < 10 ? '0' : '') + rest;
  }

  /** The wire shape the Worker expects: `{ open, from, to }` as strings. */
  function toPayload(week) {
    var schedule = {};
    DAYS.forEach(function (day) {
      var entry = week[day];
      schedule[day] = {
        open: Boolean(entry.open),
        from: entry.from === null ? '00:00' : clock(entry.from),
        to: entry.to === null ? '00:00' : clock(entry.to)
      };
    });
    return schedule;
  }

  function renderHours(form) {
    var result = readWeek(form);
    DAYS.forEach(function (day) {
      var node = document.querySelector('[data-problem="' + day + '"]');
      if (!node) return;
      if (result.problems[day]) show(node, result.problems[day], 'error');
      else clear(node);
    });

    var summary = document.getElementById('hours-summary');
    if (summary) {
      var hours = Math.round((result.totalMinutes / 60) * 10) / 10;
      var text = String(STRINGS['hoursSummary'] || '{days}d {hours}h')
        .replace('{days}', String(result.openDays))
        .replace('{hours}', String(hours));
      if (result.openDays < MIN_DAYS) {
        // Two sentences, each translated whole. Concatenating a fragment would
        // produce broken Bangla word order the day the wording changes.
        show(summary, text + ' ' + STRINGS['hoursNeedsDays'], 'error');
      } else {
        show(summary, text, 'ok');
      }
    }
    return result;
  }

  /* ------------------------------- uploads -------------------------------- */

  /**
   * Ask the Worker for a target, then post the file straight to it.
   *
   * The bytes never touch the Worker: a 10 MB document would spend the request
   * budget and leave a copy of someone's trade licence in an edge log. imgbb
   * takes a multipart body with the key in it; Cloudinary takes a signed
   * multipart body. Both return a URL, which is what the form stores.
   */
  function upload(file, purpose) {
    if (ALLOWED_TYPES.indexOf(file.type) === -1) {
      return Promise.reject(new Error(STRINGS['uploadOnlyImages']));
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return Promise.reject(new Error(STRINGS['uploadTooLarge']));
    }

    return api('/me/uploads/sign', {
      method: 'POST',
      body: { purpose: purpose, contentType: file.type, bytes: file.size }
    }).then(function (target) {
      var data = new FormData();
      Object.keys(target.fields).forEach(function (name) {
        data.append(name, target.fields[name]);
      });
      data.append('file', file);

      return fetch(target.endpoint, { method: 'POST', body: data }).then(function (response) {
        return response.json().then(function (body) {
          if (!response.ok) throw new Error(STRINGS['errorGeneric']);
          // imgbb nests the URL under `data`; Cloudinary returns `secure_url`.
          var url =
            (body.data && (body.data.url || body.data.display_url)) || body.secure_url || '';
          if (!url) throw new Error(STRINGS['errorGeneric']);
          return url;
        });
      });
    });
  }

  function wireUpload(input, note) {
    if (!input) return;
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      clear(note);
      input.disabled = true;
      upload(file, input.getAttribute('data-purpose'))
        .then(function (url) {
          input.setAttribute('data-url', url);
          show(note, STRINGS['uploaded'], 'ok');
        })
        .catch(function (error) {
          input.removeAttribute('data-url');
          show(note, error.message || STRINGS['errorNetwork'], 'error');
        })
        .then(function () {
          input.disabled = false;
        });
    });
  }

  /* ---------------------------- store draft ------------------------------- */

  function controllerVendorStore() {
    var form = document.getElementById('store-draft');
    if (!form) return;
    var status = document.getElementById('status');
    var submit = form.querySelector('button[type=submit]');
    var coordinate = null;

    /* The pickup point. Geolocation is optional: a vendor entering their own
       address on a laptop has no GPS, and refusing the form for that would be
       a bug, not a safety measure. The Worker rejects a draft without a
       coordinate, so the button is the only way to fill it in. */
    var useLocation = document.getElementById('use-location');
    var locationNote = document.getElementById('location-note');
    if (useLocation) {
      useLocation.addEventListener('click', function () {
        if (!navigator.geolocation) {
          show(locationNote, STRINGS['gpsFailed'], 'error');
          return;
        }
        show(locationNote, STRINGS['locating']);
        navigator.geolocation.getCurrentPosition(
          function (position) {
            coordinate = {
              lat: Number(position.coords.latitude.toFixed(6)),
              lng: Number(position.coords.longitude.toFixed(6))
            };
            show(locationNote, STRINGS['locationSet'], 'ok');
          },
          function () {
            show(locationNote, STRINGS['gpsDenied'], 'error');
          },
          { enableHighAccuracy: true, timeout: 10000 }
        );
      });
    }

    DAYS.forEach(function (day) {
      form['open-' + day].addEventListener('change', function () {
        renderHours(form);
      });
      form['from-' + day].addEventListener('input', function () {
        renderHours(form);
      });
      form['to-' + day].addEventListener('input', function () {
        renderHours(form);
      });
    });

    wireUpload(document.getElementById('store-logo'), document.querySelector('[data-upload-note="logo"]'));
    wireUpload(document.getElementById('store-cover'), document.querySelector('[data-upload-note="cover"]'));

    renderHours(form);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clear(status);

      var result = renderHours(form);
      var categories = Array.prototype.slice
        .call(form.querySelectorAll('input[name=category]:checked'))
        .map(function (input) {
          return input.value;
        });

      if (categories.length === 0) {
        show(status, STRINGS['needCategory'], 'error');
        return;
      }
      if (!coordinate) {
        show(status, STRINGS['needLocation'], 'error');
        return;
      }

      var logo = document.getElementById('store-logo');
      var cover = document.getElementById('store-cover');

      var draft = {
        name: form.name.value.trim(),
        type: form.type.value,
        phone: form.phone.value.trim(),
        address: form.address.value.trim(),
        description: form.description.value.trim(),
        prepBaseMinutes: Number(form.prepBaseMinutes.value) || 20,
        coordinate: coordinate,
        schedule: toPayload(result.week),
        categoryIds: categories,
        onDemandOnly: false,
        logoUrl: logo.getAttribute('data-url') || '',
        coverUrl: cover.getAttribute('data-url') || ''
      };

      submit.disabled = true;
      api('/vendor/stores', { method: 'POST', body: draft })
        .then(function (response) {
          var verdict = response.scheduleVerdict || {};
          if (!verdict.valid) {
            // The store *was* created. Say that plainly and say what is still
            // wrong, rather than reporting a failure that did not happen.
            show(status, STRINGS['createdPendingHours'], 'error');
          } else {
            show(status, STRINGS['submitted'], 'ok');
            window.location.href = '/account/';
          }
        })
        .catch(function (error) {
          show(status, error.message || STRINGS['errorNetwork'], 'error');
        })
        .then(function () {
          submit.disabled = false;
        });
    });
  }

  /* --------------------------------- KYC ---------------------------------- */

  function controllerVendorKyc() {
    var form = document.getElementById('kyc');
    if (!form) return;
    var status = document.getElementById('status');
    var submit = form.querySelector('button[type=submit]');
    var fields = config.kycFields || {};

    /** Re-render the file inputs for the chosen document kind. */
    function renderFields() {
      var needed = fields[form.kind.value] || [];
      Array.prototype.slice.call(document.querySelectorAll('[data-doc]')).forEach(function (node) {
        node.hidden = needed.indexOf(node.getAttribute('data-doc')) === -1;
      });
    }

    form.kind.addEventListener('change', renderFields);
    Array.prototype.slice.call(document.querySelectorAll('[data-doc] input')).forEach(function (input) {
      wireUpload(input, document.querySelector('[data-upload-note="' + input.name + '"]'));
    });

    api('/vendor/kyc')
      .then(function (current) {
        var note = document.getElementById('kyc-current');
        if (!note) return;
        if (current.latest) note.textContent = current.latest.status;
      })
      .catch(function () {
        /* A vendor with no submission yet is the normal first visit. */
      });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clear(status);
      submit.disabled = true;

      var payload = { kind: form.kind.value };
      var missing = false;
      (fields[form.kind.value] || []).forEach(function (name) {
        var input = form[name];
        var url = input ? input.getAttribute('data-url') : null;
        if (url) payload[name] = url;
        else missing = true;
      });

      if (missing) {
        show(status, STRINGS['needDocuments'], 'error');
        submit.disabled = false;
        return;
      }

      api('/vendor/kyc', { method: 'POST', body: payload })
        .then(function () {
          show(status, STRINGS['uploaded'], 'ok');
        })
        .catch(function (error) {
          show(status, error.message || STRINGS['errorNetwork'], 'error');
        })
        .then(function () {
          submit.disabled = false;
        });
    });
  }

  var controllers = { 'vendor-store': controllerVendorStore, 'vendor-kyc': controllerVendorKyc };
  var start = controllers[config.page];
  if (start) start();
})();
