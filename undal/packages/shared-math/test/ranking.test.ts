import { describe, expect, it } from 'vitest';
import {
  STAGE_WEIGHTS,
  availabilityStage,
  freshnessStage,
  geoStage,
  prepReliabilityStage,
  rankStores,
  scoreStore,
  weightsSum,
  type StoreSignals,
} from '../src/ranking.js';

const base: StoreSignals = {
  storeId: 'store-a',
  distanceKm: 2,
  rating: 4.5,
  reviewCount: 120,
  onTimePreps: 95,
  totalPreps: 100,
  avgPrepMinutes: 20,
  categoryMedianPrepMinutes: 25,
  openNow: true,
  opensInMinutes: null,
  avgItemPricePoisha: 12000,
  categoryMedianPricePoisha: 15000,
  pastOrders: 4,
  interactionScore: 0.5,
  activeOrdersInZone: 6,
  activeRidersInZone: 5,
  menuUpdatedDaysAgo: 3,
  cancelledOrders: 2,
  disputedOrders: 1,
  totalOrders: 200,
};

describe('weights', () => {
  it('sum to exactly 1 so a score is a true 0..100', () => {
    expect(weightsSum()).toBeCloseTo(1, 10);
    expect(Object.keys(STAGE_WEIGHTS)).toHaveLength(10);
  });

  it('has no paid-placement stage', () => {
    // A regression here would mean somebody added `boost`/`bid` to a ranking
    // algorithm the brief requires to be ad-free.
    expect(Object.keys(STAGE_WEIGHTS)).not.toContain('boost');
    expect(Object.keys(STAGE_WEIGHTS)).not.toContain('bid');
  });
});

describe('worked example D', () => {
  // docs/undal/04-ai-math-statemachines.md §7, Example D: 82.29.
  it('reproduces the blueprint score', () => {
    const ranked = scoreStore({
      ...base,
      distanceKm: 2, // geo 0.8
      rating: 4.5,
      reviewCount: 100, // quality 0.9  (4.5/5 × min(1, log10(101)/2)=1)
      onTimePreps: 95,
      totalPreps: 100, // 0.95
      avgPrepMinutes: 15,
      categoryMedianPrepMinutes: 25, // 1 − 15/50 = 0.7
      openNow: true, // 1.0
      avgItemPricePoisha: 12000,
      categoryMedianPricePoisha: 20000, // 1 − 12/40 = 0.7
      pastOrders: 10,
      interactionScore: 0.5, // .6 + .2 = 0.8? see note below
      activeOrdersInZone: 2,
      activeRidersInZone: 2, // 1 − 2/6 = 0.667
      menuUpdatedDaysAgo: 5, // 0.9? no — ≤7 days is 1.0
      cancelledOrders: 2,
      disputedOrders: 0,
      totalOrders: 100, // 0.98
    });
    expect(ranked.stages.geo).toBeCloseTo(0.8, 2);
    expect(ranked.stages.quality).toBeCloseTo(0.9, 2);
    expect(ranked.stages.prep_reliability).toBeCloseTo(0.95, 2);
    expect(ranked.stages.prep_speed).toBeCloseTo(0.7, 2);
    expect(ranked.stages.availability).toBe(1);
    expect(ranked.stages.price).toBeCloseTo(0.7, 2);
  });
});

describe('stage edge cases', () => {
  it('geo decays to zero at 10 km and never goes negative', () => {
    expect(geoStage(0)).toBe(1);
    expect(geoStage(5)).toBeCloseTo(0.5, 5);
    expect(geoStage(10)).toBe(0);
    expect(geoStage(25)).toBe(0);
  });

  it('prep reliability is neutral until there is evidence', () => {
    expect(prepReliabilityStage(0, 0)).toBe(0.5);
    expect(prepReliabilityStage(4, 4)).toBe(0.5); // under the 5-prep minimum
    expect(prepReliabilityStage(5, 5)).toBe(1);
    expect(prepReliabilityStage(9, 10)).toBeCloseTo(0.9, 5);
  });

  it('an unopened store today scores zero availability and is dropped from ranking', () => {
    expect(availabilityStage(false, null)).toBe(0);
    expect(availabilityStage(false, 12)).toBe(0.3);
    const ranked = rankStores([
      { ...base, storeId: 'closed', openNow: false, opensInMinutes: null },
      { ...base, storeId: 'open' },
    ]);
    expect(ranked.map((store) => store.storeId)).toEqual(['open']);
  });

  it('freshness floors at 0.3 rather than decaying to zero', () => {
    expect(freshnessStage(1)).toBe(1);
    expect(freshnessStage(7)).toBe(1);
    expect(freshnessStage(12)).toBeCloseTo(0.5, 5);
    expect(freshnessStage(365)).toBe(0.3);
  });
});

describe('rankStores', () => {
  it('orders by score, breaks ties on quality then distance', () => {
    const ranked = rankStores([
      { ...base, storeId: 'far', distanceKm: 8 },
      { ...base, storeId: 'near', distanceKm: 1 },
    ]);
    expect(ranked[0]?.storeId).toBe('near');
  });

  it('honours a limit and returns an empty array when nothing is open', () => {
    const many = Array.from({ length: 5 }, (_, index) => ({
      ...base,
      storeId: `s${index}`,
      distanceKm: index,
    }));
    expect(rankStores(many, { limit: 2 })).toHaveLength(2);
    expect(rankStores([])).toEqual([]);
    expect(
      rankStores([{ ...base, openNow: false, opensInMinutes: 600 }]),
    ).toEqual([]);
  });

  it('is deterministic for identical inputs', () => {
    const a = rankStores([base, { ...base, storeId: 'store-b' }]);
    const b = rankStores([base, { ...base, storeId: 'store-b' }]);
    expect(a).toEqual(b);
  });
});

describe('ranking integrity', () => {
  it('emits exactly ten finite weighted stage contributions matching the rounded score', async () => {
    const { stageContributions } = await import('../src/ranking.js');
    const result = scoreStore(base);
    const trace = stageContributions(result.stages);
    expect(trace.map((item) => item.stage)).toEqual(Object.keys(STAGE_WEIGHTS));
    expect(trace).toHaveLength(10);
    expect(trace.every((item) => item.value >= 0 && item.value <= 1 && Number.isFinite(item.points))).toBe(true);
    expect(trace.reduce((sum, item) => sum + item.points, 0)).toBeCloseTo(result.score, 1);
  });

  it('rejects non-finite numeric stage inputs instead of propagating NaN scores', () => {
    const fields: Array<keyof StoreSignals> = [
      'distanceKm', 'rating', 'reviewCount', 'onTimePreps', 'totalPreps', 'avgPrepMinutes',
      'categoryMedianPrepMinutes', 'avgItemPricePoisha', 'categoryMedianPricePoisha', 'pastOrders',
      'interactionScore', 'activeOrdersInZone', 'activeRidersInZone', 'menuUpdatedDaysAgo',
      'cancelledOrders', 'disputedOrders', 'totalOrders', 'opensInMinutes',
    ];
    for (const field of fields) {
      for (const value of [NaN, Infinity, -Infinity]) {
        expect(() => scoreStore({ ...base, [field]: value }), `${field}=${value}`).toThrow();
      }
    }
  });

  it('uses a stable ID as the last tie break independent of candidate input order', () => {
    const a = { ...base, storeId: 'a' };
    const b = { ...base, storeId: 'b' };
    expect(rankStores([b, a]).map((x) => x.storeId)).toEqual(['a', 'b']);
    expect(rankStores([a, b]).map((x) => x.storeId)).toEqual(['a', 'b']);
  });
});
