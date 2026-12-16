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
  /**
   * The per-km rate for this cell, from the zone's fare matrix (R36).
   *
   * Defaults to `rateFor(vehicle)`. A zone with narrow lanes and a long bridge can cost
   * more per kilometre than the platform average, and that is a business decision an
   * operator makes, not a constant a deploy ships.
   */
  readonly poishaPerKm?: number;
  /** Rain and storm premiums, as a ratio of the post-surge amount. Default to the constants. */
  readonly rainPremiumRate?: number;
  readonly stormPremiumRate?: number;
}

export interface FareQuote {
  readonly baseFarePoisha: number;
  readonly distanceFarePoisha: number;
  readonly subtotalPoisha: number;
  readonly sdr: number;
  readonly surgeBand: 'severe_shortage' | 'moderate_demand' | 'sufficient_supply';
  readonly surgeMultiplier: number;
  readonly afterSurgePoisha: number;
  /**
   * The surge, spelled out — R36.
   *
   * A customer who is charged 1.6× is owed the arithmetic, and an operator answering a
   * complaint needs it in the same shape the screen shows. `appliedPoisha` is the exact
   * difference between the pre-surge and post-surge amounts, so the breakdown adds up to
   * the total without a second rounding.
   */
  readonly surge: {
    readonly multiplier: number;
    readonly band: FareQuote['surgeBand'];
    readonly sdr: number;
    readonly cap: number;
    readonly preSurgePoisha: number;
    readonly appliedPoisha: number;
    /** How the multiplier was decided, in words a support agent can paste. */
    readonly reason: string;
  };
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
  if (!Number.isFinite(cap) || cap < 1 || cap > 3) throw new MoneyError('invalid surge cap');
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

/** The weather premium rate for this quote: the caller's cell, else the compiled constant. */
function premiumRate(
  weather: WeatherCondition,
  input: FareInput,
): number | undefined {
  if (weather === 'rain' && input.rainPremiumRate !== undefined) return input.rainPremiumRate;
  if (weather === 'storm' && input.stormPremiumRate !== undefined) return input.stormPremiumRate;
  return undefined;
}

/**
 * Why this trip is surging, in one sentence a support agent can paste.
 *
 * The number matters, but the *reason* is what ends an argument. "Demand is high right
 * now" is what every platform says; "13 orders waiting for 4 riders in Zindabazar" is a
 * fact the customer can check against the street they are standing on.
 *
 * Sub-1% SDR is said as "no riders": past that point the ratio is a rounding artefact and
 * quoting it makes an outage sound like a computation.
 */
export function surgeReason(input: {
  band: FareQuote['surgeBand'];
  multiplier: number;
  cap: number;
  sdr: number;
  activeOrdersInZone: number;
}): string {
  if (input.activeOrdersInZone === 0) return 'no surge: nobody is ordering, so nothing is scarce';
  if (input.multiplier <= 1) {
    return `no surge: ${input.activeOrdersInZone} order(s) waiting for enough riders (SDR ${input.sdr.toFixed(2)})`;
  }
  const capped = input.multiplier >= input.cap;
  const head =
    input.band === 'severe_shortage'
      ? 'severe shortage of riders'
      : 'more orders than riders right now';
  const tail = capped
    ? `, capped at ${input.cap.toFixed(2)}× by the pricing rules`
    : `, so ${input.multiplier.toFixed(2)}× applies`;
  return `${head}: ${input.activeOrdersInZone} order(s) waiting (SDR ${input.sdr.toFixed(2)})${tail}`;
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

  const cap = input.surgeCap ?? DEFAULT_SURGE_CAP;
  if (!Number.isFinite(cap) || cap < 1 || cap > 3) throw new MoneyError('invalid surge cap');
  for (const rate of [input.rainPremiumRate, input.stormPremiumRate]) {
    if (rate !== undefined && (!Number.isFinite(rate) || rate < 0 || rate > 1)) throw new MoneyError('invalid weather premium');
  }
  if (input.trafficPerBlockPoisha !== undefined && (!Number.isSafeInteger(input.trafficPerBlockPoisha) || input.trafficPerBlockPoisha < 0 || input.trafficPerBlockPoisha > 10000)) {
    throw new MoneyError('invalid traffic compensation');
  }

  const baseFarePoisha = roundPoisha(baseFareBdt * 100);
  const perKm = input.poishaPerKm ?? rateFor(vehicle);
  if (!Number.isFinite(perKm) || perKm <= 0) {
    throw new MoneyError(`invalid per-km rate: ${perKm}`);
  }
  const distanceFarePoisha = roundPoisha(travelDistanceKm * perKm);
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
  const surgeMultiplier = activeOrdersInZone === 0 ? 1 : surgeMultiplierFor(sdr, cap);
  const afterSurgePoisha = roundPoisha(subtotalPoisha * surgeMultiplier);

  const weatherPremiumPoisha = roundPoisha(
    afterSurgePoisha * (premiumRate(weather, input) ?? weatherPremiumRate(weather)),
  );

  // Only completed 5-minute blocks are compensated: a 4-minute delay is not a
  // 5-minute delay, and rounding it up would pay for time that was not spent.
  const trafficBlocks = Math.floor(trafficDelayMinutes / TRAFFIC_BLOCK_MINUTES);
  const perBlock = input.trafficPerBlockPoisha ?? TRAFFIC_PER_BLOCK_POISHA;
  const trafficCompensationPoisha = trafficBlocks * perBlock;

  const riderPayoutPoisha = afterSurgePoisha + weatherPremiumPoisha + trafficCompensationPoisha;

  const surgeBand = surgeBandFor(sdr);
  return {
    baseFarePoisha,
    distanceFarePoisha,
    subtotalPoisha,
    sdr: Math.round(sdr * 1000) / 1000,
    surgeBand,
    surgeMultiplier,
    surge: {
      multiplier: surgeMultiplier,
      band: surgeBand,
      sdr: Math.round(sdr * 1000) / 1000,
      cap,
      preSurgePoisha: subtotalPoisha,
      appliedPoisha: afterSurgePoisha - subtotalPoisha,
      reason: surgeReason({
        band: surgeBand,
        multiplier: surgeMultiplier,
        cap,
        sdr,
        activeOrdersInZone,
      }),
    },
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
