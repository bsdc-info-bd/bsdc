/**
 * The rider fare engine — docs/undal/04-ai-math-statemachines.md §2.
 *
 * Pure functions. No I/O, no clock, no randomness: the same inputs always give
 * the same poisha, which is what makes a fare arguable by a rider and testable
 * in CI. The Worker supplies the inputs (OSRM distance, zone counts, weather),
 * this module decides the money.
 */
import {
  BICYCLE_RATE_POISHA_PER_KM,
  MOTORBIKE_RATE_POISHA_PER_KM,
  RAIN_PREMIUM_RATE,
  STORM_PREMIUM_RATE,
  TRAFFIC_BLOCK_MINUTES,
  TRAFFIC_PER_BLOCK_POISHA,
} from '@undal/shared-config';
import { MoneyError, roundPoisha } from './money.js';

export type VehicleMode = 'motorbike' | 'bicycle';
export type WeatherCondition = 'clear' | 'rain' | 'storm' | 'extreme_heat';

export interface FareInput {
  /** BDT for the 0–2 km baseline, as configured by admin rules. */
  readonly baseFareBdt: number;
  /** Rider → vendor → customer distance in km, from OSRM. */
  readonly travelDistanceKm: number;
  readonly trafficDelayMinutes: number;
  readonly activeOrdersInZone: number;
  readonly activeRidersInZone: number;
  readonly weather: WeatherCondition;
  readonly vehicle: VehicleMode;
  /** Admin-tunable ceiling on the surge multiplier. Defaults to 2.2. */
  readonly surgeCap?: number;
  /** Admin-tunable traffic compensation per 5-minute block, in poisha. */
  readonly trafficPerBlockPoisha?: number;
}

export interface FareQuote {
  readonly baseFarePoisha: number;
  readonly distanceFarePoisha: number;
  readonly subtotalPoisha: number;
  readonly sdr: number;
  readonly surgeBand: 'severe_shortage' | 'moderate_demand' | 'sufficient_supply';
  readonly surgeMultiplier: number;
  readonly afterSurgePoisha: number;
  readonly weatherPremiumPoisha: number;
  readonly trafficBlocks: number;
  readonly trafficCompensationPoisha: number;
  /** What the rider is paid, and what the customer is charged for delivery. */
  readonly riderPayoutPoisha: number;
}

/** Radius the dispatch layer enforces, in km. Bicycles stay close to keep food hot. */
export const VEHICLE_RADIUS_KM: Readonly<Record<VehicleMode, readonly [number, number]>> = {
  motorbike: [4, 10],
  bicycle: [3, 4],
};

/** Maximum concurrent orders a rider may batch, by vehicle. */
export const VEHICLE_BATCH_CAPACITY: Readonly<Record<VehicleMode, number>> = {
  motorbike: 3,
  bicycle: 2,
};

export const DEFAULT_SURGE_CAP = 2.2;

/**
 * Supply-Demand Ratio: riders available in the zone over orders waiting.
 *
 * `max(1, orders)` is deliberate — with zero orders the ratio is the rider
 * count, which is > 1 and therefore a 1.0× multiplier. Dividing by zero here
 * would make an empty zone look like a shortage and surge a customer who is
 * the only order in it.
 */
export function supplyDemandRatio(activeRidersInZone: number, activeOrdersInZone: number): number {
  // Riders may be **fractional**: Brain v2 measures supply in rider-equivalents, so
  // a rider carrying two of three orders is worth 1/3. Rounding here would either
  // invent supply (round up) or refuse to surge a zone that needs it (round down) —
  // both wrong, and both invisible in a test that only ever passed whole numbers.
  assertQuantity(activeRidersInZone, 'activeRidersInZone');
  assertCount(activeOrdersInZone, 'activeOrdersInZone');
  return activeRidersInZone / Math.max(1, activeOrdersInZone);
}

export function surgeBandFor(sdr: number): FareQuote['surgeBand'] {
  if (sdr < 0.5) return 'severe_shortage';
  if (sdr <= 1.0) return 'moderate_demand';
  return 'sufficient_supply';
}

/**
 * Why the boundary reads 1.4× and not 1.5×: the brief states the bands as
 * `SDR < 0.5 → 1.5–2.2×` and `0.5 ≤ SDR ≤ 1.0 → 1.2–1.4×`. 0.5 is inside the
 * second band by the brief's own inequality, so at exactly 0.5 the multiplier
 * is 1.4×. The severe band's 1.5× is the limit as SDR approaches 0.5 from
 * below. That is a 0.1 step at one point; a discontinuity anywhere else would
 * mean a fare that jumps because a single rider came online.
 */


/**
 * Surge multiplier, continuous inside each band so a fare never jumps because
 * one rider went offline.
 *
 *   SDR < 0.5        → 1.5× at SDR 0.5 rising to 2.2× as SDR approaches 0
 *   0.5 ≤ SDR ≤ 1.0  → 1.4× at SDR 0.5 falling to 1.2× at SDR 1.0
 *   SDR > 1.0        → 1.0×
 *
 * The two bands meet at 1.5× and 1.4× respectively — they do not meet each
 * other, because at exactly SDR 0.5 the moderate band applies. That one-step
 * drop at the boundary is intentional and documented: demand is no longer
 * "severe" once riders equal half the orders.
 */
