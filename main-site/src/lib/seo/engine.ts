import { SITE } from '@/lib/site';
import staticRoutes from './static-routes.json';

/**
 * The SEO engine.
 *
 * Three jobs, all of them pure: decide the canonical form of a URL, decide
 * what a page says about itself, and write the files crawlers fetch. None of
 * it touches the DOM, so the build-time prerender, the Pages Functions at
 * the edge and the running application all produce the same strings — which
 * is the only way a crawler and a visitor can be given the same page.
 */

export interface StaticRoute {
  readonly path: string;
  /**
   * The route component in `src/App.tsx`.
   *
   * The prerender step uses it to preload the chunk that renders this page, so
   * the first screen does not wait for a second round trip after the entry
   * script — see `PRERENDER` notes in scripts/prerender.mjs and the assertion
   * in app-routes.test.ts that every name here is a real lazy import.
   */
  readonly component: string;
  readonly title: string;
  readonly description: string;
  readonly changefreq: string;
  readonly priority: number;
  readonly heading: string;
  readonly summary: string;
  /**
   * The page's own opening paragraphs, in render order. The prerender shell
   * paints these verbatim (`scripts/prerender.mjs` renderShell) so the first
   * paint is already the page — without them the browser records React's
   * later, taller paint as LCP. engine.test pins /about's to the catalogue.
   */
  readonly opening?: readonly string[] | undefined;
  readonly type: string;
  /** A first-screen callout that mirrors the route's interactive component order. */
  readonly callout?: { readonly title: string; readonly body: string } | undefined;
  /**
   * The page's own opening block, in the shape the page renders it.
   *
   * Present on the pages whose hero is not the plain heading the shell writes by
   * default. LCP compares paint *areas*, so a shell whose heading is a different size
   * or wording than the page's is a shell that loses its paint to the script: the
   * score then reads "when did the JavaScript finish". `engine.test.ts` fails when the
   * words stop matching the English catalogue or the classes stop matching the
   * component that owns the shape.
   */
  readonly hero?:
    | {
        readonly shape: string;
        readonly eyebrow?: string | undefined;
        readonly title: string;
        readonly description: string;
        /** A page whose first screen is a tool: the pane's label and its starter contents. */
        readonly snippet?: {
          readonly label: string;
          readonly code: string;
        };
      }
    | undefined;
}

export const STATIC_ROUTES: readonly StaticRoute[] = staticRoutes.routes;
export const DISALLOWED_PATHS: readonly string[] = staticRoutes.disallow;

/** Parameters that identify a campaign, not a page. */
const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|igshid$|__seo_preview$)/i;

/** The homepage title, exactly as search engines and link previews show it. */
export const HOME_TITLE = 'BSDC DEVELOPER COMMUNITY — Official Portal';

/** Trailing brand suffixes older copy appended by hand (`— BSDC`, `| BSDC …`). */
const BRAND_SUFFIX =
  /[\s|—–-]+(?:BSDC(?:\s+DEVELOPER\s+COMMUNITY)?|Bangladesh Software Development Community)\s*$/i;

/**
 * The one title format every surface uses: `{Page} | BSDC DEVELOPER COMMUNITY`,
 * with the homepage as `BSDC DEVELOPER COMMUNITY — Official Portal`. Any brand
 * suffix the page copy already carries is stripped first, so applying this to
 * an already-formatted title is a no-op (the prerender and the hydrated app
 * rely on that idempotence to agree byte-for-byte).
 *
 * Callers clip the base title to ~62 characters before formatting; the brand
 * suffix is never clipped away.
 */
export function formatSeoTitle(title: string, path = ''): string {
  const cleanPath = canonicalPath(path).split('?')[0] ?? '/';
  if (cleanPath === '/') return HOME_TITLE;
  const base = (title ?? '')
    .replace(BRAND_SUFFIX, '')
    .trim()
    .replace(/[\s|—–-]+$/, '');
  if (base === '') return SITE.name;
  return `${base} | ${SITE.name}`;
}

/** Encyclopedic Organization description shared by every JSON-LD graph. */
export const ORGANIZATION_DESCRIPTION =
  'BSDC Developer Community — Bangladesh Software Development Community — is an open ' +
  'software development community platform based in Bangladesh and operated by RRC ' +
  'Development. It provides public posts and articles, developer profiles, groups and ' +
  'communities, events, jobs and freelance work, open-source projects, courses, and a ' +
  'marketplace for Bangladeshi and worldwide software developers.';

