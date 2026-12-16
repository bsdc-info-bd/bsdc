/**
 * Placing an order — the one function that turns a cart into a record.
 *
 * Split out of `checkout.ts` in R35. That file was 703 lines against a 700-line budget,
 * and the honest cut is by concern rather than by line count: `checkout.ts` **prices** a
 * cart (quotes, fares, surge, discounts — all reversible, all recomputed on every read),
 * while this module **commits** one (insert, snapshot, clear; nothing here is reversible).
 *
 * The steps, in order, and every one of them exists for a reason:
 *
 *   1. **Idempotency first.** A token already used by this customer returns that order.
 *      This is what makes a double-tap on "Place order" one order rather than two.
 *   2. **Price it again.** The quote the customer saw is not trusted; the same function
 *      re-prices from the cart right now. It does not yet compare the saved quote or
 *      obtain confirmation of changes; this is a release blocker.
 *   3. **Insert the order, then its lines, then their choices, then the history row.**
 *      Four writes, in that order, because each depends on the id before it. R35 added the
 *      third: a receipt that says "Kacchi Biryani ৳210" without saying "Full + borhani" is
 *      a receipt a customer cannot check and a kitchen cannot cook from.
 *   4. **Clear the cart.** What makes the next tap a new basket rather than last night's
 *      dinner again.
 *
 * There is no step 5. Dispatch, notification and the rider offer are Response 8+; this
 * module's contract is that a placed order is durable, priced, and exactly one.
 */
import { conflict, type SupabaseClient } from '@undal/shared-edge';
import { clearCart, getOrCreateCart } from './cart.js';
import {
  ORDER_COLUMNS,
  priceCheckout,
  type OrderRow,
  type PlaceInput,
  type QuoteDeps,
} from './checkout.js';
import { mintDeliveryPin, mintQrToken, sha256 } from './tokens.js';

/** How long a rider has to scan the pickup QR before it is stale. */
export const QR_TTL_MS = 6 * 60 * 60 * 1000;

export interface PlaceResult {
  readonly order: OrderRow;
  /** The raw QR token, returned exactly once — it is not stored. */
  readonly qrToken: string;
  /**
   * The four digits the customer will read to the rider — R42.
   *
   * Returned exactly once, like the QR, and for the same reason: only a hash and an
   * encrypted-at-rest copy exist afterwards, and the customer's own screen re-reads it
   * through `undal.customer_delivery_pin`, which refuses until the food is on its way.
   * Empty on a reuse, because the customer already has it.
   */
  readonly deliveryPin: string;
  readonly reused: boolean;
}

