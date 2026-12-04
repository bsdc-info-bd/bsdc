/**
 * Undal auth controllers — served as `/auth.js`, ~5 KB, no framework.
 *
 * Why hand-written instead of the Firebase SDK: the SDK is 120 KB before you
 * gzip it, this page has to load on a 3G connection, and every call it makes
 * goes through four endpoints. The trade is that the token lives in memory for
 * the life of the tab (and in `sessionStorage`, which dies with the tab) rather
 * than being silently refreshed forever — correct for a phone shared by a
 * household.
 *
 * Loaded with `defer` from every auth page. The page says which controller to
 * run and which strings to use via `#undal-page-config`, so the JS never carries
 * a Bengali string of its own.
 */
(function () {
  'use strict';

  var config = readConfig();
  if (!config) return;

  var ENDPOINT = config.endpoint;
  var STRINGS = config.strings || {};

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

  function projectId() {
    var meta = document.querySelector('meta[name="undal-firebase"]');
    return meta ? meta.getAttribute('content') : '';
  }

  function apiKey() {
    var meta = document.querySelector('meta[name="undal-apitoken"]');
    return meta ? meta.getAttribute('content') : '';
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

  /** A friendlier sentence than Firebase's error code, in the page's language. */
  function readable(code) {
    if (code === 'EMAIL_EXISTS') return STRINGS['errorExists'];
    if (code === 'EMAIL_NOT_FOUND' || code === 'INVALID_PASSWORD' || code === 'INVALID_LOGIN_CREDENTIALS') {
      return STRINGS['errorCredentials'];
    }
    if (code === 'WEAK_PASSWORD') return STRINGS['errorWeak'];
    if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER') return STRINGS['errorTooMany'];
    if (code === 'USER_DISABLED') return STRINGS['errorDisabled'];
    if (code === 'NETWORK_FAILED') return STRINGS['errorNetwork'];
    return STRINGS['errorGeneric'];
  }

  function firebase(path, payload) {
    return fetch(
      'https://identitytoolkit.googleapis.com/v1/accounts:' + path + '?key=' + encodeURIComponent(apiKey()),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }
    ).then(function (response) {
      return response.json().then(function (body) {
        if (response.ok) return body;
        var code = body && body.error && body.error.message ? body.error.message : 'UNKNOWN';
        throw new Error(readable(code));
      });
    });
  }

  function api(path, options) {
    var token = sessionStorage.getItem('undal.token');
    if (!token) {
      window.location.href = '/signin/';
      return Promise.reject(new Error('no session'));
    }
    return fetch(ENDPOINT + '/v1' + path, {
      method: (options && options.method) || 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: options && options.body ? JSON.stringify(options.body) : undefined
    }).then(function (response) {
      return response.json().then(function (body) {
        if (response.status === 401 || response.status === 403) {
          sessionStorage.removeItem('undal.token');
          if (response.status === 401) {
            window.location.href = '/signin/';
            throw new Error('session');
          }
        }
        if (!response.ok) {
          throw new Error((body.error && body.error.message) || STRINGS['errorGeneric']);
        }
        return body;
      });
    });
  }

  function openSession(token, provider) {
    sessionStorage.setItem('undal.token', token);
    return fetch(ENDPOINT + '/v1/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ provider: provider })
    }).then(function (response) {
      return response.json().then(function (body) {
        if (!response.ok) throw new Error(STRINGS['errorSession']);
        return body;
      });
    });
  }

  /* -------------------------------- sign in ------------------------------- */

  function controllerSignIn() {
    var form = document.getElementById('signin');
    var status = document.getElementById('status');
    var submit = form ? form.querySelector('button[type=submit]') : null;
    if (!form) return;

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clear(status);
      submit.disabled = true;

      firebase('signInWithPassword', {
        email: form.email.value.trim(),
        password: form.password.value,
        returnSecureToken: true
      })
        .then(function (result) {
          return openSession(result.idToken, 'password');
        })
        .then(function (result) {
          var onboarding = result.profile && result.profile.onboarding;
          window.location.href = onboarding && onboarding.complete ? '/account/' : '/onboarding/';
        })
        .catch(function (error) {
          show(status, error.message, 'error');
          submit.disabled = false;
        });
    });

    // OAuth: redirect to the project's auth handler. Firebase completes the
    // popup and returns to /auth/callback/, which exchanges for a session.
    Array.prototype.forEach.call(document.querySelectorAll('[data-provider]'), function (button) {
      button.addEventListener('click', function () {
        var provider = button.getAttribute('data-provider');
        var project = projectId();
        if (!project) {
          show(status, STRINGS['errorOauth'], 'error');
          return;
        }
        window.location.href =
          'https://' + project + '.firebaseapp.com/__/auth/handler' +
          '?provider=' + encodeURIComponent(provider) +
          '&continueUrl=' + encodeURIComponent(window.location.origin + '/auth/callback/');
      });
    });
  }

  /* -------------------------------- sign up ------------------------------- */

  function controllerSignUp() {
    var form = document.getElementById('signup');
    var status = document.getElementById('status');
    var submit = form ? form.querySelector('button[type=submit]') : null;
    if (!form) return;

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clear(status);

      var name = form.name.value.trim();
      var phone = form.phone.value.trim();
      if (name.length < 2) {
        show(status, STRINGS['errorName'], 'error');
        return;
      }
      if (!/^(\+?880|0)1[3-9]\d{8}$/.test(phone.replace(/[\s()-]/g, ''))) {
        show(status, STRINGS['errorPhone'], 'error');
        return;
      }

      submit.disabled = true;

      firebase('signUp', {
        email: form.email.value.trim(),
        password: form.password.value,
        returnSecureToken: true
      })
        .then(function (result) {
          return openSession(result.idToken, 'password').then(function (session) {
            return api('/me', { method: 'PATCH', body: { displayName: name, phone: phone } }).then(
              function () {
                return session;
              }
            );
          });
        })
        .then(function () {
          window.location.href = '/onboarding/';
        })
        .catch(function (error) {
          show(status, error.message, 'error');
          submit.disabled = false;
        });
    });
  }

  /* ------------------------------ onboarding ------------------------------ */

  function controllerOnboarding() {
    var form = document.getElementById('location');
    var status = document.getElementById('status');
    var gpsHint = document.getElementById('gps-hint');
    var useGps = document.getElementById('use-gps');
    var latField = document.getElementById('lat');
    var lngField = document.getElementById('lng');
    var source = 'search';
    if (!form) return;

    if (useGps) {
      useGps.addEventListener('click', function () {
        if (!navigator.geolocation) {
          show(status, STRINGS['gpsUnsupported'], 'error');
          return;
        }
        gpsHint.textContent = STRINGS['locating'];
        navigator.geolocation.getCurrentPosition(
          function (position) {
            latField.value = position.coords.latitude.toFixed(6);
            lngField.value = position.coords.longitude.toFixed(6);
            source = 'gps';
            gpsHint.textContent = STRINGS['gpsDone'];

            // Check the polygon before the customer fills in the rest of the
            // form: "we do not deliver here" belongs now, not at checkout.
            fetch(
              ENDPOINT + '/v1/serviceability?lat=' +
                position.coords.latitude + '&lng=' + position.coords.longitude
            )
              .then(function (response) {
                return response.json();
              })
              .then(function (result) {
                if (!result.serviceable) {
                  show(status, STRINGS['outsideArea'], 'error');
                } else {
                  show(status, STRINGS['available'] + ' ' + (result.zoneName || ''), 'info');
                }
              });
          },
          function (error) {
            gpsHint.textContent =
              error && error.code === 1 ? STRINGS['gpsDenied'] : STRINGS['gpsFailed'];
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
        );
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clear(status);

      if (!latField.value || !lngField.value) {
        show(status, STRINGS['needPin'], 'error');
        return;
      }

      api('/me/addresses', {
        method: 'POST',
        body: {
          source: source,
          address: form.address.value.trim(),
          lat: parseFloat(latField.value),
          lng: parseFloat(lngField.value),
          label: form.label.value,
          isDefault: true
        }
      })
        .then(function () {
          window.location.href = '/account/';
        })
        .catch(function (error) {
          show(status, error.message, 'error');
        });
    });
  }

  /* -------------------------------- account ------------------------------- */

  function controllerAccount() {
    var greeting = document.getElementById('greeting');
    var list = document.getElementById('addresses');
    var empty = document.getElementById('address-empty');
    if (!greeting) return;

    api('/me')
      .then(function (profile) {
        greeting.textContent = profile.displayName + ' · ' + profile.phone;
        greeting.hidden = false;
        return api('/me/addresses');
      })
      .then(function (payload) {
        var addresses = payload.data || [];
        if (addresses.length === 0) {
          empty.hidden = false;
          return;
        }
        addresses.forEach(function (address) {
          var item = document.createElement('li');
          item.className = 'address';
          var label = document.createElement('strong');
          label.textContent = address.address;
          var meta = document.createElement('p');
          meta.className = 'field__hint';
          meta.textContent = address.label + (address.isDefault ? ' · ' + STRINGS['isDefault'] : '');
          item.appendChild(label);
          item.appendChild(meta);
          list.appendChild(item);
        });
      })
      .catch(function (error) {
        show(greeting, error.message || STRINGS['errorNetwork'], 'error');
      });
  }

  var controllers = {
    signin: controllerSignIn,
    signup: controllerSignUp,
    onboarding: controllerOnboarding,
    account: controllerAccount
  };

  var start = controllers[config.page];
  if (start) start();
})();
