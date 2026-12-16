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
import { stageContributions } from '@undal/shared-math';
import type { Deps } from '../deps.js';
import { etaForStore, explain, recordInteraction } from '../services/brain.js';
import {
  liveZone,
  nudgePlan,
  recordWeather,
  weatherFor,
} from '../services/brain-v2.js';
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

/** A store coordinate, for the v2 supply read. */
const ZoneQuery = z.object({
  storeId: z.string().uuid().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  zoneId: z.string().uuid().nullable().optional(),
});

/**
 * One reading from the provider, or from the operator's phone.
 *
 * `observedAt` is required and is the **provider's** clock: a reading with no time
 * is a reading with no age, and a reading with no age cannot be trusted — `0173`
 * prices it as stale rather than as the storm it claims. The millimetre figure is
 * what decides rain versus storm, so it is required even when the provider has
 * already labelled the condition.
 */
const WeatherBody = z.object({
  condition: WeatherEnum,
  rainMmPerHour: z.number().min(0).max(500),
  temperatureC: z.number().min(-5).max(60),
  observedAt: z.string().datetime(),
  zoneId: z.string().uuid().nullable().default(null),
  ttlMinutes: z.number().int().min(5).max(240).default(30),
});

const ExplainQuery = z.object({
  lat: z.coerce.number().finite().min(-90).max(90).optional(),
  lng: z.coerce.number().finite().min(-180).max(180).optional(),
  categoryId: z.string().min(1).max(80).regex(/^[0-9a-fA-F-]{36}$|^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
}).strict().refine((q) => (q.lat === undefined) === (q.lng === undefined), 'provide both coordinates');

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
      // The RPC derives the customer from the verified JWT, not an argument.
      // A service-role token has no customer subject and cannot record this event.
      if (!context.auth?.token) throw forbidden('sign in first');
      await recordInteraction(deps.as(context.auth.token), parsed.data.storeId, parsed.data.kind);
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
      // The ETA's weather is the zone's live reading unless the caller names one.
      // `04` §2.6's prep factor and the fare's weather premium then describe the
      // same sky, which is the carried-forward defect from Response 9: the ETA
      // assumed `clear` on every order while the fare charged for rain.
      const weather =
        parsed.data.weather === 'clear'
          ? (await liveZone(deps.service, parsed.data.lat, parsed.data.lng)).weather
          : parsed.data.weather;

      const eta = await etaForStore(deps.service, {
        storeId: parsed.data.storeId,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        itemCount: parsed.data.items,
        weather,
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

      const params = context.url.searchParams;
      for (const key of params.keys()) {
        if (params.getAll(key).length !== 1 || params.get(key) === '') throw badRequest('invalid explanation query');
      }
      const query = ExplainQuery.safeParse(Object.fromEntries(params));
      if (!query.success) throw badRequest('invalid explanation query');
      const store = await findStoreForRanking(deps.service, storeId);
      if (!store) throw notFound('no such store');
      const { score, stages, distanceKm, signalStatus, positiveAffinity } = await scoreStoreById(deps.service, store, {
        ...query.data, ...(uid ? { uid } : {}),
      });

      if (stages.availability === 0) {
        throw notFound('this kitchen is closed');
      }

      // This is a fresh score, not a retained list impression or proof of position.
      const hasLocation = query.data.lat !== undefined && query.data.lng !== undefined;
      return json({
        ...explain(storeId, score, hasLocation ? distanceKm : null, stages, signalStatus === 'available'),
        stages: stageContributions(stages),
        basis: {
          ordering: 'recomputed-page-local', signalStatus,
          location: hasLocation ? 'provided' : 'defaulted',
          personalization: !uid ? 'anonymous' : signalStatus !== 'available' ? 'unavailable' :
            positiveAffinity ? 'positive-affinity-for-store' : 'no-positive-affinity-for-store',
        },
      }, { private: true });
    },

    /* ------------------------------ Brain v2 ------------------------------ */

    /**
     * What a zone is charged at, right now.
     *
     * Public, because it is a fact about the neighbourhood that a customer can
     * check: the store page shows "busy right now" from this, and a surge the
     * platform will not state is a surge it cannot defend. Either `storeId` (the
     * zone is the store's — surge belongs to the kitchen's area, since the rider
     * must reach the shop first) or a bare coordinate.
     */
    zone: async ({ url }: RouteContext) => {
      const parsed = ZoneQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) {
        throw badRequest(
          'give a store or a position',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const { storeId, lat, lng } = parsed.data;
      if (storeId) {
        const store = await findStoreForRanking(deps.service, storeId);
        if (!store) throw notFound('no such store');
        const zone = await liveZone(deps.service, store.lat, store.lng);
        return json(publicZone(zone));
      }
      if (lat === undefined || lng === undefined) {
        throw badRequest('give a store or both a latitude and a longitude');
      }
      const zone = await liveZone(deps.service, lat, lng);
      return json(publicZone(zone));
    },

    /**
     * The sky, as the platform will charge it.
     *
     * Includes `stale`, because a customer who sees a rain badge on a clear evening
     * should be able to tell that the platform's reading aged out rather than that
     * it is raining somewhere else.
     */
    weather: async ({ url }: RouteContext) => {
      const parsed = ZoneQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) throw badRequest('that zone id is not a uuid');
      return json(await weatherFor(deps.service, parsed.data.zoneId ?? null));
    },

    /**
     * Record a reading. **Not** a customer route: the Worker calls it, and an
     * operator may push one by hand when the provider is down. The body re-checks
     * the role, because a customer who could write a storm would surcharge every
     * fare in the city for twenty minutes.
     */
    recordWeather: async (context: RouteContext) => {
      requireStaff(context);
      const parsed = WeatherBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not a weather reading',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      const id = await recordWeather(deps.service, parsed.data);
      return json({ id, recorded: true }, { status: 201 });
    },

    /**
     * The customer's own nudge cards — at most three, never bought.
     *
     * `private` because the plan is their history: two customers asking the same
     * second get different cards, and a shared cache would hand one of them the
     * other's.
     */
    nudges: async (context: RouteContext) => {
      const uid = uidOf(context);
      const plan = await nudgePlan(deps.service, uid);
      return json(plan, { private: true });
    },
  };
}

/**
 * The zone as the world may see it.
 *
 * The fleet is narrowed deliberately: a customer is told how busy the area is and
 * what the sky is doing, not how many riders are online or how many are busy.
 * Ridership is an operational figure — a competitor reading it every minute learns
 * the platform's staffing — so it is reduced to the one thing the customer can act
 * on: a band, and whether the number is real.
 */
function publicZone(zone: { supply: { activeOrders: number }; weather: string; degraded: boolean; zoneId: string | null; zoneName: string | null }) {
  const orders = zone.supply.activeOrders;
  const band = orders === 0 ? 'quiet' : orders >= 5 ? 'busy' : 'steady';
  return {
    zoneId: zone.zoneId,
    zoneName: zone.zoneName,
    ordersWaiting: orders,
    weather: zone.weather,
    band,
    degraded: zone.degraded,
  };
}

/** Admin or the platform: anyone else is refused before a write is attempted. */
function requireStaff(context: RouteContext): void {
  const role = context.auth?.role;
  if (role !== 'admin') throw forbidden('only an operator may record weather');
}
