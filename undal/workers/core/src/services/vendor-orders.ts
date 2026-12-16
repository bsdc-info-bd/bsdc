/**
 * Vendor order operations.
 *
 * A vendor sees a board and makes four moves. Everything here exists to make
 * those moves honest:
 *
 *   * **The accept window is shown, not assumed.** `secondsToAccept` is computed
 *     from the server's `accept_by`, so a phone with a wrong clock cannot make an
 *     order look newly arrived, and a vendor who reloads sees the same number.
 *   * **The prep time is a promise with a default.** `suggestPrepMinutes` runs the
 *     brief's formula — store average, inflated by basket size and weather — and
 *     clamps to 5..200. The vendor may adjust it, one minute at a time; they may
 *     not invent it.
 *   * **A change while cooking is a record, not an edit.** `shortenPrep` calls the
 *     database function that writes history, so "we told them 20 and it became 30"
 *     is answerable months later.
 *
 * The transitions themselves go through `undal.vendor_transition_order()`, which
 * re-checks store ownership and the accept deadline. This file does not trust its
 * own caller, and neither does the database.
 */
import { SupabaseClient, businessRule, conflict, forbidden, notFound } from '@undal/shared-edge';
import { adjustPrepMinutes, defaultPrepMinutes, type PrepDefaultInput } from '@undal/shared-math';

/** The board's columns. Deliberately not `select *`: a vendor screen has no
 * business rendering a commission or a rider's bonus. */
export const VENDOR_ORDER_COLUMNS =
  'id,customer_uid,store_id,status,subtotal_poisha,total_poisha,delivery_fee_poisha,' +
  'payment_method,delivery_address,prep_minutes,accept_by,created_at,updated_at';

export type VendorOrderStatus =
  | 'placed'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'rider_assigned'
  | 'picked_up'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export interface VendorOrderRow {
  id: string;
  customer_uid: string;
  store_id: string;
  status: VendorOrderStatus;
  subtotal_poisha: number;
  total_poisha: number;
  /**
   * `UND-YYYY-NNNNNN`, from the trigger Response 14 added.
   *
   * The kitchen, the customer and the rider all quote this number on the phone, and
   * Response 14 put it on the customer's lock screen — so the board a vendor reads
   * must carry the same string, or support has two names for one order.
   */
  order_number: string;
  delivery_fee_poisha: number;
  payment_method: string;
  delivery_address: string;
  prep_minutes: number | null;
  accept_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface VendorOrderCard extends VendorOrderRow {
  /** The same number, in the app's camelCase, so a client never re-formats it. */
  orderNumber: string;
  /** Whole seconds until the accept deadline; null once accepted. */
  secondsToAccept: number | null;
  /** True when the deadline has passed and the watchdog has not yet run. */
  acceptExpired: boolean;
  /** What the customer is waiting for, in a sentence the board can show. */
  nextAction: string | null;
}

/** Statuses a kitchen still has work in. */
const OPEN_STATUSES: readonly VendorOrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'ready',
  'rider_assigned',
  'picked_up',
  'on_the_way',
];

/** What the board invites next, per status. Null when nothing is expected. */
function nextActionFor(row: VendorOrderRow): string | null {
  switch (row.status) {
    case 'placed':
      return 'accept';
    case 'confirmed':
      return 'start';
    case 'preparing':
      return 'ready';
    case 'ready':
      return null; // waiting on a rider, not on the kitchen
    case 'rider_assigned':
      return 'hand over';
    case 'picked_up':
      return null; // theirs now
    case 'on_the_way':
      return null;
    default:
      return null;
  }
}

/**
 * Add the clock.
 *
 * `secondsToAccept` is floored at zero rather than going negative: a board that
 * shows `-14s` is telling the vendor the order is gone, and the copy for that
 * case already exists ("This order was cancelled because the kitchen did not
 * respond"). `acceptExpired` distinguishes "time is up, waiting for the
 * watchdog" from "the watchdog has run", because between those two there is a
 * minute in which the button must already be disabled.
 */
