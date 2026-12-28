import type { BillboardPlacement } from './billboard-types';

/** Hard page budgets. Native house inventory and paid campaigns remain separate. */
export const MAX_BILLBOARDS_PER_PAGE = 3;
export const MAX_PAID_ADS_PER_PAGE = 3;

/**
 * CSS breakpoints used by the reading layouts. Keeping the breakpoint in the
 * policy, rather than inferring it from a hidden DOM node, prevents hidden
 * slots from consuming inventory or issuing unnecessary requests.
 */
export type BillboardBreakpoint = 'mobile' | 'tablet' | 'desktop' | 'wide';
export type BillboardSurface = 'feed' | 'post' | 'profile';

const FEED_MOBILE = ['feed_first', 'mobile_popup', 'feed_second'] as const;
/** From tablet upward the feed carries the lead slot plus both rail slots. */
const FEED_COLUMNS = ['feed_first', 'sidebar_right_1', 'sidebar_right_2'] as const;
const FEED_WIDE = FEED_COLUMNS;
const POST_MOBILE = ['mobile_popup'] as const;
const POST_COLUMNS = ['post_footer', 'post_comments_top'] as const;
const POST_AUTHOR = ['post_footer', 'post_comments_top', 'sidebar_right_1'] as const;
const PROFILE_COLUMNS = ['feed_first', 'sidebar_right_1'] as const;
const PROFILE_WIDE = ['feed_first', 'sidebar_right_1', 'sidebar_right_2'] as const;

/**
 * Return the complete, ordered native allocation for one page and breakpoint.
 * Every returned list has at most three entries and no duplicate placement.
 * Callers render only these placements; they do not maintain a mutable counter.
 */
export function billboardPlacementsForSurface(
  surface: BillboardSurface,
  breakpoint: BillboardBreakpoint,
): readonly BillboardPlacement[] {
  let placements: readonly BillboardPlacement[];
  switch (surface) {
    case 'feed':
      placements =
        breakpoint === 'mobile' ? FEED_MOBILE : breakpoint === 'wide' ? FEED_WIDE : FEED_COLUMNS;
      break;
    case 'post':
      placements =
        breakpoint === 'mobile'
          ? POST_MOBILE
          : breakpoint === 'tablet'
            ? POST_COLUMNS
            : POST_AUTHOR;
      break;
    case 'profile':
      placements =
        breakpoint === 'mobile'
          ? POST_MOBILE
          : breakpoint === 'wide'
            ? PROFILE_WIDE
            : PROFILE_COLUMNS;
      break;
  }
  return placements.slice(0, MAX_BILLBOARDS_PER_PAGE);
}

export function includesBillboardPlacement(
  placements: readonly BillboardPlacement[],
  placement: BillboardPlacement,
): boolean {
  return placements.includes(placement);
}
