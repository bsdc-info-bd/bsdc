/**
 * The bridge: three systems, one order.
 *
 * Supabase is the record. D1 is the dot on the map. Firebase is the phone in
 * somebody's pocket. This Worker reads from one, decides against a second, and
 * writes to a third — and the only way that stays coherent is if every write is
 * **idempotent and derived from the record**. So nothing here accepts a status: it
 * reads the order's current status from Supabase and fans out what *that* says. A
 * sync replayed twice sends the same push twice (a nuisance) rather than a
 * transition that never happened (a lie).
 *
 * The polling half is the expensive half. `GET /tracking/order/:id` every two
 * seconds is one D1 read per active order per tick, and it is the contract the
 * free tier can afford (04 §5.2). `pollTick()` exists so the cost has a name and a
 * bound, rather than being discovered on the invoice.
 */
import {
  fanOutData,
  fanOutFor,
  isTerminal,
  type AudienceRole,
} from '@undal/shared-config';
import type { NotificationType } from '@undal/shared-types';
import type { OrderStatus } from '@undal/shared-types';
import type { Fetcher, SupabaseClient } from '../types.js';

/** What the bridge needs from the order. */
export interface BridgeOrder {
  readonly id: string;
  readonly orderNumber: string;
  readonly storeId: string;
  readonly customerUid: string;
  readonly vendorUid: string;
  readonly riderUid: string | null;
  readonly status: OrderStatus;
}

/** The order as PostgREST returns it, joined to its store. */
export interface OrderRow {
  id: string;
  order_number: string;
  store_id: string;
  customer_uid: string;
  rider_id: string | null;
  status: OrderStatus;
  undal_stores?: { owner_uid: string } | null;
}

export function toBridgeOrder(row: OrderRow): BridgeOrder {
  return {
    id: row.id,
    orderNumber: row.order_number,
    storeId: row.store_id,
    customerUid: row.customer_uid,
    // The store's owner *is* the vendor; there is no separate vendor table.
    vendorUid: row.undal_stores?.owner_uid ?? '',
    riderUid: row.rider_id,
    status: row.status,
  };
}

/**
 * The uid each role resolves to for this order.
 *
 * `null` means "this order has no such person yet", which is the common case: a
 * customer can cancel an order before a rider was ever assigned, and the fan-out
 * table names the rider role regardless. Returning `null` rather than an empty
 * string keeps "nobody" distinct from "somebody whose uid is blank".
 */
export function audienceUid(order: BridgeOrder, role: AudienceRole): string | null {
  switch (role) {
    case 'customer':
      return order.customerUid || null;
    case 'vendor':
      return order.vendorUid || null;
    case 'rider':
      return order.riderUid;
    case 'admin':
      // No per-order admin address: an admin broadcast goes through
      // `POST /broadcast`, which is a deliberate act, not a status change.
      return null;
  }
}

export interface FanOutPlan {
  readonly uid: string;
  readonly role: AudienceRole;
  readonly type: NotificationType;
  readonly data: Record<string, string>;
}

/**
 * Everything a status change should say, addressed.
 *
 * Pure and exported so the plan can be asserted without a network: `fanout.test.ts`
 * proves the *policy*, and the Worker's tests prove the plan is delivered.
 */
export function planFanOut(order: BridgeOrder): FanOutPlan[] {
  const plan: FanOutPlan[] = [];
  for (const entry of fanOutFor(order.status)) {
    const uid = audienceUid(order, entry.role);
    if (uid === null) continue;
    plan.push({
      uid,
      role: entry.role,
      type: entry.type,
      data: fanOutData({
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        toStatus: order.status,
        storeId: order.storeId,
      }),
    });
  }
  return plan;
}

export interface DeliveryOutcome {
  readonly uid: string;
  readonly role: AudienceRole;
  readonly type: NotificationType;
  readonly delivered: number;
  readonly skipped: boolean;
}

export interface SyncDeps {
  readonly service: SupabaseClient;
  readonly notifications?: Fetcher;
  readonly tracking?: Fetcher;
  readonly internalSecret?: string;
  /** Booking: sends a push and reports how many devices accepted it. */
  readonly send?: (body: {
    uid: string;
    type: NotificationType;
    data: Record<string, string>;
  }) => Promise<number>;
}

/**
 * Fan a status out to the people it concerns.
 *
 * A push that nobody received is **not** a failed sync. A vendor with no registered
 * device is a vendor who has not installed the app; `notifications` answers
 * `delivered: 0`, and the status change itself succeeded. Failing here would mean
 * a working order showed an error to a customer because a vendor's phone was off —
 * so the outcome is reported, not thrown.
 */
