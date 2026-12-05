/**
 * The rider's courier routes — R42.
 *
 * Five routes, and each exists because the *database* is where the rule lives and an app
 * cannot be trusted to obey one it never asked about:
 *
 *   * `GET /delivery/:orderId/proof-rules` — what this order will accept as evidence.
 *     The rider app asks before it draws the "Complete" button, so the button that
 *     appears is the button the trigger will take. A client that guessed "photo is
 *     fine" on a ৳4,000 order would walk away and get a 422.
 *   * `POST /delivery/:orderId/pin` — check the four digits the customer read out. The
 *     count of misses is stored, five is a support case, and the answer is a boolean
 *     rather than a proof: a rider who mistyped must be able to try again, and a
 *     `record_delivery_proof` that refused on a wrong digit would have already written
 *     a row nobody wants.
 *   * `POST /delivery/:orderId/proof` — file the photo, the signature or the confirmed
 *     PIN. Idempotent on the order, because the phone retries.
 *   * `POST /dropoff` — now takes the proof as part of the body and files it *before*
 *     `complete_delivery`, so a rider who taps once on a bad connection still has one
 *     path to the ledger rather than two.
 *   * `GET /shifts` and `POST /shifts/:id/book` — the bookable week, and a claim on it.
 *
 * The split between "check the PIN" and "file the proof" is the one design decision
 * here: a PIN is a *conversation* (the customer reads, the rider types, they try again),
 * and a proof is a *row*. Conflating them would make the second wrong digit a permanent
 * failure instead of a retry.
 */
import {
  badRequest,
  conflict,
  forbidden,
  json,
  notFound,
  param,
  type RouteContext,
} from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { translateDatabaseError } from '../services/assignment.js';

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

/** The four digits, exactly. A five-digit PIN is a customer who read the order number. */
const PinBody = z.object({ pin: z.string().regex(/^[0-9]{4}$/, 'a PIN is four digits') });

const ProofBody = z.object({
  kind: z.enum(['photo', 'pin', 'signature', 'none']),
  photoUrl: z.string().url().or(z.literal('')).default(''),
  signatureUrl: z.string().url().or(z.literal('')).default(''),
  pinOk: z.boolean().default(false),
  note: z.string().max(200).default(''),
});

/**
 * What `GET /delivery/:orderId/proof-rules` answers.
 *
 * Deliberately a passthrough of the database function rather than a reimplementation:
 * the threshold and the leave-at detection are in `0189`, and a second copy here is how
 * the app and the trigger start disagreeing about a ৳2,000 order.
 */
interface ProofRules {
  readonly orderId: string;
  readonly totalPoisha: number;
  readonly pinRequired: boolean;
  readonly photoRequired: boolean;
  readonly allowed: readonly string[];
}

/** The bookable week. `placesLeft` is counted in SQL for the reason stated in `0189`. */
interface ShiftSlotRow {
  readonly id: string;
  readonly zone_name: string;
  readonly starts_at: string;
  readonly ends_at: string;
  readonly capacity: number;
  readonly booked: number;
  readonly places_left: number;
  readonly bonus_poisha: number;
  readonly mine: boolean;
}

