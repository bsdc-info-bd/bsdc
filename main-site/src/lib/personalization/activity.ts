export type ActivityLayout = 'focused' | 'balanced' | 'explorer';
export type RecommendationReason = 'activity' | 'following' | 'interest';

export interface AffinitySignal {
  tagSlug: string;
  score: number;
  updatedAt: string;
}

export interface PersonalizationTag {
  slug: string;
  label_en: string;
  label_bn: string;
  description: string;
  posts_count: number;
}

export interface RecommendedTag extends PersonalizationTag {
  score: number;
  reason: RecommendationReason;
}

export interface ActivityPersonalizationInput {
  uid: string;
  interests?: readonly string[];
  affinity?: readonly AffinitySignal[];
  followedSlugs?: readonly string[];
  mutedSlugs?: readonly string[];
  tags: readonly PersonalizationTag[];
}

export interface ActivityPersonalization {
  layout: ActivityLayout;
  recommendedTags: RecommendedTag[];
  signalCount: number;
}

export const DEFAULT_PERSONALIZATION: ActivityPersonalization = {
  layout: 'explorer',
  recommendedTags: [],
  signalCount: 0,
};

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/^#/, '');
}

/** FNV-1a, used only to make equal-scoring recommendations stable per member. */
function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Turns existing member activity into a small, explainable recommendation set.
 * No model call, tracking pixel or new personal data is involved. The member id
 * is a tie-break only; it never outweighs an interest or an affinity signal.
 */
export function buildActivityPersonalization(
  input: ActivityPersonalizationInput,
): ActivityPersonalization {
  const muted = new Set((input.mutedSlugs ?? []).map(normalize).filter(Boolean));
  const interests = new Set(
    (input.interests ?? []).map(normalize).filter((slug) => slug && !muted.has(slug)),
  );
  const followed = new Set(
    (input.followedSlugs ?? []).map(normalize).filter((slug) => slug && !muted.has(slug)),
  );
  const affinity = new Map<string, AffinitySignal>();
  for (const signal of input.affinity ?? []) {
    const slug = normalize(signal.tagSlug);
    if (!slug || muted.has(slug)) continue;
    const previous = affinity.get(slug);
    if (!previous || signal.score > previous.score) affinity.set(slug, signal);
  }

  const signalSlugs = new Set<string>([...interests, ...followed, ...affinity.keys()]);
  const candidates = input.tags
    .filter((tag) => !muted.has(normalize(tag.slug)))
    .map((tag) => {
      const slug = normalize(tag.slug);
      const activity = affinity.get(slug)?.score ?? 0;
      const isFollowed = followed.has(slug);
      const isInterest = interests.has(slug);
      const score =
        activity +
        (isFollowed ? 8 : 0) +
        (isInterest ? 5 : 0) +
        Math.log10(Math.max(0, tag.posts_count) + 1);
      const reason: RecommendationReason = affinity.has(slug)
        ? 'activity'
        : isFollowed
          ? 'following'
          : 'interest';
      return { ...tag, slug, score, reason };
    })
    .filter((tag) => signalSlugs.has(tag.slug))
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      const memberOrder =
        stableHash(`${input.uid}:${left.slug}`) - stableHash(`${input.uid}:${right.slug}`);
      return memberOrder !== 0 ? memberOrder : left.slug.localeCompare(right.slug);
    })
    .slice(0, 6);

  const strongestActivity = Math.max(0, ...[...affinity.values()].map((signal) => signal.score));
  const layout: ActivityLayout =
    signalSlugs.size === 0 || signalSlugs.size === 1
      ? 'explorer'
      : signalSlugs.size >= 4 && strongestActivity >= 10
        ? 'focused'
        : 'balanced';

  return { layout, recommendedTags: candidates, signalCount: signalSlugs.size };
}
