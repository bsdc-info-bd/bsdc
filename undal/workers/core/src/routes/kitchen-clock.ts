/**
 * The kitchen's clock over HTTP — R44, `0194`.
 *
 *   GET   /vendor/stores/:id/clock      which live orders are behind, worst first
 *   PATCH /vendor/orders/:id/prep       move the promise, with a reason
 *   GET   /orders/:id/rider-note        the note as the rider will read it
 *   PUT   /orders/:id/rider-note        write it, before the bag moves
 *
 * The prep route is a `PATCH` on the order rather than a `POST /prep-bumps`, because what a
 * caller is doing is changing one field of an existing resource, and the history the database
 * keeps is the audit trail rather than the resource itself. It takes the actor's uid from the
 * session and passes it into the RPC, which is where the "only the kitchen" rule lives — this
 * route's role check is the fast path, not the guard.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  PREP_BUMP_LIMIT,
  PREP_MINUTES_MAX,
  PREP_MINUTES_MIN,
  PREP_NOTIFY_THRESHOLD,
  bumpPrep,
  kitchenClock,
  setRiderNote,
} from '../services/kitchen-clock.js';

const PrepBody = z.object({
  minutes: z.number().int().min(PREP_MINUTES_MIN).max(PREP_MINUTES_MAX),
  reason: z.string().trim().min(5, 'explain the change in five characters or more').max(300),
});

const NoteBody = z.object({
  note: z.string().max(240),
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

export function kitchenClockRoutes(deps: Deps) {
  const db = () => deps.service;

  return {
    async clock(context: RouteContext): Promise<Response> {
      const clock = await kitchenClock(db(), param(context, 'id'));
      return json(
        {
          ...clock,
          // The rules, beside the numbers, because the screen shows "you may change this
          // three times" next to the button rather than after the third refusal.
          limits: {
            maxBumps: PREP_BUMP_LIMIT,
            notifyFromMinutes: PREP_NOTIFY_THRESHOLD,
            minMinutes: PREP_MINUTES_MIN,
            maxMinutes: PREP_MINUTES_MAX,
          },
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },

    async bump(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = PrepBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'give the new time and a reason');
      }
      const result = await bumpPrep(db(), {
        orderId: param(context, 'id'),
        actorUid: uid,
        minutes: parsed.data.minutes,
        reason: parsed.data.reason,
      });
      return json(result, { status: 200, headers: { 'cache-control': 'no-store' } });
    },

    /**
     * The note, from the customer's side.
     *
     * Reading it back matters: the customer types "blue gate" into a checkout and the app
     * should show them exactly what the rider will see, including the empty case, rather than
     * a blank field that might mean "saved as empty" or "not saved at all".
     */
    async getNote(context: RouteContext): Promise<Response> {
      const { data } = await db().select<Array<{ rider_note: string; status: string }>>('undal_orders', {
        columns: 'rider_note,status',
        filter: { id: `eq.${param(context, 'id')}` },
        limit: 1,
      });
      const row = (data ?? [])[0];
      const editable = row ? !['picked_up', 'on_the_way', 'delivered', 'cancelled', 'refunded'].includes(row.status) : false;
      return json(
        {
          note: row?.rider_note ?? '',
          editable,
          line: editable
            ? 'The rider sees this when they open your order.'
            : 'The rider already has your order, so this can no longer be changed.',
        },
        { headers: { 'cache-control': 'private, no-store' } },
      );
    },

    async putNote(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = NoteBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('keep the note under 240 characters');
      const result = await setRiderNote(db(), {
        orderId: param(context, 'id'),
        actorUid: uid,
        note: parsed.data.note,
      });
      return json(result, { status: 200, headers: { 'cache-control': 'no-store' } });
    },
  };
}
