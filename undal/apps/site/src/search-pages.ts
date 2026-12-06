/**
 * The search screen — R40.
 *
 * A prerendered shell whose whole state lives in the query string (`/search/?q=biryani`), so
 * a shared link is the search. That is the one distribution channel this platform cannot buy:
 * somebody sends a friend "look, they have kacchi" and the friend lands on results.
 *
 * Everything that arrives from the network is a vendor's string, so the controller writes it
 * with `textContent` only. The markup here is static; the results are not.
 */
import { PUBLIC_ORIGIN, WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const SEARCH_CSS = `/* Search. Tokens only. */
.search__box { display: flex; gap: var(--u-2); margin: var(--u-4) 0 var(--u-6); }
.search__input {
  flex: 1; min-width: 0; min-height: var(--u-tap);
  padding: 0 var(--u-3); font: inherit;
  border: 1px solid var(--u-line); border-radius: var(--u-r-md); background: var(--u-surface);
}
.search__hint { color: var(--u-ink-soft); font-size: .875rem; margin: 0 0 var(--u-3); }
.search__section { margin: 0 0 var(--u-6); }
.search__section h2 { font-family: var(--u-font-display); font-size: 1.125rem; margin: 0 0 var(--u-2); }
.search__row {
  display: flex; gap: var(--u-3); align-items: center;
  padding: var(--u-3); border-bottom: 1px solid var(--u-line);
}
.search__row a { text-decoration: none; color: inherit; min-width: 0; flex: 1; }
.search__row img { width: 48px; height: 48px; object-fit: cover; border-radius: var(--u-r-sm); }
.search__meta { display: block; color: var(--u-ink-soft); font-size: .8125rem; }
.search__price { font-variant-numeric: tabular-nums; }
`;

interface Strings {
  readonly title: string;
  readonly lede: string;
  readonly placeholder: string;
  readonly submit: string;
  readonly short: string;
  readonly nothing: string;
  readonly nothingHint: string;
  readonly error: string;
  readonly retry: string;
  readonly stores: string;
  readonly dishes: string;
  readonly minutes: string;
  readonly seeMenu: string;
}

function strings(locale: Locale): Strings {
  return {
    title: locale === 'bn' ? 'খুঁজুন' : 'Search',
    lede:
      locale === 'bn'
        ? 'রেস্তোরাঁ বা খাবারের নাম লিখুন — দুটোই খুঁজে দেওয়া হবে।'
        : 'Type a kitchen or a dish — both are searched.',
    placeholder: locale === 'bn' ? 'বিরিয়ানি, কাচ্চি, রেস্তোরাঁ…' : 'Biryani, kacchi, a kitchen…',
    submit: locale === 'bn' ? 'খুঁজুন' : 'Search',
    short: locale === 'bn' ? 'কমপক্ষে দুই অক্ষর লিখুন।' : 'Type at least two characters.',
    nothing: locale === 'bn' ? 'কিছু পাওয়া যায়নি' : 'Nothing found',
    nothingHint:
      locale === 'bn'
        ? 'বানান আলাদা করে দেখুন, অথবা ক্যাটাগরি থেকে দেখুন।'
        : 'Try a different spelling, or browse a category instead.',
    error: t(locale, 'error.network'),
    retry: t(locale, 'action.retry'),
    stores: locale === 'bn' ? 'রেস্তোরাঁ' : 'Kitchens',
    dishes: locale === 'bn' ? 'খাবার' : 'Dishes',
    minutes: locale === 'bn' ? 'মিনিট' : 'min',
    seeMenu: locale === 'bn' ? 'মেনু দেখুন' : 'See menu',
  };
}

/**
 * The page.
 *
 * `noindex`: a search result page is a page of other pages, and letting a crawler index
 * every query string is how a site fills a search engine with near-duplicates of itself. The
 * *destinations* are indexable; the query is not.
 */
export function searchPage(locale: Locale): string {
  const text = strings(locale);
  const prefix = locale === 'en' ? '/en' : '';
  const config = JSON.stringify({
    page: 'search',
    locale,
    endpoint: WORKER_ORIGINS.core,
    strings: text,
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(text.title)} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="description" content="${escapeHtml(text.lede)}">
<meta name="robots" content="noindex,follow">
<meta name="theme-color" content="${THEME.ink}">
<link rel="canonical" href="${PUBLIC_ORIGIN}${prefix}/search/">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/browse.css">
<link rel="stylesheet" href="/search.css">
</head>
<body>
<a class="skip" href="#main">${escapeHtml(t(locale, 'a11y.skipToContent'))}</a>
<header class="bar">
  <a class="bar__brand" href="${prefix || '/'}">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(locale, 'app.name'))}</span>
  </a>
  <nav aria-label="Main"><a href="/signin/">${escapeHtml(t(locale, 'action.signIn'))}</a></nav>
</header>
<main id="main">
  <h1>${escapeHtml(text.title)}</h1>
  <p class="lede">${escapeHtml(text.lede)}</p>
  <form class="search__box" id="search-form" role="search">
    <input class="search__input" id="search-input" type="search" name="q"
           placeholder="${escapeHtml(text.placeholder)}" autocomplete="off" enterkeyhint="search"
           aria-label="${escapeHtml(text.title)}">
    <button class="btn" type="submit">${escapeHtml(text.submit)}</button>
  </form>
  <p class="search__hint" id="search-hint" aria-live="polite" hidden></p>
  <section class="search__section" id="search-stores-section" hidden aria-labelledby="stores-h">
    <h2 id="stores-h">${escapeHtml(text.stores)}</h2>
    <ul class="search__list" id="search-stores"></ul>
  </section>
  <section class="search__section" id="search-items-section" hidden aria-labelledby="items-h">
    <h2 id="items-h">${escapeHtml(text.dishes)}</h2>
    <ul class="search__list" id="search-items"></ul>
  </section>
  <p class="ops__zero" id="search-empty" hidden></p>
</main>
<script type="application/json" id="undal-page-config">${config}</script>
<script src="/search.js" defer></script>
</body>
</html>
`;
}
