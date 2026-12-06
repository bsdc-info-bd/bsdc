/**
 * The kitchen console's routes — R43.
 *
 * Nine endpoints, each one a screen a shop opens during service:
 *
 *   GET   /vendor/console/state            are we taking orders, and how busy
 *   PUT   /vendor/console/state            open / rush / pause / close
 *   GET   /vendor/console/menu             every dish, with what can actually be sold
 *   POST  /vendor/console/menu/:itemId/86  sold out, with an optional return time
 *   POST  /vendor/console/menu/:itemId/back the delivery arrived
 *   GET   /vendor/console/reviews          the queue, unanswered first
 *   POST  /vendor/console/reviews/:id/reply one answer, once
 *   GET   /vendor/console/ledger           day-by-day money, from the ledger
 *   GET   /vendor/console/items            what sold
 *   GET   /vendor/console/promos           the vouchers, with their codes
 *   PUT   /vendor/console/promos/:id/code  name one
 *
 * Every route resolves the store through `assertStoreOwnedBy` against the *caller's* token, so
 * RLS decides as well as this file: a vendor cannot read a rival's ledger even if a check here
 * were wrong.
 *
 * The 86 route is `POST …/:itemId/86` rather than a `PATCH` on the item because it is not an
 * edit to the menu — it is an episode with a start, a reason and an end, and the row it writes
 * outlives the dish's availability flag.
 */
import {
  badRequest,
  forbidden,
  json,
  notFound,
  param,
  type RouteContext,
} from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { assertStoreOwnedBy } from '../services/vendor-orders.js';
import {
  blackoutItem,
  clearBlackout,
  getStoreState,
  itemSales,
  ledger,
  listPromos,
  listReviews,
  menuStatus,
  replyToReview,
  setPromoCode,
  setStoreState,
} from '../services/vendor-console.js';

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

/**
 * `?storeId=` on every route.
 *
 * A vendor may own several branches and the console is always about one of them; defaulting to
 * "the first store" would silently 86 a dish at the wrong kitchen.
 */
async function storeIdOf(context: RouteContext, deps: Deps): Promise<string> {
  const url = new URL(context.request.url);
  const storeId = url.searchParams.get('storeId') ?? '';
  if (!storeId) throw badRequest('choose a store first (?storeId=)');
  await assertStoreOwnedBy(deps.service, uidOf(context), storeId);
  return storeId;
}

/** A windows count from the query string, clamped where the database clamps it. */
function daysOf(context: RouteContext, fallback = 30): number {
  const url = new URL(context.request.url);
  const raw = url.searchParams.get('days');
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 180) {
    throw badRequest('days must be a whole number between 1 and 180');
  }
  return value;
}

const StateBody = z.object({
  mode: z.enum(['open', 'busy', 'paused', 'closed']),
  rushExtraMinutes: z.number().int().min(0).max(120).optional(),
  /** ISO-8601; required for `paused`, ignored otherwise. */
  resumesAt: z.string().datetime().nullable().optional(),
  note: z.string().max(200).optional(),
});

const BlackoutBody = z.object({
  reason: z.string().max(120).optional(),
  /** ISO-8601; null means "until somebody says otherwise". */
  endsAt: z.string().datetime().nullable().optional(),
});

const ReplyBody = z.object({
  body: z.string().min(4).max(600),
});

const CodeBody = z.object({
  code: z.string().min(3).max(24),
});

