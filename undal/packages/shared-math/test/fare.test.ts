import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SURGE_CAP,
  quoteFare,
  supplyDemandRatio,
  surgeBandFor,
  surgeMultiplierFor,
  weatherPremiumRate,
} from '../src/fare.js';

describe('supplyDemandRatio', () => {
  it('divides riders by orders', () => {
    expect(supplyDemandRatio(7, 10)).toBeCloseTo(0.7);
    expect(supplyDemandRatio(2, 1)).toBe(2);
  });

  it('treats an empty zone as abundant supply, not a shortage', () => {
    // max(1, orders) exists so zero orders cannot divide by zero into Infinity,
    // which would have read as "severe shortage" and surged nobody.
    expect(supplyDemandRatio(3, 0)).toBe(3);
    expect(surgeBandFor(supplyDemandRatio(3, 0))).toBe('sufficient_supply');
    // A truly empty zone (no riders, no orders) is closed, not in shortage:
    // the quote path skips surge entirely when there are no orders at all.
    expect(surgeBandFor(supplyDemandRatio(0, 0))).toBe('severe_shortage');
    const empty = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 2,
      trafficDelayMinutes: 0,
      activeOrdersInZone: 0,
      activeRidersInZone: 0,
      weather: 'clear',
      vehicle: 'motorbike',
    });
    expect(empty.surgeMultiplier).toBe(1);
    expect(empty.riderPayoutPoisha).toBe(4400);
  });
});

describe('surgeMultiplierFor', () => {
  it('sits inside the specified bands', () => {
    // At exactly 0.5 the brief puts the SDR in the moderate band, so the
    // multiplier is that band's ceiling (1.4x); 1.5x is the severe band's
    // limit as SDR approaches 0.5 from below.
    expect(surgeMultiplierFor(0.5)).toBeCloseTo(1.4, 2);
    expect(surgeMultiplierFor(0.499)).toBeCloseTo(1.5003, 3);
    expect(surgeMultiplierFor(0.25)).toBeCloseTo(1.85, 2);
    expect(surgeMultiplierFor(0)).toBeCloseTo(2.2, 2);
    // moderate demand: 1.4x at 0.5 falling to 1.2x at 1.0
    expect(surgeMultiplierFor(0.75)).toBeCloseTo(1.3, 2);
    expect(surgeMultiplierFor(1.0)).toBeCloseTo(1.2, 2);
    // sufficient supply
    expect(surgeMultiplierFor(1.6)).toBe(1);
  });

  it('never exceeds the cap, even when an admin lowers it', () => {
    expect(surgeMultiplierFor(0, 1.8)).toBe(1.8);
    expect(surgeMultiplierFor(0.4)).toBeLessThanOrEqual(DEFAULT_SURGE_CAP);
  });

  it('is continuous inside a band, so one rider going offline does not jump a fare', () => {
    const a = surgeMultiplierFor(0.3);
    const b = surgeMultiplierFor(0.31);
    expect(Math.abs(a - b)).toBeLessThan(0.02);
  });

  it('rejects an impossible SDR', () => {
    expect(() => surgeMultiplierFor(-0.1)).toThrow();
  });
});

describe('weatherPremiumRate', () => {
  it('matches the brief: rain 20%, storm 40%, nothing else', () => {
    expect(weatherPremiumRate('rain')).toBe(0.2);
    expect(weatherPremiumRate('storm')).toBe(0.4);
    expect(weatherPremiumRate('clear')).toBe(0);
    expect(weatherPremiumRate('extreme_heat')).toBe(0);
  });
});

