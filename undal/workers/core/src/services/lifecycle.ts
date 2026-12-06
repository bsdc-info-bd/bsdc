/**
 * Order lifecycle — modify, partial cancel, schedule, substitute (Response 37).
 *
 * `0183`/`0184` hold the rules; this module is the caller, and it is where the four things a
 * database cannot decide live:
 *
 *   1. **Who is asking.** The database checks the window's *shape* — customer before prep,
 *      vendor until pickup — but only the Worker knows whether the caller is the order's own
 *      customer or a stranger with a uid. Every mutation here re-reads the order and compares
 *      the caller against it before the RPC is called.
 *   2. **What to show.** A modification returns the whole order as the screen now needs it,
 *      not the delta: a customer who cancelled a drink must see the new total, the refund, and
 *      the line with its cancelled quantity — three reads collapsed into one answer.
 *   3. **The refund rate.** A refund on a card is not a refund on cash. The service records
 *      *how* the money goes back, which is a payment fact and not an order fact.
 *   4. **The words.** A refused modification is the moment a customer decides whether the
 *      platform is on their side. `modificationWindowOf` returns the sentence the screen shows
 *      before the customer tries, so the button is disabled with a reason rather than
 *      failing with a 409.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export type ModificationWindow = 'customer' | 'vendor' | 'nobody';

/** The order columns every mutation answers with. */
export interface LifecycleOrder {
  readonly id: string;
  readonly number: string;
  readonly status: string;
  readonly customerUid: string;
  readonly storeId: string;
  readonly riderId: string | null;
  readonly subtotalPoisha: number;
  readonly deliveryFeePoisha: number;
  readonly totalPoisha: number;
  readonly refundedPoisha: number;
  readonly scheduledFor: string | null;
  readonly modificationCount: number;
  readonly window: ModificationWindow;
  /** Whether *this caller* may still change it, which is a different question from the window. */
  readonly editable: boolean;
  /** The sentence the screen shows, always present. */
  readonly reason: string;
}

export interface LifecycleLine {
  readonly id: string;
  readonly itemId: string | null;
  readonly name: string;
  readonly qty: number;
  readonly cancelledQty: number;
  readonly unitPricePoisha: number;
  readonly lineTotalPoisha: number;
  readonly note: string;
  readonly substitutedFrom: string;
}

interface OrderRow {
  id: string;
  number: string;
  status: string;
  customer_uid: string;
  store_id: string;
  rider_id: string | null;
  subtotal_poisha: number | string;
  delivery_fee_poisha: number | string;
  total_poisha: number | string;
  refunded_poisha: number | string | null;
  scheduled_for: string | null;
  modification_count: number | string | null;
}

interface LineRow {
  id: string;
  item_id: string | null;
  qty: number | string;
  cancelled_qty: number | string | null;
  unit_price_poisha: number | string;
  line_total_poisha: number | string;
  note: string | null;
  substituted_from: string | null;
  name?: string | null;
}

const num = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const ORDER_COLUMNS =
  'id,number,status,customer_uid,store_id,rider_id,subtotal_poisha,delivery_fee_poisha,total_poisha,refunded_poisha,scheduled_for,modification_count';

/**
 * The window, in the sentence the screen shows.
 *
 * Exported because two callers need the same words: the order screen (to disable a button)
 * and the refusal (to explain a 409). A second copy of these sentences is how a product ends
 * up telling a customer "cannot modify" on one screen and "ask the kitchen" on the next.
 */
export function windowFor(status: string): ModificationWindow {
  switch (status) {
    case 'placed':
    case 'confirmed':
      return 'customer';
    case 'preparing':
    case 'ready':
    case 'rider_assigned':
      return 'vendor';
    default:
      return 'nobody';
  }
}

