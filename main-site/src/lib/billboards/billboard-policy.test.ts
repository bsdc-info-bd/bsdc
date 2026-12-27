import { describe, expect, it } from 'vitest';
import {
  billboardPlacementsForSurface,
  MAX_BILLBOARDS_PER_PAGE,
  MAX_PAID_ADS_PER_PAGE,
  type BillboardBreakpoint,
  type BillboardSurface,
} from './billboard-policy';

const breakpoints: BillboardBreakpoint[] = ['mobile', 'tablet', 'desktop', 'wide'];
const surfaces: BillboardSurface[] = ['feed', 'post', 'profile'];

describe('native billboard page budgets', () => {
  it('keeps every surface allocation unique and within three units', () => {
    for (const surface of surfaces) {
      for (const breakpoint of breakpoints) {
        const placements = billboardPlacementsForSurface(surface, breakpoint);
        expect(placements.length).toBeLessThanOrEqual(MAX_BILLBOARDS_PER_PAGE);
        expect(new Set(placements).size).toBe(placements.length);
      }
    }
    expect(MAX_PAID_ADS_PER_PAGE).toBe(3);
  });

  it('uses mobile pull plus feed slots on phones and right-rail slots on wide feeds', () => {
    expect(billboardPlacementsForSurface('feed', 'mobile')).toEqual([
      'mobile_pull',
      'feed_first',
      'feed_second',
    ]);
    expect(billboardPlacementsForSurface('feed', 'wide')).toEqual([
      'feed_first',
      'sidebar_right_1',
      'sidebar_right_2',
    ]);
  });

  it('uses mobile post surfaces or article/author surfaces without overlap', () => {
    expect(billboardPlacementsForSurface('post', 'mobile')).toEqual([
      'mobile_pull',
      'mobile_popup',
      'mobile_slide',
    ]);
    expect(billboardPlacementsForSurface('post', 'tablet')).toEqual([
      'post_footer',
      'post_comments_top',
    ]);
    expect(billboardPlacementsForSurface('post', 'desktop')).toEqual([
      'post_footer',
      'post_comments_top',
      'sidebar_right_1',
    ]);
  });

  it('gives profiles an explicit bounded allocation', () => {
    expect(billboardPlacementsForSurface('profile', 'mobile')).toHaveLength(3);
    expect(billboardPlacementsForSurface('profile', 'wide')).toEqual([
      'feed_first',
      'sidebar_right_1',
      'sidebar_right_2',
    ]);
  });
});