export function vendorConsoleRoutes(deps: Deps) {
  return {
    /** `GET /vendor/console/state` — accepting orders, and how busy. */
    state: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      return json(await getStoreState(deps.service, storeId));
    },

    /**
     * `PUT /vendor/console/state`.
     *
     * `PUT` and not `PATCH`: the mode is a whole value, and a body that omitted
     * `rushExtraMinutes` while switching to `busy` should fail, not silently inherit an old
     * number from a shift three hours ago.
     */
    setState: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const parsed = StateBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give a mode: open, busy, paused or closed',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const state = await setStoreState(deps.service, {
        storeId,
        actor: uidOf(context),
        mode: parsed.data.mode,
        ...(parsed.data.rushExtraMinutes === undefined
          ? {}
          : { rushExtraMinutes: parsed.data.rushExtraMinutes }),
        ...(parsed.data.resumesAt === undefined ? {} : { resumesAt: parsed.data.resumesAt }),
        ...(parsed.data.note === undefined ? {} : { note: parsed.data.note }),
      });
      return json(state);
    },

    /** `GET /vendor/console/menu` — every dish, with `sellable` as the checkout sees it. */
    menu: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const items = await menuStatus(deps.service, storeId);
      const soldOut = items.filter((item) => !item.sellable).length;
      return json({ data: items, count: items.length, soldOut });
    },

    /** `POST /vendor/console/menu/:itemId/86`. */
    blackout: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const parsed = BlackoutBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give an optional reason and return time',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const itemId = param(context, 'itemId');
      // The item must be on *this* store's menu: `blackout_menu_item` refuses a mismatch, and
      // checking here too means a vendor gets "not your dish", not a database sentence.
      const items = await menuStatus(deps.service, storeId);
      const item = items.find((entry) => entry.itemId === itemId);
      if (!item) throw notFound('that dish is not on this menu');

      const result = await blackoutItem(deps.service, {
        itemId,
        actor: uidOf(context),
        ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
        ...(parsed.data.endsAt === undefined ? {} : { endsAt: parsed.data.endsAt }),
      });
      return json({ ok: true, blackoutId: result.id, itemId });
    },

    /** `POST /vendor/console/menu/:itemId/back`. */
    unblackout: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const itemId = param(context, 'itemId');
      const items = await menuStatus(deps.service, storeId);
      if (!items.some((entry) => entry.itemId === itemId)) {
        throw notFound('that dish is not on this menu');
      }
      const result = await clearBlackout(deps.service, { itemId, actor: uidOf(context) });
      return json({ ok: true, ...result });
    },

    /** `GET /vendor/console/reviews` — unanswered first, with the two counts the badge shows. */
    reviews: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const url = new URL(context.request.url);
      const limitRaw = Number(url.searchParams.get('limit') ?? 50);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 200) : 50;
      return json(await listReviews(deps.service, storeId, limit));
    },

    /** `POST /vendor/console/reviews/:id/reply`. */
    reply: async (context: RouteContext) => {
      await storeIdOf(context, deps);
      const parsed = ReplyBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'write an answer a customer can read',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const saved = await replyToReview(deps.service, {
        reviewId: param(context, 'id'),
        actor: uidOf(context),
        body: parsed.data.body,
      });
      return json({ ok: true, ...saved });
    },

    /** `GET /vendor/console/ledger?days=` — the money, day by day, with a total. */
    ledger: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      return json(await ledger(deps.service, storeId, daysOf(context)));
    },

    /** `GET /vendor/console/items?days=` — what sold, by dish. */
    items: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const rows = await itemSales(deps.service, storeId, daysOf(context));
      return json({ data: rows, count: rows.length });
    },

    /**
     * `GET /vendor/console/promos` — the vouchers, with codes.
     *
     * `live` is computed here rather than in the app: a promotion is live when it is active,
     * inside its window *and* not past its close, and three screens computing that is how one
     * of them shows a dead voucher.
     */
    promos: async (context: RouteContext) => {
      const storeId = await storeIdOf(context, deps);
      const promos = await listPromos(deps.service, storeId);
      // `Date.now()` rather than a deps clock: this route is a display filter, and the
      // authoritative "is it live" question is answered by the database when a customer
      // redeems. A test that needs a different second passes its own promos fixture.
      const now = Date.now();
      const withLive = promos.map((promo) => ({
        ...promo,
        live: promo.active && Date.parse(promo.startsAt) <= now && Date.parse(promo.endsAt) > now,
      }));
      return json({ data: withLive, count: withLive.length });
    },

    /** `PUT /vendor/console/promos/:id/code` — name a voucher. */
    setCode: async (context: RouteContext) => {
      await storeIdOf(context, deps);
      const parsed = CodeBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'a code is 3 to 24 characters: letters, digits and dashes',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const saved = await setPromoCode(deps.service, {
        promoId: param(context, 'id'),
        code: parsed.data.code,
      });
      return json({ ok: true, ...saved });
    },
  };
}
