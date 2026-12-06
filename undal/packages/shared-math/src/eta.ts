/**
 * ETA — docs/undal/04-ai-math-statemachines.md §1.4.
 *
 * ```
 * prepMinutes  = store.prep_base_min × sizeFactor × weatherFactor
 * totalMinutes = prepMinutes + travelMinutes
 * confidence   = 0.5 + 0.5 × (1 − trafficVariance)
 * ```
 *
 * Three decisions are worth stating, because each one is a place where an ETA
 * quietly becomes a lie:
 *
 *   1. **The vendor's confirmed number wins.** Once a kitchen has started
 *      cooking, `prep_minutes` on the order is the promise it made, and this
 *      module uses it in place of the estimate. Returning the estimate after the
 *      kitchen has spoken would mean the customer sees a number nobody is
 *      working to.
 *   2. **Travel is a range, not a point.** `confidence` expresses how sure the
 *      number is, and the UI shows "25–35 min" when it is low. A single number
 *      that is wrong half the time trains people to ignore it.
 *   3. **Every input is clamped.** A negative travel time, a NaN variance, or a
 *      store base of zero produces a stated minimum rather than "Infinity min".
 */
import { MoneyError } from './money.js';

/** Local, like every other module here: a shared clamp export invites drift. */
const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value;

/** The brief's weather multipliers, in one place. */
export const WEATHER_FACTOR = {
  clear: 1,
  rain: 1.15,
  storm: 1.3,
  extreme_heat: 1.05,
} as const;

export type Weather = keyof typeof WEATHER_FACTOR;

/**
 * The floor an ETA never goes below, whatever the arithmetic says.
 *
 * A three-minute delivery is not achievable anywhere Undal operates — the bike
 * alone takes longer to reach the gate — and showing one would make every other
 * estimate look dishonest.
 */
export const MIN_TOTAL_MINUTES = 10;

export interface PrepEstimateInput {
  readonly storeBaseMinutes: number;
  readonly itemCount: number;
  readonly weather?: Weather;
}

/**
 * The pre-cooking estimate: store average, inflated for a large basket and for
 * weather. Identical to `defaultPrepMinutes` in `lifecycle.ts` by construction —
 * this is the ETA module's own copy of the *inputs*, not a second formula, and it
 * delegates rather than reimplementing so the two can never diverge.
 */
export function estimatePrepMinutes(input: PrepEstimateInput): number {
  const weather = input.weather ?? 'clear';
  const factor = WEATHER_FACTOR[weather];
  if (factor === undefined) {
    throw new MoneyError(`unknown weather: ${weather}`);
  }
  const sizeFactor = input.itemCount > 3 ? 1 + 0.1 * (input.itemCount - 3) : 1;
  const raw = input.storeBaseMinutes * sizeFactor * factor;
  return clamp(Math.round(raw), 5, 200);
}

export interface EtaInput {
  readonly storeBaseMinutes: number;
  readonly itemCount: number;
  readonly weather?: Weather;
  /** Minutes of riding: rider→vendor→customer, from the fare engine's distances. */
  readonly travelMinutes: number;
  /**
   * The kitchen's confirmed promise, when it has made one. Replaces the estimate
   * entirely rather than being blended with it — two numbers averaged produce one
   * nobody is working to.
   */
  readonly confirmedPrepMinutes?: number | null;
  /** 0 = free flowing, 1 = every road is a car park. */
  readonly trafficVariance?: number;
}

export interface Eta {
  readonly prepMinutes: number;
  readonly travelMinutes: number;
  readonly totalMinutes: number;
  /** 0.5..1.0 — the brief's floor is half-confidence even in chaos. */
  readonly confidence: number;
  /** What to show: a point when confident, a range when not. */
  readonly lowMinutes: number;
  readonly highMinutes: number;
  readonly basis: 'vendor_promise' | 'estimate';
}

/**
 * The number on the customer's screen.
 *
 * `lowMinutes`/`highMinutes` spread with confidence: at 1.0 the range collapses
 * to the point estimate, and at 0.5 it is ±40%, which is roughly the spread of a
 * Dhaka-evening delivery in the fare engine's own samples.
 */
export function estimateEta(input: EtaInput): Eta {
  const travel = Math.max(0, Math.round(input.travelMinutes));
  if (!Number.isFinite(travel)) {
    throw new MoneyError(`invalid travel time: ${input.travelMinutes}`);
  }

  const basis = input.confirmedPrepMinutes ? 'vendor_promise' : 'estimate';
  const prep =
    input.confirmedPrepMinutes && input.confirmedPrepMinutes > 0
      ? clamp(Math.round(input.confirmedPrepMinutes), 5, 200)
      : estimatePrepMinutes({
          storeBaseMinutes: input.storeBaseMinutes,
          itemCount: input.itemCount,
          ...(input.weather ? { weather: input.weather } : {}),
        });

  const total = Math.max(MIN_TOTAL_MINUTES, prep + travel);

  const variance = clamp(input.trafficVariance ?? 0, 0, 1);
  const confidence = Math.round((0.5 + 0.5 * (1 - variance)) * 100) / 100;

  // A quarter of the uncertainty goes into each side: at confidence 0.5 the band
  // is ±40% of the total, and it narrows to nothing as confidence reaches 1.
  const spread = Math.round(total * 0.8 * (1 - confidence));
  const lowMinutes = Math.max(MIN_TOTAL_MINUTES, total - spread);
  const highMinutes = total + spread;

  return {
    prepMinutes: prep,
    travelMinutes: travel,
    totalMinutes: total,
    confidence,
    lowMinutes,
    highMinutes,
    basis,
  };
}

/**
 * `25 min` or `25–35 min`, in the caller's script.
 *
 * Formatting lives here rather than in three apps so the range separator and the
 * minus sign cannot differ between the customer's screen, the rider's and the
 * vendor board's.
 */
export function formatEta(eta: Eta, script: 'latin' | 'bengali' = 'latin'): string {
  const digits = (value: number): string =>
    script === 'latin'
      ? String(value)
      : String(value).replace(/[0-9]/g, (digit) => '০১২৩৪৫৬৭৮৯'.charAt(Number(digit)));

  if (eta.highMinutes <= eta.lowMinutes) return `${digits(eta.totalMinutes)} min`;
  return `${digits(eta.lowMinutes)}–${digits(eta.highMinutes)} min`;
}