export const KNOWS_ABOUT: readonly string[] = [
  'Software Engineering',
  'Web Development',
  'Mobile App Development',
  'Open Source Software',
  'Cloud Computing',
  'Artificial Intelligence',
  'Bangladesh Tech Ecosystem',
];

export const CRUNCHBASE_URL = 'https://www.crunchbase.com/organization/rrc-development';

/**
 * Search-engine verification tokens configured at build time
 * (`VITE_GOOGLE_SITE_VERIFICATION`, `VITE_BING_VERIFICATION`,
 * `VITE_YANDEX_VERIFICATION`, `VITE_PINTEREST_VERIFICATION`). Empty in every
 * environment that has not set them, so no placeholder meta is ever emitted.
 * `scripts/prerender.mjs` reads the same names from `process.env`.
 */
export function verificationMetaTagsFromEnv(): readonly {
  readonly name: string;
  readonly content: string;
}[] {
  const env = import.meta.env as Record<string, string | undefined>;
  const table: readonly (readonly [string, string])[] = [
    ['google-site-verification', 'VITE_GOOGLE_SITE_VERIFICATION'],
    ['msvalidate.01', 'VITE_BING_VERIFICATION'],
    ['yandex-verification', 'VITE_YANDEX_VERIFICATION'],
    ['p:domain_verify', 'VITE_PINTEREST_VERIFICATION'],
  ];
  const tags: { name: string; content: string }[] = [];
  for (const [name, key] of table) {
    const content = (env[key] ?? '').trim();
    if (content !== '') tags.push({ name, content });
  }
  return tags;
}

/**
 * The canonical form of a path: lower case, no fragment, no trailing slash,
 * no duplicate slashes, and no tracking parameters — a visitor arriving from
 * a newsletter must not create a second copy of the page in an index.
 */
export function canonicalPath(raw: string): string {
  const [beforeHash = ''] = (raw ?? '').split('#');
  const [pathPart = '', queryPart = ''] = beforeHash.split('?');
  const path = `/${pathPart.trim().toLowerCase()}`.replace(/\/{2,}/g, '/');
  const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path;

  const kept: string[] = [];
  for (const pair of queryPart.split('&')) {
    if (pair === '') continue;
    const key = pair.split('=')[0] ?? '';
    if (TRACKING.test(key)) continue;
    kept.push(pair);
  }
  kept.sort();
  const query = kept.length > 0 ? `?${kept.join('&')}` : '';
  return `${trimmed === '' ? '/' : trimmed}${query}`;
}

export function absoluteUrl(path: string, origin: string = SITE.url): string {
  const base = origin.replace(/\/+$/, '');
  const canonical = canonicalPath(path);
  return canonical === '/' ? `${base}/` : `${base}${canonical}`;
}

/** Builds a query-safe `hreflang` URL so `?q=...` canonicals append `&lang=` rather than `?lang=`. */
export function alternateLangUrl(canonical: string, lang: 'bn' | 'en'): string {
  try {
    const parsed = new URL(canonical);
    parsed.searchParams.set('lang', lang);
    return parsed.toString();
  } catch {
    return `${canonical}${canonical.includes('?') ? '&' : '?'}lang=${lang}`;
  }
}

/**
 * True when this path must never reach an index, whatever a page says.
 *
 * An entry is a prefix, or a pattern when it holds an asterisk. The pattern
 * exists for editors: a project's owner edits it one path segment below the
 * permalink the whole sitemap exists to advertise, and no prefix can tell those
 * two apart. An asterisk matches exactly one segment, so the editor pattern
 * needs three of them and leaves `/projects/edit` alone — a member may publish
 * a project whose slug is `edit`, and that permalink must stay crawlable.
 *
 * `public.seo_for_path` answers the same question for the HTML a crawler
 * receives, and scripts/db-prove/t37.mjs fails if the two lists drift.
 */
export function isPrivatePath(path: string): boolean {
  const canonical = canonicalPath(path).split('?')[0] ?? '/';
  return DISALLOWED_PATHS.some((entry) =>
    entry.includes('*')
      ? segmentPattern(entry).test(canonical)
      : canonical === entry || canonical.startsWith(`${entry}/`),
  );
}

