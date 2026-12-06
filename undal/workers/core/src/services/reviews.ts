/**
 * Reviews — the customer's account of a finished order.
 *
 * `undal_reviews` and its guard trigger arrived in 0169, and the 0154 table has been
 * empty since the beginning. This module is the door the app knocks on, and it adds
 * nothing to the database's rules: the trigger already refuses a review for an order
 * that is not delivered, for someone else's order, and rewrites `store_id`/`rider_id`
 * from the order itself. What this file adds is the part a trigger cannot do — turn
 * those refusals into sentences, and make "have I reviewed this yet" answerable so the
 * app does not show a review form twice.
 *
 * **`text` is never interpreted.** It is stored and shown to the vendor and to support;
 * nothing in this platform parses it for sentiment or instructions, and the column
 * comment says so.
 */
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  type SupabaseClient,
} from '@undal/shared-edge';

/** The statuses a review may attach to. The trigger enforces the same list. */
const REVIEWABLE: readonly string[] = ['delivered', 'refunded'];

export interface ReviewRow {
  id: string;
  order_id: string;
  customer_uid: string;
  store_id: string | null;
  rider_id: string | null;
  stars: number;
  text: string;
  created_at: string;
}

/** What the app shows under "your review". */
export interface ReviewView {
  readonly id: string;
  readonly orderId: string;
  readonly storeId: string | null;
  readonly riderId: string | null;
  readonly stars: number;
  readonly text: string;
  readonly createdAt: string;
}

export interface ReviewableOrder {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly storeId: string;
  readonly storeName: string;
  readonly totalPoisha: number;
  readonly deliveredAt: string;
  readonly riderId: string | null;
  /** The review already filed for this order, if there is one. */
  readonly review: ReviewView | null;
}

function toView(row: ReviewRow): ReviewView {
  return {
    id: row.id,
    orderId: row.order_id,
    storeId: row.store_id,
    riderId: row.rider_id,
    stars: row.stars,
    text: row.text,
    createdAt: row.created_at,
  };
}

/**
 * Orders this customer can review, newest first, with their existing reviews.
 *
 * One query for the orders and one for the reviews, joined in memory: two reads beat a
 * PostgREST embedded resource here because the embed syntax is the part of PostgREST
 * this codebase deliberately avoids (it is not typed, and a renamed column becomes a
 * silent `null` rather than a compile error).
 *
 * **`refunded` orders are reviewable.** A refund is what happens *after* a delivery
 * went wrong, and the customer's account of it is exactly what support acts on.
 */
export async function listReviewableOrders(
  db: SupabaseClient,
  uid: string,
  options: { limit?: number } = {},
): Promise<ReviewableOrder[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);

  const { data: orders } = await db.select<
    Array<{
      id: string;
      store_id: string;
      rider_id: string | null;
      total_poisha: number;
      order_number: string;
      status: string;
      updated_at: string;
    }>
  >('undal_orders', {
    columns: 'id,store_id,rider_id,total_poisha,order_number,status,updated_at',
    filter: { customer_uid: `eq.${uid}`, status: `in.(${REVIEWABLE.join(',')})` },
    order: 'updated_at.desc',
    limit,
  });
  if (orders.length === 0) return [];

  const orderIds = orders.map((order) => order.id);
  const { data: reviews } = await db.select<ReviewRow[]>('undal_reviews', {
    columns: 'id,order_id,customer_uid,store_id,rider_id,stars,text,created_at',
    filter: { order_id: `in.(${orderIds.join(',')})` },
    limit: orderIds.length,
  });
  const byOrder = new Map(reviews.map((review) => [review.order_id, toView(review)]));

  const storeIds = [...new Set(orders.map((order) => order.store_id))];
  const { data: stores } = await db.select<Array<{ id: string; name: string }>>('undal_stores', {
    columns: 'id,name',
    filter: { id: `in.(${storeIds.join(',')})` },
    limit: storeIds.length,
  });
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));

  return orders.map((order) => ({
    orderId: order.id,
    orderNumber: order.order_number,
    storeId: order.store_id,
    // A deleted store leaves the order's own record intact; the receipt still says
    // what was bought, so the row is not dropped — it just cannot name the kitchen.
    storeName: storeNames.get(order.store_id) ?? 'Undal',
    totalPoisha: order.total_poisha,
    deliveredAt: order.updated_at,
    riderId: order.rider_id,
    review: byOrder.get(order.id) ?? null,
  }));
}

