/**
 * Writes the prerendered site to `dist/`.
 *
 * Kept separate from `pages.ts` so the page builders are importable by tests
 * without touching the filesystem.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PUBLIC_ORIGIN, WORKER_ORIGINS } from '@undal/shared-config';
import { LOCALES } from '@undal/shared-ui';
import { NOT_FOUND, SITE_CSS, page } from './pages.js';
import { AUTH_CSS, accountPage, onboardingPage, signInPage, signUpPage } from './auth-pages.js';
import { vendorKycPage, vendorStorePage } from './vendor-pages.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = join(here, '..', 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'en'), { recursive: true });

writeFileSync(join(dist, 'index.html'), page({ locale: 'bn' }));
writeFileSync(join(dist, 'en', 'index.html'), page({ locale: 'en' }));
writeFileSync(join(dist, '404.html'), NOT_FOUND('bn'));

// Auth and onboarding. Bengali is the default at the root, English under /en/.
// `noindex` on every one of these: a sign-in page in a search result is noise
// that outranks a real store page.
/**
 * Firebase's public web identifiers.
 *
 * A Firebase *API key* is an identifier, not a secret — Google's own docs say so,
 * and every Firebase web app ships it. It is read from the deploy environment so
 * that moving projects is a secret change rather than a commit.
 *
 * When it is absent the placeholders are left in place and the build says so
 * loudly. The pages then fail at the first sign-in attempt with a clear message
 * instead of shipping a form that silently calls `?key=`. A build that pretends
 * to have configuration it does not have is worse than one that complains.
 */
const FIREBASE_PROJECT = process.env['UNDAL_FIREBASE_PROJECT_ID'] ?? '';
const FIREBASE_API_KEY = process.env['UNDAL_FIREBASE_API_KEY'] ?? '';

const configured = FIREBASE_PROJECT.length > 0 && FIREBASE_API_KEY.length > 0;
if (!configured) {
  console.warn(
    'site: UNDAL_FIREBASE_PROJECT_ID / UNDAL_FIREBASE_API_KEY are not set.\n' +
      '      The auth pages will be built with placeholders and cannot sign anyone in.',
  );
}

/** Replace the build-time placeholders with the real values. */
const configure = (html: string): string =>
  html
    .replaceAll('__FIREBASE_PROJECT_ID__', FIREBASE_PROJECT || 'missing-project')
    .replaceAll('__FIREBASE_API_KEY__', FIREBASE_API_KEY || 'missing-api-key');

for (const locale of ['bn', 'en'] as const) {
  const prefix = locale === 'en' ? join(dist, 'en') : dist;
  for (const directory of ['signin', 'signup', 'onboarding', 'account', 'vendor/store', 'vendor/kyc']) {
    mkdirSync(join(prefix, directory), { recursive: true });
  }
  writeFileSync(join(prefix, 'signin', 'index.html'), configure(signInPage(locale)));
  writeFileSync(join(prefix, 'signup', 'index.html'), configure(signUpPage(locale)));
  writeFileSync(join(prefix, 'onboarding', 'index.html'), configure(onboardingPage(locale)));
  writeFileSync(join(prefix, 'account', 'index.html'), configure(accountPage(locale)));
  writeFileSync(join(prefix, 'vendor', 'store', 'index.html'), configure(vendorStorePage(locale)));
  writeFileSync(join(prefix, 'vendor', 'kyc', 'index.html'), configure(vendorKycPage(locale)));
}

/**
 * Fail only when this build is going to be *published* without configuration.
 *
 * CI builds the site to prove the page builder works; it has no secrets and must
 * not need them. The deploy workflow sets `UNDAL_REQUIRE_FIREBASE=1` because a
 * published site whose sign-in form calls `?key=missing-api-key` is worse than a
 * failed deploy: it looks live and does nothing.
 */
if (!configured && process.env['UNDAL_REQUIRE_FIREBASE'] === '1') {
  console.error(
    'site: UNDAL_REQUIRE_FIREBASE=1 but the Firebase project or API key is missing.\n' +
      '      Add FIREBASE_PROJECT_ID and FIREBASE_API_KEY to the Actions secrets.',
  );
  process.exit(1);
}
writeFileSync(join(dist, 'site.css'), SITE_CSS);
writeFileSync(join(dist, 'auth.css'), AUTH_CSS);

// The auth controller is a real file, not an inline script, so the CSP can stay
// `script-src 'self'`. Copied verbatim from `src/` — it is written for the
// browser and has no build step.
writeFileSync(
  join(dist, 'auth.js'),
  readFileSync(fileURLToPath(new URL('./auth-client.js', import.meta.url)), 'utf8'),
);

// The vendor controller, copied the same way and for the same reason.
writeFileSync(
  join(dist, 'vendor.js'),
  readFileSync(fileURLToPath(new URL('./vendor-client.js', import.meta.url)), 'utf8'),
);

// The token file is copied verbatim: one source of truth for the palette.
// `here` is `apps/site/src/`; up three levels reaches the `undal/` root.
const tokens = readFileSync(
  fileURLToPath(new URL('../../../packages/shared-ui/src/tokens.css', import.meta.url)),
  'utf8',
);
writeFileSync(join(dist, 'tokens.css'), tokens);

writeFileSync(
  join(dist, 'robots.txt'),
  ['User-agent: *', 'Allow: /', 'Disallow: /api/', `Sitemap: ${PUBLIC_ORIGIN}/sitemap.xml`, ''].join('\n'),
);

writeFileSync(
  join(dist, 'sitemap.xml'),
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${PUBLIC_ORIGIN}/</loc></url>`,
    `  <url><loc>${PUBLIC_ORIGIN}/en/</loc></url>`,
    '</urlset>',
    '',
  ].join('\n'),
);

// Cloudflare Pages reads `_headers`. The site is static, so the only things that
// need stating are that nothing may be sniffed, framed, or fetched from a third
// party — the visitor's location is never sent to anyone but `core`.
writeFileSync(
  join(dist, '_headers'),
  [
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: geolocation=(self), camera=(), microphone=()',
    "  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline';",
    // Firebase's identity toolkit is the only third party the site may call:
    // it is how a password becomes an ID token. Nothing else leaves the origin.
    // `img-src` and `connect-src` now include the two upload hosts: the browser
    // posts the file straight to storage, never through the Worker, so the
    // bytes never appear in an edge log. Nothing else is reachable.
    `  script-src 'self'; img-src 'self' data: https://i.ibb.co https://res.cloudinary.com; connect-src 'self' ${WORKER_ORIGINS.core} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.imgbb.com https://api.cloudinary.com; frame-src 'self' https://*.firebaseapp.com`,
    '',
  ].join('\n'),
);

console.log(`site: built ${LOCALES.length} locales into ${dist}`);
