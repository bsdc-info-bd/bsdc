/**
 * Browse pages: the category listing and a store's menu — prerendered markup.
 *
 * Prerendered means *static*: these pages are built once per push and served
 * from the edge with no Worker call on the critical path, which is what makes
 * them indexable and what lets a customer on a 3G connection read a menu without
 * waiting for JavaScript.
 *
 * That constraint decides the design. The build knows the category tree (it is
 * seeded by a migration and committed), so `/category/:slug` exists as real HTML
 * for all 146 categories. It does *not* know the stores — those are in Postgres,
 * which the build cannot reach — so the store list is fetched by `/browse.js`
 * and rendered into a `<noscript>`-friendly skeleton. The categories are the
 * crawlable surface; the store list is the live part.
 */
import { PUBLIC_ORIGIN, WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The categories the build can prerender a page for.
 *
 * Kept in step with `0157_undal_categories_seed.sql` by `browse-pages.test.ts`,
 * which reads the migration and compares. A category that exists in the database
 * but has no page is a category a customer cannot reach from a search result;
 * a page whose category was renamed is a 404 in a search result.
 */
export const BROWSE_CATEGORIES: ReadonlyArray<{
  slug: string;
  nameBn: string;
  nameEn: string;
  /** Shown on the page: one sentence a customer would say out loud. */
  ledeBn: string;
  ledeEn: string;
}> = [
  { slug: 'restaurants', nameBn: 'রেস্টুরেন্ট', nameEn: 'Restaurants', ledeBn: 'শহরের রেস্টুরেন্ট, ঘরে পৌঁছে দেওয়া।', ledeEn: 'Restaurants across the city, delivered.' },
  { slug: 'home-kitchen', nameBn: 'হোম কিচেন', nameEn: 'Home Kitchen', ledeBn: 'ঘরের রান্না, ঘরের স্বাদ।', ledeEn: 'Home cooking, from home kitchens.' },
  { slug: 'biryani', nameBn: 'বিরিয়ানি', nameEn: 'Biryani', ledeBn: 'সিলেটের বিরিয়ানি থেকে কাচ্চি।', ledeEn: 'From Sylheti biryani to kacchi.' },
  { slug: 'fast-food', nameBn: 'ফাস্ট ফুড', nameEn: 'Fast Food', ledeBn: 'বার্গার, চিকেন, র‍্যাপ।', ledeEn: 'Burgers, fried chicken, wraps.' },
  { slug: 'deshi', nameBn: 'দেশি খাবার', nameEn: 'Deshi Food', ledeBn: 'ভাত, মাছ, ভর্তা — প্রতিদিনের প্লেট।', ledeEn: 'Rice, fish, bhorta — the everyday plate.' },
  { slug: 'street-food', nameBn: 'স্ট্রিট ফুড', nameEn: 'Street Food', ledeBn: 'চটপটি, ফুচকা, হালিম।', ledeEn: 'Chotpoti, fuchka, halim.' },
  { slug: 'bakery', nameBn: 'বেকারি', nameEn: 'Bakery', ledeBn: 'পাউরুটি, কেক, বিস্কুট।', ledeEn: 'Bread, cakes, biscuits.' },
  { slug: 'dessert', nameBn: 'মিষ্টি ও ডেজার্ট', nameEn: 'Sweets & Dessert', ledeBn: 'রসগোল্লা থেকে চিজকেক।', ledeEn: 'From roshogolla to cheesecake.' },
  { slug: 'beverage', nameBn: 'পানীয়', nameEn: 'Beverages', ledeBn: 'চা, কফি, জুস, ঠান্ডা পানীয়।', ledeEn: 'Tea, coffee, juice, cold drinks.' },
  { slug: 'grocery', nameBn: 'মুদি', nameEn: 'Grocery', ledeBn: 'চাল, ডাল, তেল — মাসের বাজার।', ledeEn: "Rice, lentils, oil — the month's shop." },
  { slug: 'vegetable', nameBn: 'সবজি', nameEn: 'Vegetables', ledeBn: 'সকালে তোলা সবজি।', ledeEn: 'Vegetables picked this morning.' },
  { slug: 'dairy-egg', nameBn: 'দুধ ও ডিম', nameEn: 'Dairy & Eggs', ledeBn: 'দুধ, দই, মাখন, ডিম।', ledeEn: 'Milk, curd, butter, eggs.' },
];

interface Strings {
  readonly stores: string;
  readonly loading: string;
  readonly empty: string;
  readonly emptyHint: string;
  readonly error: string;
  readonly retry: string;
  readonly closed: string;
  readonly opensIn: string;
  readonly rating: string;
  readonly minutes: string;
  readonly delivery: string;
  readonly minOrder: string;
  readonly seeMenu: string;
  readonly allCategories: string;
  readonly soldOut: string;
  readonly noItems: string;
}

function strings(locale: Locale): Strings {
  return {
    stores: locale === 'bn' ? 'দোকান' : 'stores',
    loading: t(locale, 'state.loading'),
    empty: t(locale, 'empty.vendors.title'),
    emptyHint: t(locale, 'empty.vendors.body'),
    error: t(locale, 'error.network'),
    retry: t(locale, 'action.retry'),
    closed: locale === 'bn' ? 'এখন বন্ধ' : 'Closed now',
    opensIn: locale === 'bn' ? '{minutes} মিনিটে খুলবে' : 'Opens in {minutes} min',
    rating: locale === 'bn' ? 'রেটিং' : 'rating',
    minutes: locale === 'bn' ? 'মিনিট' : 'min',
    delivery: locale === 'bn' ? 'ডেলিভারি' : 'Delivery',
    minOrder: locale === 'bn' ? 'সর্বনিম্ন অর্ডার' : 'Minimum order',
    seeMenu: locale === 'bn' ? 'মেনু দেখুন' : 'See menu',
    allCategories: locale === 'bn' ? 'সব ক্যাটাগরি' : 'All categories',
    soldOut: locale === 'bn' ? 'আজ শেষ' : 'Sold out today',
    // The store has nothing to sell: `empty.menu.title` is the sentence Response 3
    // wrote for this screen, and it is in both catalogues. It was a hard-coded
    // pair of literals until the empty-state gate noticed the key had no reader.
    noItems: t(locale, 'empty.menu.title'),
  };
}

/** `৳` for Bengali, `Tk` for English — the same amount, read the way people say it. */
export function formatTaka(locale: Locale, poisha: number): string {
  const taka = poisha / 100;
  const amount = Number.isInteger(taka) ? String(taka) : taka.toFixed(2);
  const digits = locale === 'bn' ? amount.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]!) : amount;
  return locale === 'bn' ? `৳${digits}` : `Tk ${digits}`;
}

