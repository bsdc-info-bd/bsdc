/**
 * Dispatch routes — 03-api-contracts §6.
 *
 * Three of these are `service` calls (the platform dispatching to itself) and
 * three are rider calls. That split is the whole authorisation model:
 *
 *   * **`/assign` and `/batch/plan` are the platform's.** A rider who could call
 *     `/assign` could assign themselves any order in the city; a vendor who could
 *     could starve a rival's kitchen of riders. They are guarded by
 *     `UNDAL_INTERNAL_SECRET`, the same pattern as the realtime tick.
 *   * **`/offers/:id/accept` and `/reject` are the rider's**, and the database
 *     re-checks ownership anyway. The route's role gate is a courtesy that saves a
 *     round trip, not the enforcement.
 *   * **`/pickup/verify` hashes the code before it leaves the Worker.** The token a
 *     phone scans is never sent to the database in the clear — the column holds a
 *     hash, so the comparison has to happen over hashes, and doing it here means a
 *     compromised Postgres log cannot be replayed at a vendor's counter.
 */
import {
  badRequest,
  businessRule,
  forbidden,
  json,
  param,
  type RouteContext,
} from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  acceptOffer,
  assignOrder,
  completeDelivery,
  currentOffer,
  rejectOffer,
  translateDatabaseError,
  verifyPickup,
} from '../services/assignment.js';
import { planForOrders } from '../services/batching.js';
import {
  acceptBatch,
  currentBatchOffer,
  offerBatch,
  rejectBatch,
} from '../services/batch-offers.js';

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