/** One asterisk is one path segment, so a pattern can never reach across a slash. */
function segmentPattern(pattern: string): RegExp {
  const literal = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]+');
  return new RegExp(`^${literal}$`);
}

export function findStaticRoute(path: string): StaticRoute | null {
  const canonical = canonicalPath(path).split('?')[0] ?? '/';
  return STATIC_ROUTES.find((route) => route.path === canonical) ?? null;
}

/** Cuts a sentence to fit a search result, on a word boundary. */
export function clipText(text: string, limit: number): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= limit || limit < 2) return flat;
  const cut = flat.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  const body = space > limit / 2 ? cut.slice(0, space) : cut;
  return `${body.replace(/[\s,;:.-]+$/, '')}…`;
}

export interface PageMeta {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly image: string;
  readonly robots: 'index,follow,max-image-preview:large' | 'noindex,nofollow';
  readonly type: string;
}

/**
 * What a page says about itself before anybody overrides it. A private path
 * is withheld here rather than later: the rule belongs with the URL, not
 * with the component that happens to render it.
 */
export function metaForPath(path: string): PageMeta {
  const canonical = canonicalPath(path).split('?')[0] ?? '/';
  const route = findStaticRoute(canonical);
  const private_ = isPrivatePath(canonical);
  return {
    path: canonical,
    // Clip the page's own words, then add the brand suffix whole: clipping
    // after formatting would amputate the suffix on long titles.
    title: formatSeoTitle(clipText(route?.title ?? SITE.name, 62), canonical),
    description: clipText(route?.description ?? SITE.tagline.en, 180),
    image: '/og/og-image.png',
    robots: private_ ? 'noindex,nofollow' : 'index,follow,max-image-preview:large',
    type: route?.type ?? 'website',
  };
}

/* -------------------------------------------------------------------------- */
/* Serialisation                                                              */
/* -------------------------------------------------------------------------- */

/** XML text: five characters, and no HTML entities beyond them. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** HTML attribute and text content, for the strings injected into the head. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface SitemapUrl {
  readonly loc: string;
  readonly lastmod?: string | null;
  readonly changefreq?: string;
  readonly priority?: number;
}

export function sitemapXml(urls: readonly SitemapUrl[], origin: string = SITE.url): string {
  const entries = urls
    .filter((url) => !isPrivatePath(url.loc))
    .map((url) => {
      const lines = [`    <loc>${escapeXml(absoluteUrl(url.loc, origin))}</loc>`];
      const day = (url.lastmod ?? '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) lines.push(`    <lastmod>${day}</lastmod>`);
      if (url.changefreq) lines.push(`    <changefreq>${escapeXml(url.changefreq)}</changefreq>`);
      if (url.priority !== undefined) {
        lines.push(`    <priority>${url.priority.toFixed(1)}</priority>`);
      }
      return `  <url>\n${lines.join('\n')}\n  </url>`;
    });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>
`;
}

export interface SitemapFile {
  readonly loc: string;
  readonly lastmod?: string | null;
}

export function sitemapIndexXml(files: readonly SitemapFile[], origin: string = SITE.url): string {
  const entries = files.map((file) => {
    const day = (file.lastmod ?? '').slice(0, 10);
    const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(day) ? `\n    <lastmod>${day}</lastmod>` : '';
    return `  <sitemap>\n    <loc>${escapeXml(absoluteUrl(file.loc, origin))}</loc>${lastmod}\n  </sitemap>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</sitemapindex>
`;
}

/** The static part of the sitemap, which exists on an empty database too. */
export function staticSitemap(origin: string = SITE.url): string {
  return sitemapXml(
    STATIC_ROUTES.map((route) => ({
      loc: route.path,
      changefreq: route.changefreq,
      priority: route.priority,
    })),
    origin,
  );
}

