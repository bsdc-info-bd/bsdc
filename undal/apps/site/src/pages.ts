/**
 * The public site, prerendered.
 *
 * No framework and no runtime JS: this page has to load on a 3G connection in
 * Sylhet on a mid-range Android, and 9 KB of HTML does that better than 300 KB
 * of hydration. Everything shared — the palette, the strings — is imported from
 * `@undal/shared-ui`, so the marketing page and the app cannot drift apart.
 *
 * Output: `dist/` with `index.html`, `404.html`, `robots.txt`, `tokens.css`.
 */
import {
  BICYCLE_RATE_POISHA_PER_KM,
  COMMISSION_RATE,
  MOTORBIKE_RATE_POISHA_PER_KM,
  POISHA_PER_BDT,
  PUBLIC_ORIGIN,
  SMALL_ORDER_FEE_POISHA,
  SMALL_ORDER_RIDER_SHARE_POISHA,
} from '@undal/shared-config';
import { THEME } from '@undal/shared-ui';
import { t, type Locale } from '@undal/shared-ui';

/**
 * Every number the page prints, derived from the constants the pricing engine
 * uses. Hard-coding "25৳" in copy is exactly how a marketing page and a checkout
 * end up disagreeing, and it is the kind of bug nobody notices for a year.
 */
const NUMBERS = {
  fee: SMALL_ORDER_FEE_POISHA / POISHA_PER_BDT,
  riderShare: SMALL_ORDER_RIDER_SHARE_POISHA / POISHA_PER_BDT,
  commission: Math.round(COMMISSION_RATE * 100),
  motorbike: MOTORBIKE_RATE_POISHA_PER_KM / POISHA_PER_BDT,
  bicycle: BICYCLE_RATE_POISHA_PER_KM / POISHA_PER_BDT,
} as const;

/** Everything on the page, assembled from the real string table. */
function copy(locale: Locale) {
  return {
    title: `${t(locale, 'app.name')} — ${t(locale, 'app.tagline')}`,
    nav: {
      home: t(locale, 'nav.home'),
      orders: t(locale, 'nav.orders'),
      help: t(locale, 'nav.help'),
    },
    signIn: t(locale, 'action.signIn'),
    orderNow: t(locale, 'action.orderNow'),
    emptyTitle: t(locale, 'empty.vendors.title'),
    emptyBody: t(locale, 'empty.vendors.body'),
  };
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The three doors onto the platform. Each has its own logo and its own ink, and
 * the ink here is the same token the app uses for that role.
 */
interface Door {
  key: 'customer' | 'partner' | 'rider';
  brand: 'customer' | 'partner' | 'rider';
  logo: string;
  href: string;
}

/**
 * The three doors onto the platform. Copy lives in `@undal/shared-ui`; only the
 * asset and the destination live here, so a translator never has to edit HTML.
 */
const DOORS: Door[] = [
  { key: 'customer', brand: 'customer', logo: '/brand/undal/customer.jpg', href: 'https://app.undal.bsdc.info.bd/' },
  { key: 'partner', brand: 'partner', logo: '/brand/undal/partner.jpg', href: 'https://partner.undal.bsdc.info.bd/' },
  { key: 'rider', brand: 'rider', logo: '/brand/undal/rider.jpg', href: 'https://rider.undal.bsdc.info.bd/' },
];

function doorCard(door: Door, locale: Locale): string {
  return `
      <article class="door" data-brand="${door.brand}">
        <img class="door__logo" src="${door.logo}" alt="" width="64" height="64" loading="lazy" decoding="async">
        <h2>${escapeHtml(t(locale, `site.door.${door.key}.title`))}</h2>
        <p>${escapeHtml(t(locale, `site.door.${door.key}.body`, NUMBERS))}</p>
        <a class="btn" href="${door.href}">${escapeHtml(t(locale, 'action.getStarted'))}<span class="u-sr-only"> — ${escapeHtml(t(locale, `site.door.${door.key}.title`))}</span></a>
      </article>`;
}

export function page({ locale }: { locale: Locale }): string {
  const text = copy(locale);
  const other: Locale = locale === 'bn' ? 'en' : 'bn';

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(text.title)}</title>
<meta name="description" content="${escapeHtml(text.emptyBody)}">
<meta name="theme-color" content="${THEME.ink}">
<link rel="canonical" href="${PUBLIC_ORIGIN}${locale === 'en' ? '/en/' : '/'}">
<link rel="alternate" hreflang="bn" href="${PUBLIC_ORIGIN}/">
<link rel="alternate" hreflang="en" href="${PUBLIC_ORIGIN}/en/">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<style>
  /* Critical path only: the header and the hero must paint before site.css,
     because on a slow connection the difference is a blank first screen. */
  body { background: var(--u-paper, ${THEME.paper}); }
  .hero { padding: var(--u-8) var(--u-4) var(--u-6); }
</style>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Organization","name":"Undal","url":"${PUBLIC_ORIGIN}","logo":"${PUBLIC_ORIGIN}/brand/undal/customer.jpg","areaServed":"BD"}
</script>
</head>
<body>
<a class="skip" href="#main">${escapeHtml(t(locale, 'a11y.skipToContent'))}</a>
<header class="bar">
  <a class="bar__brand" href="/" aria-label="${escapeHtml(t(locale, 'app.name'))}">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(locale, 'app.name'))}</span>
  </a>
  <nav aria-label="Main">
    <a href="/">${escapeHtml(text.nav.home)}</a>
    <a href="/search/">${escapeHtml(t(locale, 'nav.search'))}</a>
    <a href="/help/">${escapeHtml(text.nav.help)}</a>
    <a href="${other === 'bn' ? '/' : '/en/'}" hreflang="${other}" lang="${other}">${other === 'bn' ? 'বাংলা' : 'English'}</a>
  </nav>
  <a class="btn btn--ghost" href="https://app.undal.bsdc.info.bd/">${escapeHtml(text.signIn)}</a>
