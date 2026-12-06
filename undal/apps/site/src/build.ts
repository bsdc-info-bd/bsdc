/**
 * Writes the prerendered site to `dist/`.
 *
 * Kept separate from `pages.ts` so the page builders are importable by tests
 * without touching the filesystem.
 */
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PUBLIC_ORIGIN, WORKER_ORIGINS } from '@undal/shared-config';
import { LOCALES } from '@undal/shared-ui';
import { NOT_FOUND, SITE_CSS, page } from './pages.js';
import { AUTH_CSS, accountPage, onboardingPage, signInPage, signUpPage } from './auth-pages.js';
import { vendorKycPage, vendorStorePage } from './vendor-pages.js';
import { BROWSE_CATEGORIES, BROWSE_CSS, categoryPage, storePage } from './browse-pages.js';
import { SEARCH_CSS, searchPage } from './search-pages.js';
import { CHECKOUT_CSS, checkoutPage, ordersPage } from './checkout-pages.js';
import { BILLING_CSS, billingPage } from './billing-pages.js';
import { VENDOR_BOARD_CSS, vendorOrdersPage } from './vendor-board-pages.js';
import { ADMIN_CSS, adminPage } from './admin-pages.js';
import { COMMAND_MAP_CSS, commandMapPage } from './command-map-pages.js';
import { INSIGHT_CSS, insightPage } from './insight-pages.js';
import {
  WELL_KNOWN_HEADERS,
  androidPathPrefixes,
  appleAppSiteAssociation,
  assetLinks,
  normalizeFingerprints,
  validateAndroidLinks,
} from './app-links.js';
import { robotsTxt, sitemap } from './seo.js';
import { legalDocuments, legalPage } from './legal-pages.js';

/**
 * The CSP after `default-src`, kept as a value so the line stays readable and so a
 * test can assert the two upload hosts are present.
 */
const CSP_REST =
  "img-src 'self' data: https://i.ibb.co https://res.cloudinary.com; " +
  `connect-src 'self' ${WORKER_ORIGINS.core} https://identitytoolkit.googleapis.com ` +
  'https://securetoken.googleapis.com https://api.imgbb.com https://api.cloudinary.com; ' +
  "frame-src 'self' https://*.firebaseapp.com; " +
  "script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'";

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
    .replaceAll('__FIREBASE_API_KEY__', FIREBASE_API_KEY || 'missing-api-key')
    // The tile template is optional: an empty value leaves the command map with a
    // plain surface and a note saying the overlay still works, which is the
    // designed behaviour rather than a degraded one.
    .replaceAll(
      '__UNDAL_TILE_URL__',
      process.env['UNDAL_TILE_URL'] || '',
    );