export function robotsTxt(origin: string = SITE.url): string {
  const base = origin.replace(/\/+$/, '');
  // `/api/` and `/auth/` lead: crawlers must never spend budget on endpoints
  // or sign-in flows, and several engines obey only the first matching group.
  const disallowed = [...new Set(['/api/', '/auth/', ...DISALLOWED_PATHS])].sort();
  const coreDisallows = ['/api/', '/auth/', '/settings', '/messages'];
  return [
    '# BSDC DEVELOPER COMMUNITY',
    `# ${base}`,
    '',
    'User-agent: *',
    'Allow: /',
    ...disallowed.map((path) => `Disallow: ${path}`),
    '',
    '# Crawl the pages, not the search results.',
    'Disallow: /search?',
    '',
    '# Search engines: the same public web, the same private doors closed.',
    'User-agent: Googlebot',
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
    'User-agent: Bingbot',
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
    'User-agent: Applebot',
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
    '# Link-preview fetchers may read every public page.',
    'User-agent: facebookexternalhit',
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
    'User-agent: Twitterbot',
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
    'User-agent: LinkedInBot',
    'Allow: /',
    ...coreDisallows.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

export interface FeedItem {
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly published: string;
  readonly author: string;
  /** Full post body for content:encoded; omitted for a summary-only item. */
  readonly content?: string;
  readonly categories?: readonly string[];
  readonly image?: string;
  readonly commentsPath?: string;
}

/** RSS 2.0, because that is what most readers still speak. */
export function rssXml(items: readonly FeedItem[], origin: string = SITE.url): string {
  const base = origin.replace(/\/+$/, '');
  const entries = items
    .map((item) => {
      const url = absoluteUrl(item.path, origin);
      const date = new Date(item.published);
      const pubDate = Number.isNaN(date.getTime()) ? '' : date.toUTCString();
      return [
        '    <item>',
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(url)}</guid>`,
        `      <description>${escapeXml(clipText(item.summary, 400))}</description>`,
        item.content === undefined
          ? ''
          : `      <content:encoded>${escapeXml(item.content)}</content:encoded>`,
        `      <dc:creator>${escapeXml(item.author)}</dc:creator>`,
        item.commentsPath === undefined
          ? ''
          : `      <comments>${escapeXml(absoluteUrl(item.commentsPath, origin))}</comments>`,
        ...(item.categories ?? []).map(
          (category) => `      <category>${escapeXml(category)}</category>`,
        ),
        item.image !== undefined && item.image.startsWith('https://')
          ? `      <media:content url="${escapeXml(item.image)}" medium="image" />`
          : '',
        pubDate === '' ? '' : `      <pubDate>${pubDate}</pubDate>`,
        '    </item>',
      ]
        .filter((line) => line !== '')
        .join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>${escapeXml(SITE.name)}</title>
    <link>${escapeXml(`${base}/`)}</link>
    <description>${escapeXml(SITE.tagline.en)}</description>
    <language>bn-BD</language>
    <atom:link href="${escapeXml(`${base}/rss.xml`)}" rel="self" type="application/rss+xml" />
${entries}
  </channel>
</rss>
`;
}

/* -------------------------------------------------------------------------- */
/* Structured data                                                            */
/* -------------------------------------------------------------------------- */

/** Drops empty values: an empty property in JSON-LD is a validation warning. */
export function pruneJsonLd(node: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      const cleaned: unknown[] = [];
      for (const entry of value) {
        if (entry === null || entry === undefined || entry === '') continue;
        if (typeof entry === 'object' && !Array.isArray(entry)) {
          const prunedItem = pruneJsonLd(entry as Record<string, unknown>);
          if (Object.keys(prunedItem).length > 0) cleaned.push(prunedItem);
        } else {
          cleaned.push(entry);
        }
      }
      if (cleaned.length === 0) continue;
      out[key] = cleaned;
      continue;
    }
    if (typeof value === 'object') {
      const nested = pruneJsonLd(value as Record<string, unknown>);
      if (Object.keys(nested).length === 0) continue;
      out[key] = nested;
      continue;
    }
    out[key] = value;
  }
  return out;
}

export interface Crumb {
  readonly name: string;
  readonly path: string;
}

export function breadcrumbJsonLd(crumbs: readonly Crumb[], origin: string = SITE.url): string {
  return JSON.stringify(
    pruneJsonLd({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((crumb, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: crumb.name,
        item: absoluteUrl(crumb.path, origin),
      })),
    }),
  );
}

/** Pure Schema.org CollectionPage node for index/feed/directory routes. */
export function buildCollectionPageJsonLd(
  input: {
    readonly name: string;
    readonly description: string;
    readonly path: string;
    readonly items?: readonly {
      readonly name: string;
      readonly path: string;
      readonly description?: string;
    }[];
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  const url = absoluteUrl(input.path, origin);
  return pruneJsonLd({
    '@type': 'CollectionPage',
    '@id': `${url}#collection`,
    name: input.name,
    description: clipText(input.description, 220),
    url,
    isPartOf: { '@id': `${origin.replace(/\/+$/, '')}/#website` },
    ...(input.items && input.items.length > 0
      ? {
          mainEntity: {
            '@type': 'ItemList',
            numberOfItems: input.items.length,
            itemListElement: input.items.slice(0, 20).map((item, idx) => ({
              '@type': 'ListItem',
              position: idx + 1,
              name: item.name,
              url: absoluteUrl(item.path, origin),
              description: item.description ? clipText(item.description, 160) : undefined,
            })),
          },
        }
      : {}),
  });
}

/** Pure Schema.org SpecialAnnouncement node for official BSDC public notices. */
export function buildNoticeAnnouncementJsonLd(
  input: {
    readonly name: string;
    readonly text: string;
    readonly code?: string;
    readonly datePosted: string;
    readonly expires?: string | null;
    readonly path: string;
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  const base = origin.replace(/\/+$/, '');
  const url = absoluteUrl(input.path, origin);
  return pruneJsonLd({
    '@type': 'SpecialAnnouncement',
    '@id': `${url}#notice`,
    name: clipText(input.name, 140),
    text: clipText(input.text, 500),
    identifier: input.code,
    datePosted: input.datePosted,
    expires: input.expires ?? undefined,
    url,
    spatialCoverage: { '@type': 'Country', name: 'Bangladesh' },
    announcementLocation: { '@type': 'VirtualLocation', url },
    publisher: { '@id': `${base}/#organization` },
  });
}

/** Pure Schema.org FAQPage node for informational & verification pages. */
export function buildFaqPageJsonLd(
  entries: readonly { readonly question: string; readonly answer: string }[],
  path: string,
  origin: string = SITE.url,
): Record<string, unknown> {
  const url = absoluteUrl(path, origin);
  return pruneJsonLd({
    '@type': 'FAQPage',
    '@id': `${url}#faq`,
    url,
    mainEntity: entries
      .filter((e) => e.question.trim().length > 0 && e.answer.trim().length > 0)
      .map((entry) => ({
        '@type': 'Question',
        name: entry.question.trim(),
        acceptedAnswer: {
          '@type': 'Answer',
          text: entry.answer.trim(),
        },
      })),
  });
}

/** Pure Schema.org Store / LocalBusiness node for BSDC Marketplace vendor shops. */
export function buildVendorStoreJsonLd(
  input: {
    readonly name: string;
    readonly slug: string;
    readonly description?: string;
    readonly image?: string;
    readonly city?: string;
    readonly ratingValue?: number | null;
    readonly reviewCount?: number | null;
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  const url = absoluteUrl(`/marketplace/shop/${input.slug}`, origin);
  return pruneJsonLd({
    '@type': 'Store',
    '@id': `${url}#store`,
    name: input.name,
    url,
    description: input.description ? clipText(input.description, 240) : undefined,
    image: input.image ? absoluteUrl(input.image, origin) : undefined,
    paymentAccepted: 'Cash on Delivery, bKash',
    currenciesAccepted: 'BDT',
    address: {
      '@type': 'PostalAddress',
      addressLocality: input.city,
      addressCountry: 'BD',
    },
    ...(input.ratingValue && input.reviewCount && input.reviewCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(input.ratingValue.toFixed(2)),
            reviewCount: input.reviewCount,
          },
        }
      : {}),
  });
}

/* -------------------------------------------------------------------------- */
/* Route-entity builders (client mirror of functions/_lib/seo.ts)             */
/* -------------------------------------------------------------------------- */

/** Pure lipstick: an absolute URL or undefined — never a placeholder. */
function absoluteOrUndefined(value: string | undefined, origin: string): string | undefined {
  const trimmed = (value ?? '').trim();
  if (trimmed === '') return undefined;
  return trimmed.startsWith('http') ? trimmed : absoluteUrl(trimmed, origin);
}

/** Schema.org Product for a marketplace or shop listing. Price in major units. */
export function buildProductJsonLd(
  input: {
    readonly name: string;
    readonly description?: string;
    readonly path: string;
    readonly image?: string;
    readonly price?: number | null;
    readonly currency?: string;
    readonly sku?: string;
    readonly brand?: string;
    readonly category?: string;
    readonly inStock?: boolean;
    readonly ratingValue?: number | null;
    readonly reviewCount?: number | null;
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  const url = absoluteUrl(input.path, origin);
  return pruneJsonLd({
    '@type': 'Product',
    '@id': `${url}#product`,
    name: input.name,
    description: input.description ? clipText(input.description, 240) : undefined,
    url,
    image: absoluteOrUndefined(input.image, origin),
    sku: input.sku?.trim() ? input.sku.trim() : undefined,
    brand: { '@type': 'Brand', name: input.brand?.trim() || SITE.name },
    category: input.category?.trim() ? input.category.trim() : undefined,
    ...(input.price !== null && input.price !== undefined
      ? {
          offers: {
            '@type': 'Offer',
            url,
            priceCurrency: input.currency?.trim() || 'BDT',
            price: input.price,
            availability:
              input.inStock === false
                ? 'https://schema.org/OutOfStock'
                : 'https://schema.org/InStock',
            itemCondition: 'https://schema.org/NewCondition',
            hasMerchantReturnPolicy: {
              '@type': 'MerchantReturnPolicy',
              applicableCountry: 'BD',
              returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
            },
            shippingDetails: {
              '@type': 'OfferShippingDetails',
              shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'BD' },
            },
          },
        }
      : {}),
    ...(input.ratingValue && input.ratingValue > 0 && input.reviewCount && input.reviewCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(input.ratingValue.toFixed(2)),
            reviewCount: input.reviewCount,
          },
        }
      : {}),
  });
}