export function surgeMultiplierFor(sdr: number, cap = DEFAULT_SURGE_CAP): number {
  if (!Number.isFinite(sdr) || sdr < 0) {
    throw new MoneyError(`invalid SDR: ${sdr}`);
  }
  let multiplier: number;
  if (sdr < 0.5) {
    multiplier = 1.5 + 0.7 * ((0.5 - sdr) / 0.5);
  } else if (sdr <= 1.0) {
    multiplier = 1.2 + 0.2 * ((1.0 - sdr) / 0.5);
  } else {
    multiplier = 1.0;
  }
  const bounded = Math.min(multiplier, cap);
  // Two decimal places is the precision a fare is quoted at; quoting 1.32000001
  // would make the same quote look unstable in a dispute.
  return Math.round(bounded * 100) / 100;
}

export function weatherPremiumRate(weather: WeatherCondition): number {
  switch (weather) {
    case 'rain':
      return RAIN_PREMIUM_RATE;
    case 'storm':
      return STORM_PREMIUM_RATE;
    case 'clear':
    case 'extreme_heat':
      return 0;
    default: {
      const exhaustive: never = weather;
      throw new MoneyError(`unknown weather condition: ${String(exhaustive)}`);
    }
  }
}

export function rateFor(vehicle: VehicleMode): number {
  return vehicle === 'motorbike' ? MOTORBIKE_RATE_POISHA_PER_KM : BICYCLE_RATE_POISHA_PER_KM;
}

/** Complete fare quote. Every poisha in the result is derived here, nowhere else. */
export function quoteFare(input: FareInput): FareQuote {
  const {
    baseFareBdt,
    travelDistanceKm,
    trafficDelayMinutes,
    activeOrdersInZone,
    activeRidersInZone,
    weather,
    vehicle,
  } = input;

  if (!Number.isFinite(baseFareBdt) || baseFareBdt < 0) {
    throw new MoneyError(`invalid base fare: ${baseFareBdt}`);
  }
  if (!Number.isFinite(travelDistanceKm) || travelDistanceKm < 0) {
    throw new MoneyError(`invalid travel distance: ${travelDistanceKm}`);
  }
  if (!Number.isFinite(trafficDelayMinutes) || trafficDelayMinutes < 0) {
    throw new MoneyError(`invalid traffic delay: ${trafficDelayMinutes}`);
  }

  const baseFarePoisha = roundPoisha(baseFareBdt * 100);
  const distanceFarePoisha = roundPoisha(travelDistanceKm * rateFor(vehicle));
  const subtotalPoisha = baseFarePoisha + distanceFarePoisha;

  // The fractional supply is what the ratio is built from; an idle bike with two of
  // three slots free must not be counted as a whole rider, or a zone where everybody
  // is mid-delivery reads as staffed.
  //
  // An empty zone is not a shortage. With zero orders there is nobody to surge,
  // and with zero riders as well the ratio of 0 would have claimed "severe
  // shortage" for a marketplace that is simply closed. Surge only applies where
  // there is real demand to ration.
  const sdr = supplyDemandRatio(activeRidersInZone, activeOrdersInZone);
  const surgeMultiplier =
    activeOrdersInZone === 0 ? 1 : surgeMultiplierFor(sdr, input.surgeCap ?? DEFAULT_SURGE_CAP);
  const afterSurgePoisha = roundPoisha(subtotalPoisha * surgeMultiplier);

  const weatherPremiumPoisha = roundPoisha(afterSurgePoisha * weatherPremiumRate(weather));

  // Only completed 5-minute blocks are compensated: a 4-minute delay is not a
  // 5-minute delay, and rounding it up would pay for time that was not spent.
  const trafficBlocks = Math.floor(trafficDelayMinutes / TRAFFIC_BLOCK_MINUTES);
  const perBlock = input.trafficPerBlockPoisha ?? TRAFFIC_PER_BLOCK_POISHA;
  const trafficCompensationPoisha = trafficBlocks * perBlock;

  const riderPayoutPoisha = afterSurgePoisha + weatherPremiumPoisha + trafficCompensationPoisha;

  return {
    baseFarePoisha,
    distanceFarePoisha,
    subtotalPoisha,
    sdr: Math.round(sdr * 1000) / 1000,
    surgeBand: surgeBandFor(sdr),
    surgeMultiplier,
    afterSurgePoisha,
    weatherPremiumPoisha,
    trafficBlocks,
    trafficCompensationPoisha,
    riderPayoutPoisha,
  };
}

function assertCount(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new MoneyError(`${label} must be a non-negative integer, got ${value}`);
  }
}

/** A count that may be fractional — see `supplyDemandRatio`. */
function assertQuantity(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new MoneyError(`${label} must be a non-negative number, got ${value}`);
  }
}
