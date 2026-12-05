/**
 * Substitution offers over HTTP — R44, `0192`.
 *
 * Six routes. The interesting one is the pair that must not merge: offering and
 * accepting are different people's acts, with different refusals, and a single
 * `POST /substitutions` that took a boolean would put "may I change this order" and
 * "may I agree to this change" one typo apart.
 *
 *   * `POST /vendor/orders/:id/substitutions` — the kitchen asks. Requires ownership.
 *   * `POST /substitutions/:id/accept` and `/decline` — the customer answers. The
 *     route passes the session's uid and `respond_substitution` decides whether that
 *     uid is the customer (or support acting on a phone call).
 *   * `GET /orders/:id/substitutions` — both sides read the same list, with
 *     `canRespond` computed by the database.
 *   * `POST /substitutions/expire` — the sweep, service-token only.
 *   * `GET /vendor/stores/:id/substitution-pressure` — the menu report.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  describeOffer,
  offer,
  offersFor,
  pressure,
  respond,
  expire,
} from '../services/substitutions.js';
import { assertStoreOwnedBy } from '../services/vendor-orders.js';

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return uid;
}

const OfferBody = z.object({
  lineId: z.string().uuid('give the line to replace'),
  itemId: z.string().uuid('give the replacement dish'),
  // Five characters is the SQL floor; stating it here means the sheet can validate
  // without a round trip and the sentence is the same.
  reason: z.string().trim().min(5, 'say what ran out, in at least five characters').max(300),
  minutes: z.coerce.number().int().min(2).max(30).optional(),
});

const AnswerBody = z.object({
  note: z.string().max(300).optional(),
});

const PressureQuery = z.object({
  days: z.coerce.number().int().min(1).max(180).default(30),
});

export function substitutionRoutes(deps: Deps) {
  return {
    /** `GET /orders/:id/substitutions` — the offers, for anyone on the order. */
    list: async (context: RouteContext) => {
      const uid = uidOf(context);
      const orderId = param(context, 'id');
      const offers = await offersFor(deps.service, orderId, uid);
      // `line` is the sentence the customer reads; sent with the data so the app and
      // the notification cannot word the same offer differently.
      return json(
        {
          offers: offers.map((offerRow) => ({
            ...offerRow,
            line: describeOffer(offerRow),
          })),
          count: offers.length,
          live: offers.find((row) => row.status === 'offered' && row.canRespond)?.id ?? null,
        },
        { private: true },
      );
    },

    /** `POST /vendor/orders/:id/substitutions` — the kitchen offers a replacement. */
    offer: async (context: RouteContext) => {
      const uid = uidOf(context);
      const orderId = param(context, 'id');

      const parsed = OfferBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'that offer cannot be sent',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      // The order's store, read before the write: a kitchen offering a swap on another
      // shop's order would have the RPC refuse it, but the 403 should arrive before the
      // transaction starts and naming the shop the caller does not own.
      const storeId = await storeOf(deps, orderId);
      await assertStoreOwnedBy(deps.service, uid, storeId);

      const result = await offer(deps.service, {
        orderId,
        lineId: parsed.data.lineId,
        itemId: parsed.data.itemId,
        uid,
        reason: parsed.data.reason,
        ...(parsed.data.minutes ? { minutes: parsed.data.minutes } : {}),
      });
      return json({ ...result, minutes: parsed.data.minutes ?? 5 }, { private: true, status: 201 });
    },

    /** `POST /substitutions/:id/accept` — the customer agrees. */
    accept: async (context: RouteContext) => {
      const uid = uidOf(context);
      const offerId = param(context, 'id');
      const parsed = AnswerBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('a note is at most 300 characters');

      const result = await respond(deps.service, {
        offerId,
        uid,
        accept: true,
        ...(parsed.data.note ? { note: parsed.data.note } : {}),
      });
      return json(result, { private: true });
    },

    /** `POST /substitutions/:id/decline` — the customer refuses; the line is untouched. */
    decline: async (context: RouteContext) => {
      const uid = uidOf(context);
      const offerId = param(context, 'id');
      const parsed = AnswerBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('a note is at most 300 characters');

      const result = await respond(deps.service, {
        offerId,
        uid,
        accept: false,
        ...(parsed.data.note ? { note: parsed.data.note } : {}),
      });
      return json(result, { private: true });
    },

    /**
     * `POST /substitutions/expire` — close what nobody answered.
     *
     * A service-token route, like the batch sweep: it changes order lines and writes
     * thread messages, and no client should be able to trigger it on a whim. It is
     * idempotent, so a cron that fires twice a minute costs nothing.
     */
    expire: async (context: RouteContext) => {
      const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
      const presented = context.request.headers.get('X-Internal-Secret') ?? '';
      if (!expected || presented !== expected) {
        throw forbidden('that is the platform’s job');
      }
      const closed = await expire(deps.service);
      return json({ closed }, { private: true });
    },

    /** `GET /vendor/stores/:id/substitution-pressure?days=` — which dishes force swaps. */
    pressure: async (context: RouteContext) => {
      const uid = uidOf(context);
      const storeId = param(context, 'id');
      await assertStoreOwnedBy(deps.service, uid, storeId);

      const parsed = PressureQuery.safeParse(
        Object.fromEntries(new URL(context.request.url).searchParams),
      );
      if (!parsed.success) throw badRequest('days is a number from 1 to 180');

      const rows = await pressure(deps.service, storeId, parsed.data.days);
      return json(
        {
          days: parsed.data.days,
          items: rows,
          count: rows.length,
          // The headline a menu editor needs: the dish that most often cannot be cooked.
          worst: rows[0]?.itemName ?? null,
        },
        { private: true },
      );
    },
  };
}

/** The store an order belongs to, or a 404 naming the order. */
async function storeOf(deps: Deps, orderId: string): Promise<string> {
  const { data } = await deps.service.select<Array<{ store_id: string }>>('undal_orders', {
    columns: 'store_id',
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const storeId = data?.[0]?.store_id;
  if (!storeId) throw badRequest('no such order');
  return storeId;
}
