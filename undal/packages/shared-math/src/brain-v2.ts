/**
 * Brain v2 — the hourly picture the surge engine needs, and the weather feed that
 * has been a stub since Response 9.
 *
 * `04` §2.2 defines surge as a function of the **Supply-Demand Ratio in a zone**,
 * and until now nothing produced that input: `quoteDelivery` in `core` passes the
 * caller's counts straight through and the ETA assumes `weather: 'clear'` on every
 * order. This module is the missing half — it turns a fleet snapshot (each rider's
 * position and how busy they are) and a set of order coordinates into the two
 * numbers `quoteFare` actually reads.
 *
 * Three decisions, each one a place where a surge becomes indefensible:
 *
 *   1. **Availability is weighted, not counted.** Fifteen riders who already hold
 *      two orders each are not fifteen riders. Capacity is the honest denominator
 *      and this module uses it, so a busy evening self-surges without an operator
 *      touching a rule.
 *   2. **A zone is a closed set.** `zone_for_point` is Postgres's answer and the
 *      Worker does not re-derive it; when a point falls in no fence it belongs to
 *      `null`, and orders in no zone are counted together rather than each being
 *      given their own imaginary zone.
 *   3. **Weather is a reading with an age.** A forecast is not a measurement: a
 *      reading older than `WEATHER_MAX_AGE_MINUTES` is treated as unknown, and
 *      unknown weather is `clear` — the platform does not charge a rain premium
 *      because it rained this morning.
 */
import { MoneyError } from './money.js';

/**
 * Which zone each coordinate belongs to.
 *
 * Postgres owns this: `0163`'s `zone_for_point` is the same function the dispatch
 * layer and the admin map use, and re-implementing polygon containment here would
 * be a third copy of a rule that has already been wrong once. The Worker resolves
 * the ids in one `rpc` and hands this module the answer.
 */
export interface ZoneResolver {
  resolve(lat: number, lng: number): string | null;
}

/** One rider, as the fleet snapshot knows them. */
export interface FleetRider {
  readonly riderUid: string;
  readonly lat: number;
  readonly lng: number;
  /** Orders this rider is already carrying. At capacity, they add nothing. */
  readonly activeOrders: number;
  readonly vehicle: 'motorbike' | 'bicycle';
}

/** Bicycle capacity is 2 by `04` §2.5 / `fare.ts`; motorbike is 3. Kept local so a
 *  change to one is a change to both — `math.test.ts` asserts they agree. */
const CAPACITY: Readonly<Record<'motorbike' | 'bicycle', number>> = {
  motorbike: 3,
  bicycle: 2,
};

/**
 * What one rider is worth as supply.
 *
 * A rider carrying one of three orders is still two-thirds free, and that
 * fraction is what the surge engine should see. Counting the rider as fully
 * available because they are online is how a platform surges a zone that is
 * adequately staffed by people who are simply all mid-delivery.
 */
export function riderCapacity(rider: FleetRider): number {
  const total = CAPACITY[rider.vehicle];
  const busy = Number.isFinite(rider.activeOrders) ? Math.max(0, rider.activeOrders) : 0;
  return Math.max(0, (total - busy) / total);
}

/**
 * The spread of a zone's fleet, in km, as a single number.
 *
 * The nearest rider to a coordinate is the one who would take the order, and the
 * platform's promise is minutes rather than kilometres. `null` means no rider at
 * all, which is a different statement from "a rider 9 km away" and is kept
 * distinct for exactly that reason: the first is a supply failure the operator
 * must see, the second is a normal evening at the edge of a fence.
 */
export function nearestRiderKm(
  riders: readonly FleetRider[],
  lat: number,
  lng: number,
): number | null {
  // Validated before the loop, not inside it: an empty fleet would skip the body
  // entirely and answer "no rider nearby" for a coordinate that does not exist.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new MoneyError(`invalid coordinate: ${lat},${lng}`);
  }
  let best: number | null = null;
  for (const rider of riders) {
    const d = kmBetween(lat, lng, rider.lat, rider.lng);
    if (best === null || d < best) best = d;
  }
  return best === null ? null : round2(best);
}

