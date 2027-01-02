import { escapeXml, rpc, siteOrigin, xmlResponse, type RpcEnv } from './_rpc';
import { fetchPublicPosts } from './_lib/public-posts';
import { SITE } from '../src/lib/site';

/**
 * Cloudflare Pages Function — /rss.xml and /rss.xml?tag=<slug>
 *
 * The database function applies the same public-post and public-channel rules
 * as the sitemap. The feed contains enough context for a reader to identify a
 * post, its author, topics, cover and discussion without opening the site first.
 * The row fetching lives in `_lib/public-posts.ts`, shared with `/feed.json`.
 */
const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

function dateHeader(value: string | null): string {
  const date = new Date(value ?? '');
  return Number.isNaN(date.getTime()) ? '' : date.toUTCString();
}

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const origin = siteOrigin(context.env, context.request);
  const requestUrl = new URL(context.request.url);
  const tag = (requestUrl.searchParams.get('tag') ?? '').trim().toLowerCase();
  if (tag.length > 0 && !TAG_PATTERN.test(tag)) {
    return new Response('Invalid tag', { status: 400 });
  }

  const posts = await fetchPublicPosts(context.env, tag);

  const items = posts
    .map((post) => {
      const url = `${origin}/p/${post.slug}`;
      const title =
        post.title.trim().length > 0
          ? post.title.trim()
          : post.excerpt.trim().slice(0, 80) || 'BSDC Post';
      const summary = post.excerpt.trim().length > 0 ? post.excerpt : post.body.slice(0, 400);
      const published = dateHeader(post.published_at ?? post.updated_at);
      const author = post.author_name.trim() || post.author_username || 'BSDC member';
      const tags = Array.isArray(post.tags) ? post.tags.filter((value) => value.length > 0) : [];
      const cover = post.cover_url.trim();
      return [
        '    <item>',
        `      <title>${escapeXml(title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(url)}</guid>`,
        `      <description>${escapeXml(summary)}</description>`,
        `      <content:encoded>${escapeXml(post.body || post.excerpt)}</content:encoded>`,
        `      <dc:creator>${escapeXml(author)}</dc:creator>`,
        `      <comments>${escapeXml(`${url}#comments`)}</comments>`,
        published === '' ? '' : `      <pubDate>${published}</pubDate>`,
        ...tags.map((value) => `      <category>${escapeXml(value)}</category>`),
        cover.startsWith('https://')
          ? `      <media:content url="${escapeXml(cover)}" medium="image" />`
          : '',
        '    </item>',
      ]
        .filter((line) => line !== '')
        .join('\n');
    })
    .join('\n');

  // AI tech tips ride the same feed (0233): newest published tips first-class
  // as items, so subscribers see them without polling the directory. A tag
  // feed filters tips by the same tag; any read failure simply omits them.
  const tipRows = await rpc<
    Array<{
      slug: string;
      title: string;
      summary: string;
      category_tags: string[];
      published_at: string | null;
    }>
  >(context.env, 'list_ai_tips', {
    ...(tag.length > 0 ? { p_tag: tag } : {}),
    p_page: 1,
    p_page_size: 20,
  }).catch(() => null);
  const tipItems = (tipRows ?? [])
    .map((tip) => {
      const url = `${origin}/tips/${tip.slug}`;
      const published = dateHeader(tip.published_at);
      return [
        '    <item>',
        `      <title>${escapeXml(tip.title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(url)}</guid>`,
        `      <description>${escapeXml(tip.summary)}</description>`,
        published === '' ? '' : `      <pubDate>${published}</pubDate>`,
        ...(Array.isArray(tip.category_tags) ? tip.category_tags : []).map(
          (value) => `      <category>${escapeXml(value)}</category>`,
        ),
        '    </item>',
      ]
        .filter((line) => line !== '')
        .join('\n');
    })
    .join('\n');

  const feedPath = `${origin}/rss.xml${tag.length > 0 ? `?tag=${encodeURIComponent(tag)}` : ''}`;
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>${escapeXml(tag.length > 0 ? `#${tag} — ${SITE.name}` : SITE.name)}</title>
    <link>${escapeXml(`${origin}/`)}</link>
    <description>${escapeXml(tag.length > 0 ? `New public BSDC posts tagged ${tag}.` : SITE.tagline.en)}</description>
    <language>bn-BD</language>
    <atom:link href="${escapeXml(feedPath)}" rel="self" type="application/rss+xml" />
${items}
${tipItems}
  </channel>
</rss>
`;

  return xmlResponse(body, 1800);
};
