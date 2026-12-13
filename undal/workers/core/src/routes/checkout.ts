/**
 * Cart, quote and order routes.
 *
 * Thin, like every route file here: validate, delegate, respond. The interesting
 * decisions are in `services/cart.ts` and `services/checkout.ts`; this file's job
 * is to make sure no request reaches them without a schema-valid body and a
 * verified caller.
 *
 * Two responses are worth explaining:
 *
 *   * `POST /orders` returns **201** on a new order and **200** on a retry with
 *     the same `clientToken`. The distinction is real — a retry created nothing —
 *     and it lets a client tell "we placed it" from "we already had it".
 *   * `POST /checkout/quote` returns the stored quote's id, but placement does not
 *     currently accept or compare it. A changed price can reach an order without
 *     renewed confirmation; release must wait for that contract and its proof.
 */
import {
  badRequest,
  forbidden,
  json,
  param,
  type RouteContext,
} from '@undal/shared-edge';
import {
  CartItemInputSchema,
  CheckoutInputSchema,
  type Role,
} from '@undal/shared-types';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { clearCart, getCart } from '../services/cart.js';
import { setCartItem, setLineNote } from '../services/cart-write.js';
import {
  createQuote,
  getOrder,
  listOrders,
  verifyQr,
} from '../services/checkout.js';
import { placeOrder } from '../services/order-place.js';
import { getInbox } from '../services/inbox.js';
import { getOrderDetail } from '../services/order-detail.js';
import {
  listReviewableOrders,
  reviewForOrder,
  submitReview,
} from '../services/reviews.js';

/**
 * The customer's own PIN, or `''` when the platform will not show it yet.
 *
 * A refusal is not an error here: "not yet" is the normal answer for most of an order's
 * life, and a tracking screen that failed to load because the PIN was not ready would be
 * a screen that breaks at the moment it matters. Every other failure is also swallowed
 * for the same reason — the PIN is an addition to a receipt, not the receipt.
 */
async function readDeliveryPin(
  deps: Deps,
  uid: string,
  orderId: string,
): Promise<string> {
  try {
    const pin = await deps.service.rpc<string>('customer_delivery_pin', {
      p_order_id: orderId,
      p_uid: uid,
    });
    return typeof pin === 'string' ? pin : '';
  } catch {
    return '';
  }
}

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return uid;
}

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

const SetItemBody = CartItemInputSchema;

/** 280 is the column's limit (0178); refusing here says why in one sentence. */
const NoteBody = z.object({ note: z.string().trim().max(280).nullable() });

const QuoteBody = z.object({
  addressId: z.string().uuid(),
  promoId: z.string().uuid().nullable().default(null),
  /** R44e: a voucher typed off a poster, resolved at the cart's store. */
  promoCode: z.string().trim().min(3).max(24).nullable().default(null),
});

const PlaceBody = CheckoutInputSchema.extend({
  /** Generated per checkout screen; makes a double submit one order. */
  clientToken: z.string().trim().min(8).max(64).optional(),
});

const VerifyBody = z.object({
  token: z.string().trim().min(8).max(64),
});

/**
 * A review.
 *
 * `stars` is 1..5 with no default: a default would let a client that forgot the field
 * file a one-star review. `text` is optional and may be empty — a rating with no words
 * is a legitimate review, and demanding prose is how a review screen gets abandoned.
 */
const ReviewBody = z.object({
  orderId: z.string().uuid(),
  stars: z.number().int().min(1).max(5),
  text: z.string().trim().max(1000).default(''),
});