for (const locale of ['bn', 'en'] as const) {
  const prefix = locale === 'en' ? join(dist, 'en') : dist;
  for (const directory of [
    'signin',
    'signup',
    'onboarding',
    'account',
    'vendor/store',
    'vendor/kyc',
    'vendor/orders',
    'checkout',
    'orders',
    'earnings',
    'admin',
    'admin/map',
    'admin/insight',
  ]) {
    mkdirSync(join(prefix, directory), { recursive: true });
  }
  writeFileSync(join(prefix, 'signin', 'index.html'), configure(signInPage(locale)));
  writeFileSync(join(prefix, 'signup', 'index.html'), configure(signUpPage(locale)));
  writeFileSync(join(prefix, 'onboarding', 'index.html'), configure(onboardingPage(locale)));
  writeFileSync(join(prefix, 'account', 'index.html'), configure(accountPage(locale)));
  writeFileSync(join(prefix, 'vendor', 'store', 'index.html'), configure(vendorStorePage(locale)));
  writeFileSync(join(prefix, 'vendor', 'kyc', 'index.html'), configure(vendorKycPage(locale)));
  writeFileSync(join(prefix, 'vendor', 'orders', 'index.html'), configure(vendorOrdersPage(locale)));
  writeFileSync(join(prefix, 'checkout', 'index.html'), configure(checkoutPage(locale)));
  writeFileSync(join(prefix, 'orders', 'index.html'), configure(ordersPage(locale)));
  writeFileSync(join(prefix, 'earnings', 'index.html'), configure(billingPage(locale)));
  writeFileSync(join(prefix, 'admin', 'index.html'), configure(adminPage(locale)));
  writeFileSync(join(prefix, 'admin', 'map', 'index.html'), configure(commandMapPage(locale)));
  writeFileSync(join(prefix, 'admin', 'insight', 'index.html'), configure(insightPage(locale)));

  // The four linked documents. They are the same builder for both locales, and they
  // exist because every one of them was a 404 from the home page's footer until R26.
  for (const document of legalDocuments(locale)) {
    mkdirSync(join(prefix, document.slug), { recursive: true });
    writeFileSync(join(prefix, document.slug, 'index.html'), configure(legalPage(document, locale)));
  }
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
/**
 * The brand marks, copied rather than generated.
 *
 * Every page references `/brand/undal/customer.jpg` and the build used to write none of
 * them: a self-hosted build shipped three broken images on its most important screen,
 * and a deploy that only checks HTML would not have noticed. They are real files in
 * `assets/brand/`, cropped from the brand references at 128 px (see
 * `01-monorepo-layout.md`), and a missing one is a build failure rather than a 404.
 */
const BRAND_DIR = join(here, '..', 'assets', 'brand');
const brandFiles = readdirSync(BRAND_DIR).filter((name) => name.endsWith('.jpg'));
if (brandFiles.length === 0) {
  throw new Error(`site: ${BRAND_DIR} has no brand images; every page references three`);
}
mkdirSync(join(dist, 'brand', 'undal'), { recursive: true });
for (const name of brandFiles) {
  copyFileSync(join(BRAND_DIR, name), join(dist, 'brand', 'undal', name));
}
for (const required of ['customer.jpg', 'partner.jpg', 'rider.jpg']) {
  if (!brandFiles.includes(required)) {
    throw new Error(`site: assets/brand/${required} is missing; the home page references it`);
  }
}

writeFileSync(join(dist, 'site.css'), SITE_CSS);
writeFileSync(join(dist, 'auth.css'), AUTH_CSS);
writeFileSync(join(dist, 'browse.css'), BROWSE_CSS);
writeFileSync(join(dist, 'checkout.css'), CHECKOUT_CSS);
writeFileSync(join(dist, 'billing.css'), BILLING_CSS);
writeFileSync(join(dist, 'vendor-board.css'), VENDOR_BOARD_CSS);
writeFileSync(join(dist, 'admin.css'), ADMIN_CSS);
writeFileSync(join(dist, 'command-map.css'), COMMAND_MAP_CSS);
writeFileSync(join(dist, 'insight.css'), INSIGHT_CSS);

/**
 * Browse pages.
 *
 * Every category gets a real page in both languages — 146 categories in the
 * database, 12 of them top-level enough to deserve a crawlable URL — because a
 * category a search engine cannot reach is a category customers arrive at only
 * by tapping. The page is static; `/browse.js` fills in the store list.
 *
 * A store page is prerendered *once per store id seen at build time*, which for
 * a static build means: not at all. `/store/:id` resolves through the Pages
 * `_redirects` to the store shell, which renders the id from its own URL. That
 * keeps the route working for a store approved a minute ago.
 */
const browseDirs: string[] = [];
for (const locale of ['bn', 'en'] as const) {
  const prefix = locale === 'en' ? join(dist, 'en') : dist;
  for (const category of BROWSE_CATEGORIES) {
    const directory = join(prefix, 'category', category.slug);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'index.html'), categoryPage(locale, category.slug));
    browseDirs.push(directory);
  }

  const storeDirectory = join(prefix, 'store', '_');
  mkdirSync(storeDirectory, { recursive: true });
  writeFileSync(join(storeDirectory, 'index.html'), storePage(locale, '__STORE_ID__'));

  // R40: the search screen. One prerendered shell per locale; the query is the URL, so a
  // shared link is the search and nothing has to be built per term.
  mkdirSync(join(prefix, 'search'), { recursive: true });
  writeFileSync(join(prefix, 'search', 'index.html'), searchPage(locale));

  // The category index: every rail entry on one page, so `/category/` is a real
  // destination rather than a 404 when someone types it.
  mkdirSync(join(prefix, 'category'), { recursive: true });
  writeFileSync(
    join(prefix, 'category', 'index.html'),
    categoryPage(locale, BROWSE_CATEGORIES[0]!.slug).replace(
      /<ul class="stores"[\s\S]*?<\/ul>/,
      `<ul class="stores">${BROWSE_CATEGORIES.map(
        (category) =>
          `<li><a class="card" href="${locale === 'en' ? '/en' : ''}/category/${category.slug}/"><span class="card__body"><span class="card__name">${
            locale === 'bn' ? category.nameBn : category.nameEn
          }</span></span></a></li>`,
      ).join('')}</ul>`,
    ),
  );
}