/** Pure Schema.org ProfilePage wrapping a developer Person. */
export function buildProfilePageJsonLd(
  input: {
    readonly name: string;
    readonly username?: string;
    readonly path: string;
    readonly image?: string;
    readonly description?: string;
    readonly jobTitle?: string;
    readonly knowsAbout?: readonly string[];
    readonly website?: string;
    readonly location?: string;
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  const url = absoluteUrl(input.path, origin);
  const base = origin.replace(/\/+$/, '');
  const username = (input.username ?? '').trim();
  return pruneJsonLd({
    '@type': 'ProfilePage',
    '@id': `${url}#profile`,
    url,
    mainEntity: {
      '@type': 'Person',
      '@id': username ? `${base}/@${encodeURIComponent(username)}` : `${url}#person`,
      name: input.name,
      alternateName: username ? `@${username}` : undefined,
      description: input.description ? clipText(input.description, 280) : undefined,
      url,
      image: absoluteOrUndefined(input.image, origin),
      jobTitle: input.jobTitle?.trim() ? input.jobTitle.trim() : undefined,
      knowsAbout: [...(input.knowsAbout ?? [])].filter((skill) => skill.trim() !== ''),
      ...(input.website?.trim() ? { sameAs: [input.website.trim()] } : {}),
      ...(input.location?.trim()
        ? {
            address: {
              '@type': 'PostalAddress',
              addressLocality: input.location.trim(),
              addressCountry: 'BD',
            },
          }
        : {}),
    },
  });
}

/** Pure Schema.org SoftwareApplication node for projects and playground apps. */
export function buildSoftwareApplicationJsonLd(
  input: {
    readonly name: string;
    readonly path: string;
    readonly description?: string;
    readonly image?: string;
    readonly operatingSystem?: string;
    readonly applicationCategory?: string;
    readonly codeRepository?: string;
    readonly programmingLanguage?: readonly string[];
    readonly price?: number | null;
    readonly currency?: string;
    readonly ratingValue?: number | null;
    readonly reviewCount?: number | null;
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  const url = absoluteUrl(input.path, origin);
  return pruneJsonLd({
    '@type': 'SoftwareApplication',
    '@id': `${url}#software`,
    name: input.name,
    description: input.description ? clipText(input.description, 240) : undefined,
    url,
    image: absoluteOrUndefined(input.image, origin),
    operatingSystem: input.operatingSystem?.trim() || 'Web',
    applicationCategory: input.applicationCategory?.trim() || 'DeveloperApplication',
    ...(input.codeRepository?.trim() ? { codeRepository: input.codeRepository.trim() } : {}),
    programmingLanguage: [...(input.programmingLanguage ?? [])].filter(
      (lang) => lang.trim() !== '',
    ),
    offers: {
      '@type': 'Offer',
      priceCurrency: input.currency?.trim() || 'BDT',
      price: input.price ?? 0,
      availability: 'https://schema.org/InStock',
    },
    ...(input.ratingValue && input.ratingValue > 0 && input.reviewCount && input.reviewCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(input.ratingValue.toFixed(2)),
            reviewCount: input.reviewCount,
          },
        }
      : {}),
  });
}