/**
 * The chrome both browse pages share.
 *
 * `data-endpoint` is the only thing the controller needs beyond its strings; the
 * page never embeds a store id, a price or a token, so the HTML is safe to cache
 * at the edge and to share in a chat.
 */
function shell(options: {
  locale: Locale;
  title: string;
  description: string;
  /** Path after the origin, without a locale prefix, e.g. `/category/biryani/`. */
  path: string;
  body: string;
  page: 'category' | 'store';
  extra: Record<string, unknown>;
}): string {
  const config = {
    page: options.page,
    locale: options.locale,
    endpoint: WORKER_ORIGINS.core,
    strings: strings(options.locale),
    ...options.extra,
  };
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  // Build both URLs from the origin and the locale-free path. Deriving one by
  // string-replacing the other produced `https:/en//undal.bsdc.info.bd/...` —
  // the kind of bug a canonical tag turns into an SEO incident rather than an
  // error, because nothing validates it.
  const url = (locale: Locale): string =>
    `${PUBLIC_ORIGIN}${locale === 'en' ? '/en' : ''}${options.path}`;

  return `<!doctype html>
<html lang="${options.locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(options.title)}</title>
<meta name="description" content="${escapeHtml(options.description)}">
<meta name="theme-color" content="${THEME.ink}">
<link rel="canonical" href="${url(options.locale)}">
<link rel="alternate" hreflang="bn" href="${url('bn')}">
<link rel="alternate" hreflang="en" href="${url('en')}">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/browse.css">
</head>
<body>
<a class="skip" href="#main">${escapeHtml(t(options.locale, 'a11y.skipToContent'))}</a>
<header class="bar">
  <a class="bar__brand" href="${options.locale === 'en' ? '/en/' : '/'}" aria-label="${escapeHtml(t(options.locale, 'app.name'))}">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(options.locale, 'app.name'))}</span>
  </a>
  <nav aria-label="Main">
    <a href="/signin/">${escapeHtml(t(options.locale, 'action.signIn'))}</a>
  </nav>
</header>
<main id="main">
${options.body}
</main>
<script type="application/json" id="undal-page-config">${json}</script>
<script src="/browse.js" defer></script>
</body>
</html>
`;
}

