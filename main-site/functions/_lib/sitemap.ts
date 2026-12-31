/**
 * Named sitemap files: `/sitemap-posts.xml`, `/sitemap-profiles.xml`,
 * `/sitemap-jobs.xml`, `/sitemap-marketplace.xml`, `/sitemap-communities.xml`.
 *
 * The paginated `/sitemaps/<section>-<page>.xml` files remain the canonical
 * set (and the ones `/sitemap.xml` indexes); these named files are the
 * stable, human-memorable front doors to the first page of each section, so
 * a webmaster can submit exactly one file per content type in Search Console.
 * `/sitemap-static.xml` needs no function: the prerender writes it into
 * `dist/` like `robots.txt`.
 */
import { escapeXml, rpc, siteOrigin, xmlResponse, type RpcEnv } from '../_rpc';

interface SitemapUrl {
  loc: string;
  lastmod: string | null;
  changefreq: string;
  priority: number;
}

const PAGE_SIZE = 5000;

/**
 * First page of the union of `sections`, in `sitemap_urls` order. Sections
 * are de-duplicated by `loc` so the marketplace file (products + shops) can
 * never list a URL twice.
 */
export async function namedSectionSitemap(
  env: RpcEnv,
  request: Request,
  sections: readonly string[],
): Promise<Response> {
  const origin = siteOrigin(env, request);
  const byLoc = new Map<string, SitemapUrl>();
  for (const section of [...new Set(sections)]) {
    const urls =
      (await rpc<SitemapUrl[]>(env, 'sitemap_urls', {
        p_section: section,
        p_page: 1,
        p_size: PAGE_SIZE,
      })) ?? [];
    for (const url of urls) {
      if (url.loc && !byLoc.has(url.loc)) byLoc.set(url.loc, url);
    }
  }

  const rows = [...byLoc.values()].slice(0, PAGE_SIZE);
  if (rows.length === 0) {
    // A named file that answered 404 would teach a crawler the section is
    // gone; an empty-but-valid urlset is the honest answer for a young site.
    return xmlResponse(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n',
      1800,
    );
  }

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...rows.map((url) => {
      const day = (url.lastmod ?? '').slice(0, 10);
      const lines = [`    <loc>${escapeXml(`${origin}${url.loc}`)}</loc>`];
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) lines.push(`    <lastmod>${day}</lastmod>`);
      lines.push(`    <changefreq>${escapeXml(url.changefreq)}</changefreq>`);
      lines.push(`    <priority>${Number(url.priority).toFixed(1)}</priority>`);
      return `  <url>\n${lines.join('\n')}\n  </url>`;
    }),
    '</urlset>',
    '',
  ].join('\n');

  return xmlResponse(body, 1800);
}

/** Builds the Pages Function handler for one named sitemap file. */
export function namedSitemapHandler(sections: readonly string[]): PagesFunction<RpcEnv> {
  return async (context) => namedSectionSitemap(context.env, context.request, sections);
}
