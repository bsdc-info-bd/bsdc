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
import { getOverview, getTower } from '@undal/shared-ops/admin-ops';
import {
  listFareMatrix,
  previewFareCell,
  resolvedFare,
  saveFareCell,
} from '@undal/shared-ops/fare-matrix';
import { demandForecast, staffingAdvice } from '@undal/shared-ops/demand';
import {
  deleteZone,
  getCommandMap,
  listTemplates,
  saveZone,
  type ZoneTemplate,
} from '@undal/shared-ops/command-map';
import { getOrderDetail, intervene, listAudit, refund } from '@undal/shared-ops/admin-actions';
import {
  bulkDecideKyc,
  decideKycSubmission,
  kycQueue,
  menuFlags,
  pricingPreview,
  pricingSettings,
  savePricingSetting,
  unlistMenuItem,
} from '@undal/shared-ops/admin-ops-desk';
import {
  advanceDispute,
  decideRemittance,
  listDisputes,
  pendingRemittances,
  riderCash,
  savePromo,
} from '@undal/shared-ops/admin-cash';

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
    // R20. A distinct capability per screen rather than one `admin.all`, because
    // `07` §4.4 is five screens and the first thing an owner asks for is a shift
    // lead who can moderate KYC but cannot change the surge cap. Hiding a form is
    // not authorization; the router's `roles: ['admin']` and the database's
    // `is_admin()` check stay — the capability decides what is *drawn*.
    'pricing.read',
    'pricing.write',
    'moderation.read',
    'moderation.decide',
    'dispute.read',
    'dispute.move',
    'cash.read',
    'cash.verify',
    'promo.write',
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

/**
 * A pricing value, as the panel sends it: `{ poisha }`, `{ bdt }` or `{ value }`.
 *
 * Deliberately `record` rather than a union of three shapes: the *unit* belongs to
 * the key, not the request, and a schema that accepted `{ poisha }` for the base
 * fare would be a schema that permits a fare twenty-five times too small. The
 * service reads the key's kind from `pricing_view()` and refuses a mismatch.
 */
const PricingValue = z.record(z.string(), z.union([z.number(), z.string()]));

const PricingInput = z.object({
  value: PricingValue,
  active: z.boolean().optional(),
});

const PricingPreviewInput = z.object({
  value: PricingValue,
  distanceKm: z.number().min(0).max(40).optional(),
  subtotalPoisha: z.number().int().min(0).max(100_000_000).optional(),
  vehicle: z.enum(['motorbike', 'bicycle']).optional(),
  activeOrders: z.number().int().min(0).max(10_000).optional(),
  activeRiders: z.number().int().min(0).max(10_000).optional(),
});

const KycDecisionInput = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).default(''),
});

const KycBulkInput = z.object({
  ids: z.array(z.string().uuid()).min(1, 'nothing to decide').max(100, 'at most 100 at a time'),
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).default(''),
});

const UnlistInput = z.object({
  reason: z.string().trim().min(8, 'say why, so the vendor can act on it').max(300),
});

const DisputeMoveInput = z.object({
  status: z.enum(['investigating', 'resolved', 'closed']),
  resolution: z.string().trim().max(1000).default(''),
});

const RemittanceInput = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).default(''),
});

const PromoInputBody = z.object({
  id: z.string().uuid().nullish(),
  storeId: z.string().uuid(),
  discountPct: z.number().positive().max(60),
  startsAt: z.string().min(10),
  endsAt: z.string().min(10),
  maxDiscountPoisha: z.number().int().min(100).nullable().optional(),
  active: z.boolean().optional(),
});

const FareCellInput = z.object({
  zoneId: z.string().uuid().nullable(),
  vehicle: z.enum(['motorbike', 'bicycle']),
  baseFareBdt: z.number().min(1).max(500),
  poishaPerKm: z.number().int().min(1).max(20_000),
  surgeCap: z.number().min(1).max(3),
  rainPremiumRate: z.number().min(0).max(1).optional(),
  stormPremiumRate: z.number().min(0).max(1).optional(),
  trafficBlockPoisha: z.number().int().min(0).max(10_000).optional(),
  active: z.boolean().optional(),
});