/** Constant-time comparison, so the secret cannot be discovered a byte at a time. */
function secretsMatch(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < presented.length; index += 1) {
    diff |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

function assertService(context: RouteContext, deps: Deps): void {
  const secret = deps.env.UNDAL_INTERNAL_SECRET;
  if (!secret) throw forbidden('this Worker has no dispatch secret configured');
  const presented =
    context.request.headers.get('X-Internal-Secret') ??
    (context.request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secretsMatch(presented, secret)) throw forbidden('the dispatch secret is wrong');
}

/** Hex SHA-256, matching `undal_orders.qr_token_hash` and `checkout.ts`. */
export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const AssignBody = z.object({
  orderId: z.string().uuid(),
  /** Riders whose offer already expired for this order. Skipped, not penalised. */
  alreadyOffered: z.array(z.string()).max(20).optional(),
  /** Riders who actively declined. Offered last, never skipped. */
  declined: z.array(z.string()).max(20).optional(),
});

const AcceptBody = z.object({}).default({});

const RejectBody = z.object({
  reason: z.string().min(3).max(500),
});

const PlanBody = z.object({
  orderIds: z.array(z.string().uuid()).min(1).max(20),
  vehicle: z.enum(['motorbike', 'bicycle']).optional(),
});

/**
 * A batch offer.
 *
 * The candidate pool is passed in by the caller rather than read here, because dispatch
 * already has it: the sweep builds it every minute for singleton offers, and a second read
 * would rank against a slightly later snapshot than the plan was made from.
 */
const OfferBody = z.object({
  orderIds: z.array(z.string().uuid()).min(2).max(3),
  vehicle: z.enum(['motorbike', 'bicycle']),
  totalKm: z.number().min(0).max(100),
  savedKm: z.number().min(0).max(100),
  alreadyOffered: z.array(z.string()).max(100).optional(),
  candidates: z
    .array(
      z.object({
        riderUid: z.string().min(1).max(100),
        distanceToStoreKm: z.number().min(0).max(50),
        activeOrders: z.number().int().min(0).max(10),
        completedOrders: z.number().int().min(0),
        rating: z.number().min(0).max(5),
        ratingCount: z.number().int().min(0),
        minutesSinceLastDelivery: z.number().min(0).nullable(),
        recentlyRejected: z.boolean(),
        vehicle: z.enum(['motorbike', 'bicycle']),
      }),
    )
    .min(1)
    .max(200),
});

const PickupBody = z.object({
  orderId: z.string().uuid(),
  qrToken: z.string().min(1).max(200),
});

/**
 * `POST /dropoff/verify` — R42 widened this body.
 *
 * `proof` is optional so a rider whose app has not been updated still completes a cheap
 * delivery (the trigger allows `none` for one), but when it is present it is filed
 * *before* the ledger: the sequence is evidence, then transition, then money. A body
 * that carried the proof untouched until after `complete_delivery` would fail the guard
 * with a 422 that no amount of retrying could fix.
 */
const DropoffBody = z.object({
  orderId: z.string().uuid(),
  proof: z
    .object({
      kind: z.enum(['photo', 'pin', 'signature', 'none']),
      photoUrl: z.string().url().or(z.literal('')).default(''),
      signatureUrl: z.string().url().or(z.literal('')).default(''),
      pinOk: z.boolean().default(false),
      note: z.string().max(200).default(''),
    })
    .optional(),
});

export function dispatchRoutes(deps: Deps) {
  return {
    /**
     * `POST /assign` — pick a rider and offer.
     *
     * The ranking is returned with the offer. It is not something a rider sees; it
     * is what makes "why did Saiful get this one" answerable to the dispatcher who
     * asks, and what an audit reads when a rider claims they were never offered.
     */
    assign: async (context: RouteContext) => {
      assertService(context, deps);
      const parsed = AssignBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give the order to dispatch',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      try {
        const result = await assignOrder(deps.service, {
          orderId: parsed.data.orderId,
          ...(parsed.data.alreadyOffered ? { alreadyOffered: parsed.data.alreadyOffered } : {}),
          ...(parsed.data.declined ? { declined: parsed.data.declined } : {}),
          now: deps.now(),
        });

        // Push after the offer exists. A push that fails does not unmake the
        // offer: the app polls on foreground, and the 60 s timer is the truth.
        await notify(deps, result.offer.riderUid, 'dispatch_offer', {
          assignmentId: result.offer.assignmentId,
          orderId: result.offer.orderId,
          expiresAt: result.offer.expiresAt,
          pickupEtaMinutes: String(result.offer.pickupEtaMinutes),
        });

        return json(
          {
            riderId: result.offer.riderUid,
            score: result.offer.score,
            etaMinutes: result.offer.pickupEtaMinutes,
            assignmentId: result.offer.assignmentId,
            expiresAt: result.offer.expiresAt,
            ranking: result.ranking,
            excluded: result.excluded,
          },
          { status: 201, private: true },
        );
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /** `POST /offers/:id/accept` — the rider takes the bag. */
    accept: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const assignmentId = param(context, 'id');
      AcceptBody.parse(await body(context));

      try {
        const result = await acceptOffer(deps.service, assignmentId, riderUid, deps.now());
        return json(result, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /**
     * `POST /offers/:id/reject` — with the §4.5 guard.
     *
     * A `422` here is the brief's own sentence: "another rider must be available".
     * The database raises it and `translateDatabaseError` turns P0001 into a 409,
     * so this route translates the guard's own message explicitly rather than
     * letting it become a generic conflict: it is a business rule, not a state
     * conflict, and the client's copy differs.
     *
     * This sentence is `empty.riders` in the shared catalogue — the state a rider
     * reaches when declining is the state a customer reaches when nobody is
     * online, and the empty-state gate (`shared-ui/src/empty-states.ts`) records
     * it here so it is not rediscovered as an orphan.
     */
    reject: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const assignmentId = param(context, 'id');

      const parsed = RejectBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give a reason for declining (at least three characters)',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      try {
        const result = await rejectOffer(deps.service, {
          assignmentId,
          riderUid,
          reason: parsed.data.reason.trim(),
          now: deps.now(),
        });
        return json(result, { private: true });
      } catch (error) {
        const text = String((error as { detail?: unknown }).detail ?? error);
        // The guard is a business rule, not a state conflict: the brief's own
        // sentence belongs on the rider's screen, and a 409 would send the app
        // looking for a state it can retry.
        if (/another rider must be available/i.test(text)) {
          throw businessRule('another rider must be available before you can decline');
        }
        translateDatabaseError(error);
      }
    },

    /** `GET /offers/current` — the rider's live offer, for resuming the app. */
    current: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const offer = await currentOffer(deps.service, riderUid);
      return json({ offer }, { private: true });
    },

    /** `POST /batch/plan` — compatible orders, one vehicle. */
    batchPlan: async (context: RouteContext) => {
      assertService(context, deps);
      const parsed = PlanBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give the orders to plan',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      try {
        const plan = await planForOrders(deps.service, {
          orderIds: parsed.data.orderIds,
          now: deps.now(),
          ...(parsed.data.vehicle ? { vehicle: parsed.data.vehicle } : {}),
        });
        return json(plan, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /**
     * `POST /batch/offer` — hand a planned batch to one rider (R36).
     *
     * The platform's, like `/assign`: a rider who could choose their own batch would take
     * the two orders that share a street and leave the third. The planner's result is
     * passed in rather than recomputed, so the plan an operator saw is the plan offered —
     * a second planning pass could pick a different group from the same orders.
     */
    batchOffer: async (context: RouteContext) => {
      assertService(context, deps);
      const parsed = OfferBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give the plan, the vehicle and a rider pool to choose from',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      try {
        const offer = await offerBatch(deps.service, {
          orderIds: parsed.data.orderIds,
          vehicle: parsed.data.vehicle,
          totalKm: parsed.data.totalKm,
          savedKm: parsed.data.savedKm,
          candidates: parsed.data.candidates,
          ...(parsed.data.alreadyOffered ? { alreadyOffered: parsed.data.alreadyOffered } : {}),
          now: deps.now(),
        });
        return json(offer, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /** `POST /batch/:id/accept` — a rider takes the whole batch. */
    batchAccept: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const parsed = AcceptBody.safeParse(await body(context).catch(() => ({})));
      if (!parsed.success) throw badRequest('the accept body is not valid');
      try {
        return json(await acceptBatch(deps.service, param(context, 'id'), riderUid, deps.now()), {
          private: true,
        });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /** `POST /batch/:id/reject` — and the orders go back to the board. */
    batchReject: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const parsed = RejectBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest('say why, in one line', [{ path: 'reason', message: 'required' }]);
      }
      try {
        return json(
          await rejectBatch(deps.service, param(context, 'id'), riderUid, parsed.data.reason.trim(), deps.now()),
          { private: true },
        );
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /** `GET /batch/current` — the rider's live batch, for resuming the app. */
    batchCurrent: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      return json({ offer: await currentBatchOffer(deps.service, riderUid) }, { private: true });
    },

    /**
     * `POST /pickup/verify` — the QR handshake.
     *
     * The token is hashed here and never stored or logged in the clear. A `409`
     * carries `code`, so the screen can say "expired — ask the vendor to rescan"
     * rather than a generic failure; the three failure modes need three different
     * actions from the rider.
     */
    pickupVerify: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const parsed = PickupBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'scan the vendor’s pickup code',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      try {
        const result = await verifyPickup(deps.service, {
          orderId: parsed.data.orderId,
          riderUid,
          tokenHash: await sha256(parsed.data.qrToken),
          now: deps.now(),
        });

        if (!result.ok) {
          return json(
            {
              error: {
                code: 'STATE_CONFLICT',
                message: result.message,
                requestId: context.requestId,
                fields: [{ path: 'qrToken', message: result.code }],
              },
              code: result.code,
            },
            { status: 409, private: true },
          );
        }
        return json({ ok: true, code: result.code }, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /**
     * `POST /offers/sweep` — expire the offers whose 60 s ran out.
     *
     * Called by `realtime`'s minute tick, which is the platform's only clock. The
     * return value is the *work*: the order ids that now need re-dispatching. A
     * sweep that expired an offer and said nothing would leave the order in
     * `ready` until a human noticed.
     */
    sweep: async (context: RouteContext) => {
      assertService(context, deps);
      const rows = await deps.service.rpc<Array<{ order_id: string; rider_uid: string }>>(
        'expire_stale_offers',
        { p_now: new Date(deps.now()).toISOString() },
      );
      const expired = rows ?? [];

      // R36/R37: the same tick is the only clock the platform has, so the other two sweeps
      // that need one run here rather than in a second cron. Both return *work*, not counts.
      //
      // Batch offers: an unanswered batch of two orders holds both for sixty seconds, and
      // nothing else on the platform knows it lapsed.
      const batches = await deps.service.rpc<number>('expire_batch_offers', {
        p_now: new Date(deps.now()).toISOString(),
      });
      const batchesExpired = typeof batches === 'number' ? batches : Number(batches ?? 0);

      // Scheduled orders: releasing is what turns tomorrow's order into today's dispatch.
      // Without this the order sits `confirmed` with a slot that has already passed, and the
      // customer watches a spinner through their delivery window.
      const released = await deps.service.rpc<Array<string>>('release_scheduled_orders', {
        p_now: new Date(deps.now()).toISOString(),
      });
      const releasedIds = Array.isArray(released) ? released : [];

      return json(
        {
          expired: expired.length,
          // Only the orders that are now unassigned need a new offer; the rest
          // belong to a rider whose accept beat the sweep.
          needsRedispatch: expired.map((row) => row.order_id),
          batchesExpired,
          released: releasedIds,
        },
        { private: true },
      );
    },

    /**
     * `POST /dropoff/verify` — delivered, and the ledger.
     *
     * Returns the three numbers the rider's end-of-delivery screen shows:
     * cash collected, what they earned, and what the vendor nets. A delivery that
     * cannot write its ledger is a 500 the platform must see, not a 200 that
     * quietly paid nobody.
     */
    dropoffVerify: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const parsed = DropoffBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give the order being delivered',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      try {
        // Evidence first. The guard trigger refuses `delivered` without a proof row, and
        // it is the trigger that decides what counts — not this route.
        if (parsed.data.proof) {
          await deps.service.rpc<string>('record_delivery_proof', {
            p_order_id: parsed.data.orderId,
            p_rider_uid: riderUid,
            p_kind: parsed.data.proof.kind,
            p_photo_url: parsed.data.proof.photoUrl,
            p_signature_url: parsed.data.proof.signatureUrl,
            p_pin_ok: parsed.data.proof.pinOk,
            p_note: parsed.data.proof.note,
          });
        }
        const result = await completeDelivery(deps.service, {
          orderId: parsed.data.orderId,
          riderUid,
          now: deps.now(),
        });
        await notify(deps, riderUid, 'delivered', {
          orderId: parsed.data.orderId,
          codCollectedPoisha: String(result.codCollectedPoisha),
        });
        return json(result, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },
  };
}

/**
 * Push a data-only notification, and never fail the request because of it.
 *
 * The brief's FCM contract is `{ uid, type, data }` with no `notification` field.
 * A `dispatch_offer` that arrives as an OS banner is an offer a rider taps and
 * then has to wait for an app launch; as a data message it wakes the service
 * worker and the offer screen is already there.
 */
async function notify(
  deps: Deps,
  uid: string,
  type: string,
  data: Record<string, string>,
): Promise<void> {
  const binding = deps.env.NOTIFICATIONS;
  if (!binding) return;
  try {
    await binding.fetch('https://notifications.internal/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // `/send` is secret-guarded even over a service binding: a route that can
        // put arbitrary data on any user's phone is worth more than the binding's
        // convenience. Without this header an offer push is a silent 403.
        ...(deps.env.UNDAL_INTERNAL_SECRET
          ? { 'X-Internal-Secret': deps.env.UNDAL_INTERNAL_SECRET }
          : {}),
      },
      body: JSON.stringify({ uid, type, data: { ...data, type } }),
    });
  } catch {
    // Deliberately swallowed. See the doc comment.
  }
}
