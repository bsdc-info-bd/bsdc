/**
 * The customer surface's routes — R40.
 *
 *   GET  /search                    public; a visitor may search before signing in
 *   GET  /home                      public; the signed-in half is personal
 *   GET  /me/favourites             the customer's list
 *   POST /stores/:id/favourite      toggle
 *   GET  /me/wallet                 balance and entries
 *   GET  /me/tier                   the badge and what gets you the next one
 *   GET  /me/referral               the customer's own code
 *   POST /me/referral               redeem somebody's code
 *   POST /orders/:id/tip            thank the rider
 *   POST /orders/:id/reorder        refill the cart from a past order
 *
 * Two of them are public on purpose. Search is what a shared link lands on, and the home
 * screen is the first screen a visitor sees — requiring a session to render either would make
 * the platform invisible to somebody who has not decided to sign up.
 *
 * A `private` cache on every signed-in response: two customers' wallets are not the same
 * document, and a shared edge cache serving one to the other is the only way this file could
 * leak anything.
 */
import { badRequest, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  home,
  listFavourites,
  myReferralCode,
  redeemReferral,
  reorder,
  search,
  tier,
  tip,
  toggleFavourite,
  wallet,
} from '../services/customer.js';

const SearchQuery = z.object({
  q: z.string().trim().max(80).default(''),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const CoordsQuery = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

const TipBody = z.object({
  /** Whole taka in poisha; the bound is `shared-math`'s, so this only has to be a number. */
  amountPoisha: z.number().int().positive().max(100_000),
});

const ReferralBody = z.object({
  code: z.string().trim().min(4).max(40),
});

/**
 * The JSON body, or `{}` for an empty one.
 *
 * The same three lines exist in `routes/checkout.ts`; they are duplicated rather than
 * exported from `shared-edge` because a body reader that swallows a parse error is a body
 * reader that turns a malformed request into a default — and one copy per route file keeps
 * the decision local to the file that has to answer for it.
 */
async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

/** The caller's uid, or the refusal a public route returns nothing personal for. */
function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw badRequest('sign in first');
  return uid;
}

export function customerRoutes(deps: Deps) {
  return {
    /**
     * `GET /search?q=` — kitchens and dishes.
     *
     * Cacheable when nobody signed in is asking, because the answer is the same for everybody
     * standing in the same place. Signed in, the result is still not personal — but the *act*
     * of searching is, and a shared cache keyed on a query string would let one customer's
     * request answer another's. So: 30 s public, no cache for a caller with a session.
     */
    search: async ({ url, auth }: RouteContext) => {
      const parsed = SearchQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) throw badRequest('that search is not valid');

      const result = await search(deps.service, {
        query: parsed.data.q,
        ...(parsed.data.lat === undefined ? {} : { lat: parsed.data.lat }),
        ...(parsed.data.lng === undefined ? {} : { lng: parsed.data.lng }),
        ...(parsed.data.limit === undefined ? {} : { limit: parsed.data.limit }),
      });

      return json(result, auth?.uid ? { private: true } : { cacheSeconds: 30 });
    },

    /**
     * `GET /home` — the one request the first screen makes.
     *
     * Signed out it is the rail and the live offers; signed in it adds the wallet, the tier,
     * "order again" and favourites. Never cached when signed in, for the same reason the
     * wallet is not.
     */
    home: async ({ url, auth }: RouteContext) => {
      const parsed = CoordsQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) throw badRequest('those coordinates are not valid');

      const screen = await home(deps.service, auth?.uid ?? null, {
        ...(parsed.data.lat === undefined ? {} : { lat: parsed.data.lat }),
        ...(parsed.data.lng === undefined ? {} : { lng: parsed.data.lng }),
      });

      return json(screen, auth?.uid ? { private: true } : { cacheSeconds: 30 });
    },

    favourites: async (context: RouteContext) =>
      json({ stores: await listFavourites(deps.service, uidOf(context)) }, { private: true }),

    /** Toggle, and answer with the state the button should now show. */
    favourite: async (context: RouteContext) =>
      json({ favourite: await toggleFavourite(deps.service, param(context, 'id')) }, { private: true }),

    wallet: async (context: RouteContext) =>
      json(await wallet(deps.service, uidOf(context)), { private: true }),

    tier: async (context: RouteContext) =>
      json(await tier(deps.service, uidOf(context)), { private: true }),

    referralCode: async (context: RouteContext) =>
      json({ code: await myReferralCode(deps.service, uidOf(context)) }, { private: true }),

    redeem: async (context: RouteContext) => {
      const parsed = ReferralBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('an invitation code is 12 letters and numbers');
      return json(await redeemReferral(deps.service, parsed.data.code), { private: true });
    },

    tip: async (context: RouteContext) => {
      const parsed = TipBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('choose a tip amount first');
      return json(
        await tip(deps.service, uidOf(context), param(context, 'id'), parsed.data.amountPoisha),
        { private: true },
      );
    },

    reorder: async (context: RouteContext) => {
      // The RPC checks current_uid() against the order owner. A service-role JWT is not the
      // shopper's identity; forwarding it makes every reorder fail closed (or checks the wrong
      // subject). Forward the already-verified caller token so PostgREST supplies that identity.
      uidOf(context);
      const token = context.auth?.token;
      if (!token) throw badRequest('sign in first');
      return json(await reorder(deps.as(token), param(context, 'id')), { private: true });
    },
  };
}