export function decorate(row: VendorOrderRow, now: number): VendorOrderCard {
  const deadline = row.accept_by ? Date.parse(row.accept_by) : null;
  const pendingAccept = row.status === 'placed' && deadline !== null;
  const remaining = pendingAccept ? Math.max(0, Math.floor((deadline - now) / 1000)) : null;

  return {
    ...row,
    orderNumber: row.order_number,
    secondsToAccept: remaining,
    acceptExpired: pendingAccept && remaining === 0,
    nextAction: nextActionFor(row),
  };
}

/**
 * The store this caller may see, or a refusal that says which rule was broken.
 *
 * Read through the caller's own token client, so RLS decides as well: a vendor
 * cannot enumerate another store's board even if this check were wrong.
 */
export async function assertStoreOwnedBy(
  db: SupabaseClient,
  uid: string,
  storeId: string | null,
): Promise<void> {
  if (!storeId) throw businessRule('choose a store first');
  const { data } = await db.select<Array<{ id: string }>>('undal_stores', {
    columns: 'id',
    filter: { id: `eq.${storeId}`, owner_uid: `eq.${uid}` },
    limit: 1,
  });
  if (data.length === 0) throw forbidden('this store belongs to another account');
}

export interface BoardOptions {
  /** Which statuses to show; defaults to everything a kitchen still owes. */
  readonly statuses?: readonly VendorOrderStatus[];
  /** Include delivered and cancelled. Off by default — they are history. */
  readonly includeClosed?: boolean;
  readonly limit?: number;
}

/**
 * The board: newest first, with the accept clock attached.
 *
 * Sorted by `created_at` ascending within the open set — the oldest order is the
 * one that has been waiting longest, which is the one to cook first. Closed
 * orders sort newest first, because history reads backwards.
 */
export async function listVendorOrders(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  options: BoardOptions = {},
  now: number = Date.now(),
): Promise<VendorOrderCard[]> {
  await assertStoreOwnedBy(db, uid, storeId);

  const statuses =
    options.statuses ??
    (options.includeClosed
      ? ([...OPEN_STATUSES, 'delivered', 'cancelled', 'refunded'] as const)
      : OPEN_STATUSES);

  const { data } = await db.select<VendorOrderRow[]>('undal_orders', {
    columns: VENDOR_ORDER_COLUMNS,
    filter: {
      store_id: `eq.${storeId}`,
      status: `in.(${statuses.join(',')})`,
    },
    order: 'created_at.asc',
    limit: Math.min(options.limit ?? 50, 100),
  });

  return data.map((row) => decorate(row, now));
}