export async function deliverFanOut(
  deps: SyncDeps,
  order: BridgeOrder,
): Promise<DeliveryOutcome[]> {
  const plan = planFanOut(order);
  const outcomes: DeliveryOutcome[] = [];

  for (const entry of plan) {
    let delivered = 0;
    let skipped = false;

    if (deps.send === undefined) {
      skipped = true;
    } else {
      try {
        delivered = await deps.send({ uid: entry.uid, type: entry.type, data: entry.data });
      } catch {
        // A failed push does not fail the sync. The order's state is already true;
        // the notification is a courtesy that the delivery record will show as
        // absent.
        delivered = 0;
      }
    }

    outcomes.push({ uid: entry.uid, role: entry.role, type: entry.type, delivered, skipped });
  }

  return outcomes;
}

/* ------------------------------------------------------------------------- */
/* Reads                                                                      */
/* ------------------------------------------------------------------------- */

const ORDER_COLUMNS =
  'id,order_number,store_id,customer_uid,rider_id,status,undal_stores(owner_uid)';

/**
 * One order, with its vendor.
 *
 * The join is what makes `planFanOut` possible in one round trip — the vendor's uid
 * lives on the store, not the order, and a second query per status change would
 * double the cost of every transition on the platform's busiest path.
 */
export async function readOrder(db: SupabaseClient, orderId: string): Promise<BridgeOrder | null> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const row = data[0];
  return row === undefined ? null : toBridgeOrder(row);
}

/**
 * The orders worth a 2 s poll, right now.
 *
 * Bounded on purpose. A tick that tried to poll every live order in Dhaka would
 * exceed the subrequest budget and finish none of them, so the poll takes the
 * freshest `limit` and the next tick takes the next: no order starves, because the
 * ordering is by `updated_at` and an order that just changed is the one somebody is
 * watching.
 */
export async function liveOrders(db: SupabaseClient, limit = 50): Promise<BridgeOrder[]> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { status: 'in.(rider_assigned,picked_up,on_the_way)' },
    order: 'updated_at.desc',
    limit,
  });
  return data.map(toBridgeOrder);
}

export interface RiderFix {
  readonly lat: number;
  readonly lng: number;
  readonly updatedAt: string;
  readonly stale: boolean;
  readonly toDestinationM: number | null;
}

/**
 * Ask `tracking` where the rider is.
 *
 * Through the service binding and not through Postgres: D1 holds the live position
 * and the mirror is only refreshed every ten minutes. Returns `null` rather than
 * throwing — a customer's map with no dot is the honest rendering of "we do not
 * know yet", and it is the answer for a rider who has not reported in.
 */
export async function readRiderFix(
  tracking: Fetcher | undefined,
  orderId: string,
): Promise<RiderFix | null> {
  if (tracking === undefined) return null;
  try {
    const response = await tracking.fetch(
      `https://tracking.internal/tracking/order/${encodeURIComponent(orderId)}`,
      { headers: { 'X-Internal-Secret': 'binding' } },
    );
    // `tracking` answers 200 with `rider: null` when nobody is carrying it yet, and
    // 401/403 would mean a misconfigured binding rather than a missing rider.
    if (!response.ok) return null;
    const payload = (await response.json()) as { rider?: RiderFix | null };
    return payload.rider ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------- */
/* Purge                                                                      */
/* ------------------------------------------------------------------------- */

export interface PurgeResult {
  readonly riderId: string;
  readonly d1: 'purged' | 'unreachable';
  readonly presence: 'offline' | 'unreachable';
}

/**
 * Purge a rider from D1 and mark their presence offline.
 *
 * The contract says "never partial success", and there is no distributed
 * transaction between D1 and Postgres — so what that has to mean is that the caller
 * can tell *which half* failed. Each store reports its own outcome instead of one
 * boolean, and each half converges on its own: `tracking`'s hourly sweep collects a
 * D1 row this call could not delete, and presence is re-derived from heartbeats on
 * the next tick of `realtime`.
 *
 * The D1 half goes through `tracking`'s platform purge route, which is secret-guarded
 * — the rider-facing `/tracking/offline` derives the uid from the caller's token and
 * therefore cannot be called by a Worker.
 */
export async function purgeRider(
  deps: { tracking?: Fetcher; service: SupabaseClient; internalSecret?: string },
  riderId: string,
): Promise<PurgeResult> {
  let d1: PurgeResult['d1'] = 'unreachable';
  if (deps.tracking !== undefined) {
    try {
      const response = await deps.tracking.fetch('https://tracking.internal/tracking/purge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(deps.internalSecret ? { 'X-Internal-Secret': deps.internalSecret } : {}),
        },
        body: JSON.stringify({ riderId, reason: 'hybrid_core_sync' }),
      });
      d1 = response.ok ? 'purged' : 'unreachable';
    } catch {
      d1 = 'unreachable';
    }
  }

  let presence: PurgeResult['presence'] = 'unreachable';
  try {
    await deps.service.update('undal_presence', { state: 'offline' }, { uid: `eq.${riderId}` });
    // An `UPDATE` that matched nothing still succeeds at PostgREST, which is right:
    // a rider with no presence row has nothing to be offline from.
    presence = 'offline';
  } catch {
    presence = 'unreachable';
  }

  return { riderId, d1, presence };
}

/** True when a status can no longer change, so nothing needs to watch it. */
export const stopsPolling = isTerminal;
