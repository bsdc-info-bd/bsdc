import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
const repository = () => import('@/lib/interactions/interaction-repository');
import type { FeedTopComment } from '@/lib/interactions/interaction-repository';

const EMPTY = new Map<string, FeedTopComment>();

/**
 * The comment each card on this page quotes — most-liked first, one request
 * for the whole page, kept as a map so a card reads its own in O(1).
 *
 * The key is the sorted set of post ids, so scrolling into a new page of the
 * feed refetches once for the new set instead of once per card, and the
 * previous map stays on screen while it loads.
 */
export function useTopComments(postIds: readonly string[]): Map<string, FeedTopComment> {
  const key = useMemo(() => [...new Set(postIds)].slice(0, 40).sort().join(','), [postIds]);

  const query = useQuery({
    queryKey: ['top-comments', key],
    enabled: key.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => (await repository()).fetchTopComments(key.split(',')),
  });

  return query.data ?? EMPTY;
}
