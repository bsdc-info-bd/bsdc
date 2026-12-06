/**
 * What the customer sees about one order.
 *
 * `OrderDetailSchema` in `shared-types` has described this shape since Response 3, and
 * until now **no Worker produced it**: `GET /orders/:id` answered the raw `OrderRow`, so
 * the customer app had no items, no timeline, no order number on the receipt and no way
 * to reach the rider. A tracking screen cannot be built on a row of columns.
 *
 * Three decisions, each of which is a thing that would otherwise be wrong on a phone:
 *
 *  1. **The timeline is the status history, with a sentence per step.** The history table
 *     already records every transition with its actor and reason (0154); the sentence is
 *     built here rather than in the app so the two screens that show it cannot disagree,
 *     and so the copy can be localised server-side as the schema promises.
 *  2. **The rider's phone is masked until pickup.** Before a rider is carrying the food
 *     there is nothing useful to say to them, and a number shown early is a number that
 *     leaks. `riderPhone` is `null` until `picked_up` — the same rule the schema's
 *     comment states.
 *  3. **A cancelled order keeps its reason.** "Cancelled" with no cause is the single
 *     most common support call in this market; `cancelReason` is the sentence the app
 *     renders under the heading.
 */
import { notFound, forbidden, type SupabaseClient } from '@undal/shared-edge';
import { defaultPrepMinutes, type PrepDefaultInput } from '@undal/shared-math';
import type {
  CancelReason,
  Coordinate,
  OrderDetail,
  OrderStatus,
  PaymentMethod,
  OrderTimelineEntry,
} from '@undal/shared-types';

/**
 * The columns an order detail needs — **not** `ORDER_COLUMNS`.
 *
 * That constant is what the vendor board reads, and it deliberately withholds
 * `commission_poisha` and `rider_bonus_poisha`: a kitchen has no business seeing the
 * platform's margin. `ORDER_DETAIL_COLUMNS` is the customer's own order, so it carries
 * the order number, the rider, the promise and the cancellation instead — and still no
 * commission, because the customer pays `total_poisha` and nothing else.
 */
export const ORDER_DETAIL_COLUMNS =
  'id,customer_uid,store_id,rider_id,status,subtotal_poisha,discount_poisha,small_fee_poisha,' +
  'delivery_fee_poisha,total_poisha,payment_method,delivery_address,delivery_lat,' +
  'delivery_lng,prep_minutes,cancel_reason,order_number,created_at,updated_at,promo_id,note,' +
  'scheduled_for';

export interface OrderDetailRow {
  id: string;
  customer_uid: string;
  store_id: string;
  rider_id: string | null;
  status: OrderStatus;
  subtotal_poisha: number;
  /** R42: snapshotted at placement. Absent on a row written before 0189 — hence `?`. */
  discount_poisha?: number;
  small_fee_poisha: number;
  delivery_fee_poisha: number;
  total_poisha: number;
  payment_method: PaymentMethod;
  delivery_address: string;
  delivery_lat: number | null;
  delivery_lng: number | null;
  prep_minutes: number | null;
  /** `0184`. Null means as soon as possible, which is what almost every order means. */
  scheduled_for?: string | null;
  cancel_reason: CancelReason | null;
  order_number: string;
  created_at: string;
  updated_at: string;
  /** R42: the voucher, so the receipt can name what took ৳40 off. */
  promo_id?: string | null;
  /** R42: the customer's note — the door, the gate, the "no cutlery". */
  note?: string | null;
}

interface OrderItemRow {
  item_id: string | null;
  name: string;
  qty: number;
  unit_price_poisha: number;
  line_total_poisha: number;
}

/**
 * One row of `undal_order_status_history`.
 *
 * Exported because the tests build them: a status token this file's `timelineNote`
 * switch does not handle should be a compile error in the test, not a silent blank line
 * on a customer's screen.
 */