/** Pure Schema.org VideoObject node for embedded video content. */
export function buildVideoObjectJsonLd(
  input: {
    readonly name: string;
    readonly description?: string;
    readonly thumbnailUrl?: string;
    readonly uploadDate: string;
    readonly duration?: string;
    readonly contentUrl?: string;
    readonly embedUrl?: string;
  },
  origin: string = SITE.url,
): Record<string, unknown> {
  return pruneJsonLd({
    '@type': 'VideoObject',
    '@id': `${absoluteOrUndefined(input.embedUrl ?? input.contentUrl, origin) ?? origin}/#video`,
    name: clipText(input.name, 140),
    description: input.description ? clipText(input.description, 300) : undefined,
    thumbnailUrl: absoluteOrUndefined(input.thumbnailUrl, origin),
    uploadDate: input.uploadDate,
    duration: input.duration?.trim() ? input.duration.trim() : undefined,
    contentUrl: absoluteOrUndefined(input.contentUrl, origin),
    embedUrl: absoluteOrUndefined(input.embedUrl, origin),
  });
}

/** The head of a prerendered page, as a string the build writes into HTML. */
/**
 * The stamp of the deployment this bundle was built by: the CI commit sha when
 * the build has one, `dev` otherwise. `public/recover.js` compares it with the
 * stamp of the deployment that is live now and heals a document a cache kept
 * across a deploy. scripts/prerender.mjs writes the very same meta from the
 * same rule, and engine.test asserts the two heads stay byte-identical.
 */
