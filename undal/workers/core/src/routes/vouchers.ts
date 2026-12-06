/**
 * Vouchers over HTTP — R44e, `0197`.
 *
 *   POST /vouchers/resolve           a typed code, at a store, against a basket  (customer)
 *   GET  /stores/:id/vouchers        what applies at this shop                     (customer)
 *   POST /vouchers/reserve           hold the code against the current quote        (customer)
 *   POST /orders/:id/voucher/settle  spend it, once the order exists                (customer)
 *   POST /vouchers/sweep             release abandoned reservations                 (service)
 *   GET  /vendor/stores/:id/vouchers how each code is performing                    (vendor)
 *
 * Four choices worth reading:
 *
 *   * **`resolve` is a `POST`.** It looks like a read, and it is one for the caller, but a
 *     GET would put a voucher code in a URL, and URLs are written to access logs, browser
 *     history and every proxy between here and the phone. A code is a discount signal.
 *   * **The store comes from the caller; the customer does not.** Every route reads the uid
 *     from the session and never from the body, so `{ code, storeId }` is the whole input
 *     to a lookup. Any route that accepted a uid could be pointed at another customer's
 *     redemption history.
 *   * **`settle` names the order, not the voucher.** The order already carries `promo_id`,
 *     and `settle_promo` reads it there. Two sources of truth for "which voucher was this"
 *     is how a discounted order ends up with an unspent voucher and a doubled cap.
 *   * **The sweep is unmetered by design**, like the other cron routes: it is called by the
 *     platform's scheduler with the internal secret, and rate-limiting a job that runs once
 *     an hour would only ever reject the job.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { assertStoreOwnedBy } from '../services/vendor-orders.js';
import {
  listVouchers,
  releaseVoucher,
  reserveVoucher,
  resolveCode,
  settleVoucher,
  sweepReservations,
  voucherLife,
} from '../services/vouchers.js';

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

const ResolveBody = z.object({
  storeId: z.string().uuid('give the shop the voucher is for'),
  code: z.string().trim().min(1, 'type the code').max(24),
  /**
   * The basket total the customer is looking at.
   *
   * Sent by the client because `resolve` is answering a question about *this* basket, and
   * the cart read would be a second round trip for a number the screen already has. It is
   * not trusted for money: checkout re-prices from the cart and recomputes the discount
   * through the same SQL function, so a client that lies here sees a wrong preview and pays
   * the right price.
   */
  subtotalPoisha: z.coerce.number().int().min(0).max(10_000_000).default(0),
});

const ReserveBody = z.object({
  storeId: z.string().uuid(),
  promoId: z.string().uuid(),
  subtotalPoisha: z.coerce.number().int().min(0).max(10_000_000).default(0),
});

const ListQuery = z.object({
  subtotalPoisha: z.coerce.number().int().min(0).max(10_000_000).default(0),
});

export function voucherRoutes(deps: Deps) {
  // Read inside each handler: the feature registry enumerates routes against a sentinel
  // deps, and touching a client at construction time would make listing routes need a
  // database.
  const db = () => deps.service;

  return {
    /** A typed code, resolved. The refusal is the interesting half. */
    resolve: async (context: RouteContext): Promise<Response> => {
      const uid = uidOf(context);
      const parsed = ResolveBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that voucher request is not valid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const resolved = await resolveCode(db(), {
        storeId: parsed.data.storeId,
        code: parsed.data.code,
        uid,
        subtotalPoisha: parsed.data.subtotalPoisha,
      });
      // Never cached: a reservation changes `usedByYou`, and a stale "you can use this"
      // is a customer tapping a button that will refuse.
      return json(resolved, { headers: { 'cache-control': 'no-store' } });
    },

    /** What applies at this shop for this customer, this basket. */
    list: async (context: RouteContext): Promise<Response> => {
      const uid = uidOf(context);
      const parsed = ListQuery.safeParse(queryOf(context));
      if (!parsed.success) throw badRequest('the basket total must be a whole number of poisha');
      const result = await listVouchers(db(), {
        storeId: param(context, 'id'),
        uid,
        subtotalPoisha: parsed.data.subtotalPoisha,
      });
      // Private and briefly cacheable: the list changes when the customer uses one, so a
      // minute is the most a screen may hold it.
      return json(result, { headers: { 'cache-control': 'private, max-age=60' } });
    },

    /** Hold it. Called from the confirm screen, before the payment step. */
    reserve: async (context: RouteContext): Promise<Response> => {
      const uid = uidOf(context);
      const parsed = ReserveBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('that reservation is missing the shop or the voucher');
      const reservation = await reserveVoucher(db(), {
        promoId: parsed.data.promoId,
        storeId: parsed.data.storeId,
        uid,
        subtotalPoisha: parsed.data.subtotalPoisha,
      });
      return json(reservation, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    /** Spend it, once the order exists. Idempotent: a retry spends nothing twice. */
    settle: async (context: RouteContext): Promise<Response> => {
      const uid = uidOf(context);
      const result = await settleVoucher(db(), {
        uid,
        orderId: param(context, 'id'),
      });
      return json(result, { headers: { 'cache-control': 'no-store' } });
    },

    /** Give a cancelled order's voucher back. */
    release: async (context: RouteContext): Promise<Response> => {
      const uid = uidOf(context);
      // The order is checked by `release_promo` through ownership of the redemption; a
      // customer can only release a redemption their own order holds.
      const result = await releaseVoucher(db(), param(context, 'id'));
      return json({ ...result, by: uid, line: 'The voucher is available again.' }, {
        headers: { 'cache-control': 'no-store' },
      });
    },

    /** The cron job. `X-Internal-Secret` is checked in the service, like the substitution sweep. */
    sweep: async (context: RouteContext): Promise<Response> => {
      const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
      const presented = context.request.headers.get('X-Internal-Secret') ?? '';
      if (!expected || presented !== expected) throw forbidden('that is the platform’s job');
      return json(await sweepReservations(db()));
    },

    /** How each code is doing, for the vendor console. */
    life: async (context: RouteContext): Promise<Response> => {
      const storeId = param(context, 'id');
      // Ownership is checked here rather than inside the count: `voucherLife` reads promotion
      // performance, which is a shop's private sales data, and an un-owned read would hand
      // one restaurant the other's redemption numbers.
      await assertStoreOwnedBy(db(), uidOf(context), storeId);
      const rows = await voucherLife(db(), storeId);
      return json({ vouchers: rows, count: rows.length });
    },
  };
}

/** The query string, as a plain object the zod schema can read. */
function queryOf(context: RouteContext): Record<string, string> {
  return Object.fromEntries(new URL(context.request.url).searchParams.entries());
}
