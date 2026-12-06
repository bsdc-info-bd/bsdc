/**
 * Rider scoring and batch planning — docs/undal/04-ai-math-statemachines.md §2.5
 * and §4.5.
 *
 * Pure functions, no I/O. The dispatch Worker supplies candidates and distances;
 * this module decides who gets the offer and which orders travel together.
 *
 * Two rules govern everything here, and both exist to keep a promise the platform
 * makes to a customer rather than to a rider:
 *
 *   * **The best rider is the one who delivers soonest**, not the one closest to
 *     the kitchen. A rider 2 km away finishing another drop is worse than one
 *     3 km away sitting still: the customer pays for minutes, not kilometres.
 *   * **A batch is a promise about two people's food.** Bundling is refused when
 *     either order would arrive materially later than it would alone, so the
 *     batching optimisation cannot be paid for by the customer who happened to
 *     order second.
 */
import { MoneyError } from './money.js';
import { VEHICLE_BATCH_CAPACITY, VEHICLE_RADIUS_KM, type VehicleMode } from './fare.js';

/* ------------------------------------------------------------------------- */
/* Rider scoring                                                              */
/* ------------------------------------------------------------------------- */

/** Minutes of a trip per kilometre in a Bangladeshi town. From `eta.ts`. */
export const TOWN_MINUTES_PER_KM = 3;

/** A batch stops twice, and a stop costs this long regardless of distance. */
export const STOP_OVERHEAD_MINUTES = 3;

/**
 * How long a rider takes to finish what they are already carrying.
 *
 * A busy rider is not unavailable, they are *later*, and the difference matters:
 * refusing every busy rider starves the platform of its best people at the
 * busiest hour of the day.
 */
export const BUSY_RIDER_PENALTY_MINUTES_PER_ORDER = 12;

export interface RiderCandidate {
  readonly riderUid: string;
  /** Straight-line km from the rider's last known position to the vendor. */
  readonly distanceToStoreKm: number;
  /** Orders this rider is already carrying. */
  readonly activeOrders: number;
  /** Completed deliveries, lifetime. Evidence, not a score. */
  readonly completedOrders: number;
  /** 0..5. Zero with zero ratings means "new", not "bad". */
  readonly rating: number;
  readonly ratingCount: number;
  /** Minutes since this rider's last delivery ended; null if never. */
  readonly minutesSinceLastDelivery: number | null;
  /**
   * True when this rider rejected an offer for this zone in the last few
   * minutes. Not a punishment — a tie-breaker, so the same rider is not offered
   * the same rejected order twice in a row.
   */
  readonly recentlyRejected: boolean;
  readonly vehicle: VehicleMode;
}

export interface RiderScore {
  readonly riderUid: string;
  /** 0..1. Higher is better. */
  readonly score: number;
  /** Minutes to arrival at the vendor, what the customer is actually waiting for. */
  readonly pickupEtaMinutes: number;
  /** Why the score is what it is, stage by stage. Shown to an admin, never a rider. */
  readonly stages: {
    readonly proximity: number;
    readonly availability: number;
    readonly quality: number;
    readonly experience: number;
  };
}

/** Neutral rating for a rider with no ratings yet: nobody is punished for being new. */
export const NEW_RIDER_RATING = 4;

/** Below this many ratings, a rider's average is not yet evidence. */
export const MIN_RATINGS_FOR_QUALITY = 5;

/** The stage weights. Sum is 1.0 and a test asserts it. */
export const RIDER_STAGE_WEIGHTS = {
  proximity: 0.45,
  availability: 0.35,
  quality: 0.12,
  experience: 0.08,
} as const;

/** Within this distance a rider is "on top of" the store. Beyond it, out of range. */
export function maxDispatchRadiusKm(vehicle: VehicleMode): number {
  const range = VEHICLE_RADIUS_KM[vehicle];
  return range[1];
}

/**
 * Minutes until this rider can be at the vendor.
 *
 * Distance is travelled at town speed; every order already on the bike adds a
 * delivery's worth of waiting. This is the number the offer screen shows and the
 * number the score is mostly made of.
 */
export function pickupEtaMinutes(candidate: RiderCandidate): number {
  const travel = candidate.distanceToStoreKm * TOWN_MINUTES_PER_KM;
  const queue = candidate.activeOrders * BUSY_RIDER_PENALTY_MINUTES_PER_ORDER;
  // A stop overhead only applies once the rider is actually carrying something:
  // a free rider leaves immediately.
  const stops = candidate.activeOrders > 0 ? STOP_OVERHEAD_MINUTES : 0;
  return Math.round((travel + queue + stops) * 10) / 10;
}