export function buildStamp(): string {
  const sha =
    typeof import.meta.env.VITE_BUILD_SHA === 'string' ? import.meta.env.VITE_BUILD_SHA.trim() : '';
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : 'dev';
}

/** The JSON Feed twin of an RSS path: `/rss.xml?tag=x` → `/feed.json?tag=x`. */
export function jsonFeedPathFromRss(feedPath: string): string | null {
  return feedPath.includes('rss.xml') ? feedPath.replace('rss.xml', 'feed.json') : null;
}

export function headTags(meta: PageMeta, origin: string = SITE.url): string {
  const canonical = absoluteUrl(meta.path, origin);
  const image = absoluteUrl(meta.image, origin);
  const title = formatSeoTitle(meta.title, meta.path);
  const verification = verificationMetaTagsFromEnv().map(
    (tag) => `<meta name="${escapeHtml(tag.name)}" content="${escapeHtml(tag.content)}" />`,
  );
  return [
    `<meta name="bsdc-build" content="${escapeHtml(buildStamp())}" />`,
    ...verification,
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="application-name" content="${escapeHtml(SITE.name)}" />`,
    `<meta name="apple-mobile-web-app-title" content="${escapeHtml(SITE.name)}" />`,
    `<meta name="author" content="${escapeHtml(SITE.name)}" />`,
    `<meta name="publisher" content="${escapeHtml(SITE.parentOrganization)}" />`,
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta name="robots" content="${meta.robots}" />`,
    `<meta name="googlebot" content="${meta.robots}" />`,
    `<meta name="bingbot" content="${meta.robots}" />`,
    `<link rel="alternate" hreflang="bn" href="${escapeHtml(alternateLangUrl(canonical, 'bn'))}" />`,
    `<link rel="alternate" hreflang="en" href="${escapeHtml(alternateLangUrl(canonical, 'en'))}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE.name)}" />`,
    `<meta property="og:type" content="${escapeHtml(meta.type)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:secure_url" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="BSDC DEVELOPER COMMUNITY — Developer Platform" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:locale" content="bn_BD" />`,
    `<meta property="og:locale:alternate" content="en_US" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:site" content="@bsdcrrc" />`,
    `<meta name="twitter:creator" content="@bsdcrrc" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:image:alt" content="BSDC DEVELOPER COMMUNITY — Developer Platform" />`,
  ].join('\n    ');
}