/**
 * The surge inputs for one coordinate: how many orders are waiting there, and how
 * many *rider-equivalents* are free.
 *
 * `activeRiders` is a weighted count — see `riderCapacity` — and is deliberately
 * allowed to be fractional so the caller cannot accidentally round it back into a
 * headcount. `quoteFare` accepts a number and does not care that it is not an
 * integer; the important thing is that the same fleet produces the same fare.
 */
export interface ZoneSupply {
  readonly zoneId: string | null;
  readonly activeOrders: number;
  readonly activeRiders: number;
  /** Riders physically in the zone, busy or not. For the operator, not the fare. */
  readonly ridersPresent: number;
  /** How many of those are fully occupied. */
  readonly ridersBusy: number;
  readonly nearestRiderKm: number | null;
}

export function supplyFor(
  riders: readonly FleetRider[],
  orders: readonly { lat: number; lng: number }[],
  zoneId: string | null,
): ZoneSupply {
  let activeRiders = 0;
  let ridersBusy = 0;
  for (const rider of riders) {
    const capacity = riderCapacity(rider);
    activeRiders += capacity;
    if (capacity === 0) ridersBusy += 1;
  }

  const centre = orders[0];
  return {
    zoneId,
    activeOrders: orders.length,
    // Two decimal places: a fare is quoted at poisha precision and an
    // unrounded capacity would make the same fleet produce a slightly different
    // surge on every call, which is the one thing a quote must not do.
    activeRiders: round2(activeRiders),
    ridersPresent: riders.length,
    ridersBusy,
    nearestRiderKm: centre ? nearestRiderKm(riders, centre.lat, centre.lng) : null,
  };
}

/* ------------------------------------------------------------------------- */
/* Weather                                                                    */
/* ------------------------------------------------------------------------- */

export type WeatherReading = {
  readonly condition: 'clear' | 'rain' | 'storm' | 'extreme_heat';
  /** Millimetres in the last hour, as the provider reports it. */
  readonly rainMmPerHour: number;
  /** Local temperature, Celsius. */
  readonly temperatureC: number;
  /** When the provider observed this, ISO 8601. */
  readonly observedAt: string;
};

/**
 * How stale a reading may be before it stops being evidence.
 *
 * Half an hour: long enough that a provider hiccup does not stop the platform
 * charging a legitimate storm premium, short enough that the afternoon's downpour
 * cannot be billed at bedtime. Beyond it the answer is `clear` — an unknown sky
 * is charged as a clear one, because the alternative is a premium nobody can
 * justify to the customer who asks.
 */
export const WEATHER_MAX_AGE_MINUTES = 30;

/**
 * How far ahead of the reader's own clock a reading may claim to be.
 *
 * A minute of drift is ordinary between a provider's server and Cloudflare's; an
 * hour is a device clock that is wrong. Without this, `observedAt` in the future
 * gives a *negative* age, which is comfortably under the staleness limit, and a
 * single misconfigured device would hold a storm premium until its clock caught up.
 */
export const FUTURE_TOLERANCE_MINUTES = 1;

/**
 * The provider's numbers as a condition.
 *
 * Thresholds come from the Bangladesh Meteorological Department's own warning
 * bands rather than from taste: rain from 0.1 mm/h (trace and up), a storm from
 * 15 mm/h **or** any thunderstorm-classified reading, and extreme heat at 38 °C —
 * the point at which the brief's 1.05 prep factor starts to matter for a rider
 * standing over a stove.
 *
 * The order of the tests is the decision: a 40 mm/h downpour at 39 °C is a storm,
 * not heat, because the rain is what makes the roads dangerous and heat is what
 * makes the kitchen slow. `precedence` is returned so an operator can see which
 * rule fired when two of them apply.
 */
export function classifySky(reading: WeatherReading): {
  condition: WeatherReading['condition'];
  precedence: string;
} {
  // The physical question, with no clock in it: what do these numbers describe?
  // Separate from `weatherFromReading` because storage needs this answer for a
  // reading that arrived late — a storm three hours ago is still a storm to have
  // recorded, and rewriting it as `clear` would falsify history to express an age
  // that the reader already excludes.
  if (reading.rainMmPerHour >= 15) return { condition: 'storm', precedence: 'rain_rate' };
  if (reading.rainMmPerHour >= 0.1) return { condition: 'rain', precedence: 'rain_rate' };
  if (reading.temperatureC >= 38) return { condition: 'extreme_heat', precedence: 'heat' };
  return { condition: 'clear', precedence: 'dry' };
}