// The auth controller is a real file, not an inline script, so the CSP can stay
// `script-src 'self'`. Copied verbatim from `src/` — it is written for the
// browser and has no build step.
writeFileSync(
  join(dist, 'auth.js'),
  readFileSync(fileURLToPath(new URL('./auth-client.js', import.meta.url)), 'utf8'),
);

// The browse controller, copied the same way.
writeFileSync(
  join(dist, 'browse.js'),
  readFileSync(fileURLToPath(new URL('./browse-client.js', import.meta.url)), 'utf8'),
);

// The search controller and its styles: the query lives in the URL, so one file serves every
// term and a shared link is the search.
writeFileSync(
  join(dist, 'search.js'),
  readFileSync(fileURLToPath(new URL('./search-client.js', import.meta.url)), 'utf8'),
);
writeFileSync(join(dist, 'search.css'), SEARCH_CSS);

// The vendor controller, copied the same way and for the same reason.
writeFileSync(
  join(dist, 'vendor.js'),
  readFileSync(fileURLToPath(new URL('./vendor-client.js', import.meta.url)), 'utf8'),
);

// The order board. Its own file rather than part of `vendor.js`, because the
// board is the screen a kitchen leaves open all day and the menu editor is not.
writeFileSync(
  join(dist, 'vendor-orders.js'),
  readFileSync(fileURLToPath(new URL('./vendor-orders-client.js', import.meta.url)), 'utf8'),
);

// Earnings. `GET /me/invoices` shipped in R23 with a PDF renderer and no screen;
// this is the screen, and it is the same file for a rider and a kitchen because
// the Worker decides what each may see.
writeFileSync(
  join(dist, 'billing.js'),
  readFileSync(fileURLToPath(new URL('./billing-client.js', import.meta.url)), 'utf8'),
);

// The operations panel. One file for three views for the same reason the page is
// one document: an operator moves between them constantly and a reload between
// tabs would lose the slide-over they were reading.
writeFileSync(
  join(dist, 'admin.js'),
  readFileSync(fileURLToPath(new URL('./admin-client.js', import.meta.url)), 'utf8'),
);

// The operator's second half, as a companion to `admin.js`: four files, because
// one crossed the line budget and the seams are real — pricing/moderation (what the
// platform will allow next), cases/cash (money already moved), and payouts (money
// going out, which has its own evidence and its own two pairs of eyes).
for (const [source, output] of [
  ['admin-ops-common.js', 'admin-ops-common.js'],
  ['admin-ops-client.js', 'admin-ops.js'],
  ['admin-ops-cash.js', 'admin-ops-cash.js'],
  ['admin-ops-payouts.js', 'admin-ops-payouts.js'],
  ['admin-ops-statements.js', 'admin-ops-statements.js'],
  // R41: the reporting page's two files. `insight.js` owns the window and the money;
  // `insight-health.js` owns the queue, which is read on a different cadence.
  ['insight-client.js', 'insight.js'],
  ['insight-health.js', 'insight-health.js'],
] as const) {
  writeFileSync(join(dist, output), readFileSync(fileURLToPath(new URL(`./${source}`, import.meta.url)), 'utf8'));
}

// The command map, in six files: the two that are pure (geometry, formatting) are
// loadable by a test with no DOM, and the four that touch it are split by what they
// draw or fetch. Emitted in dependency order, because they are plain `<script>` tags and
// `draw` reads `window.UndalGeo` as it loads.
for (const name of [
  'command-map-geo.js',
  'command-map-fmt.js',
  'command-map-draw.js',
  'command-map-panel.js',
  'command-map-exceptions.js',
  'command-map-client.js',
]) {
  const output = name === 'command-map-client.js' ? 'command-map.js' : name;
  writeFileSync(
    join(dist, output),
    readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8'),
  );
}

// The checkout and order-history controller. One file, because the cart, the
// quote and the order are one flow and splitting them would mean three copies of
// the same `api()` helper.
writeFileSync(
  join(dist, 'checkout.js'),
  readFileSync(fileURLToPath(new URL('./checkout-client.js', import.meta.url)), 'utf8'),
);

// The token file is copied verbatim: one source of truth for the palette.
// `here` is `apps/site/src/`; up three levels reaches the `undal/` root.
const tokens = readFileSync(
  fileURLToPath(new URL('../../../packages/shared-ui/src/tokens.css', import.meta.url)),
  'utf8',
);
writeFileSync(join(dist, 'tokens.css'), tokens);

writeFileSync(join(dist, 'robots.txt'), robotsTxt());

/**
 * The sitemap lists every page that exists in both languages **once**, with its
 * alternates. Store pages are absent on purpose — see `seo.ts` — and the category
 * pages are the crawler's path to them.
 */