/** One prerendered category page. */
export function categoryPage(locale: Locale, slug: string): string {
  const category = BROWSE_CATEGORIES.find((entry) => entry.slug === slug);
  if (!category) throw new Error(`no such browse category: ${slug}`);

  const name = locale === 'bn' ? category.nameBn : category.nameEn;
  const lede = locale === 'bn' ? category.ledeBn : category.ledeEn;
  const prefix = locale === 'en' ? '/en' : '';

  const body = `
  <nav class="crumbs" aria-label="Breadcrumb">
    <a href="${prefix || '/'}">${escapeHtml(t(locale, 'app.name'))}</a>
    <span aria-hidden="true">/</span>
    <span>${escapeHtml(name)}</span>
  </nav>

  <div class="head">
    <h1>${escapeHtml(name)}</h1>
    <p class="lede">${escapeHtml(lede)}</p>
    <p class="count" id="count" aria-live="polite"></p>
  </div>

  <ul class="stores" id="stores" aria-busy="true">
    <li class="state" id="state">${escapeHtml(t(locale, 'state.loading'))}</li>
  </ul>

  <nav class="rail" aria-label="${escapeHtml(t(locale, 'category.title'))}">
    ${BROWSE_CATEGORIES.filter((entry) => entry.slug !== slug)
      .map(
        (entry) =>
          `<a class="chip" href="${prefix}/category/${entry.slug}/">${escapeHtml(
            locale === 'bn' ? entry.nameBn : entry.nameEn,
          )}</a>`,
      )
      .join('\n    ')}
  </nav>
  `;

  return shell({
    locale,
    title: `${name} — ${t(locale, 'app.name')}`,
    description: lede,
    path: `/category/${slug}/`,
    body,
    page: 'category',
    // `categorySlug` is public; nothing else about the request is.
    extra: { categorySlug: slug },
  });
}

/**
 * The store page.
 *
 * Prerendered as a shell with the store id: a store is created at any time, so
 * the build cannot know it exists, and a page that 404s because the build ran
 * before the vendor was approved is worse than one that renders a skeleton for
 * a moment. `GET /stores/:id/page` fills it in — the same call the Android app
 * makes, so the two cannot disagree about what a store page is.
 */
export function storePage(locale: Locale, storeId: string): string {
  const prefix = locale === 'en' ? '/en' : '';

  const body = `
  <article class="store" id="store" aria-busy="true">
    <div class="store__hero" id="store-hero"></div>
    <div class="store__head">
      <h1 id="store-name">${escapeHtml(t(locale, 'state.loading'))}</h1>
      <p class="store__meta" id="store-meta"></p>
      <p class="store__status" id="store-status" aria-live="polite"></p>
    </div>
  </article>

  <div id="sections" class="menu"></div>
  <p class="state" id="sold-out-note" hidden></p>
  <p class="state" id="state" hidden></p>
  `;

  return shell({
    locale,
    title: t(locale, 'state.loading'),
    description: `${t(locale, 'app.name')} — ${t(locale, 'menu.title')}`,
    path: `/store/${storeId}/`,
    body,
    page: 'store',
    extra: { storeId },
  });
}

