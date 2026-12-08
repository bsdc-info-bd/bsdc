/*
 * BSDC stale-deployment recovery bootstrap.
 *
 * Ships under a stable, unhashed name with `Cache-Control: no-store`, so a
 * document cached from an *earlier* deployment still loads the *current* copy
 * of this file. It compares the build stamp embedded in the document
 * (`<meta name="bsdc-build">`, written from VITE_BUILD_SHA at build time) with
 * the stamp of the deployment currently live (`/build-id.json`, also
 * no-store). When they differ, the document is asking for chunk names that no
 * longer exist — every module script would answer with a 404 HTML page and the
 * site would render with no styles and no content — so it navigates once to
 * the same URL with a cache-busting parameter, which forces a fresh document.
 *
 * Deliberately tiny, dependency-free, and incapable of throwing: a recovery
 * mechanism that can break the page is worse than none. It never reloads more
 * than once per stale stamp (sessionStorage), and it does nothing in local dev
 * builds, where no stamp is pinned.
 */
(function () {
  'use strict';
  try {
    var SHA = /^[0-9a-f]{7,40}$/i;
    var meta = document.querySelector('meta[name="bsdc-build"]');
    var embedded = (meta && meta.getAttribute('content')) || '';
    if (!SHA.test(embedded)) return; // dev build or missing stamp: nothing pinned
    if (sessionStorage.getItem('bsdc-recover:' + embedded)) return; // already healed once

    var here = new URL(location.href);
    if (here.searchParams.has('bsdc_recover')) {
      // Tidy the cache-busting parameter of the hop that just healed us.
      here.searchParams.delete('bsdc_recover');
      history.replaceState(null, '', here.toString());
    }

    fetch('/build-id.json', { cache: 'no-store', headers: { accept: 'application/json' } })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (stamp) {
        var live = stamp && typeof stamp.sha === 'string' ? stamp.sha : '';
        if (!SHA.test(live) || live === embedded) return;
        sessionStorage.setItem('bsdc-recover:' + embedded, live);
        var target = new URL(location.href);
        target.searchParams.set('bsdc_recover', live);
        location.replace(target.toString());
      })
      .catch(function () {
        /* offline or blocked: stay on the page, never spin */
      });
  } catch (error) {
    /* recovery must never break the page */
  }
})();
