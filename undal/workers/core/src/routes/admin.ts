/**
 * Admin panel routes — the operator's read surface and its three writes.
 *
 * Eight endpoints, all `roles: ['admin']` in the router *and* re-checked in the
 * service, because the router's check is an authorization decision and the
 * service's is a correctness one:
 *
 *   GET  /admin/overview          KPIs + exception queue, with explicit zeros
 *   GET  /admin/tower             every live order, oldest-still first
 *   GET  /admin/orders/:id        the slide-over: history, audit, disputes
 *   GET  /admin/audit             immutable log search, keyset-paginated
 *   POST /admin/orders/:id/cancel     cancel a live order, with a reason
 *   POST /admin/orders/:id/advance    move it on one legal step
 *   POST /admin/orders/:id/refund     refund a delivered order, opening a dispute
 *   GET  /admin/rbac              what the calling account may do (for the UI)
 *
 * `GET /admin/rbac` exists because the panel is one static page and a hidden
 * button is not a permission. The page asks what this account can do when it
 * loads, so an operator whose role was revoked sees a refusal on the next refresh
 * rather than a working button that fails on save.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import type { Role } from '@undal/shared-types';
import { getOverview, getTower } from '../services/admin-ops.js';
import {
  deleteZone,
  getCommandMap,
  listTemplates,
  saveZone,
  type ZoneTemplate,
} from '../services/command-map.js';
import { getOrderDetail, intervene, listAudit, refund } from '../services/admin-actions.js';

/**
 * The capabilities this panel actually enforces.
 *
 * A capability list rather than a role name, because the question the page asks is
 * "may I refund", not "am I an admin" — and when a fifth role appears, only this
 * table changes.
 */
export const CAPABILITIES = {
  admin: [
    'overview.read',
    'tower.read',
    'order.inspect',
    'order.intervene',
    'order.refund',
    'audit.read',
    'catalog.manage',
    'store.decide',
    'kyc.decide',
  ],
  vendor: ['catalog.manage'],
  rider: [],
  customer: [],
} as const satisfies Record<Role, readonly string[]>;

export type Capability = (typeof CAPABILITIES)['admin'][number];

/** What the caller holds, and nothing more. */
export function capabilitiesFor(role: Role | null): readonly string[] {
  if (!role) return [];
  return CAPABILITIES[role] ?? [];
}