/** CSS for the two browse pages. Tokens only, so the palette has one source. */
export const BROWSE_CSS = `/* Browse: category listing and store menu. */
.crumbs { display: flex; gap: var(--u-2); padding: var(--u-3) var(--u-4) 0; font-size: .875rem; color: var(--u-ink-soft); max-width: 64rem; margin: 0 auto; }
.crumbs a { color: inherit; }

.head { max-width: 64rem; margin: 0 auto; padding: var(--u-4) var(--u-4) var(--u-2); }
.head h1 { font-family: var(--u-font-display); margin: 0 0 var(--u-1); }
.lede { color: var(--u-ink-soft); margin: 0 0 var(--u-2); }
.count { color: var(--u-ink-soft); font-size: .875rem; margin: 0; }

.stores { list-style: none; margin: 0 auto; padding: var(--u-4); display: grid; gap: var(--u-3); max-width: 64rem; }
@media (min-width: 40em) { .stores { grid-template-columns: repeat(2, 1fr); } }
@media (min-width: 64em) { .stores { grid-template-columns: repeat(3, 1fr); } }

.card {
  display: flex; flex-direction: column; gap: var(--u-1);
  border-radius: var(--u-r-lg); overflow: hidden;
  background: var(--u-surface); border: 1px solid var(--u-line);
  box-shadow: var(--u-shadow-1); text-decoration: none; color: inherit;
  transition: transform var(--u-dur-fast) var(--u-ease);
}
.card:hover, .card:focus-visible { transform: translateY(-2px); }
.card__cover { aspect-ratio: 16 / 9; width: 100%; object-fit: cover; background: var(--u-line); }
.card__body { padding: var(--u-3); display: flex; flex-direction: column; gap: var(--u-1); }
.card__name { font-weight: 600; font-family: var(--u-font-display); }
.card__meta { display: flex; flex-wrap: wrap; gap: var(--u-3); font-size: .875rem; color: var(--u-ink-soft); }
.card__badge { font-size: .8125rem; font-weight: 600; }
.card__badge[data-open='false'] { color: var(--u-ink-soft); }
.card[data-open='false'] .card__cover { filter: grayscale(1); opacity: .7; }

.state { padding: var(--u-5) var(--u-4); color: var(--u-ink-soft); text-align: center; list-style: none; }
.state[data-kind='error'] { color: var(--u-danger, var(--u-ink)); }

.rail { display: flex; flex-wrap: wrap; gap: var(--u-2); padding: var(--u-4) var(--u-4) var(--u-10); max-width: 64rem; margin: 0 auto; }
.chip {
  display: inline-flex; align-items: center; min-height: var(--u-tap);
  padding: 0 var(--u-3); border-radius: var(--u-r-pill);
  border: 1px solid var(--u-line-strong); text-decoration: none; color: inherit;
  font-size: .875rem;
}

/* ------------------------------- store page ------------------------------ */
.store { max-width: 48rem; margin: 0 auto; }
.store__hero img { width: 100%; aspect-ratio: 16 / 6; object-fit: cover; display: block; }
.store__head { padding: var(--u-4); }
.store__head h1 { margin: 0 0 var(--u-1); font-family: var(--u-font-display); }
.store__meta { display: flex; flex-wrap: wrap; gap: var(--u-3); color: var(--u-ink-soft); font-size: .9375rem; margin: 0; }
.store__status { margin: var(--u-2) 0 0; font-weight: 600; font-size: .9375rem; }
.store__status[data-open='false'] { color: var(--u-ink-soft); font-weight: 400; }

.menu { max-width: 48rem; margin: 0 auto; padding: 0 var(--u-4) var(--u-10); }
.section__title { font-family: var(--u-font-display); font-size: 1.125rem; margin: var(--u-5) 0 var(--u-2); padding-bottom: var(--u-1); border-bottom: 1px solid var(--u-line); }
.items { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--u-2); }
.item { display: grid; grid-template-columns: 1fr auto; gap: var(--u-3); padding: var(--u-3); border-radius: var(--u-r-md); background: var(--u-surface); border: 1px solid var(--u-line); }
.item[data-available='false'] { opacity: .6; }
.item__name { font-weight: 600; }
.item__desc { color: var(--u-ink-soft); font-size: .875rem; margin: var(--u-1) 0 0; }
.item__price { font-weight: 600; white-space: nowrap; }
.item__soldout { font-size: .8125rem; color: var(--u-ink-soft); }
`;
