import { escapeXml, rpc, siteOrigin, xmlResponse, type RpcEnv } from './_rpc';

/**
 * Cloudflare Pages Function — /sitemap.xml
 *
 * The index. The static half is built at deploy time and never changes
 * between deploys; the rest is counted live, because a sitemap that lags a
 * day behind the content is a sitemap that teaches a crawler to come back
 * less often.
 */
interface Section {
  section: string;
  urls: number;
  pages: number;
  lastmod: string | null;
}

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const origin = siteOrigin(context.env, context.request);
  const [baseSections, commentSections, tagSections] = await Promise.all([
    rpc<Section[]>(context.env, 'sitemap_sections', { p_size: 1000 }),
    rpc<Section[]>(context.env, 'comment_sitemap_sections', { p_size: 1000 }).catch(() => []),
    rpc<Section[]>(context.env, 'tag_sitemap_sections', { p_size: 1000 }).catch(() => null),
  ]);
  // The dedicated tag section keeps the existing posts-bearing and SEO-override
  // rules while adding metadata-aware pagination. Replace, rather than append
  // to, the older tag section so a URL never appears in two sitemap files. If
  // the new RPC is not deployed yet, retain the older section instead of
  // silently removing every tag URL during a web-only deployment.
  const sections = [
    ...(baseSections ?? []).filter((section) => section.section !== 'tags' || tagSections === null),
    ...(tagSections ?? []),
    ...(commentSections ?? []),
  ];

  const files: { loc: string; lastmod: string | null }[] = [
    { loc: `${origin}/sitemap-static.xml`, lastmod: null },
  ];
  for (const section of sections) {
    // A section with nothing in it is not advertised: an index entry that leads to
    // an empty file tells a crawler the file is stale, which it is not.
    if (section.urls === 0) continue;
    for (let page = 1; page <= Math.max(1, section.pages); page += 1) {
      files.push({
        loc: `${origin}/sitemaps/${section.section}-${page}.xml`,
        lastmod: section.lastmod,
      });
    }
  }

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...files.map((file) => {
      const day = (file.lastmod ?? '').slice(0, 10);
      const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(day) ? `\n    <lastmod>${day}</lastmod>` : '';
      return `  <sitemap>\n    <loc>${escapeXml(file.loc)}</loc>${lastmod}\n  </sitemap>`;
    }),
    '</sitemapindex>',
    '',
  ].join('\n');

  return xmlResponse(body);
};
