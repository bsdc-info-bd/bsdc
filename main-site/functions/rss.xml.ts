import {
  escapeXml,
  fetchWithTimeout,
  resolveSupabasePublic,
  rpc,
  siteOrigin,
  supabaseAnonHeaders,
  xmlResponse,
  type RpcEnv,
} from './_rpc';
import { SITE } from '../src/lib/site';

/**
 * Cloudflare Pages Function — /rss.xml and /rss.xml?tag=<slug>
 *
 * The database function applies the same public-post and public-channel rules
 * as the sitemap. The feed contains enough context for a reader to identify a
 * post, its author, topics, cover and discussion without opening the site first.
 */
interface RssPostRow {
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  cover_url: string;
  published_at: string | null;
  updated_at: string;
  language: string;
  author_name: string;
  author_username: string | null;
  tags: string[] | null;
  comments_count: number;
}

const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

function dateHeader(value: string | null): string {
  const date = new Date(value ?? '');
  return Number.isNaN(date.getTime()) ? '' : date.toUTCString();
}

interface LegacyPostRow {
  slug: string;
  title: string;
  excerpt: string;
  published_at: string | null;
  updated_at: string;
  post_tags?: { tag_slug: string }[] | null;
}

/** Preserve the old feed if the detailed RPC has not been deployed yet. */
async function fetchLegacyPosts(env: RpcEnv, tag: string): Promise<RssPostRow[]> {
  const target = resolveSupabasePublic(env);
  if (target === null) return [];
  const select = tag
    ? 'slug,title,excerpt,published_at,updated_at,post_tags!inner(tag_slug)'
    : 'slug,title,excerpt,published_at,updated_at';
  const query =
    `posts?select=${select}` +
    '&status=eq.published&visibility=eq.public&deleted_at=is.null&channel_id=is.null' +
    (tag ? `&post_tags.tag_slug=eq.${encodeURIComponent(tag)}` : '') +
    '&order=published_at.desc.nullslast&limit=50';
  try {
    const response = await fetchWithTimeout(
      `${target.base}/rest/v1/${query}`,
      { headers: supabaseAnonHeaders(target.key) },
      6_000,
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return [];
    }
    const rows = (await response.json()) as LegacyPostRow[];
    return rows.map((row) => ({
      ...row,
      body: row.excerpt,
      cover_url: '',
      language: 'bn',
      author_name: 'BSDC member',
      author_username: null,
      tags: (row.post_tags ?? []).map((rowTag) => rowTag.tag_slug),
      comments_count: 0,
    }));
  } catch {
    return [];
  }
}

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const origin = siteOrigin(context.env, context.request);
  const requestUrl = new URL(context.request.url);
  const tag = (requestUrl.searchParams.get('tag') ?? '').trim().toLowerCase();
  if (tag.length > 0 && !TAG_PATTERN.test(tag)) {
    return new Response('Invalid tag', { status: 400 });
  }

  const detailedPosts = await rpc<RssPostRow[]>(context.env, 'rss_posts', {
    p_limit: 50,
    p_tag: tag,
  });
  // Null means the RPC is unavailable; an empty array is a successful empty
  // feed and must not trigger a second, potentially different query.
  const posts = detailedPosts ?? (await fetchLegacyPosts(context.env, tag));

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
  </channel>
</rss>
`;

  return xmlResponse(body, 1800);
};