writeFileSync(
  join(dist, 'sitemap.xml'),
  sitemap([
    { path: '/', locales: ['bn', 'en'], priority: 1 },
    ...BROWSE_CATEGORIES.map((category) => ({
      path: `/category/${category.slug}/`,
      locales: ['bn', 'en'] as const,
      priority: 0.8,
    })),
    { path: '/orders/', locales: ['bn', 'en'], priority: 0.5 },
    // Earnings is `noindex` in its own head — it is a signed-in page — and so is
    // deliberately absent from this list.
    // The two documents a customer searches for. `privacy` and `licence` are `noindex`
    // in their own head, and a sitemap entry for a `noindex` page is a contradiction a
    // crawler resolves by ignoring the sitemap.
    { path: '/help/', locales: ['bn', 'en'], priority: 0.4 },
    { path: '/terms/', locales: ['bn', 'en'], priority: 0.3 },
  ]),
);

/**
 * App Links. The fingerprints arrive from the deploy environment because they belong
 * to a signing key, not to this repository; when they are absent the file is still
 * written (so the URL does not 404) and the build says exactly what did not happen.
 */
const fingerprints = normalizeFingerprints(
  (process.env['UNDAL_ANDROID_SHA256'] ?? '').split(/\s+/).filter((entry) => entry !== ''),
);
if (fingerprints.rejected.length > 0) {
  // A malformed fingerprint does not fail on a device: Android ignores the whole
  // statement. Failing the build is the only place the mistake is visible.
  throw new Error(
    `site: UNDAL_ANDROID_SHA256 has ${fingerprints.rejected.length} malformed fingerprint(s): ` +
      fingerprints.rejected.join(', ').slice(0, 200),
  );
}
validateAndroidLinks(fingerprints.valid, process.env['UNDAL_REQUIRE_ANDROID_APP_LINKS'] === '1');
if (fingerprints.valid.length === 0) {
  console.warn('::warning title=Android App Links disabled::No signing fingerprints configured; ' +
    'links will open in the browser. Set UNDAL_ANDROID_SHA256 before a mobile rollout.');
}

const linkInput = {
  fingerprints: fingerprints.valid,
  appleTeamId: process.env['UNDAL_APPLE_TEAM_ID'] ?? '',
  appleBundlePrefix: process.env['UNDAL_APPLE_BUNDLE_PREFIX'] || 'bd.info.undal.app',
};
if (linkInput.appleTeamId.trim() === '') {
  console.warn('::warning title=iOS Universal Links disabled::No UNDAL_APPLE_TEAM_ID configured.');
}

mkdirSync(join(dist, '.well-known'), { recursive: true });
writeFileSync(
  join(dist, '.well-known', 'assetlinks.json'),
  `${JSON.stringify(assetLinks(linkInput), null, 2)}\n`,
);
writeFileSync(
  join(dist, '.well-known', 'apple-app-site-association'),
  `${JSON.stringify(appleAppSiteAssociation(linkInput), null, 2)}\n`,
);
console.log(
  `site: app links — ${androidPathPrefixes('customer').length} customer path(s), ` +
    `${fingerprints.valid.length} fingerprint(s)`,
);

/**
 * `_redirects`: `/store/<id>` and `/store/<id>/` are the same page.
 *
 * Cloudflare Pages matches `/store/_/index.html` for a single-segment wildcard,
 * and the prerendered shell reads the id out of `location.pathname`, so a store
 * that was approved a minute ago works without a rebuild.
 */
writeFileSync(
  join(dist, '_redirects'),
  [
    '/store/:id /store/_/index.html 200',
    '/en/store/:id /en/store/_/index.html 200',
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
    // One directive per line, each complete. A CSP split over two indented lines
    // reads as one header to Pages only while nothing is inserted between them —
    // and inserting the well-known block here silently moved `script-src` onto the
    // wrong rule, which is a header no visitor would ever notice was missing.
    `  Content-Security-Policy: default-src 'self'; ${CSP_REST}`,
    // Firebase's identity toolkit is the only third party the site may call: it is
    // how a password becomes an ID token. `img-src` and `connect-src` add the two
    // upload hosts, because the browser posts a file straight to storage and the
    // bytes never appear in an edge log. Nothing else is reachable.
    '',
    // The App Link files must be served *as JSON* from the exact path: Pages guesses
    // by extension, and a file with no extension becomes `application/octet-stream`,
    // which both platforms reject after downloading it.
    WELL_KNOWN_HEADERS,
  ].join('\n'),
);

console.log(`site: built ${LOCALES.length} locales into ${dist}`);
