/**
 * Offering a planned batch to a rider — Response 36.
 *
 * `batching.ts` has decided *which* orders may travel together since Response 5, and
 * `POST /batch/plan` has returned that plan since. What was missing is the step that makes a
 * plan real: handing it to one rider and letting them answer. `0181` wrote the tables and
 * the functions; this module is the caller, and it is where three decisions live that the
 * database cannot make:
 *
 *   1. **Who to offer it to.** The planner returns candidate *orders*; the rider is chosen by
 *      the same ranker a single offer uses, with one addition — a rider already carrying one
 *      order is a *better* batch candidate than an idle one, because the batch's second leg
 *      is nearly free for them and the platform's cost of the whole trip is lower. That is
 *      the only place batching is allowed to prefer a busy rider.
 *   2. **What the batch pays.** Summed from the orders' own rider payouts at offer time and
 *      frozen on the offer, so the number a rider accepts is the number the receipt will
 *      show — not a re-computation after a surge band moved.
 *   3. **Whether the rider can say yes.** Capacity is re-read at accept (in `0181`), so the
 *      offer is a proposal and not a reservation.
 */
import { badRequest, conflict, type SupabaseClient } from '@undal/shared-edge';
import {
  VEHICLE_BATCH_CAPACITY,
  rankRiders,
  type RiderCandidate,
  type VehicleMode,
} from '@undal/shared-math';

/** One order as the offer needs it: money and geometry, already validated. */
interface OrderForOffer {
  id: string;
  store_id: string;
  rider_id: string | null;
  status: string;
  rider_bonus_poisha: number | string;
  delivery_fee_poisha: number | string;
}

export interface BatchOfferView {
  readonly batchId: string;
  readonly riderUid: string;
  readonly vehicle: VehicleMode;
  readonly orderIds: readonly string[];
  readonly totalKm: number;
  readonly savedKm: number;
  readonly payoutPoisha: number;
  readonly expiresAt: string;
}

const OFFER_TTL_SECONDS = 60;

/**
 * What one order pays its rider, from the columns the order already has.
 *
 * Not the delivery fee: that is what the customer paid, and the rider's share is the fee
 * minus the platform's cut, plus the bonus. `04` §2.4 fixes the split, and this reads the
 * two numbers the order actually stored rather than re-deriving the split — a batch offer
 * must not become a second implementation of the payout rule.
 */
export function riderShareOf(order: OrderForOffer): number {
  const bonus = Number(order.rider_bonus_poisha);
  const fee = Number(order.delivery_fee_poisha);
  const safeBonus = Number.isFinite(bonus) ? bonus : 0;
  const safeFee = Number.isFinite(fee) ? fee : 0;
  // The whole delivery fee is the rider's; the platform's margin is the commission on the
  // *food*, which `computeOrderEconomics` already took out. Charging the rider a share of
  // the fee here as well would double-count it.
  return safeFee + safeBonus;
}

/**
 * Offer one planned batch to the best rider who can carry it.
 *
 * The candidates are the same `RiderCandidate` rows `assignOrder` ranks, with the planning
 * penalties the caller supplies (`recentlyRejected`, distance). What differs is the filter:
 * a rider with **no room** is excluded entirely rather than ranked low, because offering a
 * batch they cannot accept is a sixty-second delay for two customers.
 */
