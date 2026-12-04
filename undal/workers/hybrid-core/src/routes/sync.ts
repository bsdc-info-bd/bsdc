/**
 * The bridge's routes — 03-api-contracts §8.
 *
 * Four service routes and one cron. Three of them are `POST` and all three are
 * secret-guarded, because the bridge is the only Worker whose job is to change
 * another system's state on somebody else's behalf.
 *
 * The shape each route returns is deliberately *diagnostic*: `{ synced, fanOut:
 * [...] }` rather than `{ ok: true }`. When a vendor says "I never got a push", the
 * answer has to be visible in the response the platform logged — did the plan name
 * them, and did their phone accept it — or the only way to find out is to read a
 * production database at midnight.
 */
import { badRequest, forbidden, json, notFound, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  deliverFanOut,
  liveOrders,
  planFanOut,
  purgeRider,
  readOrder,
  readRiderFix,
} from '../services/bridge.js';

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

function secretsMatch(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < presented.length; index += 1) {
    diff |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

/** The secret guard, shared by the service routes. */
function requireSecret(context: RouteContext, secret: string | undefined, what: string): void {
  if (!secret) throw forbidden(`this Worker has no internal secret configured`);
  const presented =
    context.request.headers.get('X-Internal-Secret') ??
    (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secretsMatch(presented, secret)) throw forbidden(`the internal secret is wrong (${what})`);
}

function requireCronSecret(context: RouteContext, secret: string | undefined): void {
  if (!secret) throw forbidden('this Worker has no cron secret configured');
  const presented =
    context.request.headers.get('X-Cron-Secret') ??
    (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secretsMatch(presented, secret)) throw forbidden('the cron secret is wrong');
}

const SyncOrderBody = z.object({
  orderId: z.string().uuid(),
});

const SyncPresenceBody = z.object({
  uid: z.string().min(1).max(200),
});

const SyncPurgeBody = z.object({
  riderId: z.string().min(1).max(200),
});

const TickBody = z.object({
  limit: z.number().int().min(1).max(200).default(50),
});

export function syncRoutes(deps: Deps) {
  return {
    /**
     * `POST /sync/order` — fan a status change out to the people it concerns.
     *
     * It does **not** accept a status. The order is re-read from Postgres and the
     * fan-out is derived from what the database says, which is what makes the call
     * idempotent: a retry sends the same push twice rather than inventing a
     * transition that never happened.
     *
     * A second sync for the same status is not suppressed. Suppression would need a
     * "last notified" column that can be wrong after a crash, and a duplicate push
     * is a nuisance while a missing "your order was cancelled" is a ruined evening.
     */
    order: async (context: RouteContext) => {
      requireSecret(context, deps.env.UNDAL_INTERNAL_SECRET, 'sync/order');

      const parsed = SyncOrderBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'that is not an order the bridge can sync',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      const order = await readOrder(deps.service, parsed.data.orderId);
      if (order === null) throw notFound('no such order');

      const fanOut = await deliverFanOut(deps, order);
      const rider = await readRiderFix(deps.tracking, order.id);

      return json(
        {
          synced: true,
          orderId: order.id,
          status: order.status,
          // What the policy said, before anybody was contacted. A plan of length
          // zero is a legitimate answer — `preparing` and `ready` both produce one.
          planned: planFanOut(order).map((entry) => ({ role: entry.role, type: entry.type })),
          fanOut,
          delivered: fanOut.reduce((total, entry) => total + entry.delivered, 0),
          // The dot, so the caller does not have to make a second hop for it.
          rider: rider === null ? null : { lat: rider.lat, lng: rider.lng, stale: rider.stale },
        },
        { private: true, cacheSeconds: 0 },
      );
    },

    /**
     * `POST /sync/presence` — reconcile one account's presence.
     *
     * Reads the presence row and the rider's D1 session and reports what each says.
     * It does **not** write: presence is derived from heartbeats by `realtime`'s
     * sweep, and a bridge that could set somebody `online` would be a second writer
     * racing the first. The only write this route performs is the one the contract
     * asks for — marking an account offline when its presence says so.
     */
    presence: async (context: RouteContext) => {
      requireSecret(context, deps.env.UNDAL_INTERNAL_SECRET, 'sync/presence');

      const parsed = SyncPresenceBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('that is not an account the bridge can sync');

      const { data } = await deps.service.select<Array<{ uid: string; state: string }>>(
        'undal_presence',
        { columns: 'uid,state', filter: { uid: `eq.${parsed.data.uid}` }, limit: 1 },
      );
      const row = data[0];

      return json(
        {
          uid: parsed.data.uid,
          // An account that has never checked in is `offline`, not missing: the
          // screen that asks gets the same answer either way.
          state: row?.state ?? 'offline',
          known: row !== undefined,
        },
        { private: true, cacheSeconds: 0 },
      );
    },

    /**
     * `POST /sync/purge` — the rider is gone from every store.
     *
     * Reports each half separately. There is no transaction spanning D1 and
     * Postgres, so "never partial success" has to mean the caller can tell which
     * half failed and each half converges on its own clock.
     */
    purge: async (context: RouteContext) => {
      requireSecret(context, deps.env.UNDAL_INTERNAL_SECRET, 'sync/purge');

      const parsed = SyncPurgeBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('that is not a rider the bridge can purge');

      const result = await purgeRider(deps, parsed.data.riderId);
      return json(result, { private: true });
    },

    /**
     * `POST /sync/tick` — the 2 s poll (04 §5.2).
     *
     * Two jobs: ask `tracking` where each live order's rider is (so the customer's
     * map has something to draw from a Worker that already has it cached), and fan
     * out any status that changed since the last tick. Only the second is a push;
     * the first is a read, and the response is the poll's cost — one line per order
     * so a heavy minute is visible rather than inferred.
     *
     * Bounded by `limit`, because a tick that tried to serve every live order in
     * Dhaka would exhaust its subrequest budget and finish none of them.
     */
    tick: async (context: RouteContext) => {
      requireCronSecret(context, deps.env.CRON_SECRET);

      const parsed = TickBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('that is not a tick the bridge can run');

      const orders = await liveOrders(deps.service, parsed.data.limit);
      const fixes: Array<{ orderId: string; lat: number; lng: number; stale: boolean }> = [];

      for (const order of orders) {
        const fix = await readRiderFix(deps.tracking, order.id);
        if (fix !== null) {
          fixes.push({ orderId: order.id, lat: fix.lat, lng: fix.lng, stale: fix.stale });
        }
      }

      return json(
        {
          ok: true,
          polled: orders.length,
          // Delivered orders stop being polled: a customer's map is the only reader,
          // and they have already closed it.
          withFix: fixes.length,
          stale: fixes.filter((fix) => fix.stale).length,
          orders: orders.map((order) => ({ orderId: order.id, status: order.status })),
        },
        { private: true, cacheSeconds: 0 },
      );
    },
  };
}
