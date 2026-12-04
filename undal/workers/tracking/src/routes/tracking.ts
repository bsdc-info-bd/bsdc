/**
 * Tracking routes — 03-api-contracts §7.
 *
 * Five of the eight routes are the rider's own phone, and they are written so that
 * the uid comes from the verified token and never from the body. A rider who could
 * name another rider in a request body could move their dot, end their shift, or
 * read their position — and the purge is the one operation in the platform where
 * "who asked" has to be certain, because it deletes.
 *
 * The other three are the platform's: the sweep (cron), and the two readers that a
 * customer's map and an admin's command map call.
 */
import {
  badRequest,
  forbidden,
  json,
  notFound,
  type RouteContext,
  type SupabaseClient,
} from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { loadTargets } from '../services/access.js';
import {
  ingestPoint,
  liveRiders,
  purge,
  readFix,
  readOrderFix,
  sweep,
  sessionState,
} from '../services/tracker.js';
import { sqlReadSession, toSessionRow } from '../d1.js';
import { one, write } from '../store.js';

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

function secretsMatch(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < presented.length; index += 1) {
    diff |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

/**
 * The point body.
 *
 * `accuracyM` and friends are optional and defaulted, because a device that cannot
 * report its heading is not a reason to refuse its position — an old phone with no
 * compass would otherwise be untrackable. `lat`/`lng` are required because a fix
 * without them is not a fix.
 */
const PointBody = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(100_000).default(0),
  speedMps: z.number().min(0).max(120).default(0),
  headingDeg: z.number().min(0).max(360).default(0),
  orderId: z.string().uuid().nullable().default(null),
  shiftId: z.string().uuid().nullable().default(null),
  force: z.boolean().default(false),
});

const PurgeBody = z.object({
  riderId: z.string().min(1).max(200),
  reason: z.string().max(60).default('platform_purge'),
});

const OnlineBody = z.object({
  /** Ignored by the server: the shift belongs to the token's rider, never a body. */
  shiftId: z.string().uuid().nullish(),
  deviceId: z.string().max(120).default(''),
});