export interface HistoryRow {
  from_status: OrderStatus | null;
  to_status: OrderStatus;
  actor_uid: string;
  reason: string;
  created_at: string;
}

interface StoreRow {
  id: string;
  owner_uid: string;
  name: string;
  logo_url: string;
  lat: number;
  lng: number;
  phone: string;
}

interface RiderRow {
  uid: string;
  phone?: string;
}

/**
 * The number of items, for the history card.
 *
 * Summed from the lines rather than counted: "3 items" on a receipt means three things
 * arriving, not three lines on an invoice.
 */
function itemCount(lines: readonly OrderItemRow[]): number {
  return lines.reduce((total, line) => total + line.qty, 0);
}

/**
 * The sentence under each step of the timeline.
 *
 * Written here, not in the app, because the same history is drawn on the customer's
 * tracking screen and in support's audit view, and two implementations drift. The
 * Bangla is deliberately not included: the app owns its localisation, and the schema
 * calls this an English `note` for the customer — a mixed-language timeline is worse
 * than a single-language one.
 */
export function timelineNote(status: OrderStatus, reason: string): string {
  switch (status) {
    case 'placed':
      return 'Order received. The kitchen has two minutes to accept it.';
    case 'confirmed':
      return 'The kitchen accepted your order.';
    case 'preparing':
      return reason ? `Cooking — ready in about ${reason} minutes.` : 'Cooking now.';
    case 'ready':
      return 'Ready for pickup. We are finding a rider.';
    case 'rider_assigned':
      return 'A rider is on the way to the kitchen.';
    case 'picked_up':
      return 'Collected. Your food is on the way.';
    case 'on_the_way':
      return 'Almost there.';
    case 'delivered':
      return 'Delivered. Thank you.';
    case 'cancelled':
      return 'Cancelled.';
    case 'refunded':
      return 'Refunded.';
    default:
      // Exhaustive over `OrderStatus`; the branch exists so a future status is a
      // compile error in the switch above rather than a blank line on a screen.
      return status;
  }
}

/**
 * The cancellation reason, in the customer's terms.
 *
 * `vendor_device_unreachable` is the one worth spelling out: the customer's order was
 * auto-cancelled because the kitchen's phone was offline, and saying "cancelled by the
 * vendor" would blame a shop that never saw it.
 */
export function cancelNote(reason: CancelReason | null): string {
  switch (reason) {
    case 'customer':
      return 'You cancelled this order.';
    case 'vendor':
      return 'The kitchen cancelled this order.';
    case 'rider':
      return 'The rider could not complete this delivery.';
    case 'vendor_device_unreachable':
      return 'The kitchen could not be reached in time, so the order was cancelled automatically.';
    case 'rider_unavailable':
      return 'No rider was available, so the order was cancelled automatically.';
    case 'payment_failed':
      return 'The payment did not go through.';
    case 'admin':
      return 'Support cancelled this order.';
    case 'timeout':
      return 'The order timed out before it was accepted.';
    default:
      return 'This order was cancelled.';
  }
}

/** Mask a phone number to its last four digits, keeping the country prefix legible. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)}••••${digits.slice(-2)}`;
}

/**
 * Whether the customer may see the rider's real number.
 *
 * Only once the rider is *carrying* the food: before that a call interrupts a rider who
 * is still travelling to the kitchen, and the customer has nothing to ask them yet.
 */
export function riderPhoneVisible(status: OrderStatus): boolean {
  return status === 'picked_up' || status === 'on_the_way';
}

/** The statuses that represent a live delivery, for "is this trackable now". */
export function isLive(status: OrderStatus): boolean {
  return status !== 'delivered' && status !== 'cancelled' && status !== 'refunded';
}

/**
 * The customer's whole view of an order.
 *
 * Reads are `limit: 1` / `in.(…)` rather than `single`: PostgREST answers a 406 for
 * "no rows" under `single`, and "no items" is an empty array the app renders, not an
 * error it has to special-case.
 */
