/**
 * Who hears about an order, and when to say nothing.
 *
 * The bridge in `hybrid-core` has one hard question — on a status change, which
 * people get a push — and it is a product question, not a routing one. So the
 * answer lives here, as a pure function, where it is tested against every status
 * the state machine has rather than discovered in production by a rider who was
 * never told the address had changed.
 *
 * Three rules shape the whole table, and each of them exists because the opposite
 * is how delivery apps annoy people into turning notifications off:
 *
 *  1. **The customer is told about their own order, and nobody else is told about
 *      it more than they need.** A vendor does not need "rider is 500 m away"; the
 *     rider does not need "invoice ready".
 *  2. **A push is for something you must *do* or must *know now*.** `preparing` is
 *     a vendor acting on their own board; pushing it to the customer is noise. A
 *     status change with no audience returns an empty list, which is a legitimate
 *     answer and the common one.
 *  3. **`cancelled` goes to everyone who was holding a piece of it** — the customer
 *     because their dinner is gone, the vendor if the bag was theirs, the rider if
 *     it was in their hand. Nobody is left to discover it by refreshing.
 */
import type { NotificationType, OrderStatus } from '@undal/shared-types';

export type AudienceRole = 'customer' | 'vendor' | 'rider' | 'admin';

/** A push, before it has an address. */
export interface FanOut {
  readonly role: AudienceRole;
  readonly type: NotificationType;
}

/**
 * The status → audience table.
 *
 * Written as a total map over `OrderStatus` so adding a status to the state machine
 * without deciding who hears about it is a **type error**, not a silent no-op. That
 * is the only way this table stays true: the alternative is a `switch` with a
 * `default` that hides the omission.
 */
export const FAN_OUT: Readonly<Record<OrderStatus, readonly FanOut[]>> = {
  // The vendor has two minutes to accept, so they get the loudest push in the
  // platform. The customer gets a quiet acknowledgement that the order exists.
  placed: [
    { role: 'customer', type: 'order_placed' },
    { role: 'vendor', type: 'order_placed' },
  ],

  confirmed: [{ role: 'customer', type: 'order_confirmed' }],

  // `preparing` is the vendor's own board moving. The customer's ETA already
  // reflects it (the prep latch), and a push that says "your food is being cooked"
  // is a push about the restaurant's workflow.
  preparing: [],

  // `ready` is the vendor saying the bag is on the counter. The customer's screen
  // should not update yet — there may be no rider for another two minutes.
  ready: [],

  // The one the customer is waiting for: a person is now carrying their dinner.
  rider_assigned: [{ role: 'customer', type: 'rider_assigned' }],

  // Collected from the vendor. The vendor's board already moved; the customer now
  // knows they can stop watching the "preparing" state.
  picked_up: [{ role: 'customer', type: 'picked_up' }],

  on_the_way: [{ role: 'customer', type: 'on_the_way' }],

  delivered: [
    { role: 'customer', type: 'delivered' },
    // The vendor needs the delivery to close their board's day and to start their
    // invoice; silently is how a vendor wakes up to an order they think is open.
    { role: 'vendor', type: 'delivered' },
  ],

  // Everyone holding a piece of it.
  cancelled: [
    { role: 'customer', type: 'cancelled' },
    { role: 'vendor', type: 'cancelled' },
    { role: 'rider', type: 'cancelled' },
  ],

  // A refund is money moving back. Only the customer cares, and only the customer
  // has a screen for it.
  refunded: [{ role: 'customer', type: 'cancelled' }],
};

/** Which pushes a transition should produce. */
export function fanOutFor(status: OrderStatus): readonly FanOut[] {
  return FAN_OUT[status] ?? [];
}

/**
 * The payload one person receives.
 *
 * Deliberately thin. It carries what a client needs to *act* — which order, which
 * status — and nothing else; every screen fetches the order it is about to render,
 * so a payload that duplicated the order would be a second, drifting copy of it.
 *
 * `orderNumber` is the exception and it is not redundant: it is what the vendor's
 * lock-screen notification says, and a phone cannot fetch a number before the user
 * unlocks it.
 */
export function fanOutData(input: {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  toStatus: OrderStatus;
  storeId: string;
}): Record<string, string> {
  return {
    type: 'order_status',
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    orderStatus: input.status,
    fromStatus: input.status,
    toStatus: input.toStatus,
    storeId: input.storeId,
  };
}

/**
 * Statuses after which the bridge stops polling.
 *
 * The 2 s poll (04 §5.2) is the expensive half of this Worker: it is one D1 read
 * per active order per tick, and "active" has to end somewhere or the platform pays
 * for delivered orders forever. `cancelled` and `refunded` end it too — a cancelled
 * order has no rider to watch.
 */
export const TERMINAL_STATUSES: readonly OrderStatus[] = ['delivered', 'cancelled', 'refunded'];

export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/**
 * Statuses in which a rider is physically holding the bag.
 *
 * Duplicated from `workers/tracking/src/services/access.ts` on purpose? No — that
 * file imports *this* constant. One list, because "live" deciding whether a
 * customer may see a rider's position and "live" deciding whether an order is
 * polled must not be two lists that can disagree.
 */
export const LIVE_STATUSES: readonly OrderStatus[] = [
  'rider_assigned',
  'picked_up',
  'on_the_way',
];
