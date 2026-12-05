/**
 * The rider's money over HTTP — R44, `0196`.
 *
 *   GET  /me/earnings              balance, this week against the cap, every penalty
 *   GET  /penalty-rules            the catalogue, public to any signed-in rider
 *   POST /penalties/:id/dispute    the rider's own argument            (rider)
 *   GET  /admin/disputes           the open queue                      (admin)
 *   POST /admin/disputes/:id/decide  uphold or waive                   (admin)
 *   POST /admin/penalties          raise one by hand                   (admin)
 *
 * Every route that reads a rider's money reads it for **the caller's own uid**, taken from
 * the session. There is no `?riderUid=` anywhere in this file, and there cannot be: a
 * parameter like that is the shape of the bug where one rider reads another's fines.
 *
 * The two admin writes are here rather than in `core` because the money they touch is the
 * rider's, and the rider's ledger is read by this worker. Splitting the read and the write
 * across two deployments would mean two caches of the same balance by lunchtime.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  decideDispute,
  disputePenalty,
  openDisputes,
  penaltyRules,
  raisePenalty,
  statement,
} from '../services/rider-money.js';

const DisputeBody = z.object({
  body: z.string().trim().min(10).max(800),
});

const DecideBody = z.object({
  waive: z.boolean(),
  note: z.string().trim().min(5).max(400),
});

const RaiseBody = z.object({
  riderUid: z.string().trim().min(1).max(128),
  rule: z.string().trim().regex(/^[a-z][a-z0-9_]{3,39}$/),
  amountPoisha: z.number().int().positive().max(50000),
  reason: z.string().trim().min(15).max(400),
  orderId: z.string().uuid().optional(),
  shiftId: z.string().uuid().optional(),
});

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

export function riderMoneyRoutes(deps: Deps) {
  const db = () => deps.service;

  return {
    async earnings(context: RouteContext): Promise<Response> {
      const view = await statement(db(), uidOf(context));
      return json(view, { headers: { 'cache-control': 'private, no-store' } });
    },

    async rules(context: RouteContext): Promise<Response> {
      const rules = await penaltyRules(db());
      return json(
        {
          rules,
          count: rules.length,
          // The catalogue's own sentence, so a rider is told what the list is for.
          line: 'Every reason a penalty can be raised, and how much it can be.',
        },
        { headers: { 'cache-control': 'private, max-age=3600' } },
      );
    },

    async dispute(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = DisputeBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('say what happened, in at least ten characters');
      const result = await disputePenalty(db(), {
        penaltyId: param(context, 'id'),
        actorUid: uid,
        body: parsed.data.body,
      });
      return json(result, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    async queue(context: RouteContext): Promise<Response> {
      const rows = await openDisputes(db());
      return json(
        {
          disputes: rows,
          count: rows.length,
          line:
            rows.length === 0
              ? 'No disputes waiting.'
              : `${rows.length} dispute${rows.length === 1 ? '' : 's'} — oldest first.`,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },

    async decide(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = DecideBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('write a sentence the rider will read');
      const result = await decideDispute(db(), {
        disputeId: param(context, 'id'),
        actorUid: uid,
        waive: parsed.data.waive,
        note: parsed.data.note,
      });
      return json(result, { status: 200, headers: { 'cache-control': 'no-store' } });
    },

    async raise(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = RaiseBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest('give the rider, the reason, the amount and what happened');
      }
      const result = await raisePenalty(db(), {
        riderUid: parsed.data.riderUid,
        rule: parsed.data.rule,
        amountPoisha: parsed.data.amountPoisha,
        reason: parsed.data.reason,
        actorUid: uid,
        orderId: parsed.data.orderId,
        shiftId: parsed.data.shiftId,
      });
      return json(result, { status: 201, headers: { 'cache-control': 'no-store' } });
    },
  };
}