export async function placeOrder(
  db: SupabaseClient,
  uid: string,
  input: PlaceInput,
  deps: QuoteDeps = {},
): Promise<PlaceResult> {
  if (input.clientToken) {
    const existing = await findByToken(db, uid, input.clientToken);
    if (existing) {
      // A retry. The token is not re-issued: the vendor's screen already has it, and
      // handing out a second QR for the same order would let two riders collect one bag.
      return { order: existing, qrToken: '', deliveryPin: '', reused: true };
    }
  }

  const priced = await priceCheckout(db, uid, input, deps);

  // Every payment method in this market is collected on delivery or by transfer *after*
  // the fact, so nothing here is charged now. The column records what the customer chose,
  // and `cod` is the default because it is how most orders are actually paid.
  const economics = priced.economics;

  const qrToken = mintQrToken();
  const qrHash = await sha256(qrToken);

  // R42. Minted for every order rather than only the expensive ones: the threshold that
  // *requires* it is a decision made at the door, and an order that needs a PIN but has
  // none cannot finish. A cheap order simply never asks.
  const deliveryPin = mintDeliveryPin();
  const pinHash = await sha256(deliveryPin);

  let order: OrderRow;
  try {
    const inserted = await db.insert<OrderRow[]>('undal_orders', {
      customer_uid: uid,
      store_id: priced.storeId,
      status: 'placed',
      subtotal_poisha: economics.subtotalPoisha,
      small_fee_poisha: economics.smallOrderFeePoisha,
      delivery_fee_poisha: economics.deliveryFeePoisha,
      total_poisha: economics.totalPoisha,
      commission_poisha: economics.commissionPoisha,
      tax_poisha: economics.taxPoisha,
      rider_bonus_poisha: economics.riderBonusPoisha,
      payment_method: input.paymentMethod,
      delivery_address: priced.address.address,
      delivery_lat: priced.address.lat,
      delivery_lng: priced.address.lng,
      qr_token_hash: qrHash,
      qr_expires_at: new Date(Date.now() + QR_TTL_MS).toISOString(),
      delivery_pin_hash: pinHash,
      discount_poisha: economics.discountPoisha,
      note: input.note,
      // R44e: the promotion the *pricing* applied, not what the request asked for. A typed
      // code is resolved inside `priceCheckout`, so the code becomes an id there and this row
      // stores that id. Storing the request's `promoId` would store nothing for a code, and
      // `settle_promo` reads this column to know which reservation to spend.
      ...(priced.promoId ? { promo_id: priced.promoId } : {}),
      ...(input.clientToken ? { client_token: input.clientToken } : {}),
    });
    const row = inserted[0];
    if (!row) throw conflict('the order could not be placed');
    order = row;
  } catch (error) {
    // The unique index on (customer_uid, client_token) is the real guard against a double
    // submit: two requests can both pass the check above and one of them loses here. That
    // is the intended outcome, and it is not an error the customer should see.
    //
    // `SupabaseError` puts the response body in `.detail` and a summary in `.message`, so
    // testing `.message` alone never sees the constraint name — which is how a lost race
    // would surface as a 500 instead of the customer's own order.
    if (input.clientToken && isDuplicateKey(error)) {
      const existing = await findByToken(db, uid, input.clientToken);
      if (existing) return { order: existing, qrToken: '', deliveryPin: '', reused: true };
    }
    throw error;
  }

  // The lines, snapshotted *with* their choices (R35). Names and deltas are copied, not
  // referenced: a rename or a price change tomorrow must not rewrite today's receipt, and
  // the kitchen needs to know it is plating a borhani, not just a ৳210 biryani.
  const placedItems = await db.insert<Array<{ id: string }>>(
    'undal_order_items',
    priced.lines.map((line) => ({
      order_id: order.id,
      item_id: line.itemId,
      name: line.name,
      qty: line.qty,
      unit_price_poisha: line.unitPricePoisha,
      line_total_poisha: line.unitPricePoisha * line.qty,
      note: line.note,
      // The headline label, denormalised so a receipt line reads "Kacchi Biryani · Full"
      // without joining two tables. Derived from the first selection, which 0178 ordered by
      // group position — the same option the cart row showed a moment before.
      variant_name: line.selections[0]?.variantName ?? null,
    })),
  );

  // One insert for every option of every line, rather than one per line: an order of ten
  // dishes with two choices each would otherwise be twenty round trips *after* the order
  // exists and a rider is being dispatched.
  const options = priced.lines.flatMap((line, index) => {
    const itemId = placedItems[index]?.id;
    if (!itemId) return [];
    return line.selections.map((choice) => ({
      order_item_id: itemId,
      group_name: choice.groupName,
      variant_name: choice.variantName,
      price_delta_poisha: choice.priceDeltaPoisha,
      group_id: choice.groupId,
      variant_id: choice.variantId,
    }));
  });
  if (options.length > 0) {
    await db.insert('undal_order_item_options', options);
  }

  await db.insert('undal_order_status_history', {
    order_id: order.id,
    from_status: null,
    to_status: 'placed',
    actor_uid: uid,
    reason: '',
  });

  /*
   * The voucher becomes a spend — R44e.
   *
   * After the order exists, so a failure above never consumes a customer's only use of a
   * one-per-customer voucher. Best-effort on purpose: an order that is placed is placed,
   * and a reservation that failed to settle is a row the sweep releases in an hour. Failing
   * the placement here would leave the customer with a charge and no order, which is worse
   * than a voucher that comes back.
   */
  if (priced.promoId) {
    try {
      await db.rpc<number>('settle_promo', { p_customer: uid, p_order: order.id });
    } catch {
      // Swallowed: the reservation is still `reserved` and `sweep_promo_reservations` will
      // release it. The discount on the order stands either way — it is already priced.
    }
  }

  // Clearing the cart is what makes "place" idempotent in the human sense: the next tap
  // starts a new basket instead of re-ordering last night's dinner.
  await clearCartAfterOrder(db, uid);

  return { order, qrToken, deliveryPin, reused: false };
}

async function clearCartAfterOrder(db: SupabaseClient, uid: string): Promise<void> {
  const cart = await getOrCreateCart(db, uid);
  // `clearCart` deletes the lines and *then* the store, which is the order the trigger
  // requires — reimplementing it here is how the two would drift.
  await clearCart(db, uid);
  if (!cart.id) return;
}

export async function findByToken(
  db: SupabaseClient,
  uid: string,
  token: string,
): Promise<OrderRow | null> {
  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: ORDER_COLUMNS,
    filter: { customer_uid: `eq.${uid}`, client_token: `eq.${token}` },
    limit: 1,
  });
  return data[0] ?? null;
}

/** Did this failure come from a unique index? */
export function isDuplicateKey(error: unknown): boolean {
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  return /23505|duplicate key/i.test(haystack);
}

