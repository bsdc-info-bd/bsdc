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
 *   * `POST /checkout/quote` returns the stored quote's id, so the confirm screen
 *     can send it back and the placement can compare. The comparison is what
 *     turns a silent price change into a message.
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
import { clearCart, getCart, setCartItem } from '../services/cart.js';
import {
  createQuote,
  getOrder,
  listOrders,
  placeOrder,
  verifyQr,
} from '../services/checkout.js';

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

const QuoteBody = z.object({
  addressId: z.string().uuid(),
  promoId: z.string().uuid().nullable().default(null),
});

const PlaceBody = CheckoutInputSchema.extend({
  /** Generated per checkout screen; makes a double submit one order. */
  clientToken: z.string().trim().min(8).max(64).optional(),
});

const VerifyBody = z.object({
  token: z.string().trim().min(8).max(64),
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

    get: async (context: RouteContext) =>
      json(await getOrder(deps.service, uidOf(context), param(context, 'id'))),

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
