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

/* ------------------------------------------------------------------------- */
/* R36 — the matrix cell, and surge as an explanation                         */
/* ------------------------------------------------------------------------- */

describe('quoteFare with a zone cell', () => {
  const base = {
    baseFareBdt: 20,
    travelDistanceKm: 4,
    trafficDelayMinutes: 0,
    activeOrdersInZone: 0,
    activeRidersInZone: 1,
    weather: 'clear' as const,
    vehicle: 'motorbike' as const,
  };

  it('uses the per-km rate it is given, not the compiled constant', () => {
    // 4 km at 1200 is 4800; at 1400 it is 5600. A zone cannot be priced per-kilometre
    // without this, and the difference is the whole feature.
    const plain = quoteFare(base);
    const bridged = quoteFare({ ...base, poishaPerKm: 1400 });

    expect(plain.distanceFarePoisha).toBe(4800);
    expect(bridged.distanceFarePoisha).toBe(5600);
    expect(bridged.subtotalPoisha - plain.subtotalPoisha).toBe(800);
  });

  it('refuses a per-km rate of zero rather than making distance free', () => {
    // A 0 rate would deliver any distance for the base fare — a loss that shows up only in
    // the month's reconciliation, which is exactly the sort of bug a guard is for.
    expect(() => quoteFare({ ...base, poishaPerKm: 0 })).toThrow(/per-km/i);
    expect(() => quoteFare({ ...base, poishaPerKm: Number.NaN })).toThrow(/per-km/i);
  });

  it('applies the rain premium rate from the cell', () => {
    // The compiled rate is 0.20; a zone in a flood plain may need more, and the difference
    // must reach the rider rather than sit in a config file.
    const standard = quoteFare({ ...base, weather: 'rain' });
    const soaked = quoteFare({ ...base, weather: 'rain', rainPremiumRate: 0.5 });

    expect(soaked.weatherPremiumPoisha).toBeGreaterThan(standard.weatherPremiumPoisha);
    // 0.5 of the post-surge subtotal plus the base, and the premium is the delta.
    expect(soaked.weatherPremiumPoisha).toBe(Math.round(soaked.afterSurgePoisha * 0.5));
  });

  it('ignores a rain rate when it is not raining', () => {
    // A cell that carries a rate does not mean it is applying: the weather decides.
    const clear = quoteFare({ ...base, weather: 'clear', rainPremiumRate: 0.9 });
    expect(clear.weatherPremiumPoisha).toBe(0);
  });
});

describe('quoteFare — the surge breakdown', () => {
  const base = {
    baseFareBdt: 20,
    travelDistanceKm: 4,
    trafficDelayMinutes: 0,
    activeOrdersInZone: 10,
    activeRidersInZone: 2,
    weather: 'clear' as const,
    vehicle: 'motorbike' as const,
  };

  it('adds up: pre-surge plus the applied poisha is the post-surge amount', () => {
    // The identity a customer can check on the receipt. Every rounding dispute starts with
    // a breakdown that is 1 poisha off its own total.
    const quote = quoteFare(base);
    expect(quote.surge.preSurgePoisha + quote.surge.appliedPoisha).toBe(quote.afterSurgePoisha);
    expect(quote.surge.preSurgePoisha).toBe(quote.subtotalPoisha);
    expect(quote.surge.multiplier).toBe(quote.surgeMultiplier);
    expect(quote.surge.band).toBe(quote.surgeBand);
  });

  it('says why, with the numbers a support agent can repeat', () => {
    const quote = quoteFare(base);
    expect(quote.surge.reason).toContain('10 order(s) waiting');
    expect(quote.surge.reason).toMatch(/SDR 0\.20/);
    // An SDR of 0.2 is a severe shortage by the brief's bands.
    expect(quote.surge.reason).toContain('severe shortage of riders');
  });

  it('says "no surge" when there is nothing to ration, and means it', () => {
    const quiet = quoteFare({ ...base, activeOrdersInZone: 0, activeRidersInZone: 3 });
    expect(quiet.surge.multiplier).toBe(1);
    expect(quiet.surge.appliedPoisha).toBe(0);
    expect(quiet.surge.reason).toContain('no surge');
    // Zero orders means no scarcity, not infinite scarcity — the sentence says so rather
    // than quoting a ratio of zero.
    expect(quiet.surge.reason).not.toContain('severe');
  });

  it('names the cap when the cap is what decided the number', () => {
    // 500 orders and no riders is the maximum shortage; a 1.3x ceiling is the binding
    // constraint, and the breakdown must say so instead of implying 1.3x is the formula.
    const capped = quoteFare({ ...base, activeOrdersInZone: 500, activeRidersInZone: 0, surgeCap: 1.3 });
    expect(capped.surge.multiplier).toBe(1.3);
    expect(capped.surge.cap).toBe(1.3);
    expect(capped.surge.reason).toContain('capped at 1.30');
  });

  it('reports sufficient supply as no surge, with the SDR that shows why', () => {
    const ample = quoteFare({ ...base, activeOrdersInZone: 2, activeRidersInZone: 8 });
    expect(ample.surge.multiplier).toBe(1);
    expect(ample.surge.reason).toContain('SDR 4.00');
  });
});

describe('fare rule safety', () => {
  const input = { baseFareBdt: 20, travelDistanceKm: 2, trafficDelayMinutes: 5,
    activeOrdersInZone: 0, activeRidersInZone: 0, weather: 'clear' as const, vehicle: 'motorbike' as const };
  it('rejects invalid caps even when the current zone has no orders', () => {
    for (const cap of [NaN, Infinity, -1, 0.99, 3.01]) {
      expect(() => quoteFare({ ...input, surgeCap: cap })).toThrow();
      expect(() => surgeMultiplierFor(1, cap)).toThrow();
    }
  });
  it('rejects invalid weather rates even when the present condition is clear', () => {
    for (const rate of [NaN, Infinity, -0.1, 1.01]) {
      expect(() => quoteFare({ ...input, rainPremiumRate: rate })).toThrow();
      expect(() => quoteFare({ ...input, stormPremiumRate: rate })).toThrow();
    }
    expect(quoteFare({ ...input, weather: 'rain', rainPremiumRate: 0 }).weatherPremiumPoisha).toBe(0);
  });
  it('requires traffic compensation to be a bounded integer amount', () => {
    for (const amount of [NaN, Infinity, -1, 0.5, 10001]) {
      expect(() => quoteFare({ ...input, trafficPerBlockPoisha: amount })).toThrow();
    }
    expect(quoteFare({ ...input, trafficPerBlockPoisha: 0 }).trafficCompensationPoisha).toBe(0);
  });
});
