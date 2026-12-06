/**
 * ETA — docs/undal/04-ai-math-statemachines.md §1.4.
 *
 * An estimate is the most-read number in the product and the easiest to get
 * quietly wrong, so these tests pin the three failure modes rather than the
 * arithmetic alone: a promise that is ignored, a range that never widens, and a
 * total that can go below what is achievable.
 */
import { describe, expect, it } from 'vitest';
import {
  MIN_TOTAL_MINUTES,
  WEATHER_FACTOR,
  estimateEta,
  estimatePrepMinutes,
  formatEta,
} from '../src/eta.js';

describe('prep estimation', () => {
  it('is the store average for a normal basket in clear weather', () => {
    expect(estimatePrepMinutes({ storeBaseMinutes: 20, itemCount: 3 })).toBe(20);
  });

  it('adds 10% per item past three', () => {
    // 20 × (1 + 0.1 × 2) = 24
    expect(estimatePrepMinutes({ storeBaseMinutes: 20, itemCount: 5 })).toBe(24);
  });

  it('applies the brief’s weather multipliers', () => {
    expect(WEATHER_FACTOR.rain).toBe(1.15);
    expect(WEATHER_FACTOR.storm).toBe(1.3);
    // 20 × 1.15 = 23, 20 × 1.3 = 26
    expect(estimatePrepMinutes({ storeBaseMinutes: 20, itemCount: 1, weather: 'rain' })).toBe(23);
    expect(estimatePrepMinutes({ storeBaseMinutes: 20, itemCount: 1, weather: 'storm' })).toBe(26);
  });

  it('clamps to the 5..200 the vendor board also enforces', () => {
    expect(estimatePrepMinutes({ storeBaseMinutes: 200, itemCount: 40, weather: 'storm' })).toBe(200);
    expect(estimatePrepMinutes({ storeBaseMinutes: 1, itemCount: 1 })).toBe(5);
  });

  it('refuses weather it does not know rather than assuming clear', () => {
    expect(() =>
      estimatePrepMinutes({ storeBaseMinutes: 20, itemCount: 1, weather: 'snow' as never }),
    ).toThrow(/unknown weather/i);
  });
});

describe('the total', () => {
  it('is prep plus travel', () => {
    const eta = estimateEta({ storeBaseMinutes: 20, itemCount: 2, travelMinutes: 12 });
    expect(eta.prepMinutes).toBe(20);
    expect(eta.travelMinutes).toBe(12);
    expect(eta.totalMinutes).toBe(32);
  });

  it('never goes below the floor, however short the ride', () => {
    const eta = estimateEta({ storeBaseMinutes: 5, itemCount: 1, travelMinutes: 0 });
    // 5 + 0 is arithmetic; 5 minutes is not a delivery.
    expect(eta.totalMinutes).toBe(MIN_TOTAL_MINUTES);
    expect(eta.lowMinutes).toBeGreaterThanOrEqual(MIN_TOTAL_MINUTES);
  });

  it('treats a negative travel time as zero instead of shortening an ETA', () => {
    const eta = estimateEta({ storeBaseMinutes: 20, itemCount: 1, travelMinutes: -30 });
    expect(eta.travelMinutes).toBe(0);
    expect(eta.totalMinutes).toBe(20);
  });
});

describe('the vendor’s promise', () => {
  it('replaces the estimate once the kitchen has spoken', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20,
      itemCount: 2,
      travelMinutes: 10,
      confirmedPrepMinutes: 45,
    });
    expect(eta.basis).toBe('vendor_promise');
    expect(eta.prepMinutes).toBe(45);
    expect(eta.totalMinutes).toBe(55);
  });

  it('is not averaged with the estimate', () => {
    // 45 promised, 20 estimated: an average of 32.5 would be a number nobody is
    // working to. The promise is the promise.
    const eta = estimateEta({
      storeBaseMinutes: 20,
      itemCount: 2,
      travelMinutes: 10,
      confirmedPrepMinutes: 45,
    });
    expect(eta.prepMinutes).not.toBe(32);
  });

  it('falls back to the estimate when there is no promise yet', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20,
      itemCount: 2,
      travelMinutes: 10,
      confirmedPrepMinutes: null,
    });
    expect(eta.basis).toBe('estimate');
    expect(eta.prepMinutes).toBe(20);
  });

  it('ignores a promise of zero rather than promising instant food', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20,
      itemCount: 2,
      travelMinutes: 10,
      confirmedPrepMinutes: 0,
    });
    expect(eta.basis).toBe('estimate');
  });
});

describe('confidence and the range', () => {
  it('is 1.0 when traffic is perfectly predictable, and the range collapses', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20,
      itemCount: 1,
      travelMinutes: 10,
      trafficVariance: 0,
    });
    expect(eta.confidence).toBe(1);
    expect(eta.lowMinutes).toBe(eta.totalMinutes);
    expect(eta.highMinutes).toBe(eta.totalMinutes);
  });

  it('floors at 0.5 in total chaos, and the band is then ±40%', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20,
      itemCount: 1,
      travelMinutes: 10,
      trafficVariance: 1,
    });
    expect(eta.confidence).toBe(0.5);
    // 30 total, spread = 30 × 0.8 × 0.5 = 12
    expect(eta.lowMinutes).toBe(18);
    expect(eta.highMinutes).toBe(42);
  });

  it('widens monotonically as confidence falls', () => {
    const confident = estimateEta({
      storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10, trafficVariance: 0.1,
    });
    const unsure = estimateEta({
      storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10, trafficVariance: 0.9,
    });
    expect(unsure.highMinutes - unsure.lowMinutes).toBeGreaterThan(
      confident.highMinutes - confident.lowMinutes,
    );
  });

  it('clamps a variance outside 0..1 instead of producing a negative band', () => {
    const wild = estimateEta({
      storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10, trafficVariance: 4,
    });
    expect(wild.confidence).toBe(0.5);
    expect(wild.lowMinutes).toBeLessThan(wild.highMinutes);
  });
});

describe('formatting', () => {
  it('shows a point estimate when the range has collapsed', () => {
    const eta = estimateEta({ storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10 });
    expect(formatEta(eta)).toBe('30 min');
  });

  it('shows a range when it has not', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10, trafficVariance: 1,
    });
    expect(formatEta(eta)).toBe('18–42 min');
  });

  it('uses Bengali numerals on the Bengali screen', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10, trafficVariance: 1,
    });
    expect(formatEta(eta, 'bengali')).toBe('১৮–৪২ min');
  });

  it('uses an en dash, not a hyphen, in the range', () => {
    const eta = estimateEta({
      storeBaseMinutes: 20, itemCount: 1, travelMinutes: 10, trafficVariance: 1,
    });
    expect(formatEta(eta)).toContain('–');
    expect(formatEta(eta)).not.toContain('-');
  });
});
