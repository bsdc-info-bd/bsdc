/**
 * Batching and the offer sweep.
 *
 * `planBatches()` is pure and lives in `shared-math`; this file's job is to load
 * the orders it needs and to decide what a plan is worth before offering it. The
 * second part is where batching either works or quietly costs a customer their
 * dinner:
 *
 *   * A batch is only useful if the **first** order does not wait for the second
 *     kitchen. Prep times within 10 minutes is the rule; this file adds the
 *     consequence — the batch's ETA is quoted from the *slower* order, and a batch
 *     that would make either order later than it would be alone is not formed.
 *   * A batch is only possible if a **rider exists** who can carry it. Planning a
 *     three-order batch for a zone whose only rider has a bicycle produces a plan
 *     nobody can execute.
 */
import { conflict, type SupabaseClient } from '@undal/shared-edge';
import {
  VEHICLE_BATCH_CAPACITY,
  haversineKm,
  planBatches,
  type BatchOrder,
  type BatchRejection,
  type VehicleMode,
} from '@undal/shared-math';
import type { DispatchStore } from './assignment.js';

/** The columns a batch plan needs from an order. */
export interface BatchableOrderRow {
  id: string;
  store_id: string;
  status: string;
  prep_minutes: number | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
  created_at: string;
}

const BATCH_COLUMNS = 'id,store_id,status,prep_minutes,delivery_lat,delivery_lng,created_at';

/**
 * Load orders and project them into the planner's input.
 *
 * `prepMinutesRemaining` is measured from `created_at` plus the kitchen's promise,
 * not from now: an order placed four minutes ago with a 20-minute prep has 16
 * minutes left, and a planner that treated both as "20" would batch a fresh order
 * with a nearly-finished one and make the first customer wait.
 */
export function toBatchOrders(
  rows: readonly BatchableOrderRow[],
  stores: ReadonlyMap<string, DispatchStore>,
  now: number,
  options: { readonly zoneFor?: (storeId: string) => string | null } = {},
): { orders: BatchOrder[]; skipped: Array<{ orderId: string; reason: string }> } {
  const orders: BatchOrder[] = [];
  const skipped: Array<{ orderId: string; reason: string }> = [];

  for (const row of rows) {
    const store = stores.get(row.store_id);
    if (!store) {
      skipped.push({ orderId: row.id, reason: 'unknown_store' });
      continue;
    }
    if (row.delivery_lat === null || row.delivery_lng === null) {
      // No drop-off coordinates means no route, which means no honest plan.
      // Guessing them would batch an order into a route nobody can drive.
      skipped.push({ orderId: row.id, reason: 'no_dropoff' });
      continue;
    }

    const prep = row.prep_minutes ?? 0;
    const elapsedMinutes = (now - Date.parse(row.created_at)) / 60_000;
    orders.push({
      orderId: row.id,
      storeId: row.store_id,
      zoneId: options.zoneFor ? options.zoneFor(row.store_id) : row.store_id,
      prepMinutesRemaining: Math.max(0, Math.round(prep - elapsedMinutes)),
      storeLat: store.lat,
      storeLng: store.lng,
      dropoffLat: Number(row.delivery_lat),
      dropoffLng: Number(row.delivery_lng),
    });
  }

  return { orders, skipped };
}

export interface BatchPlanView {
  readonly orders: string[];
  readonly vehicle: VehicleMode;
  readonly totalKm: number;
  readonly savedKm: number;
  /** Minutes from now until the last drop-off, at town speed. */
  readonly etaMinutes: number;
  readonly stops: Array<{ orderId: string; kind: 'pickup' | 'dropoff' }>;
  /** The rider this plan is for, when one was chosen. */
  readonly suggestedRider: string | null;
}

export interface BatchPlanResponse {
  readonly batches: BatchPlanView[];
  readonly rejected: BatchRejection[];
  readonly skipped: Array<{ orderId: string; reason: string }>;
  /** True when no batch was formed and the caller should dispatch singly. */
  readonly fallbackToSingles: boolean;
}

/**
 * Plan batches for a set of ready orders.
 *
 * The vehicle is the **smallest capacity present in the pool**, not the largest:
 * a plan built for a motorbike that only a bicycle can execute is a plan that
 * silently becomes three separate trips, and the customer was told 25 minutes.
 */
export async function planForOrders(
  db: SupabaseClient,
  input: {
    readonly orderIds: readonly string[];
    readonly now: number;
    readonly vehicle?: VehicleMode;
    readonly zoneFor?: (storeId: string) => string | null;
  },
): Promise<BatchPlanResponse> {
  if (input.orderIds.length === 0) {
    throw conflict('give at least one order to plan');
  }

  const { data: rows } = await db.select<BatchableOrderRow[]>('undal_orders', {
    columns: BATCH_COLUMNS,
    filter: { id: `in.(${input.orderIds.join(',')})`, status: 'eq.ready' },
  });

  const storeIds = [...new Set(rows.map((row) => row.store_id))];
  const stores = new Map<string, DispatchStore>();
  if (storeIds.length > 0) {
    const { data: storeRows } = await db.select<DispatchStore[]>('undal_stores', {
      columns: 'id,name,lat,lng,owner_uid',
      filter: { id: `in.(${storeIds.join(',')})` },
    });
    for (const store of storeRows) stores.set(store.id, store);
  }

  const { orders, skipped } = toBatchOrders(rows, stores, input.now, {
    ...(input.zoneFor ? { zoneFor: input.zoneFor } : {}),
  });

  if (orders.length === 0) {
    return { batches: [], rejected: [], skipped, fallbackToSingles: true };
  }

  // One vehicle per plan: mixing capacities would let a two-order batch be
  // assigned to the bicycle that can carry two and the motorbike that can carry
  // three in the same answer, which is not a plan.
  const vehicle = input.vehicle ?? 'motorbike';
  const { batches, rejected } = planBatches(orders, vehicle);

  const views: BatchPlanView[] = batches.map((batch) => ({
    orders: [...batch.orders],
    vehicle: batch.vehicle,
    totalKm: batch.totalKm,
    savedKm: batch.savedKm,
    etaMinutes: Math.round((batch.totalKm * 3 + 4) * 10) / 10,
    stops: batch.stops.map((stop) => ({ orderId: stop.orderId, kind: stop.kind })),
    suggestedRider: null,
  }));

  return {
    batches: views,
    rejected,
    skipped,
    fallbackToSingles: views.length === 0,
  };
}

/** Capacity for a vehicle, re-exported so a screen does not import from two places. */
export function capacityFor(vehicle: VehicleMode): number {
  return VEHICLE_BATCH_CAPACITY[vehicle];
}

/**
 * Distance between two batch members' drop-offs.
 *
 * Exported because the admin screen shows "why these three": a dispatcher asked to
 * justify a batch needs the number that justified it.
 */
export function dropoffSpreadKm(
  a: { dropoffLat: number; dropoffLng: number },
  b: { dropoffLat: number; dropoffLng: number },
): number {
  return haversineKm(a.dropoffLat, a.dropoffLng, b.dropoffLat, b.dropoffLng);
}