/**
 * Score one rider for one order.
 *
 * A rider outside their vehicle's radius is **excluded**, not scored low: a
 * bicycle 9 km away is not a worse option, it is not an option, and a 0.01 that
 * could still win a quiet afternoon is how a customer waits forty minutes for
 * cold food.
 */
export function scoreRider(
  candidate: RiderCandidate,
  options: { readonly maxPickupMinutes?: number } = {},
): RiderScore | null {
  assertCandidate(candidate);

  const radius = maxDispatchRadiusKm(candidate.vehicle);
  if (candidate.distanceToStoreKm > radius) return null;

  const maxMinutes = options.maxPickupMinutes ?? 60;
  const eta = pickupEtaMinutes(candidate);
  if (eta > maxMinutes) return null;

  // Within the radius, closer is better; at the radius the stage is 0.
  const proximity = clamp01(1 - candidate.distanceToStoreKm / radius);

  // Available now is 1; each order already carried costs a third. A rider at
  // motor-cycle capacity (3) scores 0 on this stage but can still win on
  // proximity — which is right: they are about to be free and they are next door.
  const capacity = VEHICLE_BATCH_CAPACITY[candidate.vehicle];
  const availability = clamp01(1 - candidate.activeOrders / capacity);

  // Quality only counts once it is evidence. Before that the rider is neutral
  // rather than perfect: a new rider scored at 5.0 would win every offer on their
  // first day, which is how a platform loses its experienced riders.
  const quality =
    candidate.ratingCount >= MIN_RATINGS_FOR_QUALITY
      ? clamp01(candidate.rating / 5)
      : NEW_RIDER_RATING / 5;

  // Experience saturates at 100 deliveries: past that, a rider is not becoming
  // more reliable in a way this score can see.
  const experience = clamp01(candidate.completedOrders / 100);

  let score =
    proximity * RIDER_STAGE_WEIGHTS.proximity +
    availability * RIDER_STAGE_WEIGHTS.availability +
    quality * RIDER_STAGE_WEIGHTS.quality +
    experience * RIDER_STAGE_WEIGHTS.experience;

  // A rider who just rejected this zone is offered last, not never. -0.05 is
  // enough to lose a tie and not enough to lose a clear win.
  if (candidate.recentlyRejected) score -= 0.05;

  return {
    riderUid: candidate.riderUid,
    score: Math.round(clamp01(score) * 10_000) / 10_000,
    pickupEtaMinutes: eta,
    stages: {
      proximity: round4(proximity),
      availability: round4(availability),
      quality: round4(quality),
      experience: round4(experience),
    },
  };
}

/**
 * Rank candidates for an order.
 *
 * Ties are broken by the earlier pickup, then by uid, so two dispatchers looking
 * at the same second see the same rider — a ranking that changes between two
 * identical calls makes "why did they get it?" unanswerable.
 */
export function rankRiders(
  candidates: readonly RiderCandidate[],
  options: { readonly maxPickupMinutes?: number } = {},
): RiderScore[] {
  const scored: RiderScore[] = [];
  for (const candidate of candidates) {
    const score = scoreRider(candidate, options);
    if (score !== null) scored.push(score);
  }
  return scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.pickupEtaMinutes - b.pickupEtaMinutes ||
      a.riderUid.localeCompare(b.riderUid),
  );
}

/**
 * Does another rider exist who could take this order if the incumbent declines?
 *
 * The guard in §4.5: `activeRidersInZone >= 2` **or** another rider within radius
 * scoring at least 0.5. The brief states it as an OR because the two are
 * different situations — a busy zone with one rider still has a second rider
 * somewhere, and a quiet zone with two idle riders is fine. It is the *absence*
 * of both that makes declining cost the customer twenty minutes.
 */
export function hasAlternativeRider(
  candidates: readonly RiderCandidate[],
  decliningRiderUid: string,
  availableRidersInZone: number,
): boolean {
  if (availableRidersInZone >= 2) return true;
  return rankRiders(candidates.filter((candidate) => candidate.riderUid !== decliningRiderUid)).some(
    (score) => score.score >= 0.5,
  );
}