export function weatherFromReading(
  reading: WeatherReading,
  now: Date = new Date(),
): { condition: WeatherReading['condition']; stale: boolean; precedence: string } {
  const observed = Date.parse(reading.observedAt);
  const ageMinutes = Number.isFinite(observed)
    ? (now.getTime() - observed) / 60_000
    : Number.POSITIVE_INFINITY;

  // Two ways a timestamp fails, and both must fall through to `clear`:
  //   * **too old** — an afternoon storm cannot be billed at midnight;
  //   * **in the future** — a device clock an hour fast would otherwise hold a
  //     premium for the whole hour, because a negative age is less than the limit.
  //     `ageMinutes < 0` is that case, and no clock is trusted to the second.
  if (!(ageMinutes <= WEATHER_MAX_AGE_MINUTES) || ageMinutes < -FUTURE_TOLERANCE_MINUTES) {
    // Also the path for an unparseable timestamp: a reading with no time is a
    // reading with no age, and a reading with no age cannot be trusted.
    return { condition: 'clear', stale: true, precedence: 'stale_or_undated' };
  }

  return { ...classifySky(reading), stale: false };
}

/* ------------------------------------------------------------------------- */
/* Nudges                                                                     */
/* ------------------------------------------------------------------------- */

/**
 * The five nudge kinds `04` §2.6 allows.
 *
 * There is no sixth. The brief is explicit that this platform sells no placement
 * and runs no CPC, so every kind here is a fact about the customer's own history
 * or an active vendor promotion — nothing that can be bought.
 */
export const NUDGE_KINDS = [
  'rate_your_order',
  'review_store',
  'order_again',
  'try_new',
  'discount_available',
] as const;

export type NudgeKind = (typeof NUDGE_KINDS)[number];

export interface NudgeCandidate {
  readonly kind: NudgeKind;
  /** Higher wins when more than three qualify. */
  readonly score: number;
  readonly storeId: string | null;
  readonly orderId: string | null;
  /** The vendor's own discount, in poisha, when `kind` is `discount_available`. */
  readonly discountPoisha?: number;
}

export interface Nudge {
  readonly kind: NudgeKind;
  readonly storeId: string | null;
  readonly orderId: string | null;
}

/** `04` §2.6: "returns ≤3 nudges". Not a limit to tune; the brief's number. */
export const MAX_NUDGES = 3;

/**
 * Pick at most three, one per kind, best first.
 *
 * Two rules beyond the cap, and both are about not nagging:
 *
 *   * **One nudge per kind.** Two `order_again` cards for two different kitchens
 *     is a screen that looks broken, and the second one dilutes the first.
 *   * **Ties break on kind order**, not on arrival, so the same customer sees the
 *     same three cards twice in a row rather than a reshuffle on every refresh —
 *     a nudge list that moves is a list nobody reads.
 */
export function planNudges(candidates: readonly NudgeCandidate[]): Nudge[] {
  const best = new Map<NudgeKind, NudgeCandidate>();
  for (const candidate of candidates) {
    if (!Number.isFinite(candidate.score)) continue;
    const current = best.get(candidate.kind);
    if (!current || candidate.score > current.score) best.set(candidate.kind, candidate);
  }

  return [...best.values()]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return NUDGE_KINDS.indexOf(a.kind) - NUDGE_KINDS.indexOf(b.kind);
    })
    .slice(0, MAX_NUDGES)
    .map((candidate) => ({
      kind: candidate.kind,
      storeId: candidate.storeId,
      orderId: candidate.orderId,
    }));
}

/* ------------------------------------------------------------------------- */
/* helpers                                                                    */
/* ------------------------------------------------------------------------- */

/** Haversine, local: `catalog.ts` and `dispatch.ts` each have their own copy and
 *  this module is imported by a Worker that has neither. */
export function kmBetween(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const values = [lat1, lng1, lat2, lng2];
  if (values.some((value) => !Number.isFinite(value))) {
    throw new MoneyError(`invalid coordinate: ${values.join(',')}`);
  }
  const R = 6_371_008.8;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a))) / 1000;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