/** The role of the caller, refusing an anonymous request. */
function caller(context: RouteContext): { uid: string; role: Role | null } {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return { uid, role: (context.auth?.role as Role | null) ?? null };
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

const InterveneInput = z.object({
  reason: z.string().trim().min(5, 'say why, in at least five characters').max(500),
  /**
   * The status the operator was looking at. Optional, but a client that sends it
   * gets a refusal instead of a double transition when a vendor moved the order in
   * the same second.
   */
  expect: z.string().trim().max(40).optional(),
});

/**
 * A polygon, as the map sends it: `[[lng, lat], …]`.
 *
 * Two numbers per corner and no nested object, because that is what GeoJSON's
 * coordinate array is and what every map library hands back. The order is the
 * thing that bites: `[lat, lng]` reads more naturally in prose and puts the fence
 * in the ocean, so `validatePolygon` names the convention in its refusal.
 */
const PolygonInput = z
  .array(z.tuple([z.number().finite(), z.number().finite()]))
  .min(3, 'a zone needs at least three corners')
  .max(60, 'a zone with more than 60 corners is a boundary, not a delivery fence');

const ZoneInput = z.object({
  name: z.string().trim().min(2, 'a zone needs a name').max(80),
  polygon: PolygonInput,
  active: z.boolean().optional(),
});

const RefundInput = z.object({
  amountPoisha: z.number().int().positive().max(1_000_000),
  reason: z.string().trim().min(5, 'say why, in at least five characters').max(500),
});

/**
 * A shared body for the two intervention routes: identical validation, identical
 * audit, differing only in the move.
 */
function interveneHandler(deps: Deps, to: 'cancelled' | 'advance') {
  return async (context: RouteContext) => {
    const { uid, role } = caller(context);
    const parsed = InterveneInput.safeParse(await body(context));
    if (!parsed.success) {
      throw badRequest(
        parsed.error.issues[0]?.message ?? 'the intervention is incomplete',
        parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      );
    }
    return json(
      await intervene(deps.service, {
        actorUid: uid,
        actorRole: role,
        orderId: param(context, 'id'),
        to,
        reason: parsed.data.reason,
        ...(parsed.data.expect ? { expect: parsed.data.expect } : {}),
      }),
    );
  };
}

export function adminPanelRoutes(deps: Deps) {
  return {
    /** A1: the numbers, the queue, and the window. */
    overview: async (context: RouteContext) => {
      const { role } = caller(context);
      return json(await getOverview(deps.service, role));
    },

    /** A3: every order still moving, oldest still first. */
    tower: async (context: RouteContext) => {
      const { role } = caller(context);
      return json(await getTower(deps.service, role));
    },

    /** A3's slide-over. */
    orderDetail: async (context: RouteContext) => {
      const { role } = caller(context);
      return json(await getOrderDetail(deps.service, role, param(context, 'id')));
    },

    /** A7: search the immutable log. */
    audit: async (context: RouteContext) => {
      const { role } = caller(context);
      const params = context.url.searchParams;
      const limitRaw = params.get('limit');
      // A query string is not a number until it parses; `limit=abc` must be a 400,
      // not `NaN` reaching the database as `limit.abc`.
      const limit = limitRaw === null ? undefined : Number(limitRaw);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
        throw badRequest('limit must be a whole number between 1 and 200');
      }
      return json(
        await listAudit(deps.service, role, {
          ...(params.get('q') ? { q: params.get('q') as string } : {}),
          ...(params.get('actor') ? { actor: params.get('actor') as string } : {}),
          ...(params.get('entity') ? { entity: params.get('entity') as string } : {}),
          ...(params.get('action') ? { action: params.get('action') as string } : {}),
          ...(params.get('before') ? { before: params.get('before') as string } : {}),
          ...(limit === undefined ? {} : { limit }),
        }),
      );
    },

    /**
     * Cancel or advance, with a reason and an audit row.
     *
     * The **path** decides which, not the body: two URLs that differ only by a
     * JSON field are two ways to hit the wrong one, and an operator in a hurry
     * will not read the body. The body carries the reason and nothing that
     * changes the verb.
     */
    cancel: interveneHandler(deps, 'cancelled'),
    advance: interveneHandler(deps, 'advance'),

    /** A refund, which always opens a dispute. */
    refund: async (context: RouteContext) => {
      const { uid, role } = caller(context);
      const parsed = RefundInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the refund is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await refund(deps.service, {
          actorUid: uid,
          actorRole: role,
          orderId: param(context, 'id'),
          amountPoisha: parsed.data.amountPoisha,
          reason: parsed.data.reason,
        }),
      );
    },

    /* ---------------------------------------------------------------------
     * A2 — the command map
     * ------------------------------------------------------------------- */

    /** Everything the map draws: fleet, clusters, live orders, fences. */
    map: async (context: RouteContext) => {
      const { role } = caller(context);
      return json(await getCommandMap(deps.service, role));
    },

    /** The polygon picker's starting points. */
    templates: async (context: RouteContext) => {
      const { role } = caller(context);
      // Templates are reference data with no operational content, but the picker
      // lives on an admin page and answering a customer would be a curiosity.
      if (role !== 'admin') throw forbidden('only an admin may draw a zone');
      const templates: ZoneTemplate[] = await listTemplates(deps.service);
      return json({ data: templates });
    },

    /** Draw or edit a fence. */
    saveZone: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = ZoneInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the zone is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await saveZone(deps.service, {
          actorRole: role,
          id: param(context, 'id') === 'new' ? null : param(context, 'id'),
          name: parsed.data.name,
          polygon: parsed.data.polygon,
          ...(parsed.data.active === undefined ? {} : { active: parsed.data.active }),
        }),
        { status: param(context, 'id') === 'new' ? 201 : 200 },
      );
    },

    deleteZone: async (context: RouteContext) => {
      const { role } = caller(context);
      return json(await deleteZone(deps.service, role, param(context, 'id')));
    },

    /** What this account may do, so the page can hide what it cannot. */
    rbac: async (context: RouteContext) => {
      const { uid, role } = caller(context);
      return json({ uid, role, capabilities: capabilitiesFor(role) });
    },
  };
}
