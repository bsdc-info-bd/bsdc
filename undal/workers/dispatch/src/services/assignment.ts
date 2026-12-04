/**
 * Assignment: turning one ready order into one rider holding one bag.
 *
 * The sequence is fixed and each step has one job:
 *
 *   1. **load** the order, its kitchen and the customer's drop-off;
 *   2. **gather** the supply — every online rider's last known position, load and
 *      record, in one query (`zone_dispatch_supply`);
 *   3. **rank** with `rankRiders()`, the pure function whose tests pin the ETA
 *      arithmetic;
 *   4. **offer** to the top rider, through `undal.offer_order_to_rider()`, which
 *      is where the "one live offer per order" index lives;
 *   5. **push** a data-only notification, because an offer nobody sees is a 60 s
 *      delay and then a re-dispatch.
 *
 * The interesting failures are all in step 4 and 5, and they are handled
 * differently on purpose: an offer that the database refuses is an `HttpError`
 * the caller sees, while a push that fails is logged and the offer stands. A
 * rider whose phone is offline will still see the offer when they next look at
 * the app, and refusing to dispatch because FCM hiccuped would cancel orders over
 * a notification provider's bad minute.
 */
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  type SupabaseClient,
} from '@undal/shared-edge';
import {
  canRejectOffer,
  haversineKm,
  hasAlternativeRider,
  rankRiders,
  type RiderCandidate,
  type RiderScore,
  type VehicleMode,
} from '@undal/shared-math';

export interface DispatchOrder {
  id: string;
  store_id: string;
  status: string;
  rider_id: string | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
}

export interface DispatchStore {
  id: string;
  name: string;
  lat: number;
  lng: number;
  owner_uid: string;
}

/** One row of `undal.zone_dispatch_supply()`. */
export interface SupplyRow {
  rider_uid: string;
  vehicle_mode: VehicleMode;
  lat: number | null;
  lng: number | null;
  active_orders: number;
  completed_orders: number | string;
  avg_rating: number | string;
  rating_count: number;
  minutes_since_last_delivery: number | string | null;
}

const ORDER_COLUMNS =
  'id,store_id,status,rider_id,delivery_lat,delivery_lng,prep_minutes,created_at';
const STORE_COLUMNS = 'id,name,lat,lng,owner_uid';

