/**
 * Brain v1 routes.
 *
 * Three endpoints, and each one exists to make a claim the product makes
 * verifiable:
 *
 *   POST /brain/interactions          the customer's own signal, for stage 7
 *   GET  /brain/eta?storeId&lat&lng   the number on the store page
 *   GET  /brain/explain/:storeId      "why am I seeing this"
 *
 * The ranker itself is not here. It runs inside `GET /stores`, where the list is
 * built, because a ranking that has to be fetched separately is a ranking that can
 * disagree with the list it describes.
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
import { etaForStore, explain, recordInteraction } from '../services/brain.js';
import { findStoreForRanking, scoreStoreById } from '../services/ranking.js';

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

const InteractionBody = z.object({
  storeId: z.string().uuid(),
  kind: z.enum([
    'view',
    'cart_add',
    'cart_remove',
    'search',
    'favorite',
    'order_again',
    'try_new',
    'abandon',
  ]),
});

const WeatherEnum = z.enum(['clear', 'rain', 'storm', 'extreme_heat']);

const EtaQuery = z.object({
  storeId: z.string().uuid(),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  items: z.coerce.number().int().min(1).max(100).default(1),
  weather: WeatherEnum.default('clear'),
});

export function brainRoutes(deps: Deps) {
  return {
    /**
     * Record one signal.
     *
     * `202` and an empty body: the client is telling the platform something, not
     * asking it anything, and a `200` with a payload would invite the app to wait
     * for it before painting the next screen.
     */
    interaction: async (context: RouteContext) => {
      uidOf(context);
      const parsed = InteractionBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not an interaction the platform records',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      await recordInteraction(deps.service, parsed.data.storeId, parsed.data.kind);
      return json({ recorded: true }, { status: 202 });
    },

    eta: async ({ url }: RouteContext) => {
      const parsed = EtaQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) {
        throw badRequest(
          'give a store and where the customer is',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      const eta = await etaForStore(deps.service, {
        storeId: parsed.data.storeId,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        itemCount: parsed.data.items,
        weather: parsed.data.weather,
      });
      // An ETA depends on where the customer is, so it is theirs alone.
      return json(eta, { private: true });
    },

    /**
     * Why this store sits where it sits.
     *
     * Scored with the *same* function the list uses — `scoreStoreById` — so the
     * explanation cannot describe a ranking that did not happen. A store that is
     * not approved, or is closed and not opening, is a 404 rather than a score:
     * it was never ranked, and a number for it would be a fabrication.
     */
    explainStore: async (context: RouteContext) => {
      const uid = context.auth?.uid;
      const storeId = param(context, 'id');

      const store = await findStoreForRanking(deps.service, storeId);
      if (!store) throw notFound('no such store');

      const { score, stages, distanceKm } = await scoreStoreById(deps.service, store, {
        ...(uid ? { uid } : {}),
      });

      if (stages.availability === 0) {
        throw notFound('this kitchen is closed');
      }

      // Personalised when there is a caller (stage 7), shared otherwise.
      return json(explain(storeId, score, distanceKm, stages), uid ? { private: true } : {});
    },
  };
}
