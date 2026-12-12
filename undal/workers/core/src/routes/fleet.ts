/**
 * The fleet super-map's server half — Response 38.
 *
 * The map itself is a page (`command-map-*`); this file is what it calls. Three routes:
 *
 *   GET  /admin/fleet/anomalies   what is going wrong, worst first
 *   GET  /admin/fleet/zones       one row per fence, with the ratio the surge uses
 *   POST /admin/orders/:id/reassign   move an order between riders
 *
 * They live apart from `admin.ts` because they are the *dispatch* screen rather than the
 * board: an operator on the map is looking at the city, and the routes that answer the city
 * are not the routes that answer a table. The 700-line rule made that split necessary; the
 * distinction makes it right.
 *
 * ### The reassignment is the only write, and it is the interesting one
 *
 * The map's job is not to show dots. It is to let an operator see that a rider has been still
 * for twenty minutes with two bags, and to *do something* about it before the customer calls.
 * `POST /reassign` is that something, and it is audited with both riders' ids because the
 * question "why did my order change hands" arrives a day later.
 */
import { badRequest, conflict, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { fleetAnomalies, fleetZoneSupply, reassignOrder } from '@undal/shared-ops/command-map';

const ReassignInput = z.object({
  toRider: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(10, 'say why, in at least ten characters').max(300),
});

/** A threshold the operator can tighten, within bounds: a map that pages on 1 minute is noise. */
const AnomalyQuery = z.object({
  stationaryMinutes: z.coerce.number().int().min(5).max(120).optional(),
  lateMinutes: z.coerce.number().int().min(5).max(120).optional(),
});

export function fleetRoutes(deps: Deps) {
  const requireAdmin = (context: RouteContext): string => {
    const auth = context.auth;
    if (!auth) throw forbidden('sign in to read the fleet');
    if (auth.role !== 'admin') throw forbidden('only an admin may read the fleet');
    return auth.uid;
  };

  return {
    /** `GET /admin/fleet/anomalies` — the exceptions, worst first. */
    anomalies: async (context: RouteContext) => {
      requireAdmin(context);
      const query = new URL(context.request.url).searchParams;
      const parsed = AnomalyQuery.safeParse({
        stationaryMinutes: query.get('stationaryMinutes') ?? undefined,
        lateMinutes: query.get('lateMinutes') ?? undefined,
      });
      if (!parsed.success) {
        throw badRequest('the threshold is out of range', [
          { path: 'stationaryMinutes', message: 'between 5 and 120' },
        ]);
      }
      const rows = await fleetAnomalies(deps.service, {
        now: new Date(),
        ...(parsed.data.stationaryMinutes === undefined
          ? {}
          : { stationaryMinutes: parsed.data.stationaryMinutes }),
        ...(parsed.data.lateMinutes === undefined ? {} : { lateMinutes: parsed.data.lateMinutes }),
      });
      return json(
        {
          anomalies: rows,
          // Counted here so the badge and the list cannot disagree about how many pages exist.
          pages: rows.filter((row) => row.severity === 'page').length,
          warnings: rows.filter((row) => row.severity === 'warn').length,
        },
        { private: true },
      );
    },

    /** `GET /admin/fleet/zones` — per-fence supply, with the ratio surge uses. */
    zones: async (context: RouteContext) => {
      requireAdmin(context);
      const zones = await fleetZoneSupply(deps.service, new Date());
      return json(
        {
          zones,
          // The three numbers the header strip shows. Summed here, from the same rows the
          // fences are coloured by, so the strip cannot contradict the map.
          totals: {
            ridersOnline: zones.reduce((sum, zone) => sum + zone.ridersOnline, 0),
            ordersWaiting: zones.reduce((sum, zone) => sum + zone.ordersWaiting, 0),
            stranded: zones.filter((zone) => zone.health === 'stranded').length,
          },
        },
        { private: true },
      );
    },

    /** `POST /admin/orders/:id/reassign` — move an order to another rider. */
    reassign: async (context: RouteContext) => {
      const uid = requireAdmin(context);
      const parsed = ReassignInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the reassignment is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      try {
        return json(
          await reassignOrder(deps.service, {
            orderId: param(context, 'id'),
            toRider: parsed.data.toRider,
            actorUid: uid,
            reason: parsed.data.reason,
          }),
          { private: true },
        );
      } catch (error) {
        // The database's two business refusals get the sentences an operator can act on:
        // "already picked up" is a call to the rider, not a retry.
        const text = String((error as { message?: unknown }).message ?? error);
        if (/picked up|before it is picked up/i.test(text)) {
          throw conflict('the rider already has the food; call them rather than reassigning');
        }
        if (/already has this order/i.test(text)) {
          throw conflict('that rider already has this order');
        }
        throw error;
      }
    },
  };
}

function body(context: RouteContext): Promise<unknown> {
  return context.request.json().catch(() => ({}));
}