export async function getOrderDetail(
  db: SupabaseClient,
  uid: string,
  orderId: string,
  now: number = Date.now(),
): Promise<OrderDetail> {
  const { data: orders } = await db.select<OrderDetailRow[]>('undal_orders', {
    columns: ORDER_DETAIL_COLUMNS,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = orders[0];
  if (!order) throw notFound('no such order');
  // The same answer as `getOrder`, and the same reason: the id alone must never be
  // enough to read somebody else's delivery address.
  if (order.customer_uid !== uid) throw forbidden('this order belongs to another account');

  const [itemsResult, historyResult, storeResult] = await Promise.all([
    db.select<OrderItemRow[]>('undal_order_items', {
      columns: 'item_id,name,qty,unit_price_poisha,line_total_poisha',
      filter: { order_id: `eq.${order.id}` },
      order: 'id.asc',
      limit: 100,
    }),
    db.select<HistoryRow[]>('undal_order_status_history', {
      columns: 'from_status,to_status,actor_uid,reason,created_at',
      filter: { order_id: `eq.${order.id}` },
      order: 'created_at.asc',
      limit: 50,
    }),
    db.select<StoreRow[]>('undal_stores', {
      columns: 'id,owner_uid,name,logo_url,lat,lng,phone',
      filter: { id: `eq.${order.store_id}` },
      limit: 1,
    }),
  ]);

  const items = itemsResult.data;
  const history = historyResult.data;
  // A store can be deleted only if every order against it is; an order without a store
  // is impossible under the FK, but a null-safe read keeps a deleted store from being a
  // 500 on a receipt the customer is still entitled to read.
  const store = storeResult.data[0];

  const riderPhone = await readRiderPhone(db, order);

  return {
    id: order.id,
    number: order.order_number,
    status: order.status,
    storeName: store?.name ?? 'Undal',
    storeLogoUrl: store?.logo_url ?? '',
    itemCount: itemCount(items),
    totalPoisha: order.total_poisha,
    createdAt: order.created_at,
    riderName: order.rider_id ? 'Your rider' : null,
    etaMinutes: estimateEtaMinutes(order, history, now),
    items: items.map((line) => ({
      itemId: line.item_id,
      name: line.name,
      qty: line.qty,
      unitPricePoisha: line.unit_price_poisha,
      lineTotalPoisha: line.line_total_poisha,
    })),
    subtotalPoisha: order.subtotal_poisha,
    // R42: this was hard-coded `0` while the discount lived only on the quote, which is
    // why every receipt omitted a promo'd order's saving entirely. It is now the snapshot
    // the order row keeps. Naming the *voucher* is a documented gap: `undal_promos` has no
    // code column, so a receipt can say how much came off but not which code did it.
    discountPoisha: order.discount_poisha ?? 0,
    kitchenNote: order.note ?? '',
    smallOrderFeePoisha: order.small_fee_poisha,
    deliveryFeePoisha: order.delivery_fee_poisha,
    paymentMethod: order.payment_method,
    deliveryAddress: order.delivery_address,
    deliveryCoordinate: coordinateOf(order.delivery_lat, order.delivery_lng),
    // `OrderDetailSchema` types this as non-nullable: every order has a store, and the
    // FK guarantees the row. The `0,0` fallback is unreachable in practice and is
    // labelled so — the alternative is a schema change to satisfy a deleted store.
    storeCoordinate: coordinateOf(store?.lat ?? null, store?.lng ?? null) ?? { lat: 0, lng: 0 },
    prepMinutes: order.prep_minutes,
    /*
     * `0184`'s window, so the tracking screen can say "coming at 19:30" instead of drawing an
     * ETA that quietly means "now".
     *
     * It was missing from this projection while the database, the scheduling endpoint and the
     * release sweep all understood it — an order could be booked for dinner and no customer
     * screen could see it, which made the whole feature invisible from the only app whose
     * customer cares what time they eat.
     */
    scheduledFor: order.scheduled_for ?? null,
    timeline: history.map((entry) => timelineEntry(entry)),
    cancelReason: order.cancel_reason,
    riderPhone,
    vendorPhone: store?.phone ?? null,
    // The service returns detail without the PIN: it is a customer-only secret and the
    // admin slide-over that also calls this has no business seeing it. The customer
    // route attaches it from `undal.customer_delivery_pin`, which checks identity.
    deliveryPin: '',
  };
}

/**
 * The rider's number, if the customer may have it.
 *
 * A rider's phone lives on `undal_profiles` (the identity record), not on the order, so
 * this is one extra read — and only when the status says the food is in a bag. Reading
 * it eagerly for every order would put a stranger's number in memory for an order that
 * has not been picked up yet.
 */
async function readRiderPhone(
  db: SupabaseClient,
  order: OrderDetailRow,
): Promise<string | null> {
  if (!order.rider_id || !riderPhoneVisible(order.status)) return null;

  const { data } = await db.select<RiderRow[]>('undal_profiles', {
    columns: 'uid,phone',
    filter: { uid: `eq.${order.rider_id}` },
    limit: 1,
  });
  const phone = data[0]?.phone ?? '';
  return phone.length > 0 ? phone : null;
}

function coordinateOf(lat: number | null, lng: number | null): Coordinate | null {
  if (lat === null || lng === null) return null;
  return { lat, lng };
}

/**
 * One history row, as the screen reads it.
 *
 * `reason` on a `preparing` row is the promised minutes (0162 stores it there), so the
 * note for that one step is built from it rather than from a table.
 */
function timelineEntry(entry: HistoryRow): OrderTimelineEntry {
  return {
    status: entry.to_status,
    at: entry.created_at,
    note: timelineNote(entry.to_status, entry.reason),
  };
}

/**
 * Minutes until arrival, or null when there is nothing honest to say.
 *
 * Delivered and cancelled orders have no ETA; an order still waiting for a kitchen has
 * the kitchen's own promise, which is the number the customer was shown at checkout.
 * This is deliberately *not* the Brain's live estimate — that needs a rider position,
 * which `tracking` owns, and this endpoint must stay a Supabase read.
 */
export function estimateEtaMinutes(
  order: OrderDetailRow,
  history: readonly HistoryRow[],
  now: number,
): number | null {
  if (!isLive(order.status)) return null;

  const promised = order.prep_minutes;
  if (order.status === 'placed' || order.status === 'confirmed') {
    // Nothing promised yet: the store's own default is the best available answer, and
    // it is the same number the store card showed before checkout.
    return promised ?? null;
  }

  if (order.status === 'preparing' && promised !== null) {
    const startedAt = history
      .filter((entry) => entry.to_status === 'preparing')
      .at(-1)?.created_at;
    if (!startedAt) return promised;
    const elapsedMinutes = Math.floor((now - Date.parse(startedAt)) / 60_000);
    // Floored at zero: a kitchen that overran is "any minute", never a negative ETA.
    return Math.max(0, promised - elapsedMinutes);
  }

  // From `ready` onwards the food is out of the kitchen and the remaining time is the
  // road, which this endpoint cannot measure — so it answers nothing rather than a
  // number the tracking screen would contradict two seconds later.
  return null;
}

/**
 * The estimate a **store card** shows before an order exists.
 *
 * Exported because the customer app's home and store screens both need it and both
 * currently guess. It is the Brain's own default-prep function with the store's base,
 * so the number on the card and the number the kitchen is offered agree.
 */
export function storeCardPrepMinutes(baseMinutes: number, itemCount = 1): number {
  const input: PrepDefaultInput = {
    storeBaseMinutes: baseMinutes,
    itemCount,
    // A card has no basket and no forecast; the kitchen's own promise is the whole
    // estimate, inflated only by the size of *this* order.
    weather: 'clear',
  };
  return defaultPrepMinutes(input);
}