/**
 * File a review.
 *
 * The order is read first for two reasons: to produce a *sentence* for the three
 * refusals the trigger would otherwise raise as SQLSTATEs, and to make the common
 * mistake ("I already reviewed this") a 409 with a message rather than a 23505 the
 * client has to decode from a PostgREST body.
 */
export async function submitReview(
  db: SupabaseClient,
  uid: string,
  input: { orderId: string; stars: number; text: string },
): Promise<ReviewView> {
  const { data: orders } = await db.select<
    Array<{ id: string; customer_uid: string; store_id: string; rider_id: string | null; status: string }>
  >('undal_orders', {
    columns: 'id,customer_uid,store_id,rider_id,status',
    filter: { id: `eq.${input.orderId}` },
    limit: 1,
  });
  const order = orders[0];
  if (!order) throw notFound('no such order');
  if (order.customer_uid !== uid) throw forbidden('this order belongs to another account');
  if (!REVIEWABLE.includes(order.status)) {
    throw badRequest('you can review an order once it has been delivered');
  }

  const { data: existing } = await db.select<ReviewRow[]>('undal_reviews', {
    columns: 'id,order_id,customer_uid,store_id,rider_id,stars,text,created_at',
    filter: { order_id: `eq.${order.id}` },
    limit: 1,
  });
  if (existing[0]) {
    // `conflict` takes one sentence in this kernel — no field list — so the sentence
    // carries both facts the client needs: what happened and where.
    throw conflict('you have already reviewed this order (one review per order)');
  }

  const inserted = await db.insert<ReviewRow[]>('undal_reviews', {
    order_id: order.id,
    customer_uid: uid,
    // Sent, but the trigger overwrites both from the order. Included so the insert is
    // self-describing in the log and so a future schema that drops the trigger still
    // writes the right rows.
    store_id: order.store_id,
    rider_id: order.rider_id,
    stars: input.stars,
    text: input.text,
  });
  const row = inserted[0];
  if (!row) throw conflict('the review could not be saved');
  return toView(row);
}

/** The review for one order, or null. The app asks this before showing the form. */
export async function reviewForOrder(
  db: SupabaseClient,
  uid: string,
  orderId: string,
): Promise<ReviewView | null> {
  const { data } = await db.select<ReviewRow[]>('undal_reviews', {
    columns: 'id,order_id,customer_uid,store_id,rider_id,stars,text,created_at',
    filter: { order_id: `eq.${orderId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) return null;
  // A review is public to the shop and support; to another customer it does not exist.
  // The order id is enough to probe, so this check is not optional.
  if (row.customer_uid !== uid) throw forbidden('that review is not yours');
  return toView(row);
}

/** The most recent reviews for a store — what the store page shows. */
export async function storeReviews(
  db: SupabaseClient,
  storeId: string,
  limit = 10,
): Promise<ReviewView[]> {
  const { data } = await db.select<ReviewRow[]>('undal_reviews', {
    columns: 'id,order_id,customer_uid,store_id,rider_id,stars,text,created_at',
    filter: { store_id: `eq.${storeId}` },
    order: 'created_at.desc',
    limit: Math.min(Math.max(limit, 1), 50),
  });
  // The customer's uid is not in `ReviewView`, deliberately: a public review wall that
  // carries account ids is a privacy leak with no product value.
  return data.map(toView);
}
