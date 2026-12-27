import type { Post } from '@/lib/content/post-repository';
import type { ScoredCandidate } from './ranking';

export interface CoverRankedPost {
  readonly candidate: ScoredCandidate;
  readonly post: Post;
}

export function hasCover(post: Post): boolean {
  return post.coverUrl.trim().length > 0 || post.media.length > 0;
}

/**
 * Cover-bearing, high-reach stories form the lead group. The original ranking
 * is retained inside the non-cover group so personalization is not discarded.
 * The pure function is shared by web tests and the Android ranking contract.
 */
export function coverLedOrder(items: readonly CoverRankedPost[]): CoverRankedPost[] {
  const reach = (post: Post): number => post.views + post.likes * 2 + post.comments * 3;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const coverDifference = Number(hasCover(b.item.post)) - Number(hasCover(a.item.post));
      if (coverDifference !== 0) return coverDifference;
      if (hasCover(a.item.post) && hasCover(b.item.post)) {
        const reachDifference = reach(b.item.post) - reach(a.item.post);
        if (reachDifference !== 0) return reachDifference;
      }
      return a.index - b.index;
    })
    .map(({ item }) => item);
}
