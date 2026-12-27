import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type { TagFollowRow, TagRow } from '@/lib/supabase/types';

export const TAG_DIRECTORY_PAGE_SIZE = 60;

export interface TagDirectoryOptions {
  query?: string;
  page?: number;
  pageSize?: number;
  isBuiltin?: boolean;
}

export interface TagDirectoryResult {
  tags: TagRow[];
  total: number;
}

function searchNeedle(value: string): string {
  // PostgREST's `or` syntax uses commas and parentheses as operators. Keep a
  // reader's search to ordinary words and hyphenated slugs rather than allowing
  // it to change the query shape.
  return value
    .trim()
    .toLowerCase()
    .replace(/[%_,().]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

/** A page of the public tag catalog, including tags with no posts yet. */
export async function fetchTagDirectory(
  options: TagDirectoryOptions = {},
): Promise<TagDirectoryResult> {
  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.max(
    1,
    Math.min(100, Math.trunc(options.pageSize ?? TAG_DIRECTORY_PAGE_SIZE)),
  );
  const needle = searchNeedle(options.query ?? '');
  let request = getSupabase().from('tags').select('*', { count: 'exact' });
  if (needle.length > 0) {
    const pattern = `%${needle}%`;
    request = request.or(
      `slug.ilike.${pattern},label_en.ilike.${pattern},label_bn.ilike.${pattern},description.ilike.${pattern}`,
    );
  }
  if (options.isBuiltin !== undefined) request = request.eq('is_builtin', options.isBuiltin);

  const { data, error, count } = await request
    .order('posts_count', { ascending: false })
    .order('slug', { ascending: true })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw toDataError(error);
  return { tags: data ?? [], total: count ?? data?.length ?? 0 };
}

/** Fetch catalog rows for the member's interests and affinity signals. */
export async function fetchTagsBySlugs(slugs: readonly string[]): Promise<TagRow[]> {
  const wanted = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
  if (wanted.length === 0) return [];
  const tags: TagRow[] = [];
  // PostgREST installations differ in their IN-list limits. Small chunks keep
  // personalization bounded without dropping a member's strongest signals.
  for (let offset = 0; offset < wanted.length; offset += 100) {
    const { data, error } = await getSupabase()
      .from('tags')
      .select('*')
      .in('slug', wanted.slice(offset, offset + 100));
    if (error) throw toDataError(error);
    tags.push(...(data ?? []));
  }
  return tags;
}

/** The signed-in member's followed tags. RLS also restricts this to their uid. */
export async function fetchFollowedTags(uid: string): Promise<TagFollowRow[]> {
  if (uid.length === 0) return [];
  const { data, error } = await getSupabase()
    .from('tag_follows')
    .select('uid,tag_slug,created_at')
    .eq('uid', uid)
    .order('created_at', { ascending: false });
  if (error) throw toDataError(error);
  return data ?? [];
}

export async function fetchTagFollowState(uid: string, slug: string): Promise<boolean> {
  if (uid.length === 0 || slug.length === 0) return false;
  const { data, error } = await getSupabase()
    .from('tag_follows')
    .select('tag_slug')
    .eq('uid', uid)
    .eq('tag_slug', slug.toLowerCase())
    .maybeSingle();
  if (error && error.code !== 'PGRST116') throw toDataError(error);
  return data !== null;
}

/** Atomically toggle a follow in Postgres; the browser never writes another uid. */
export async function toggleTagFollow(slug: string): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('toggle_tag_follow', {
    p_tag_slug: slug.toLowerCase(),
  });
  if (error) throw toDataError(error);
  return data === true;
}
