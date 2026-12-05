/**
 * `sitemap.xml` and `robots.txt`, written rather than templated.
 *
 * The sitemap's job is to tell a crawler which URLs are real *and* which are
 * alternatives of each other. `hreflang` in the page head does the second half, but a
 * crawler that has not fetched the page cannot see it, and a Bengali URL that lists
 * no English alternative gets indexed as the pair's only version — then a search in
 * English sends the visitor to a page in a language they do not read.
 *
 * So every URL that exists in both languages carries `<xhtml:link>` alternates, and
 * the two locale roots are each other's.
 *
 * **Store pages stay out**, deliberately. They are user-generated, they open and close,
 * and a sitemap entry for a kitchen that closed last week is a broken result in a
 * search engine — a support ticket to the shop, about us. They are reachable by links
 * from category pages, which *are* listed, and that is the crawler's path to them.
 */
import { PUBLIC_ORIGIN } from '@undal/shared-config';

export interface SitemapEntry {
  /** Locale-relative path with a leading and trailing slash, e.g. `/category/biryani/`. */
  readonly path: string;
  /** BCP-47 tags this path exists in. A single-entry list means one version only. */
  readonly locales: readonly string[];
  readonly lastmod?: string;
  readonly priority?: number;
}

const ORIGIN = PUBLIC_ORIGIN.replace(/\/+$/, '');

/** The absolute URL of a path in a locale. Bengali lives at the root. */
export function localeUrl(path: string, locale: string): string {
  const clean = `/${path.replace(/^\/+|\/+$/g, '')}${path === '/' ? '' : '/'}`;
  const prefix = locale === 'bn' ? '' : `/${locale}`;
  return `${ORIGIN}${prefix}${clean === '//' ? '/' : clean}`;
}

/**
 * `x-default` is the tag a crawler uses when it has no better idea — the closest
 * thing to "whichever one you think best". Without it Google treats the pair as
 * unrelated pages competing for one query.
 */
function alternates(entry: SitemapEntry): string {
  if (entry.locales.length < 2) return '';
  return [
    ...entry.locales.map(
      (locale) =>
        `    <xhtml:link rel="alternate" hreflang="${locale}" href="${localeUrl(entry.path, locale)}"/>`,
    ),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${localeUrl(entry.path, entry.locales[0] ?? 'bn')}"/>`,
  ].join('\n');
}

function urlBlock(entry: SitemapEntry, locale: string): string {
  const lines = [
    '  <url>',
    `    <loc>${localeUrl(entry.path, locale)}</loc>`,
    ...(entry.lastmod !== undefined ? [`    <lastmod>${entry.lastmod}</lastmod>`] : []),
    ...(entry.priority !== undefined ? [`    <priority>${entry.priority}</priority>`] : []),
  ];
  const alt = alternates(entry);
  if (alt !== '') lines.push(alt);
  lines.push('  </url>');
  return lines.join('\n');
}

export function sitemap(entries: readonly SitemapEntry[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries.flatMap((entry) => entry.locales.map((locale) => urlBlock(entry, locale))),
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * `robots.txt`.
 *
 * `/api/` is disallowed because nothing there is a page; the Worker answers JSON and
 * a crawler that follows it wastes a request budget on an empty document. `/vendor/`
 * and `/admin/` are disallowed for a different reason: they render a sign-in wall, and
 * a sign-in wall in an index is a result that tells a searcher nothing.
 *
 * `Sitemap:` is absolute. A relative one is legal and some crawlers accept it, but the
 * spec allows either and absolute is what every tool expects.
 */
export function robotsTxt(disallow: readonly string[] = ['/api/', '/vendor/', '/rider/', '/admin/']): string {
  return [
    'User-agent: *',
    'Allow: /',
    ...disallow.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}