export function trackingRoutes(deps: Deps) {
  return {
    /**
     * `POST /tracking/point` — the hot path.
     *
     * `stored: false` is a **200**, not a 4xx: the fix is fine, it is simply not
     * worth a row. Refusing it with an error would make a well-behaved client log a
     * failure on every red light.
     */
    point: async (context: RouteContext) => {
      const riderId = uidOf(context);
      const parsed = PointBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not a position the platform can use',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const result = await ingestPoint(deps, {
        riderId,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        accuracyM: parsed.data.accuracyM,
        speedMps: parsed.data.speedMps,
        headingDeg: parsed.data.headingDeg,
        orderId: parsed.data.orderId,
        shiftId: parsed.data.shiftId,
        force: parsed.data.force,
      });

      if (!result.ok) {
        // The plausibility refusal. A 400 with a code rather than a 422: the body
        // was well-formed JSON and a valid z.number — it is the fix that is
        // impossible, and the client should drop it rather than retry.
        throw badRequest(result.message, [{ path: 'lat', message: result.code }]);
      }

      return json(result, { private: true, cacheSeconds: 0 });
    },

    /**
     * `POST /tracking/online` — "I am on shift and my phone is awake".
     *
     * Starts the shift in Postgres (0167's `start_rider_shift`, which is idempotent)
     * and opens the D1 session. Both, because a rider who is online with no session
     * row is invisible to the sweep, and a rider with a session and no shift is a
     * rider whose COD has nowhere to land at the end of the night.
     */
    online: async (context: RouteContext) => {
      const riderId = uidOf(context);
      const parsed = OnlineBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('that is not a device the platform records');

      const shiftId = await deps.service.rpc<string>('start_rider_shift', {
        p_rider_uid: riderId,
      });

      const now = Math.floor(deps.now() / 1000);
      const existing = toSessionRow(await one(deps.db, sqlReadSession(riderId)));
      await write(
        deps.db,
        `INSERT INTO rider_sessions (rider_id, state, device_id, started_at, updated_at)
         VALUES ('${riderId.replace(/'/g, "''")}', 'online', '${parsed.data.deviceId.replace(/'/g, "''")}',
                 ${existing?.started_at ?? now}, ${now})
         ON CONFLICT(rider_id) DO UPDATE SET
           state = excluded.state,
           device_id = excluded.device_id,
           updated_at = excluded.updated_at`,
      );

      return json({ ok: true, shiftId, state: await sessionState(deps, riderId) }, { private: true });
    },

    /**
     * `POST /tracking/offline` — the instant purge (02 §2.2).
     *
     * The rider's tap must be immediate: they have said they are done, and a dot
     * that lingers for an hour is a customer's order offered to a rider who has gone
     * home. Nothing here waits for the sweep.
     */
    offline: async (context: RouteContext) => {
      const riderId = uidOf(context);
      return json(await purge(deps, riderId, 'rider_offline'), { private: true });
    },

    /**
     * `POST /tracking/end-shift` — close the shift, then purge.
     *
     * Order matters: the shift is closed **first**, so a rider holding a bag is
     * refused before their location is thrown away. If the purge ran first and the
     * close then refused, the rider would be untracked and still on shift — the
     * worst of both.
     */
    endShift: async (context: RouteContext) => {
      const riderId = uidOf(context);

      const closed = await deps.service.rpc<
        Array<{ shift_id: string; closed_at: string; cod_collected_poisha: number }>
      >('end_rider_shift', { p_rider_uid: riderId });

      const purgeResult = await purge(deps, riderId, 'rider_end_shift');
      const row = closed?.[0];

      if (row === undefined) throw notFound('there is no active shift to end');

      return json(
        {
          ...purgeResult,
          shiftId: row.shift_id,
          closedAt: row.closed_at,
          // The money the rider still owes. Response 22 collects it; this is the
          // number their screen shows at the moment they tap "End shift".
          codDuePoisha: row.cod_collected_poisha,
        },
        { private: true },
      );
    },

    /**
     * `GET /tracking/rider/:id` — where is this rider.
     *
     * Readable by the rider themselves, an admin, and anyone with a live order from
     * them — **not** by any signed-in account. `loadTargets` answers which orders
     * the rider is on, which is the only reason a customer may see them at all.
     */
    rider: async (context: RouteContext) => {
      const viewer = context.auth;
      if (!viewer) throw forbidden('sign in first');
      const target = context.params['id'];
      if (typeof target !== 'string' || target.length === 0) throw badRequest('which rider?');

      const allowed = await maySeeRider(deps.service, viewer.uid, viewer.role, target);
      if (!allowed) {
        // 404 rather than 403 on purpose: "this rider exists but you may not see
        // them" tells a stranger which uids are riders, and a competitor who can
        // enumerate a fleet's ids can watch it.
        throw notFound('that rider is not on one of your orders');
      }

      const fix = await readFix(deps, target);
      // `null` is the honest answer after a purge: we do not know where they are.
      return json(fix, { private: true, cacheSeconds: 0 });
    },

    /**
     * `GET /tracking/order/:orderId` — the customer's map.
     *
     * The destination comes from Postgres and the position from D1, and the distance
     * between them is computed once, here, rather than in every client.
     */
    order: async (context: RouteContext) => {
      const viewer = context.auth;
      if (!viewer) throw forbidden('sign in first');
      const orderId = context.params['orderId'];
      if (typeof orderId !== 'string' || orderId.length === 0) throw badRequest('which order?');

      const order = await maySeeOrder(deps.service, viewer.uid, viewer.role, orderId);
      if (order === null) throw notFound('that order is not yours');

      const fix = await readOrderFix(
        deps,
        orderId,
        order.delivery_lat !== null && order.delivery_lng !== null
          ? { lat: order.delivery_lat, lng: order.delivery_lng }
          : null,
      );

      return json(
        {
          orderId,
          status: order.status,
          // Null while no rider has reported in, which the client renders as "the
          // rider is on their way" rather than an error.
          rider: fix,
        },
        { private: true, cacheSeconds: 0 },
      );
    },

    /**
     * `POST /tracking/sweep` — the hourly cron.
     *
     * Guarded by `CRON_SECRET` (Worker name) fed by `UNDAL_CRON_SECRET` (Actions
     * name), the same indirection `realtime` uses. The other accepted caller is a
     * Cloudflare cron trigger, which arrives with no headers at all — so the sweep
     * is also exported for `scheduled()` in `index.ts`, and this route exists for a
     * manual run and for CI's smoke test.
     */
    sweep: async (context: RouteContext) => {
      const secret = deps.env.CRON_SECRET;
      if (!secret) throw forbidden('this Worker has no cron secret configured');
      const presented =
        context.request.headers.get('X-Cron-Secret') ??
        (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!secretsMatch(presented, secret)) throw forbidden('the cron secret is wrong');

      return json(await sweep(deps), { private: true });
    },

    /**
     * `POST /tracking/purge` — the platform's purge, for a Worker that is not the
     * rider.
     *
     * `/tracking/offline` takes its uid from the caller's token, which is the right
     * design for a phone and the wrong one for `hybrid-core`, whose `/sync/purge`
     * acts on somebody else. Rather than weaken the rider route, the platform gets
     * its own, secret-guarded, taking an explicit `riderId`. Response 14 needs this
     * because the bridge is what notices an order died and the rider should stop
     * being tracked.
     */
    purge: async (context: RouteContext) => {
      const secret = deps.env.UNDAL_INTERNAL_SECRET;
      if (!secret) throw forbidden('this Worker has no internal secret configured');
      const presented =
        context.request.headers.get('X-Internal-Secret') ??
        (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!secretsMatch(presented, secret)) throw forbidden('the internal secret is wrong');

      const parsed = PurgeBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not a rider the platform can purge',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      return json(await purge(deps, parsed.data.riderId, parsed.data.reason), { private: true });
    },

    /**
     * `GET /tracking/summary` — how many dots are on the map.
     *
     * Exists because D1 is invisible to every other tool the platform has: there is
     * no `psql` for it, and the deploy smoke test cannot query it. One number is
     * enough to tell "the Worker is deployed" from "the Worker is deployed and
     * nothing is being written".
     */
    summary: async () => json({ liveRiders: await liveRiders(deps) }, { cacheSeconds: 0 }),
  };
}