/* ------------------------------------------------------------------------- */
/* Batch planning                                                             */
/* ------------------------------------------------------------------------- */

/** Two orders batch only if their prep promises are this close. §2.5. */
export const MAX_PREP_SPREAD_MINUTES = 10;

/** A batch may not add more than this fraction to any order's distance. §2.5. */
export const MAX_DETOUR_FRACTION = 0.15;

export interface BatchOrder {
  readonly orderId: string;
  readonly storeId: string;
  readonly zoneId: string | null;
  /** Minutes the kitchen promised, counted from now. */
  readonly prepMinutesRemaining: number;
  readonly storeLat: number;
  readonly storeLng: number;
  readonly dropoffLat: number;
  readonly dropoffLng: number;
}

export interface BatchPlan {
  readonly orders: readonly string[];
  readonly vehicle: VehicleMode;
  /** Total km for the whole batch, shared legs counted once. */
  readonly totalKm: number;
  /** What the batch saves against delivering each order separately, in km. */
  readonly savedKm: number;
  readonly stops: readonly BatchStop[];
}

export interface BatchStop {
  readonly orderId: string;
  readonly kind: 'pickup' | 'dropoff';
}

export interface BatchRejection {
  readonly orderId: string;
  readonly reason: 'different_zone' | 'prep_mismatch' | 'detour_too_far' | 'capacity' | 'different_store';
}

/**
 * Plan batches for a rider's candidate orders.
 *
 * Greedy rather than optimal, and deliberately: the orders arrive in prep order,
 * the winner is the one the kitchen is finishing first, and a greedy pass that a
 * dispatcher can explain beats an optimal plan nobody can. The planning horizon is
 * one batch — a rider carries at most `VEHICLE_BATCH_CAPACITY[vehicle]` orders and
 * the next batch is planned when the first is delivered.
 *
 * A rejection carries its reason, because "we did not batch these" is a question
 * a dispatcher will be asked and a bare `[]` cannot answer it.
 */
export function planBatches(
  orders: readonly BatchOrder[],
  vehicle: VehicleMode,
): { batches: BatchPlan[]; rejected: BatchRejection[] } {
  const capacity = VEHICLE_BATCH_CAPACITY[vehicle];
  const batches: BatchPlan[] = [];
  const rejected: BatchRejection[] = [];
  const remaining = [...orders].sort(
    (a, b) => a.prepMinutesRemaining - b.prepMinutesRemaining || a.orderId.localeCompare(b.orderId),
  );

  while (remaining.length > 0) {
    const seed = remaining.shift() as BatchOrder;
    const group: BatchOrder[] = [seed];

    for (let index = 0; index < remaining.length; ) {
      const candidate = remaining[index] as BatchOrder;

      if (group.length >= capacity) {
        // Not a rejection: the bike is full, and this order is the *next* batch.
        // Recording it as rejected would tell the dispatcher an order was refused
        // when it is simply waiting its turn.
        break;
      }
      if (candidate.storeId !== seed.storeId) {
        // Two kitchens means two waits at two counters, and the second order goes
        // cold while the first is collected.
        rejected.push({ orderId: candidate.orderId, reason: 'different_store' });
        remaining.splice(index, 1);
        continue;
      }
      if (candidate.zoneId !== seed.zoneId) {
        rejected.push({ orderId: candidate.orderId, reason: 'different_zone' });
        remaining.splice(index, 1);
        continue;
      }
      if (Math.abs(candidate.prepMinutesRemaining - seed.prepMinutesRemaining) > MAX_PREP_SPREAD_MINUTES) {
        rejected.push({ orderId: candidate.orderId, reason: 'prep_mismatch' });
        remaining.splice(index, 1);
        continue;
      }

      if (marginalDetourFraction(group, candidate) > MAX_DETOUR_FRACTION) {
        rejected.push({ orderId: candidate.orderId, reason: 'detour_too_far' });
        remaining.splice(index, 1);
        continue;
      }

      group.push(candidate);
      remaining.splice(index, 1);
    }

    batches.push(buildPlan(group, vehicle));
  }

  return { batches, rejected };
}