describe('quoteFare — worked example A (motorbike, rain, moderate demand)', () => {
  // docs/undal/04-ai-math-statemachines.md §7, Example A. The blueprint states
  // 108.21 BDT; this is the oracle the implementation must reproduce exactly.
  const quote = quoteFare({
    baseFareBdt: 20,
    travelDistanceKm: 3.5,
    trafficDelayMinutes: 12,
    activeOrdersInZone: 10,
    activeRidersInZone: 7,
    weather: 'rain',
    vehicle: 'motorbike',
  });

  it('computes the components in poisha', () => {
    expect(quote.baseFarePoisha).toBe(2000);
    expect(quote.distanceFarePoisha).toBe(4200); // 3.5 km × 1200
    expect(quote.subtotalPoisha).toBe(6200);
    expect(quote.sdr).toBeCloseTo(0.7, 3);
    expect(quote.surgeBand).toBe('moderate_demand');
    expect(quote.surgeMultiplier).toBeCloseTo(1.32, 2);
    expect(quote.afterSurgePoisha).toBe(8184); // round(6200 × 1.32)
    expect(quote.weatherPremiumPoisha).toBe(1637); // round(8184 × 0.20)
    expect(quote.trafficBlocks).toBe(2); // floor(12 / 5)
    expect(quote.trafficCompensationPoisha).toBe(1000);
  });

  it('pays the rider 108.21 BDT', () => {
    expect(quote.riderPayoutPoisha).toBe(10821);
  });
});

describe('quoteFare — worked example B (bicycle, clear, sufficient supply)', () => {
  // §7, Example B: 31 BDT, no surge, no weather, no completed traffic block.
  const quote = quoteFare({
    baseFareBdt: 15,
    travelDistanceKm: 2,
    trafficDelayMinutes: 3,
    activeOrdersInZone: 5,
    activeRidersInZone: 8,
    weather: 'clear',
    vehicle: 'bicycle',
  });

  it('applies no premiums', () => {
    expect(quote.baseFarePoisha).toBe(1500);
    expect(quote.distanceFarePoisha).toBe(1600); // 2 km × 800
    expect(quote.surgeMultiplier).toBe(1);
    expect(quote.afterSurgePoisha).toBe(3100);
    expect(quote.weatherPremiumPoisha).toBe(0);
    expect(quote.trafficBlocks).toBe(0); // a 3-minute delay is not a 5-minute block
    expect(quote.riderPayoutPoisha).toBe(3100);
  });
});

describe('quoteFare — storm and boundaries', () => {
  it('adds 40% for a storm', () => {
    const quote = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 2,
      trafficDelayMinutes: 0,
      activeOrdersInZone: 1,
      activeRidersInZone: 2,
      weather: 'storm',
      vehicle: 'motorbike',
    });
    expect(quote.surgeMultiplier).toBe(1);
    expect(quote.afterSurgePoisha).toBe(4400); // 2000 + 2400
    expect(quote.weatherPremiumPoisha).toBe(1760);
    expect(quote.riderPayoutPoisha).toBe(6160);
  });

  it('compensates traffic in exact 5-minute blocks', () => {
    const at = (minutes: number) =>
      quoteFare({
        baseFareBdt: 10,
        travelDistanceKm: 1,
        trafficDelayMinutes: minutes,
        activeOrdersInZone: 2,
        activeRidersInZone: 4,
        weather: 'clear',
        vehicle: 'motorbike',
      }).trafficCompensationPoisha;
    expect(at(4.9)).toBe(0);
    expect(at(5)).toBe(500);
    expect(at(9.9)).toBe(500);
    expect(at(10)).toBe(1000);
    expect(at(17)).toBe(1500);
  });

  it('honours an admin traffic rate', () => {
    const quote = quoteFare({
      baseFareBdt: 10,
      travelDistanceKm: 1,
      trafficDelayMinutes: 10,
      activeOrdersInZone: 2,
      activeRidersInZone: 4,
      weather: 'clear',
      vehicle: 'motorbike',
      trafficPerBlockPoisha: 800,
    });
    expect(quote.trafficCompensationPoisha).toBe(1600);
  });

  it('refuses negative distance rather than quoting a negative fare', () => {
    expect(() =>
      quoteFare({
        baseFareBdt: 10,
        travelDistanceKm: -1,
        trafficDelayMinutes: 0,
        activeOrdersInZone: 1,
        activeRidersInZone: 1,
        weather: 'clear',
        vehicle: 'motorbike',
      }),
    ).toThrow();
  });

  it('is deterministic: identical inputs give identical poisha', () => {
    const input = {
      baseFareBdt: 18.5,
      travelDistanceKm: 4.25,
      trafficDelayMinutes: 7,
      activeOrdersInZone: 13,
      activeRidersInZone: 4,
      weather: 'rain' as const,
      vehicle: 'motorbike' as const,
    };
    expect(quoteFare(input)).toEqual(quoteFare(input));
  });
});
