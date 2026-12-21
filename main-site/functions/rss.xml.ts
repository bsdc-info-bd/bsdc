import {
  fetchWithTimeout,
  resolveSupabasePublic,
  siteOrigin,
  supabaseAnonHeaders,
  xmlResponse,
  escapeXml,
  type RpcEnv,
} from './_rpc';
import { SITE } from '../src/lib/site';

/**
 * Cloudflare Pages Function — /rss.xml
 *
 * The thirty most recent public posts. Readers poll a feed far more often
 * than a person loads a page, so this asks PostgREST for exactly the columns
 * it prints and nothing else, and it is cached for half an hour.
 */
interface PostRow {
  slug: string;
  title: string;
  excerpt: string;
  published_at: string | null;
  updated_at: string;
}

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const origin = siteOrigin(context.env, context.request);
  const target = resolveSupabasePublic(context.env);

  let posts: PostRow[] = [];
  if (target !== null) {
    const query =
      'posts?select=slug,title,excerpt,published_at,updated_at' +
      '&status=eq.published&visibility=eq.public&deleted_at=is.null&channel_id=is.null&order=published_at.desc.nullslast&limit=30';
    try {
      const response = await fetchWithTimeout(
        `${target.base}/rest/v1/${query}`,
        { headers: supabaseAnonHeaders(target.key) },
        6_000,
      );
      if (response.ok) posts = (await response.json()) as PostRow[];
      else void response.body?.cancel().catch(() => undefined);
    } catch {
      // An unreachable database means an empty feed, never a broken one.
      posts = [];
    }
  }

  const items = posts
    .map((post) => {
      const url = `${origin}/p/${post.slug}`;
      const title =
        post.title.trim().length > 0
          ? post.title.trim()
          : post.excerpt.trim().slice(0, 80) || 'BSDC Post';
      const date = new Date(post.published_at ?? post.updated_at);
      const pubDate = Number.isNaN(date.getTime()) ? '' : date.toUTCString();
      return [
        '    <item>',
        `      <title>${escapeXml(title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(url)}</guid>`,
        `      <description>${escapeXml(post.excerpt)}</description>`,
        pubDate === '' ? '' : `      <pubDate>${pubDate}</pubDate>`,
        '    </item>',
      ]
        .filter((line) => line !== '')
        .join('\n');
    })
    .join('\n');

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(SITE.name)}</title>
    <link>${escapeXml(`${origin}/`)}</link>
    <description>${escapeXml(SITE.tagline.en)}</description>
    <language>bn-BD</language>
    <atom:link href="${escapeXml(`${origin}/rss.xml`)}" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;

  return xmlResponse(body, 1800);
};