export function checkoutRoutes(deps: Deps) {
  return {
    /* --------------------------------- cart -------------------------------- */

    /**
     * The cart, recomputed.
     *
     * Never 404: an empty cart is `{ lines: [], canCheckout: false }`, which is
     * a state the screen renders. A 404 here would make the client special-case
     * "no cart yet" as an error, and that is how an empty cart becomes an error
     * banner on a first visit.
     */
    getCart: async (context: RouteContext) => json(await getCart(deps.service, uidOf(context))),

    /**
     * The note on one line, or `null` to clear it.
     *
     * Separate from `setItem` because the two intents are different: changing a quantity
     * means "one more of what I already ordered", while writing a note means "and hold the
     * onions". A single endpoint that did both would need `qty` on a note request, and the
     * screen does not have one to send.
     */
    setNote: async (context: RouteContext) => {
      const parsed = NoteBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('that note is too long');
      return json(
        await setLineNote(deps.service, uidOf(context), param(context, 'lineId'), parsed.data.note),
      );
    },

    setItem: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = SetItemBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that cart change is not valid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(await setCartItem(deps.service, uid, parsed.data));
    },

    removeItem: async (context: RouteContext) => {
      const uid = uidOf(context);
      return json(
        await setCartItem(deps.service, uid, { itemId: param(context, 'itemId'), qty: 0 }),
      );
    },

    clear: async (context: RouteContext) => json(await clearCart(deps.service, uidOf(context))),

    /* -------------------------------- quote -------------------------------- */

    quote: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = QuoteBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'a quote needs a delivery address',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const quote = await createQuote(deps.service, uid, parsed.data);
      // Not cached: a quote contains an address and a price that expires.
      return json(quote);
    },

    /* -------------------------------- orders ------------------------------- */

    place: async (context: RouteContext) => {
      const uid = uidOf(context);
      const parsed = PlaceBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the order is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const result = await placeOrder(deps.service, uid, parsed.data);
      // `qrToken` is returned exactly once, on creation. A retry gets an empty
      // string: re-issuing it would mean two screens could collect one bag.
      return json(
        {
          order: result.order,
          qrToken: result.qrToken,
          // R42: the four digits, once. A retry gets an empty string for the same reason
          // the QR is empty — the customer already has it on the screen it came from.
          deliveryPin: result.deliveryPin,
          reused: result.reused,
        },
        { status: result.reused ? 200 : 201 },
      );
    },

    list: async (context: RouteContext) => {
      const uid = uidOf(context);
      const limit = Number(context.url.searchParams.get('limit') ?? 20);
      return json({
        data: await listOrders(deps.service, uid, {
          limit: Number.isFinite(limit) ? limit : 20,
        }),
      });
    },

    /**
     * One order, as the customer's screen needs it.
     *
     * This used to answer the raw `OrderRow`. That row has no items, no timeline, no
     * order number and no rider, so a tracking screen built on it had nothing to
     * render — the whole `OrderDetailSchema` was unreachable. It answers the detail
     * now, and `getOrder` is still used internally where a row is what is wanted.
     */
    get: async (context: RouteContext) => {
      const uid = uidOf(context);
      const orderId = param(context, 'id');
      const detail = await getOrderDetail(deps.service, uid, orderId);
      // R42: the four digits the rider will ask for. Read through the database function
      // rather than selected from the table, because that function is what refuses to
      // answer before the food is on its way — a PIN shown at `placed` is a PIN read out
      // to whoever rings the bell.
      const deliveryPin = await readDeliveryPin(deps, uid, orderId);
      return json({ ...detail, deliveryPin });
    },

    /* -------------------------------- reviews ------------------------------ */

    /**
     * The orders this customer may review, with any review already filed.
     *
     * A separate read from `GET /orders` because a review screen is opened rarely and
     * asks a different question: not "what did I order" but "what can I still say
     * something about". Answering it in the history call would put a `reviewable`
     * flag on every card for the benefit of one screen.
     */
    reviewable: async (context: RouteContext) => {
      const limit = Number(context.url.searchParams.get('limit') ?? 20);
      return json({
        data: await listReviewableOrders(deps.service, uidOf(context), {
          limit: Number.isFinite(limit) ? limit : 20,
        }),
      });
    },

    /** File a review. The database's guard is the authority; this maps it to a sentence. */
    review: async (context: RouteContext) => {
      const parsed = ReviewBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the review is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const review = await submitReview(deps.service, uidOf(context), parsed.data);
      return json(review, { status: 201 });
    },

    /**
     * The customer's inbox — their orders' status history, newest first.
     *
     * Not built on `undal_notifications`, which is an FCM delivery log with no human
     * copy in it; the history is the same events with words.
     */
    inbox: async (context: RouteContext) => {
      const limit = Number(context.url.searchParams.get('limit') ?? 30);
      return json({
        data: await getInbox(deps.service, uidOf(context), {
          limit: Number.isFinite(limit) ? limit : 30,
        }),
      });
    },

    /** The review for one order, or `{ review: null }` — never a 404 the form must catch. */
    reviewFor: async (context: RouteContext) => {
      const uid = uidOf(context);
      return json({ review: await reviewForOrder(deps.service, uid, param(context, 'id')) });
    },

    /**
     * Verify a pickup handshake.
     *
     * The rider scans the vendor's screen; this endpoint is called by the rider's
     * app. It answers a *result*, not an error: a wrong code and an expired code
     * are both things the rider's screen must show as a sentence and retry, not
     * as a red toast that clears the form.
     */
    verify: async (context: RouteContext) => {
      const actor = context.auth;
      if (!actor?.uid) throw forbidden('sign in first');
      const role: Role | null = actor.role;
      if (role !== 'rider' && role !== 'vendor' && role !== 'admin') {
        throw forbidden('only a rider or the vendor can verify a pickup');
      }

      const parsed = VerifyBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('send the scanned code');

      const outcome = await verifyQr(deps.service, param(context, 'id'), parsed.data.token);
      return json(outcome, { status: outcome.ok ? 200 : 409 });
    },
  };
}