const FarePreviewInput = z.object({
  baseFareBdt: z.number().min(0).max(500),
  poishaPerKm: z.number().int().min(1).max(20_000),
  surgeCap: z.number().min(1).max(3),
});

const DemandQuery = z.object({
  zoneId: z.string().uuid().nullable().optional(),
  days: z.coerce.number().int().min(7).max(180).optional(),
  minDays: z.coerce.number().int().min(1).max(14).optional(),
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

    /* ---- A5: pricing ---------------------------------------------------- */

    /**
     * Every pricing rule, its live value, and where it came from.
     *
     * The same call the panel makes on load; `source` is per row because one screen
     * has to distinguish "no rule" from "a rule you paused", and both mean the
     * engine is using the compiled default.
     */
    pricing: async (context: RouteContext) => {
      const { role } = caller(context);
      return json({ data: await pricingSettings(deps.service) });
    },

    savePricing: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = PricingInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the pricing change is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await savePricingSetting(deps.service, role as Role, {
          key: param(context, 'key'),
          value: parsed.data.value,
          ...(parsed.data.active === undefined ? {} : { active: parsed.data.active }),
        }),
      );
    },

    /**
     * A preview writes nothing, so it is a POST purely because it carries a body.
     *
     * That matters: an operator who opens the preview and closes the tab has changed
     * no fare. A GET would be more honest about the semantics and could not carry
     * the proposed value without putting it in a URL that lands in every access log.
     */
    previewPricing: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = PricingPreviewInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the sample is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await pricingPreview(deps.service, role as Role, {
          key: param(context, 'key'),
          value: parsed.data.value,
          ...(parsed.data.distanceKm === undefined ? {} : { distanceKm: parsed.data.distanceKm }),
          ...(parsed.data.subtotalPoisha === undefined
            ? {}
            : { subtotalPoisha: parsed.data.subtotalPoisha }),
          ...(parsed.data.vehicle === undefined ? {} : { vehicle: parsed.data.vehicle }),
          ...(parsed.data.activeOrders === undefined
            ? {}
            : { activeOrders: parsed.data.activeOrders }),
          ...(parsed.data.activeRiders === undefined
            ? {}
            : { activeRiders: parsed.data.activeRiders }),
        }),
      );
    },

    /**
     * A5, second half: the zone × vehicle fare matrix (R36).
     *
     * `pricing` above changes the *settings* the engine reads — the fee, commission, tax.
     * This changes the numbers a delivery is priced from, per zone. An operator looking at
     * "why is delivery ৳92 here and ৳64 there" needs the resolved cell, not eleven globals.
     */
    fareMatrix: async (context: RouteContext) => {
      const { role } = caller(context);
      if (role !== 'admin') throw forbidden('only an admin may read the fare matrix');
      const [cells, live] = await Promise.all([
        listFareMatrix(deps.service),
        resolvedFare(deps.service, null, 'motorbike'),
      ]);
      return json({ cells, live });
    },

    saveFareMatrix: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = FareCellInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the fare cell is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(await saveFareCell(deps.service, role as Role, parsed.data));
    },

    previewFareMatrix: async (context: RouteContext) => {
      const { role } = caller(context);
      if (role !== 'admin') throw forbidden('only an admin may preview a fare cell');
      const parsed = FarePreviewInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('the sample is incomplete');
      return json(await previewFareCell(deps.service, parsed.data));
    },

    /**
     * A5, third piece: what the next week will need (R36).
     *
     * The forecast reads `0182`, pads the week and answers with the slots that are short. It
     * is an aggregated read — no customer, no address, no order id — so `admin` is the whole
     * of the permission it needs.
     */
    demand: async (context: RouteContext) => {
      const { role } = caller(context);
      if (role !== 'admin') throw forbidden('only an admin may read the demand forecast');
      const query = new URL(context.request.url).searchParams;
      const parsed = DemandQuery.safeParse({
        zoneId: query.get('zoneId') ?? undefined,
        days: query.get('days') ?? undefined,
        minDays: query.get('minDays') ?? undefined,
      });
      if (!parsed.success) {
        throw badRequest('the forecast window is not valid', [
          { path: 'days', message: 'between 7 and 180' },
        ]);
      }
      const forecast = await demandForecast(deps.service, {
        zoneId: parsed.data.zoneId ?? null,
        ...(parsed.data.days === undefined ? {} : { days: parsed.data.days }),
        ...(parsed.data.minDays === undefined ? {} : { minDays: parsed.data.minDays }),
      });
      return json({ forecast, advice: staffingAdvice(forecast) });
    },

    /* ---- A4: moderation ------------------------------------------------- */

    kycQueue: async (context: RouteContext) => {
      const { role } = caller(context);
      const status = param(context, 'status');
      const wanted =
        status && ['pending', 'approved', 'rejected'].includes(status)
          ? (status as 'pending' | 'approved' | 'rejected')
          : status
            ? null
            : 'pending';
      return json({ data: await kycQueue(deps.service, role as Role, wanted) });
    },

    decideKyc: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = KycDecisionInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the decision is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await decideKycSubmission(deps.service, role as Role, {
          id: param(context, 'id'),
          decision: parsed.data.decision,
          reason: parsed.data.reason,
        }),
      );
    },

    decideKycBulk: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = KycBulkInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the bulk decision is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await bulkDecideKyc(deps.service, role as Role, {
          ids: parsed.data.ids,
          decision: parsed.data.decision,
          reason: parsed.data.reason,
        }),
      );
    },

    menuFlags: async (context: RouteContext) => {
      const { role } = caller(context);
      return json({ data: await menuFlags(deps.service, role as Role) });
    },

    unlistItem: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = UnlistInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the reason is too short',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await unlistMenuItem(deps.service, role as Role, {
          itemId: param(context, 'id'),
          reason: parsed.data.reason,
        }),
      );
    },

    /* ---- A7's dispute half ---------------------------------------------- */

    disputes: async (context: RouteContext) => {
      const { role } = caller(context);
      const url = new URL(context.request.url);
      return json({
        data: await listDisputes(deps.service, role as Role, {
          status: url.searchParams.get('status'),
          before: url.searchParams.get('before'),
          limit: Number(url.searchParams.get('limit') ?? 50) || 50,
        }),
      });
    },

    moveDispute: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = DisputeMoveInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the move is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await advanceDispute(deps.service, role as Role, {
          id: param(context, 'id'),
          status: parsed.data.status,
          resolution: parsed.data.resolution,
        }),
      );
    },

    /* ---- A6: cash ------------------------------------------------------- */

    remittances: async (context: RouteContext) => {
      const { role } = caller(context);
      return json({ data: await pendingRemittances(deps.service, role as Role) });
    },

    decideRemittance: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = RemittanceInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the decision is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await decideRemittance(deps.service, role as Role, {
          id: param(context, 'id'),
          decision: parsed.data.decision,
          reason: parsed.data.reason,
        }),
      );
    },

    /**
     * A rider's own outstanding cash, so the app can explain the lock before the
     * shift button is drawn. A rider may read their own; an admin may read anyone's.
     */
    riderCash: async (context: RouteContext) => {
      const { uid, role } = caller(context);
      const wanted = param(context, 'uid');
      if (role !== 'admin' && wanted !== uid) throw forbidden('that is not your cash');
      return json(await riderCash(deps.service, wanted));
    },

    /* ---- promotions ----------------------------------------------------- */

    savePromo: async (context: RouteContext) => {
      const { role } = caller(context);
      const parsed = PromoInputBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the promotion is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await savePromo(deps.service, role as Role, {
          id: parsed.data.id ?? null,
          storeId: parsed.data.storeId,
          discountPct: parsed.data.discountPct,
          startsAt: parsed.data.startsAt,
          endsAt: parsed.data.endsAt,
          maxDiscountPoisha: parsed.data.maxDiscountPoisha ?? null,
          active: parsed.data.active ?? true,
        }),
        { status: parsed.data.id ? 200 : 201 },
      );
    },

    /** What this account may do, so the page can hide what it cannot. */
    rbac: async (context: RouteContext) => {
      const { uid, role } = caller(context);
      return json({ uid, role, capabilities: capabilitiesFor(role) });
    },
  };
}
