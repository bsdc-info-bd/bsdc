/**
 * The invitation programme over HTTP — R44, `0193`.
 *
 *   GET  /me/referral            the code, the terms and the share line   (replaces R40's)
 *   GET  /me/referral/pending    who the customer is still waiting on
 *   GET  /me/streak              consecutive weeks and the lifetime totals
 *   GET  /admin/referrals/held   the review queue                         (support)
 *   POST /admin/referrals/:id/decide  release or void one               (support)
 *
 * `/me/referral` keeps R40's path and its `POST` so an installed app keeps working; the
 * `GET` grows the fields the card needs. That is a deliberate compatibility choice rather
 * than laziness: an APK in the field cannot be updated on the day the campaign launches, and
 * a path change would show every existing customer an empty invitation screen.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { decide, heldQueue, pending, redeem, status, streak, terms } from '@undal/shared-ops/referrals';

const DecideBody = z.object({
  release: z.boolean(),
  note: z.string().trim().max(200).default(''),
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

export function referralRoutes(deps: Deps) {
  // `deps.service` is read *inside* each handler, not here: the feature registry builds every
  // router against a sentinel deps to enumerate routes, and touching a client at construction
  // time would make listing the routes require a database.
  const db = () => deps.service;

  return {
    /** The card. `terms` is beside `status` so a client with no invitee yet still renders. */
    async card(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const [card, offer] = await Promise.all([status(db(), uid), terms(db())]);
      return json(
        {
          ...card,
          // The live campaign, even when the customer is capped: knowing the offer is what
          // makes a capped customer come back next month rather than delete the app.
          terms: offer.active ? offer : card.terms,
        },
        { headers: { 'cache-control': 'private, max-age=60' } },
      );
    },

    async pendingInvitations(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const rows = await pending(db(), uid);
      const due = rows.filter((row) => row.reminderDue).length;
      return json(
        {
          invitations: rows,
          count: rows.length,
          remindersDue: due,
          // One sentence for the empty state, decided here so three screens agree.
          line:
            rows.length === 0
              ? 'Nobody is waiting on your invitation right now.'
              : due > 0
                ? `${due} friend${due === 1 ? '' : 's'} have not ordered yet — a nudge helps.`
                : `${rows.length} invitation${rows.length === 1 ? '' : 's'} waiting on a first order.`,
        },
        { headers: { 'cache-control': 'private, max-age=60' } },
      );
    },

    async streak(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const row = await streak(db(), uid);
      return json(row, { headers: { 'cache-control': 'private, max-age=300' } });
    },

    async redeem(context: RouteContext): Promise<Response> {
      // 300, not 40: what a customer pastes is sometimes the whole share line, and refusing
      // it because the sentence is long would refuse the one thing the share button produces.
      const parsed = z
        .object({ code: z.string().trim().min(4).max(300) })
        .safeParse(await body(context));
      if (!parsed.success) throw badRequest('give the invitation code you were sent');
      uidOf(context);
      const result = await redeem(db(), parsed.data.code);
      return json(result, { status: result.underReview ? 202 : 201 });
    },

    async held(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const rows = await heldQueue(db(), uid);
      return json(
        {
          referrals: rows,
          count: rows.length,
          // The queue's own sentence: what an agent should do first, not just how many.
          line:
            rows.length === 0
              ? 'Nothing is waiting on a review.'
              : `${rows.length} invitation${rows.length === 1 ? '' : 's'} held — start with the highest risk.`,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },

    async decide(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const parsed = DecideBody.safeParse(await body(context));
      if (!parsed.success) throw badRequest('say whether to release the invitation');
      const result = await decide(
        db(),
        uid,
        param(context, 'id'),
        parsed.data.release,
        parsed.data.note,
      );
      return json(result, { status: 200, headers: { 'cache-control': 'no-store' } });
    },
  };
}
