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
const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|igshid$)/i;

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
    title: clipText(route?.title ?? SITE.name, 70),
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
  return [
    '# BSDC DEVELOPER COMMUNITY',
    `# ${base}`,
    '',
    'User-agent: *',
    'Allow: /',
    ...[...DISALLOWED_PATHS].sort().map((path) => `Disallow: ${path}`),
    '',
    '# Crawl the pages, not the search results.',
    'Disallow: /search?',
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
    priceRange: 'BDT',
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

export function headTags(meta: PageMeta, origin: string = SITE.url): string {
  const canonical = absoluteUrl(meta.path, origin);
  const image = absoluteUrl(meta.image, origin);
  return [
    `<meta name="bsdc-build" content="${escapeHtml(buildStamp())}" />`,
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta name="robots" content="${meta.robots}" />`,
    `<link rel="alternate" hreflang="bn" href="${escapeHtml(alternateLangUrl(canonical, 'bn'))}" />`,
    `<link rel="alternate" hreflang="en" href="${escapeHtml(alternateLangUrl(canonical, 'en'))}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE.name)}" />`,
    `<meta property="og:type" content="${escapeHtml(meta.type)}" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:secure_url" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="BSDC DEVELOPER COMMUNITY — Developer Platform" />`,
    `<meta property="og:locale" content="bn_BD" />`,
    `<meta property="og:locale:alternate" content="en_US" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:site" content="@bsdcrrc" />`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:image:alt" content="BSDC DEVELOPER COMMUNITY — Developer Platform" />`,
  ].join('\n    ');
}