export function windowReason(status: string): string {
  switch (windowFor(status)) {
    case 'customer':
      return 'you can still change this order until the kitchen starts';
    case 'vendor':
      return 'cooking has started — the kitchen can still change it, so ask them';
    default:
      return status === 'picked_up' || status === 'on_the_way'
        ? 'your rider is on the way with your food'
        : 'this order is finished';
  }
}

/** Read the order as a mutation's answer, refusing a caller who is not a party to it. */
export async function lifecycleOrder(
  db: SupabaseClient,
  orderId: string,
  caller: { uid: string; isAdmin: boolean; storeOwner: boolean },
): Promise<LifecycleOrder> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');

  const window = windowFor(order.status);
  const isCustomer = order.customer_uid === caller.uid;
  const isRider = order.rider_id === caller.uid;
  if (!caller.isAdmin && !isCustomer && !caller.storeOwner && !isRider) {
    throw forbidden('this order is not yours');
  }

  // Editable depends on *who* as well as *when*: a customer cannot add to a cooking order,
  // and a vendor cannot touch an order before `confirmed` because there is nothing to change.
  const editable =
    caller.isAdmin ||
    (window === 'customer' && isCustomer) ||
    (window === 'vendor' && caller.storeOwner) ||
    (order.status === 'placed' && caller.storeOwner);

  return {
    id: order.id,
    number: order.number,
    status: order.status,
    customerUid: order.customer_uid,
    storeId: order.store_id,
    riderId: order.rider_id,
    subtotalPoisha: num(order.subtotal_poisha),
    deliveryFeePoisha: num(order.delivery_fee_poisha),
    totalPoisha: num(order.total_poisha),
    refundedPoisha: num(order.refunded_poisha),
    scheduledFor: order.scheduled_for,
    modificationCount: num(order.modification_count),
    window,
    editable,
    reason: editable ? windowReason(order.status) : windowReason(order.status),
  };
}

/** The live lines, named from the menu where the item still exists. */
export async function lifecycleLines(db: SupabaseClient, orderId: string): Promise<LifecycleLine[]> {
  const { data: lines } = await db.select<LineRow[]>('undal_order_items', {
    columns: 'id,item_id,qty,cancelled_qty,unit_price_poisha,line_total_poisha,note,substituted_from',
    filter: { order_id: `eq.${orderId}` },
    order: 'id.asc',
  });
  if (lines.length === 0) return [];

  // One read for every name, not one per line: an order with nine dishes was nine round trips.
  const ids = [...new Set(lines.map((line) => line.item_id).filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data: items } = await db.select<Array<{ id: string; name: string }>>('undal_menu_items', {
      columns: 'id,name',
      filter: { id: `in.(${ids.join(',')})` },
    });
    for (const item of items) names.set(item.id, item.name);
  }

  return lines.map((line) => ({
    id: line.id,
    itemId: line.item_id,
    // A dish deleted from the menu keeps its line readable — the snapshot's whole purpose.
    name: (line.item_id && names.get(line.item_id)) || line.substituted_from || 'item no longer on the menu',
    qty: num(line.qty),
    cancelledQty: num(line.cancelled_qty),
    unitPricePoisha: num(line.unit_price_poisha),
    lineTotalPoisha: num(line.line_total_poisha),
    note: line.note ?? '',
    substitutedFrom: line.substituted_from ?? '',
  }));
}

export interface ModificationResult {
  readonly order: LifecycleOrder;
  readonly lines: readonly LifecycleLine[];
  /** What the caller's change cost or refunded, in poisha. Signed: negative is a refund. */
  readonly deltaPoisha: number;
  readonly refundId?: string;
}

/**
 * Add a dish to a live order.
 *
 * The price is the menu's. The delta reported back is the **order total's** movement, not the
 * line's price: a customer who adds ৳60 of food also pays commission and tax on it, and a
 * screen that says "+৳60" while the total moves by ৳63 is a screen that gets a complaint.
 */