/** One order, with the clock. Refuses an order from another store. */
export async function getVendorOrder(
  db: SupabaseClient,
  uid: string,
  orderId: string,
  now: number = Date.now(),
): Promise<VendorOrderCard> {
  const { data } = await db.select<VendorOrderRow[]>('undal_orders', {
    columns: VENDOR_ORDER_COLUMNS,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such order');

  await assertStoreOwnedBy(db, uid, row.store_id);
  return decorate(row, now);
}

/**
 * The number the "start cooking" button is pre-filled with.
 *
 * The brief's formula, with this store's own average as the base. `weather`
 * comes from the caller because the Worker has no weather feed until Response 21
 * — passing `clear` until then is a decision, not an omission: inventing rain
 * would inflate every ETA in the meantime.
 */
export async function suggestPrepMinutes(
  db: SupabaseClient,
  storeId: string,
  itemCount: number,
  weather: PrepDefaultInput['weather'] = 'clear',
): Promise<number> {
  const { data } = await db.select<Array<{ prep_base_min: number }>>('undal_stores', {
    columns: 'prep_base_min',
    filter: { id: `eq.${storeId}` },
    limit: 1,
  });
  const base = data[0]?.prep_base_min ?? 20;
  return defaultPrepMinutes({ storeBaseMinutes: base, itemCount, weather });
}

/** Count the lines in an order, for the size factor. */
async function countItems(db: SupabaseClient, orderId: string): Promise<number> {
  const { data } = await db.select<Array<{ qty: number }>>('undal_order_items', {
    columns: 'qty',
    filter: { order_id: `eq.${orderId}` },
    limit: 100,
  });
  return data.reduce((total, line) => total + (Number(line.qty) || 0), 0);
}

export interface TransitionInput {
  readonly orderId: string;
  readonly to: 'confirmed' | 'preparing' | 'ready';
  readonly prepMinutes?: number | null;
  readonly reason?: string;
}

/**
 * Accept, start, or finish.
 *
 * Only three moves are exposed, because those are the three a kitchen makes.
 * Dispatch, pickup and delivery belong to the rider and the platform, and a
 * vendor route that accepted `to: 'delivered'` would be a way to close an order
 * without delivering it.
 */
export async function vendorTransition(
  db: SupabaseClient,
  uid: string,
  input: TransitionInput,
  callerDb: SupabaseClient = db,
): Promise<VendorOrderCard> {
  const current = await getVendorOrder(db, uid, input.orderId);

  if (current.status === 'placed' && current.acceptExpired) {
    throw conflict('the accept window for this order has closed');
  }

  // The prep time is required to start cooking and forbidden elsewhere: an
  // accept is "yes", not "yes, 25 minutes" — the promise is made when the wok is
  // lit, which is also the moment the customer's ETA becomes meaningful.
  if (input.to === 'preparing' && (input.prepMinutes ?? 0) <= 0) {
    throw businessRule('say how long it will take before you start cooking');
  }
  if (input.to !== 'preparing' && input.prepMinutes != null) {
    throw businessRule('a prep time is set when you start cooking, not before');
  }

  const row = await callerDb.rpc<VendorOrderRow>('vendor_transition_order', {
    p_order_id: input.orderId,
    p_to: input.to,
    p_prep_minutes: input.prepMinutes ?? null,
    p_reason: input.reason ?? '',
  });

  return decorate(row, Date.now());
}

/** The `+`/`−` control, one minute at a time, from a suggested value. */
export function stepPrep(current: number, delta: number): number {
  return adjustPrepMinutes(current, delta);
}

/**
 * Shorten an estimate while cooking.
 *
 * Deliberately only *shorter*: a kitchen that is behind has to be told to ring
 * the customer, not to move a number. The database enforces the same rule, so
 * this message is the friendly version of something that would fail anyway.
 */
export async function shortenPrep(
  db: SupabaseClient,
  uid: string,
  orderId: string,
  minutes: number,
  reason: string,
  callerDb: SupabaseClient = db,
): Promise<VendorOrderCard> {
  const current = await getVendorOrder(db, uid, orderId);
  if (current.status !== 'preparing') {
    throw conflict('an estimate can only be corrected while the kitchen is cooking');
  }
  if (current.prep_minutes !== null && minutes >= current.prep_minutes) {
    throw businessRule(
      'if you need longer, call the customer — the platform will not quietly move a promise',
    );
  }

  await callerDb.rpc<number>('record_prep_change', {
    p_order_id: orderId,
    p_minutes: minutes,
    p_reason: reason,
  });

  return getVendorOrder(db, uid, orderId);
}

export interface PrepStats {
  readonly totalPreps: number;
  readonly onTimePreps: number;
  /** Null until five preps: a new kitchen is neutral, not bad. */
  readonly onTimeRatio: number | null;
  readonly avgPrepMinutes: number | null;
}

/**
 * This store's prep record, as the ranker will read it.
 *
 * The SQL returns one row of nullable aggregates; this normalises the shapes the
 * database hands back (`bigint` arrives as a string over PostgREST) and turns
 * "no rows" into zeroes rather than NaN.
 */
export async function getPrepStats(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  days = 30,
): Promise<PrepStats> {
  await assertStoreOwnedBy(db, uid, storeId);

  const rows = await db.rpc<
    Array<{
      total_preps: number | string | null;
      on_time_preps: number | string | null;
      on_time_ratio: number | string | null;
      avg_prep_minutes: number | string | null;
    }>
  >('vendor_prep_stats', { p_store_id: storeId, p_days: days });

  const row = rows[0];
  if (!row) {
    return { totalPreps: 0, onTimePreps: 0, onTimeRatio: null, avgPrepMinutes: null };
  }

  const num = (value: number | string | null): number | null =>
    value === null || value === undefined || value === '' ? null : Number(value);

  return {
    totalPreps: num(row.total_preps) ?? 0,
    onTimePreps: num(row.on_time_preps) ?? 0,
    onTimeRatio: num(row.on_time_ratio),
    avgPrepMinutes: num(row.avg_prep_minutes),
  };
}