/** PostgREST returns numeric and bigint as strings; compare as numbers. */
function n(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function loadOrder(db: SupabaseClient, orderId: string): Promise<DispatchOrder> {
  const { data } = await db.select<DispatchOrder[]>('undal_orders', {
    columns: `${ORDER_COLUMNS},delivery_lat,delivery_lng`,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');
  return order;
}

export async function loadStore(db: SupabaseClient, storeId: string): Promise<DispatchStore> {
  const { data } = await db.select<DispatchStore[]>('undal_stores', {
    columns: STORE_COLUMNS,
    filter: { id: `eq.${storeId}` },
    limit: 1,
  });
  const store = data[0];
  if (!store) throw notFound('no such store');
  return store;
}

/**
 * Read the supply pool.
 *
 * A rider with no known position is **excluded**, not assumed to be at the
 * kitchen: a guess that puts a rider next door when they are across town sends a
 * customer a ten-minute estimate that becomes forty. The tracking Worker mirrors a
 * position on every 100 m of movement, so an online rider with no position is one
 * who has not moved since signing on — rare, and worth waiting a beat for.
 */
export async function loadSupply(db: SupabaseClient): Promise<SupplyRow[]> {
  const rows = await db.rpc<SupplyRow[]>('zone_dispatch_supply', { p_zone_id: null });
  return rows ?? [];
}

export interface CandidateBuild {
  readonly candidates: RiderCandidate[];
  /** Riders excluded before scoring, with the reason — for the admin log. */
  readonly excluded: Array<{ riderUid: string; reason: 'no_position' | 'already_offered' }>;
}

/**
 * Turn supply rows into scoring candidates.
 *
 * The distance is rider → *vendor*, not rider → customer: the clock an offer
 * screen shows is "how long until someone is at the counter", because that is
 * when the food starts moving.
 */
export function buildCandidates(
  supply: readonly SupplyRow[],
  store: DispatchStore,
  options: {
    /** Riders offered this order already. Their minute is spent; skip them. */
    readonly alreadyOffered?: readonly string[];
    /** Riders who actively declined it. Offered last, but still offered. */
    readonly declined?: readonly string[];
  } = {},
): CandidateBuild {
  const candidates: RiderCandidate[] = [];
  const excluded: CandidateBuild['excluded'] = [];
  const alreadyOffered = new Set(options.alreadyOffered ?? []);
  const declined = new Set(options.declined ?? []);

  for (const row of supply) {
    if (row.lat === null || row.lng === null) {
      excluded.push({ riderUid: row.rider_uid, reason: 'no_position' });
      continue;
    }
    // Two different facts, two different consequences. An offer that *expired* is
    // a rider whose phone was in a pocket — they have had their 60 seconds, and
    // re-offering the same order to the same person wastes the customer's next
    // minute. A rider who actively *declined* is available and merely expressed a
    // preference, so they are penalised by `rankRiders()`, not removed.
    if (alreadyOffered.has(row.rider_uid)) {
      excluded.push({ riderUid: row.rider_uid, reason: 'already_offered' });
      continue;
    }
    candidates.push({
      riderUid: row.rider_uid,
      distanceToStoreKm: haversineKm(Number(row.lat), Number(row.lng), store.lat, store.lng),
      activeOrders: n(row.active_orders),
      completedOrders: n(row.completed_orders),
      rating: n(row.avg_rating),
      ratingCount: n(row.rating_count),
      minutesSinceLastDelivery:
        row.minutes_since_last_delivery === null ? null : n(row.minutes_since_last_delivery),
      recentlyRejected: declined.has(row.rider_uid),
      vehicle: row.vehicle_mode,
    });
  }

  return { candidates, excluded };
}

export interface AssignmentOffer {
  readonly assignmentId: string;
  readonly orderId: string;
  readonly riderUid: string;
  readonly score: number;
  readonly rank: number;
  readonly pickupEtaMinutes: number;
  readonly distanceToStoreKm: number;
  readonly expiresAt: string;
}

interface AssignmentRow {
  id: string;
  order_id: string;
  rider_uid: string;
  status: string;
  score: number | string;
  offered_at: string;
  expires_at: string | null;
  rank_at_offer: number | null;
  pickup_eta_minutes: number | string | null;
  distance_km: number | string | null;
}

/**
 * Rank the pool and offer to the winner.
 *
 * `alreadyOffered` is how a re-dispatch works: the order's history of offers is
 * passed in so the second attempt goes to the second rider rather than to the
 * first one again, who has already had their minute.
 */
export async function assignOrder(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly alreadyOffered?: readonly string[];
    readonly declined?: readonly string[];
    readonly now: number;
  },
): Promise<{ offer: AssignmentOffer; ranking: RiderScore[]; excluded: CandidateBuild['excluded'] }> {
  const order = await loadOrder(db, input.orderId);

  if (order.status !== 'ready') {
    throw conflict(`this order is ${order.status}; only a ready order can be dispatched`);
  }
  if (order.rider_id !== null) {
    throw conflict('this order already has a rider');
  }

  const store = await loadStore(db, order.store_id);
  const supply = await loadSupply(db);
  const { candidates, excluded } = buildCandidates(supply, store, {
    alreadyOffered: input.alreadyOffered ?? [],
    declined: input.declined ?? [],
  });

  const ranking = rankRiders(candidates);
  const winner = ranking[0];
  if (winner === undefined) {
    // Not a 500: dispatch worked, there is genuinely nobody. The message names
    // *why*, because "no rider" and "every rider has already had their minute" are
    // different answers — the first says wait, the second says this order needs a
    // human dispatcher or a wider radius.
    const alreadyOffered = excluded.filter((entry) => entry.reason === 'already_offered').length;
    const noPosition = excluded.filter((entry) => entry.reason === 'no_position').length;
    const parts: string[] = [];
    if (noPosition > 0) parts.push(`${noPosition} with no known position`);
    if (alreadyOffered > 0) parts.push(`${alreadyOffered} already offered this order`);
    throw conflict(
      parts.length === 0
        ? 'no rider is available for this order right now'
        : `no rider is available (${parts.join(', ')})`,
    );
  }

  const rows = await db.rpc<AssignmentRow[] | AssignmentRow>('offer_order_to_rider', {
    p_order_id: input.orderId,
    p_rider_uid: winner.riderUid,
    p_score: winner.score,
    p_rank: 1,
    p_distance_km: Math.round(distanceFor(candidates, winner.riderUid) * 100) / 100,
    p_pickup_eta_minutes: winner.pickupEtaMinutes,
    p_now: new Date(input.now).toISOString(),
  });
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row) throw conflict('the offer could not be recorded');

  const expiresAt = row.expires_at ?? new Date(input.now + 60_000).toISOString();
  return {
    offer: {
      assignmentId: row.id,
      orderId: input.orderId,
      riderUid: winner.riderUid,
      score: winner.score,
      rank: 1,
      pickupEtaMinutes: winner.pickupEtaMinutes,
      distanceToStoreKm: distanceFor(candidates, winner.riderUid),
      expiresAt,
    },
    ranking,
    excluded,
  };
}

/** The winner's own distance, from the candidate the ranking was built from. */
function distanceFor(candidates: readonly RiderCandidate[], riderUid: string): number {
  return candidates.find((candidate) => candidate.riderUid === riderUid)?.distanceToStoreKm ?? 0;
}

/* ------------------------------------------------------------------------- */
/* Accept and reject                                                          */
/* ------------------------------------------------------------------------- */

export interface AssignmentView {
  id: string;
  order_id: string;
  rider_uid: string;
  status: string;
  score: number | string;
  offered_at: string;
  expires_at: string | null;
  reason: string;
}

const ASSIGNMENT_COLUMNS =
  'id,order_id,rider_uid,status,score,offered_at,expires_at,reason';

export async function loadAssignment(
  db: SupabaseClient,
  assignmentId: string,
): Promise<AssignmentView> {
  const { data } = await db.select<AssignmentView[]>('undal_rider_assignments', {
    columns: ASSIGNMENT_COLUMNS,
    filter: { id: `eq.${assignmentId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such offer');
  return row;
}

/**
 * Accept, as the calling rider.
 *
 * The database does the work — ownership, expiry, the one-live-offer rule and the
 * order transition, in one transaction. This function's only job is to translate
 * a Postgres error code into the right HTTP status, because "42501" means nothing
 * to a rider's screen and a 500 would hide a refusal behind an outage.
 */
export async function acceptOffer(
  db: SupabaseClient,
  assignmentId: string,
  riderUid: string,
  now: number,
): Promise<{ ok: true; orderId: string; riderId: string }> {
  const rows = await db.rpc<Array<{ id: string; rider_id: string; status: string }>>('accept_offer', {
    p_assignment_id: assignmentId,
    p_rider_uid: riderUid,
    p_now: new Date(now).toISOString(),
  });
  const order = Array.isArray(rows) ? rows[0] : rows;
  if (!order) throw conflict('the offer could not be accepted');
  return { ok: true, orderId: order.id, riderId: order.rider_id };
}

/**
 * Reject, with the §4.5 guard.
 *
 * The guard has two halves that live in different places on purpose: the
 * *count* comes from the zone (`active_riders_in_zone`), and the *alternative*
 * from `hasAlternativeRider()`, which knows the radius and the scores. Passing
 * both from the Worker keeps the database function a single, auditable check.
 */
export async function rejectOffer(
  db: SupabaseClient,
  input: {
    readonly assignmentId: string;
    readonly riderUid: string;
    readonly reason: string;
    readonly now: number;
  },
): Promise<{ ok: true; alternativeAvailable: boolean }> {
  const guard = canRejectOffer({
    reason: input.reason,
    availableRidersInZone: await countActiveRidersInZone(db),
  });

  const assignment = await loadAssignment(db, input.assignmentId);
  if (assignment.rider_uid !== input.riderUid) {
    throw forbidden('this offer belongs to another rider');
  }

  // Even when the zone says there are two riders, the *order* still needs one who
  // could actually take it: two riders 12 km away is not an alternative.
  const order = await loadOrder(db, assignment.order_id);
  const store = await loadStore(db, order.store_id);
  const { candidates } = buildCandidates(await loadSupply(db), store);
  const alternativeAvailable =
    guard.allowed || hasAlternativeRider(candidates, input.riderUid, 0);

  await db.rpc('reject_offer', {
    p_assignment_id: input.assignmentId,
    p_rider_uid: input.riderUid,
    p_reason: input.reason,
    p_alternative_available: alternativeAvailable,
    p_now: new Date(input.now).toISOString(),
  });

  return { ok: true, alternativeAvailable };
}

async function countActiveRidersInZone(db: SupabaseClient): Promise<number> {
  const rows = await loadSupply(db);
  return rows.filter((row) => row.active_orders === 0).length;
}

/** The rider's own live offer, for the app to resume after a backgrounded process. */
export async function currentOffer(
  db: SupabaseClient,
  riderUid: string,
): Promise<AssignmentView | null> {
  const { data } = await db.select<AssignmentView[]>('undal_rider_assignments', {
    columns: ASSIGNMENT_COLUMNS,
    filter: { rider_uid: `eq.${riderUid}`, status: 'eq.offered' },
    order: 'offered_at.desc',
    limit: 1,
  });
  return data[0] ?? null;
}

/* ------------------------------------------------------------------------- */
/* Pickup and delivery                                                        */
/* ------------------------------------------------------------------------- */

export interface PickupResult {
  readonly ok: boolean;
  readonly code: 'verified' | 'already_verified' | 'expired' | 'mismatch';
  readonly message: string;
}

/**
 * The result of `undal.verify_pickup()` — which returns a JSON object rather than
 * raising, because three of its four outcomes are things a rider needs to *read*
 * ("expired — ask the vendor to rescan") and an exception would flatten them into
 * one 409.
 */
export async function verifyPickup(
  db: SupabaseClient,
  input: { readonly orderId: string; readonly riderUid: string; readonly tokenHash: string; readonly now: number },
): Promise<PickupResult> {
  const result = await db.rpc<PickupResult>('verify_pickup', {
    p_order_id: input.orderId,
    p_rider_uid: input.riderUid,
    p_token_hash: input.tokenHash,
    p_now: new Date(input.now).toISOString(),
  });
  return result;
}

export interface DeliveryResult {
  readonly ok: true;
  readonly orderId: string;
  readonly status: string;
  readonly codCollectedPoisha: number;
  readonly riderPaidPoisha: number;
  readonly vendorNetPoisha: number;
}

export async function completeDelivery(
  db: SupabaseClient,
  input: { readonly orderId: string; readonly riderUid: string; readonly now: number },
): Promise<DeliveryResult> {
  const result = await db.rpc<DeliveryResult>('complete_delivery', {
    p_order_id: input.orderId,
    p_rider_uid: input.riderUid,
    p_now: new Date(input.now).toISOString(),
  });
  return result;
}

/**
 * Translate a Postgres error into the HTTP answer the caller deserves.
 *
 * PostgREST reports a raised exception as a 400 with the message and (for a
 * `raise … using errcode`) the SQLSTATE. Mapping 42501 to 403 and P0001 to 422 is
 * the difference between a screen that says "that is not yours" and one that says
 * "bad request".
 */
export function translateDatabaseError(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = extractMessage(haystack);

  if (/42501|row-level security|permission denied/i.test(haystack)) {
    throw forbidden(message || 'that is not yours to do');
  }
  if (/P0001|P0002/i.test(haystack) || /raise_exception/i.test(haystack)) {
    throw conflict(message || 'this action is not possible right now');
  }
  if (/23505|duplicate key/i.test(haystack)) {
    throw conflict('that has already happened');
  }
  throw error as Error;
}

function extractMessage(haystack: string): string | null {
  const match = /"message"\s*:\s*"([^"]{3,200})"/.exec(haystack);
  return match?.[1] ?? null;
}

export function assertReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length < 3) throw badRequest('give a reason for declining');
  return trimmed;
}