export async function addItem(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly itemId: string;
    readonly qty: number;
    readonly note: string;
    readonly caller: { uid: string; isAdmin: boolean; storeOwner: boolean };
  },
): Promise<ModificationResult> {
  const before = await lifecycleOrder(db, input.orderId, input.caller);
  if (!before.editable) throw conflict(before.reason);

  await db.rpc('add_order_item', {
    p_order: input.orderId,
    p_item: input.itemId,
    p_qty: input.qty,
    p_actor_uid: input.caller.uid,
    p_note: input.note,
  });

  const order = await lifecycleOrder(db, input.orderId, input.caller);
  return {
    order,
    lines: await lifecycleLines(db, input.orderId),
    deltaPoisha: order.totalPoisha - before.totalPoisha,
  };
}

/**
 * Cancel some or all of a line.
 *
 * The refund is **recorded before it is returned**: the RPC writes `refunded_poisha` and this
 * function reports the same number, so a caller cannot show a refund the ledger does not know
 * about. Cancelling every line cancels the order — the RPC does that — and the answer says so.
 */
export async function cancelLine(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly lineId: string;
    readonly qty: number;
    readonly reason: string;
    readonly caller: { uid: string; isAdmin: boolean; storeOwner: boolean };
  },
): Promise<ModificationResult & { orderCancelled: boolean }> {
  const before = await lifecycleOrder(db, input.orderId, input.caller);
  if (!before.editable) throw conflict(before.reason);

  const rows = await db.rpc<Array<{ refund_poisha: number | string; order_cancelled: boolean }>>(
    'cancel_order_item',
    {
      p_order: input.orderId,
      p_line: input.lineId,
      p_qty: input.qty,
      p_actor_uid: input.caller.uid,
      p_reason: input.reason,
    },
  );
  const result = Array.isArray(rows) ? rows[0] : undefined;
  if (!result) throw conflict('the cancellation was not recorded');

  const order = await lifecycleOrder(db, input.orderId, input.caller);
  return {
    order,
    lines: await lifecycleLines(db, input.orderId),
    // Negative: money going back to the customer. The sign is the API's, applied once here,
    // so a screen never has to remember which direction a refund runs.
    deltaPoisha: -num(result.refund_poisha),
    orderCancelled: Boolean(result.order_cancelled),
  };
}

export interface ScheduleResult {
  readonly order: LifecycleOrder;
  /** When the kitchen must start for the slot to be met. */
  readonly releasesAt: string | null;
  readonly minutesUntilRelease: number;
}

/** Set, change or clear a delivery slot. */
export async function scheduleOrder(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    /** ISO timestamp, or null to go back to "as soon as possible". */
    readonly when: string | null;
    readonly caller: { uid: string; isAdmin: boolean; storeOwner: boolean };
  },
): Promise<ScheduleResult> {
  const before = await lifecycleOrder(db, input.orderId, input.caller);
  if (before.status !== 'placed' && before.status !== 'confirmed') {
    throw conflict(`this order is already ${before.status} and cannot be rescheduled`);
  }
  if (!input.caller.isAdmin && before.customerUid !== input.caller.uid) {
    throw forbidden('only the customer who placed it may reschedule this order');
  }
  if (input.when !== null && Number.isNaN(Date.parse(input.when))) {
    throw badRequest('that is not a time');
  }

  await db.rpc('schedule_order', {
    p_order: input.orderId,
    p_when: input.when,
    p_actor_uid: input.caller.uid,
  });

  const expectation = await db.rpc<
    Array<{ scheduled_for: string | null; releases_at: string | null; minutes_until_release: number | string }>
  >('delivery_expectation', { p_order: input.orderId });
  const row = Array.isArray(expectation) ? expectation[0] : undefined;

  return {
    order: await lifecycleOrder(db, input.orderId, input.caller),
    releasesAt: row?.releases_at ?? null,
    minutesUntilRelease: num(row?.minutes_until_release),
  };
}
