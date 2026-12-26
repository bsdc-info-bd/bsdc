import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import { fetchTagsBySlugs } from '@/lib/tags/tag-repository';
import {
  buildActivityPersonalization,
  type AffinitySignal,
  type ActivityPersonalization,
} from './activity';

/** Read only the member's own signals; all other catalog data is public. */
export async function fetchActivityPersonalization(
  uid: string,
  interests: readonly string[],
): Promise<ActivityPersonalization> {
  if (uid.length === 0) return buildActivityPersonalization({ uid, interests, tags: [] });
  const supabase = getSupabase();
  const [affinityResult, followsResult, preferencesResult] = await Promise.all([
    supabase
      .from('topic_affinity')
      .select('tag_slug,score,updated_at')
      .eq('uid', uid)
      .order('score', { ascending: false })
      .limit(40),
    supabase.from('tag_follows').select('tag_slug').eq('uid', uid).limit(100),
    supabase.from('feed_preferences').select('muted_tags').eq('uid', uid).maybeSingle(),
  ]);
  if (affinityResult.error) throw toDataError(affinityResult.error);
  if (followsResult.error) throw toDataError(followsResult.error);
  if (preferencesResult.error && preferencesResult.error.code !== 'PGRST116') {
    throw toDataError(preferencesResult.error);
  }

  const affinity: AffinitySignal[] = (affinityResult.data ?? []).map((row) => ({
    tagSlug: row.tag_slug,
    score: row.score,
    updatedAt: row.updated_at,
  }));
  const followedSlugs = (followsResult.data ?? []).map((row) => row.tag_slug);
  const mutedSlugs = Array.isArray(preferencesResult.data?.muted_tags)
    ? preferencesResult.data.muted_tags.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];
  const slugs = [...interests, ...affinity.map((signal) => signal.tagSlug), ...followedSlugs];
  const tags = await fetchTagsBySlugs(slugs);
  return buildActivityPersonalization({
    uid,
    interests,
    affinity,
    followedSlugs,
    mutedSlugs,
    tags,
  });
}