/**
 * What joining this batch costs, as a fraction of what the order would cost alone.
 *
 * This is the §2.5 "detour ≤ 15%" rule, and the definition matters more than the
 * number. The naive reading — batched distance versus the sum of the separate
 * distances — can never exceed 1, because batching always saves the repeated trip
 * to the kitchen; it would therefore never reject anything. The reading that
 * actually protects a customer is **marginal**: adding this order to the batch may
 * cost at most 15% more than delivering that order by itself.
 *
 * Two drop-offs in opposite directions cost 2× the far one; two drop-offs on the
 * same road cost almost nothing extra. The first is refused, the second accepted,
 * and both are answers a dispatcher can defend to the customer who asks.
 */
export function marginalDetourFraction(existing: readonly BatchOrder[], candidate: BatchOrder): number {
  const alone = pairKm(candidate);
  if (alone <= 0) return 0;
  const without = existing.length === 0 ? 0 : buildPlan(existing, 'motorbike').totalKm;
  const withCandidate = buildPlan([...existing, candidate], 'motorbike').totalKm;
  const marginal = withCandidate - without;
  return (marginal - alone) / alone;
}

/** Store → drop-off, straight line. The unit every batch comparison is made in. */
export function pairKm(order: BatchOrder): number {
  return haversineKm(order.storeLat, order.storeLng, order.dropoffLat, order.dropoffLng);
}

function buildPlan(group: readonly BatchOrder[], vehicle: VehicleMode): BatchPlan {
  const seed = group[0] as BatchOrder;
  // One stop per *distinct* kitchen: every order here came from the same store
  // (that is the batch rule), so the counter is visited once. Counting a pickup
  // per order suggested a rider queues twice at one window.
  const stops: BatchStop[] = [{ orderId: seed.orderId, kind: 'pickup' as const }];
  // Nearest drop-off first: the shortest remaining leg is served next, which is
  // both the shorter total route and the fairer one — nobody's food rides past
  // their own street.
  const dropoffs = [...group].sort(
    (a, b) =>
      haversineKm(seed.storeLat, seed.storeLng, a.dropoffLat, a.dropoffLng) -
      haversineKm(seed.storeLat, seed.storeLng, b.dropoffLat, b.dropoffLng),
  );
  for (const order of dropoffs) {
    stops.push({ orderId: order.orderId, kind: 'dropoff' });
  }

  // The route: kitchen → drop-off → drop-off. The leg to the kitchen is in
  // `totalKm` only because the *rider* travels it from wherever they were, and
  // that leg is the batch's, not any one order's.
  let totalKm = 0;
  let previousLat = seed.storeLat;
  let previousLng = seed.storeLng;
  for (const stop of stops) {
    const order = group.find((entry) => entry.orderId === stop.orderId) as BatchOrder;
    const lat = stop.kind === 'pickup' ? order.storeLat : order.dropoffLat;
    const lng = stop.kind === 'pickup' ? order.storeLng : order.dropoffLng;
    totalKm += haversineKm(previousLat, previousLng, lat, lng);
    previousLat = lat;
    previousLng = lng;
  }

  const separateKm = group.reduce((sum, order) => sum + pairKm(order), 0);
  return {
    orders: group.map((order) => order.orderId),
    vehicle,
    totalKm: Math.round(totalKm * 1000) / 1000,
    savedKm: Math.round(Math.max(0, separateKm - totalKm) * 1000) / 1000,
    stops,
  };
}

/* ------------------------------------------------------------------------- */
/* Offer expiry                                                               */
/* ------------------------------------------------------------------------- */

/**
 * The next rider to offer to, after the current one let it expire.
 *
 * An offer that expires is not a rejection: the rider's phone was in a pocket.
 * The order moves to the next candidate rather than back to the top, so a rider
 * who is genuinely unavailable does not block the queue for a minute per retry.
 */
export function nextOfferCandidate(
  ranked: readonly RiderScore[],
  alreadyOffered: readonly string[],
): RiderScore | null {
  const seen = new Set(alreadyOffered);
  return ranked.find((score) => !seen.has(score.riderUid)) ?? null;
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* ------------------------------------------------------------------------- */

/** Haversine, matching `undal.km_between` in Postgres to within a metre. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (value: number): number => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

function assertCandidate(candidate: RiderCandidate): void {
  if (!Number.isFinite(candidate.distanceToStoreKm) || candidate.distanceToStoreKm < 0) {
    throw new MoneyError(`invalid distance for rider ${candidate.riderUid}: ${candidate.distanceToStoreKm}`);
  }
  if (!Number.isInteger(candidate.activeOrders) || candidate.activeOrders < 0) {
    throw new MoneyError(`invalid active order count for rider ${candidate.riderUid}`);
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