/* ------------------------------------------------------------------------- */
/* Access                                                                     */
/* ------------------------------------------------------------------------- */

interface OrderRow {
  id: string;
  customer_uid: string;
  rider_id: string | null;
  store_id: string;
  status: string;
  delivery_lat: number | null;
  delivery_lng: number | null;
}

/** A rider may be watched by themselves, an admin, and their live customers. */
export async function maySeeRider(
  db: SupabaseClient,
  viewerUid: string,
  role: string | null,
  riderId: string,
): Promise<boolean> {
  if (role === 'admin') return true;
  if (viewerUid === riderId) return true;

  // A customer may see the rider carrying *their* order, and only while it is live.
  const targets = await loadTargets(db, riderId);
  return targets.some((order) => order.customer_uid === viewerUid);
}

/**
 * The order, if this viewer may see it.
 *
 * Participants only: the customer, the vendor who owns the store, the assigned
 * rider, an admin. `null` covers "no such order" and "not yours" together, so the
 * route cannot be used to probe which order ids exist.
 */
export async function maySeeOrder(
  db: SupabaseClient,
  viewerUid: string,
  role: string | null,
  orderId: string,
): Promise<OrderRow | null> {
  if (role === 'admin') {
    const { data } = await db.select<OrderRow[]>('undal_orders', {
      columns: 'id,customer_uid,rider_id,store_id,status,delivery_lat,delivery_lng',
      filter: { id: `eq.${orderId}` },
      limit: 1,
    });
    return data[0] ?? null;
  }

  const { data } = await db.select<OrderRow[]>('undal_orders', {
    columns: 'id,customer_uid,rider_id,store_id,status,delivery_lat,delivery_lng',
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (order === undefined) return null;
  if (order.customer_uid === viewerUid) return order;
  if (order.rider_id === viewerUid) return order;

  // The vendor's own screen shows the same map as the customer's, so the store's
  // owner is a participant on the same terms.
  const { data: store } = await db.select<Array<{ owner_uid: string }>>('undal_stores', {
    columns: 'owner_uid',
    filter: { id: `eq.${order.store_id}` },
    limit: 1,
  });
  return store[0]?.owner_uid === viewerUid ? order : null;
}