</header>

<main id="main">
  <section class="hero">
    <h1>${escapeHtml(text.title)}</h1>
    <p class="hero__lede">${escapeHtml(t(locale, 'app.tagline'))}</p>
    <p class="hero__note">${escapeHtml(text.emptyTitle)} ${escapeHtml(text.emptyBody)}</p>
    <a class="btn btn--lg" href="https://app.undal.bsdc.info.bd/">${escapeHtml(text.orderNow)}</a>
  </section>

  <section class="doors" aria-labelledby="doors-h">
    <h2 id="doors-h" class="u-sr-only">${escapeHtml(t(locale, 'site.doors'))}</h2>${DOORS.map((door) => doorCard(door, locale)).join('')}
  </section>

  <section class="facts" aria-labelledby="facts-h">
    <h2 id="facts-h">${escapeHtml(t(locale, 'site.why'))}</h2>
    <ul>
      <li>${escapeHtml(t(locale, 'site.fact.cod'))}</li>
      <li>${escapeHtml(
        t(locale, 'site.fact.smallOrder', { fee: NUMBERS.fee, rider: NUMBERS.riderShare }),
      )}</li>
      <li>${escapeHtml(t(locale, 'site.fact.signIn'))}</li>
    </ul>
  </section>
</main>

<footer class="foot">
  <p>© ${new Date().getFullYear()} ${escapeHtml(t(locale, 'app.name'))} · BSDC</p>
  <nav aria-label="${escapeHtml(t(locale, 'a11y.legalNav'))}">
    <a href="/terms/">${escapeHtml(t(locale, 'legal.terms'))}</a>
    <a href="/privacy/">${escapeHtml(t(locale, 'legal.privacy'))}</a>
    <a href="/help/">${escapeHtml(t(locale, 'nav.help'))}</a>
  </nav>
</footer>
</body>
</html>
`;
}

const SITE_CSS = `/* Page chrome for the public site. Every colour is a token. */
.skip { position: absolute; left: -9999px; }
.skip:focus { left: var(--u-4); top: var(--u-4); z-index: 10; background: var(--u-surface); padding: var(--u-2) var(--u-3); border-radius: var(--u-r-md); }