export function courierRoutes(deps: Deps) {
  return {
    /**
     * `GET /delivery/:orderId/proof-rules`.
     *
     * A rider may read this for any order they are assigned to. Support may read it for
     * any order at all, because that is who a rider rings when the answer looks wrong.
     */
    proofRules: async (context: RouteContext) => {
      const orderId = param(context, 'orderId');
      await assertRiderOnOrder(deps, context, orderId);
      try {
        const rules = await deps.service.rpc<ProofRules>('delivery_proof_rules', {
          p_order_id: orderId,
        });
        if (!rules) throw notFound('no such order');
        return json(rules, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /**
     * `POST /delivery/:orderId/pin` — is this the customer's four digits?
     *
     * Answers `{ ok }` and never a proof. A `false` is not an error: it is the second
     * most common thing that happens at a door. A `422` with a sentence is what a rider
     * sees after five misses, and it names support rather than saying "failed".
     */
    checkPin: async (context: RouteContext) => {
      const orderId = param(context, 'orderId');
      const riderUid = uidOf(context);
      const parsed = PinBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give the four digits the customer read out',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      try {
        const ok = await deps.service.rpc<boolean>('check_delivery_pin', {
          p_order_id: orderId,
          p_rider_uid: riderUid,
          p_pin: parsed.data.pin,
        });
        return json({ ok: ok === true }, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /**
     * `POST /delivery/:orderId/proof` — file the evidence.
     *
     * Refused while the order is not out for delivery: a photo filed at `ready` is a
     * photo of a bag, not of a doorstep, and it would satisfy the trigger later without
     * anybody carrying anything.
     */
    recordProof: async (context: RouteContext) => {
      const orderId = param(context, 'orderId');
      const riderUid = uidOf(context);
      const parsed = ProofBody.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'give the proof of delivery',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const status = await orderStatus(deps, orderId);
      if (status === null) throw notFound('no such order');
      if (status !== 'on_the_way' && status !== 'picked_up') {
        throw conflict('a proof of delivery is filed once the food is with the rider');
      }
      try {
        const id = await deps.service.rpc<string>('record_delivery_proof', {
          p_order_id: orderId,
          p_rider_uid: riderUid,
          p_kind: parsed.data.kind,
          p_photo_url: parsed.data.photoUrl,
          p_signature_url: parsed.data.signatureUrl,
          p_pin_ok: parsed.data.pinOk,
          p_note: parsed.data.note,
        });
        return json({ ok: true, id }, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },

    /**
     * `GET /shifts` — the bookable week, with places left.
     *
     * `days` is clamped in SQL, not here: a client asking for a year gets a week, because
     * the dispatcher only plans a week and a rider who booked a shift in March would
     * have been promised something nobody schedules.
     */
    shifts: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const days = Number(context.url.searchParams.get('days') ?? '7');
      const rows = await deps.service.rpc<ShiftSlotRow[]>('shift_slots_for', {
        p_rider_uid: riderUid,
        p_days: Number.isFinite(days) ? Math.trunc(days) : 7,
      });
      return json({ slots: rows ?? [] }, { private: true });
    },

    /**
     * `POST /shifts/:id/book` — claim a place.
     *
     * A full slot is a `409` with the sentence the screen shows, not a silent success and
     * a rider who arrives to no work.
     */
    bookShift: async (context: RouteContext) => {
      const riderUid = uidOf(context);
      const slotId = param(context, 'id');
      try {
        const bookingId = await deps.service.rpc<string>('book_shift_slot', {
          p_slot_id: slotId,
          p_rider_uid: riderUid,
        });
        return json({ ok: true, bookingId }, { private: true });
      } catch (error) {
        translateDatabaseError(error);
      }
    },
  };
}

/**
 * A rider may only ask about their own delivery.
 *
 * Checked here rather than in SQL because `delivery_proof_rules` is also called by the
 * customer's own screen (for the line that says "your rider will ask for a PIN"), and
 * the two callers need different answers to "may I see this".
 */
async function assertRiderOnOrder(
  deps: Deps,
  context: RouteContext,
  orderId: string,
): Promise<void> {
  const uid = uidOf(context);
  const { data } = await deps.service.select<Array<{ rider_id: string | null }>>('undal_orders', {
    columns: 'rider_id',
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');
  if (order.rider_id === uid) return;
  if (context.auth?.role === 'admin') return;
  throw forbidden('this delivery is not yours');
}

async function orderStatus(deps: Deps, orderId: string): Promise<string | null> {
  const { data } = await deps.service.select<Array<{ status: string }>>('undal_orders', {
    columns: 'status',
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  return data[0]?.status ?? null;
}

/** Re-exported so a test can pin the shape without importing zod twice. */
export { ProofBody, PinBody };
