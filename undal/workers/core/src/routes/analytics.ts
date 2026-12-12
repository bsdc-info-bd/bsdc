/**
 * Analytics and reconciliation routes — R41.
 *
 *   GET  /admin/analytics/revenue?from=&to=      revenue by day and zone
 *   GET  /admin/analytics/stores?from=&to=       the kitchen league table
 *   GET  /admin/analytics/retention?weeks=       weekly cohorts
 *   GET  /admin/outbox                            queue health and the dead letters
 *   GET  /admin/jobs                              job leases, held or not
 *   GET  /admin/settlements                       the settlement runs
 *   POST /admin/settlements                       settle a window (finance)
 *
 * Every one of them is a read except the last, and the last is the only place an operator can
 * create a financial artefact. It is therefore the only one that requires `payouts.pay` — the
 * scope that already means "this person may act on money" — rather than a new scope invented
 * for one button.
 *
 * The window comes from the query string and is validated in `readWindow`: a report that
 * silently defaults to "all time" is a report that times out on the morning it is needed.
 */
import { badRequest, forbidden, json, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  deadLetters,
  leases,
  outboxHealth,
  readWindow,
  retention,
  revenue,
  settle,
  settlementRuns,
  stores,
} from '@undal/shared-ops/analytics';
import { requireScope, staffMember, type StaffMember } from '@undal/shared-ops/governance';

const WindowQuery = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

const StoreQuery = WindowQuery.extend({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const RetentionQuery = z.object({
  weeks: z.coerce.number().int().min(1).max(26).optional(),
});

const SettleBody = WindowQuery;

/** The caller, resolved through the staff table so a customer token cannot reach these. */
async function staff(context: RouteContext, deps: Deps): Promise<StaffMember> {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in to read the platform');
  const member = await staffMember(deps.service, uid, { strict: true });
  // `strict` already threw for a non-staff account; this narrows the type without a cast, so a
  // future change to `staffMember`'s strictness cannot silently hand a `null` to `requireScope`.
  if (!member) throw forbidden('this account is not a staff account');
  return member;
}

function windowFrom(query: Record<string, string | undefined>) {
  const parsed = WindowQuery.safeParse({
    ...(query['from'] ? { from: query['from'] } : {}),
    ...(query['to'] ? { to: query['to'] } : {}),
  });
  if (!parsed.success) throw badRequest('those dates are not dates');
  return readWindow(parsed.data.from ?? null, parsed.data.to ?? null);
}

export function analyticsRoutes(deps: Deps) {
  return {
    /** `GET /admin/analytics/revenue` — what the platform earned, day by day and zone by zone. */
    revenue: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'reconciliation.read');
      const query = Object.fromEntries(context.url.searchParams);
      return json(await revenue(deps.service, windowFrom(query)), { private: true });
    },

    /** `GET /admin/analytics/stores` — the league table, with the median accept time. */
    stores: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'reconciliation.read');
      const query = Object.fromEntries(context.url.searchParams);
      const parsed = StoreQuery.safeParse(query);
      if (!parsed.success) throw badRequest('that filter is not valid');

      const rows = await stores(deps.service, windowFrom(query));
      const limit = parsed.data.limit ?? rows.length;
      return json({ stores: rows.slice(0, limit) }, { private: true });
    },

    /** `GET /admin/analytics/retention` — whether the platform is growing or buying its orders. */
    retention: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'reconciliation.read');
      const parsed = RetentionQuery.safeParse(Object.fromEntries(context.url.searchParams));
      if (!parsed.success) throw badRequest('weeks is a number between 1 and 26');
      return json({ cohorts: await retention(deps.service, parsed.data.weeks ?? 8) }, { private: true });
    },

    /**
     * `GET /admin/outbox` — the queue, its health, and everything it gave up on.
     *
     * One request rather than two, because the two are read together: a health line saying
     * "dead: 3" is useless without the three.
     */
    outbox: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'audit.read');
      const [health, letters] = await Promise.all([
        outboxHealth(deps.service),
        deadLetters(deps.service),
      ]);
      return json({ health, deadLetters: letters }, { private: true });
    },

    /** `GET /admin/jobs` — every lease, so "the sweep stopped" has an answer that is a row. */
    jobs: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'audit.read');
      return json({ leases: await leases(deps.service) }, { private: true });
    },

    settlements: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'payouts.read');
      return json({ runs: await settlementRuns(deps.service) }, { private: true });
    },

    /**
     * `POST /admin/settlements` — freeze a window.
     *
     * Requires `payouts.pay`: this is an operator creating the artefact finance reconciles
     * against, and the person who may send money is the person trusted to state what is owed.
     * A window that is already settled is a 200 with `created: false`, not an error — the second
     * click after a click that did not seem to land is the correct thing to do.
     */
    settle: async (context: RouteContext) => {
      const member = await staff(context, deps);
      requireScope(member, 'payouts.pay');

      const parsed = SettleBody.safeParse(await context.request.json().catch(() => ({})));
      if (!parsed.success) throw badRequest('a settlement needs two dates');

      const window = readWindow(parsed.data.from ?? null, parsed.data.to ?? null);
      const id = await settle(deps.service, window, member.uid);

      return json(
        {
          created: id !== null,
          id,
          window,
          message:
            id === null
              ? 'that window is already settled; the run above is the statement of record'
              : 'settled',
        },
        { private: true },
      );
    },
  };
}