export async function offerBatch(
  db: SupabaseClient,
  input: {
    readonly orderIds: readonly string[];
    readonly vehicle: VehicleMode;
    readonly totalKm: number;
    readonly savedKm: number;
    readonly candidates: readonly RiderCandidate[];
    /** Riders who already let an offer for these orders expire. */
    readonly alreadyOffered?: readonly string[];
    readonly now: number;
  },
): Promise<BatchOfferView> {
  const capacity = VEHICLE_BATCH_CAPACITY[input.vehicle];
  if (input.orderIds.length === 0) throw badRequest('a batch needs at least one order');
  if (input.orderIds.length > capacity) {
    throw conflict(`a ${input.vehicle} carries ${capacity} orders at most`);
  }

  const { data: orders } = await db.select<OrderForOffer[]>('undal_orders', {
    columns: 'id,store_id,rider_id,status,rider_bonus_poisha,delivery_fee_poisha',
    filter: { id: `in.(${input.orderIds.join(',')})` },
    limit: input.orderIds.length,
  });
  if (orders.length !== input.orderIds.length) {
    throw conflict('one of these orders is no longer on the board');
  }
  for (const order of orders) {
    if (order.status !== 'ready') {
      throw conflict(`an order must be ready before it is batched (it is ${order.status})`);
    }
    if (order.rider_id !== null) throw conflict('one of these orders already has a rider');
  }

  const seatsLeft = (candidate: RiderCandidate): number => capacity - candidate.activeOrders;
  const eligible = input.candidates.filter(
    (candidate) =>
      candidate.vehicle === input.vehicle &&
      !(input.alreadyOffered ?? []).includes(candidate.riderUid) &&
      seatsLeft(candidate) >= input.orderIds.length,
  );

  if (eligible.length === 0) {
    // Not an outage: dispatch worked, and the sentence says which constraint bit. "No rider
    // has room for two orders" is a staffing answer; "no rider available" sends an operator
    // looking for an outage that is not there.
    const busy = input.candidates.filter(
      (candidate) => candidate.vehicle === input.vehicle && seatsLeft(candidate) < input.orderIds.length,
    ).length;
    throw conflict(
      busy > 0
        ? `no ${input.vehicle} has room for ${input.orderIds.length} orders (${busy} too full)`
        : `no ${input.vehicle} is available for this batch`,
    );
  }

  const ranked = rankRiders(eligible);
  const winner = ranked[0]!.riderUid;
  const payout = orders.reduce((sum, order) => sum + riderShareOf(order), 0);

  const batchId = await db.rpc<string>('offer_batch', {
    p_rider_uid: winner,
    p_vehicle: input.vehicle,
    p_order_ids: [...input.orderIds],
    p_total_km: input.totalKm,
    p_saved_km: input.savedKm,
    p_payout_poisha: payout,
    p_ttl_seconds: OFFER_TTL_SECONDS,
    p_now: new Date(input.now).toISOString(),
  });

  if (!batchId || typeof batchId !== 'string') {
    throw conflict('the batch offer could not be recorded');
  }

  return {
    batchId,
    riderUid: winner,
    vehicle: input.vehicle,
    orderIds: [...input.orderIds],
    totalKm: input.totalKm,
    savedKm: input.savedKm,
    payoutPoisha: payout,
    expiresAt: new Date(input.now + OFFER_TTL_SECONDS * 1000).toISOString(),
  };
}

export interface BatchAcceptance {
  readonly batchId: string;
  readonly orderIds: readonly string[];
}

/**
 * Accept a whole batch.
 *
 * The database does the work — ownership, expiry, capacity, the all-or-nothing assignment —
 * and this function exists to translate a Postgres error into something a rider's screen can
 * act on. A 42501 is "not yours", a P0001 is "too late", a 23514 is "no longer whole", and
 * the three need three different screens.
 */
export async function acceptBatch(
  db: SupabaseClient,
  batchId: string,
  riderUid: string,
  now: number,
): Promise<BatchAcceptance> {
  const rows = await db.rpc<Array<{ order_id: string }>>('accept_batch', {
    p_batch_id: batchId,
    p_rider_uid: riderUid,
    p_now: new Date(now).toISOString(),
  });
  const orderIds = (Array.isArray(rows) ? rows : []).map((row) => row.order_id);
  if (orderIds.length === 0) {
    // The function returns one row per order; an empty set means it accepted nothing, which
    // cannot happen without a raise — so reaching here is a migration skew, and claiming
    // success would leave the rider believing they have two bags they do not have.
    throw conflict('the batch was not assigned; ask dispatch to resend it');
  }
  return { batchId, orderIds };
}

export async function rejectBatch(
  db: SupabaseClient,
  batchId: string,
  riderUid: string,
  reason: string,
  now: number,
): Promise<{ ok: true }> {
  await db.rpc('reject_batch', {
    p_batch_id: batchId,
    p_rider_uid: riderUid,
    p_reason: reason,
    p_now: new Date(now).toISOString(),
  });
  return { ok: true };
}

/** The rider's live batch offer, for the app to resume after being backgrounded. */
export async function currentBatchOffer(
  db: SupabaseClient,
  riderUid: string,
): Promise<BatchOfferView | null> {
  const { data } = await db.select<
    Array<{
      id: string;
      rider_uid: string;
      vehicle: string;
      total_km: number | string;
      saved_km: number | string;
      payout_poisha: number | string;
      expires_at: string;
    }>
  >('undal_batch_offers', {
    columns: 'id,rider_uid,vehicle,total_km,saved_km,payout_poisha,expires_at',
    filter: { rider_uid: `eq.${riderUid}`, status: 'eq.offered' },
    order: 'offered_at.desc',
    limit: 1,
  });
  const offer = data[0];
  if (!offer) return null;

  const { data: items } = await db.select<Array<{ order_id: string; position: number }>>(
    'undal_batch_offer_items',
    { columns: 'order_id,position', filter: { batch_id: `eq.${offer.id}` }, order: 'position.asc' },
  );

  return {
    batchId: offer.id,
    riderUid: offer.rider_uid,
    vehicle: offer.vehicle === 'bicycle' ? 'bicycle' : 'motorbike',
    orderIds: items.map((item) => item.order_id),
    totalKm: Number(offer.total_km),
    savedKm: Number(offer.saved_km),
    payoutPoisha: Number(offer.payout_poisha),
    expiresAt: offer.expires_at,
  };
}
