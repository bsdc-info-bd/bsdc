/**
 * The rider's queue over HTTP — R44, `0194`.
 *
 *   GET  /batch/:id/offers     how many times these bags have been offered, and by whom
 *   POST /batch/:id/redispatch re-offer them to the next rider (service token)
 *   POST /batch/:id/rewind     give them back to the board            (service token)
 *   GET  /me/route             what the rider is carrying, with the notes
 *
 * `redispatch` and `rewind` are the platform's acts, not the rider's, so they are
 * unauthenticated at the token layer and guarded by the shared secret the same way `/assign`
 * and `/offers/sweep` are. The role check that matters — "is this rider carrying this bag" —
 * is inside `rider_route`.
 */
import { badRequest, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { offersSoFar, redispatch, rewind } from '../services/rider-queue.js';

const RedispatchBody = z.object({
  riderUid: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(5).max(500),
  ttlSeconds: z.number().int().min(10).max(300).optional(),
});

const RewindBody = z.object({
  reason: z.string().trim().min(5).max(500),
});

async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

/** The shared secret, compared in constant-ish time because a length leak is still a leak. */
function serviceCall(context: RouteContext, deps: Deps): void {
  const presented = context.request.headers.get('X-Internal-Secret') ?? '';
  const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
  if (expected.length === 0 || presented.length !== expected.length) {
    throw badRequest('this route is for the platform, not a phone');
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) throw badRequest('this route is for the platform, not a phone');
}

export function queueRoutes(deps: Deps) {
  const db = () => deps.service;

  return {
    async offers(context: RouteContext): Promise<Response> {
      const attempts = await offersSoFar(db(), param(context, 'id'));
      return json(
        {
          offers: attempts,
          remaining: Math.max(4 - attempts, 0),
          line:
            attempts >= 4
              ? 'These bags have been offered four times — send them back to the board.'
              : `${attempts} offer${attempts === 1 ? '' : 's'} so far.`,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },

    async redispatch(context: RouteContext): Promise<Response> {
      serviceCall(context, deps);
      const parsed = RedispatchBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('give the next rider and a reason');
      const result = await redispatch(db(), {
        batchId: param(context, 'id'),
        nextRiderUid: parsed.data.riderUid,
        reason: parsed.data.reason,
        ttlSeconds: parsed.data.ttlSeconds,
        now: Date.now(),
      });
      return json(result, { status: 201, headers: { 'cache-control': 'no-store' } });
    },

    async rewind(context: RouteContext): Promise<Response> {
      serviceCall(context, deps);
      const parsed = RewindBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('say why the batch is being unwound');
      const result = await rewind(db(), param(context, 'id'), parsed.data.reason);
      return json(result, { status: 200, headers: { 'cache-control': 'no-store' } });
    },

    async route(context: RouteContext): Promise<Response> {
      const uid = context.auth?.uid;
      if (!uid) throw badRequest('sign in first');
      const raw = await db().rpc<{ count: number | string; orders: unknown[] | null }>('rider_route', {
        p_rider_uid: uid,
      });
      const orders = raw?.orders ?? [];
      const count = Number(raw?.count ?? orders.length);
      return json(
        {
          count,
          orders,
          line: count === 0 ? 'No bags right now.' : `${count} bag${count === 1 ? '' : 's'} — oldest first.`,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },
  };
}