.bar {
  display: flex; align-items: center; gap: var(--u-4); flex-wrap: wrap;
  padding: var(--u-3) var(--u-4);
  background: var(--u-surface); border-bottom: 1px solid var(--u-line);
  position: sticky; top: 0; z-index: 5;
}
.bar__brand { display: inline-flex; align-items: center; gap: var(--u-2); font-family: var(--u-font-display); font-weight: 600; text-decoration: none; }
.bar__brand img { border-radius: var(--u-r-sm); }
.bar nav { display: flex; gap: var(--u-4); margin-inline-start: auto; }
.bar nav a { text-decoration: none; color: var(--u-ink-soft); min-height: var(--u-tap); display: inline-flex; align-items: center; }
.bar nav a:hover { color: var(--u-ink); }

.btn {
  display: inline-flex; align-items: center; justify-content: center;
  min-height: var(--u-tap); padding: 0 var(--u-4);
  border-radius: var(--u-r-pill); border: 1px solid transparent;
  background: var(--u-ink); color: var(--u-paper);
  font-weight: 600; text-decoration: none;
  transition: transform var(--u-dur-fast) var(--u-ease), box-shadow var(--u-dur-fast) var(--u-ease);
}
.btn:hover { transform: translateY(-1px); box-shadow: var(--u-shadow-2); }
.btn--ghost { background: transparent; color: var(--u-ink); border-color: var(--u-line-strong); }
.btn--lg { min-height: 52px; padding: 0 var(--u-6); font-size: 1.0625rem; }

.hero { max-width: 60rem; margin: 0 auto; }
.hero__lede { color: var(--u-ink-soft); max-width: 32rem; }
.hero__note { color: var(--u-ink-soft); font-size: 0.875rem; max-width: 32rem; }

.doors { display: grid; gap: var(--u-4); padding: var(--u-6) var(--u-4); max-width: 60rem; margin: 0 auto; }
@media (min-width: 48em) { .doors { grid-template-columns: repeat(3, 1fr); } }
.door {
  display: flex; flex-direction: column; gap: var(--u-2);
  padding: var(--u-5); border-radius: var(--u-r-lg);
  background: var(--u-surface); border: 1px solid var(--u-line);
  box-shadow: var(--u-shadow-1);
}
.door__logo { border-radius: var(--u-r-md); object-fit: cover; }
.door p { color: var(--u-ink-soft); margin-bottom: var(--u-4); }
.door .btn { margin-top: auto; align-self: flex-start; }
.door[data-brand='partner'] .btn { background: var(--u-partner); }
.door[data-brand='rider'] .btn { background: var(--u-rider); }
.door[data-brand='customer'] .btn { background: var(--u-customer); }

.facts { max-width: 60rem; margin: 0 auto; padding: var(--u-6) var(--u-4) var(--u-10); }
.facts ul { padding-inline-start: var(--u-5); }
.facts li { margin-bottom: var(--u-2); }

.foot {
  display: flex; gap: var(--u-4); flex-wrap: wrap; justify-content: space-between;
  padding: var(--u-5) var(--u-4); border-top: 1px solid var(--u-line);
  color: var(--u-ink-soft); font-size: 0.875rem;
}
.foot nav { display: flex; gap: var(--u-4); }
`;

export const NOT_FOUND = (locale: Locale): string => `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t(locale, 'error.notFound'))} — ${escapeHtml(t(locale, 'app.name'))}</title>
<link rel="stylesheet" href="/tokens.css">
<style>main{max-width:32rem;margin:15vh auto;padding:0 var(--u-4)}</style>
</head><body><main>
<h1>${escapeHtml(t(locale, 'error.notFound'))}</h1>
<p>${escapeHtml(t(locale, 'empty.vendors.body'))}</p>
<a class="btn" href="/">${escapeHtml(t(locale, 'nav.home'))}</a>
</main></body></html>
`;

export { DOORS, SITE_CSS };
