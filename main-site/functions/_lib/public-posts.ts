/**
 * The one way edge feeds read public posts.
 *
 * Shared by `/rss.xml` and `/feed.json` so the two feeds can never disagree
 * about what "the latest public posts" means. The detailed `rss_posts` RPC
 * is tried first; a null result means the RPC is not deployed yet and the
 * PostgREST fallback keeps the feed alive on a web-only deployment.
 */
import {
  fetchWithTimeout,
  resolveSupabasePublic,
  rpc,
  supabaseAnonHeaders,
  type RpcEnv,
} from '../_rpc';
import type { JsonFeedPost } from './seo';

export interface RssPostRow extends JsonFeedPost {}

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

/**
 * Newest public posts, newest first — exactly the rows both feeds publish.
 * Null from the RPC means "function missing", an empty array means "feed is
 * genuinely empty": only the first triggers the legacy query.
 */
export async function fetchPublicPosts(env: RpcEnv, tag: string): Promise<RssPostRow[]> {
  const detailedPosts = await rpc<RssPostRow[]>(env, 'rss_posts', {
    p_limit: 50,
    p_tag: tag,
  });
  return detailedPosts ?? (await fetchLegacyPosts(env, tag));
}
