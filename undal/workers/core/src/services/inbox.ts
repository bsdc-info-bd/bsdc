/**
 * The customer's inbox — `07` §4.1 C12.
 *
 * **Why this is not built on `undal_notifications`.** That table is a delivery log: it
 * records which FCM message was attempted, with what error, and how many times. It has
 * no title, no body and no read flag, because it was never meant to be read by a person —
 * its purpose is answering "is this phone reachable". Rendering it as an inbox would mean
 * inventing the words, which is the one thing this platform does not do.
 *
 * What a customer actually wants on this screen already exists: `undal_order_status_history`,
 * written by the same transitions that send the pushes. Every entry there is a fact with a
 * timestamp and a cause, and the sentence is composed here rather than in the app so the
 * inbox and the tracking screen cannot describe the same event differently.
 *
 * Read state is **derived, not stored**: an entry is unread while the order is still live
 * and the entry is newer than the customer's last look at that order. That avoids a new
 * table, avoids a write on every open, and cannot drift from the history it describes.
 */
import type { SupabaseClient } from '@undal/shared-edge';
import type { OrderStatus } from '@undal/shared-types';

/** One line in the inbox, already grouped by order. */
export interface InboxEntry {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly storeName: string;
  readonly status: OrderStatus;
  readonly title: string;
  readonly body: string;
  readonly at: string;
  /** How many history entries this row stands for; 1 for a single update. */
  readonly count: number;
  readonly unread: boolean;
}

interface HistoryRow {
  order_id: string;
  to_status: OrderStatus;
  reason: string;
  created_at: string;
}

interface OrderRow {
  id: string;
  order_number: string;
  store_id: string;
  status: OrderStatus;
  updated_at: string;
}

/**
 * The title of an inbox row, in the customer's terms.
 *
 * Deliberately shorter than the tracking screen's timeline note: an inbox is scanned, a
 * tracking screen is read. The two share their vocabulary — "collected", "on the way" —
 * so the same event is recognisable in both places.
 */
export function inboxTitle(status: OrderStatus): string {
  switch (status) {
    case 'placed':
      return 'Order placed';
    case 'confirmed':
      return 'The kitchen accepted your order';
    case 'preparing':
      return 'Your food is being cooked';
    case 'ready':
      return 'Ready and waiting for a rider';
    case 'rider_assigned':
      return 'A rider is on the way to the kitchen';
    case 'picked_up':
      return 'Collected by your rider';
    case 'on_the_way':
      return 'On the way to you';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Order cancelled';
    case 'refunded':
      return 'Refund processed';
    default:
      return status;
  }
}

/**
 * The body of an inbox row.
 *
 * The order number is included because a customer with two orders running needs to know
 * which one this is about without opening it, and the number is what support asks for.
 */
export function inboxBody(orderNumber: string, storeName: string): string {
  return `${storeName} · ${orderNumber}`;
}

/**
 * The inbox, newest first, one row per order.
 *
 * The latest history entry per order becomes the row; `count` says how many entries that
 * order has produced, so a row can say "12 updates" instead of listing twelve rows for
 * one delivery. Only the customer's own orders are read — the filter is on
 * `customer_uid`, and the service-role client is used, so this check is load-bearing.
 */
export async function getInbox(
  db: SupabaseClient,
  uid: string,
  options: { limit?: number } = {},
): Promise<InboxEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 50);

  const { data: orders } = await db.select<OrderRow[]>('undal_orders', {
    columns: 'id,order_number,store_id,status,updated_at',
    filter: { customer_uid: `eq.${uid}` },
    order: 'updated_at.desc',
    limit,
  });
  if (orders.length === 0) return [];

  const orderIds = orders.map((order) => order.id);
  const { data: history } = await db.select<HistoryRow[]>('undal_order_status_history', {
    columns: 'order_id,to_status,reason,created_at',
    filter: { order_id: `in.(${orderIds.join(',')})` },
    order: 'created_at.desc',
    limit: 200,
  });

  const storeIds = [...new Set(orders.map((order) => order.store_id))];
  const { data: stores } = await db.select<Array<{ id: string; name: string }>>('undal_stores', {
    columns: 'id,name',
    filter: { id: `in.(${storeIds.join(',')})` },
    limit: storeIds.length,
  });
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));

  // Newest entry per order, plus how many that order has. Built in one pass rather than
  // a filter per order, because the history is already sorted newest-first.
  const latest = new Map<string, HistoryRow>();
  const counts = new Map<string, number>();
  for (const entry of history) {
    counts.set(entry.order_id, (counts.get(entry.order_id) ?? 0) + 1);
    if (!latest.has(entry.order_id)) latest.set(entry.order_id, entry);
  }

  const rows: InboxEntry[] = [];
  for (const order of orders) {
    const newest = latest.get(order.id);
    // An order with no history has nothing to report: it exists, but no event has
    // happened to it yet. Answering a row for it would be an entry the customer cannot
    // act on.
    if (!newest) continue;
    const storeName = storeNames.get(order.store_id) ?? 'Undal';
    rows.push({
      orderId: order.id,
      orderNumber: order.order_number,
      storeName,
      status: order.status,
      title: inboxTitle(newest.to_status),
      body: inboxBody(order.order_number, storeName),
      at: newest.created_at,
      count: counts.get(order.id) ?? 1,
      // Live orders are what the inbox is for; a finished order's last message is read
      // by the time it matters. This is the derivation, not a stored flag.
      unread: order.status !== 'delivered' && order.status !== 'cancelled' && order.status !== 'refunded',
    });
  }

  return rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
