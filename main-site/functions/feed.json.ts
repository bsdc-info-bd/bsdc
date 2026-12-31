import { siteOrigin, type RpcEnv } from './_rpc';
import { fetchPublicPosts } from './_lib/public-posts';
import { buildJsonFeed } from './_lib/seo';
import { SITE } from '../src/lib/site';

/**
 * Cloudflare Pages Function — /feed.json and /feed.json?tag=<slug>
 *
 * The JSON Feed twin of `/rss.xml`: same rows (shared `_lib/public-posts.ts`),
 * same public-post rules, machine-friendly shape for readers and aggregators
 * that speak JSON Feed 1.1.
 */
const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const origin = siteOrigin(context.env, context.request);
  const requestUrl = new URL(context.request.url);
  const tag = (requestUrl.searchParams.get('tag') ?? '').trim().toLowerCase();
  if (tag.length > 0 && !TAG_PATTERN.test(tag)) {
    return new Response(JSON.stringify({ error: 'Invalid tag' }), {
      status: 400,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const posts = await fetchPublicPosts(context.env, tag);
  const feed = buildJsonFeed(posts, origin, tag.length > 0 ? `#${tag} — ${SITE.name}` : SITE.name);

  return new Response(JSON.stringify(feed), {
    headers: {
      'content-type': 'application/feed+json; charset=utf-8',
      'cache-control': 'public, max-age=1800',
    },
  });
};
