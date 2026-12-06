/**
 * Order lifecycle routes — Response 37.
 *
 * Five mutations and one read, all thin. What each one shares:
 *
 *   * the **caller is resolved against the order** before anything is written (`isAdmin`,
 *     `storeOwner`), because the database's window check answers *when*, never *who*;
 *   * the answer is the **whole order** as the screen needs it after the change, so a client
 *     never has to guess which of three reads to refresh;
 *   * the `423`-shaped refusals are `409`s with a sentence, because they are states the
 *     customer can understand rather than faults they can retry.
 *
 * `GET /orders/:id/lifecycle` exists so the order screen can draw the buttons correctly on
 * load: a disabled "add a drink" with a reason is a better product than a button that fails.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import type { Role } from '@undal/shared-types';
import {
  addItem,
  cancelLine,
  lifecycleLines,
  lifecycleOrder,
  scheduleOrder,
} from '../services/lifecycle.js';
import { arbitrationOf, substituteLine } from '../services/arbitration.js';
import { fileEvidence, readDispute } from '../services/evidence.js';

const AddItemInput = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(1).max(20).default(1),
  note: z.string().trim().max(300).default(''),
});

const CancelLineInput = z.object({
  lineId: z.string().uuid(),
  qty: z.number().int().min(1).max(99),
  reason: z.string().trim().min(3, 'say why, in at least three characters').max(300),
});

const SubstituteInput = z.object({
  lineId: z.string().uuid(),
  itemId: z.string().uuid(),
  reason: z.string().trim().min(5, 'say what ran out').max(300),
});

const EvidenceInput = z.object({
  kind: z.enum(['photo', 'note', 'receipt', 'ticket']),
  objectKey: z.string().trim().max(300).optional(),
  body: z.string().trim().max(2000).optional(),
});

const ScheduleInput = z.object({
  /** Null clears the slot and returns the order to "as soon as possible". */
  when: z.string().min(10).nullable(),
});

/** What this caller holds, and whether they own the store the order came from. */
async function callerOf(deps: Deps, context: RouteContext, orderId: string) {
  const auth = context.auth;
  if (!auth) throw forbidden('sign in to change an order');
  const { data } = await deps.service.select<Array<{ id: string; store_id: string; customer_uid: string }>>(
    'undal_orders',
    { columns: 'id,store_id,customer_uid', filter: { id: `eq.${orderId}` }, limit: 1 },
  );
  const order = data[0];
  if (!order) return { uid: auth.uid, isAdmin: false, storeOwner: false };

  const isAdmin = auth.role === 'admin';
  let storeOwner = false;
  if (!isAdmin && auth.role === 'vendor') {
    const { data: stores } = await deps.service.select<Array<{ id: string }>>('undal_stores', {
      columns: 'id',
      filter: { id: `eq.${order.store_id}`, owner_uid: `eq.${auth.uid}` },
      limit: 1,
    });
    storeOwner = stores.length > 0;
  }

  return { uid: auth.uid, isAdmin, storeOwner };
}

export function lifecycleRoutes(deps: Deps) {
  return {
    /**
     * `GET /orders/:id/lifecycle` — the order, its lines and what may still change.
     *
     * The `window` and the `reason` are both returned: a client that only got the window would
     * write its own sentence, and the platform would explain itself in two voices.
     */
    read: async (context: RouteContext) => {
      const orderId = param(context, 'id');
      const caller = await callerOf(deps, context, orderId);
      const order = await lifecycleOrder(deps.service, orderId, caller);
      return json({ order, lines: await lifecycleLines(deps.service, orderId) }, { private: true });
    },

    /** `POST /orders/:id/items` — add one dish, priced from the menu. */
    addItem: async (context: RouteContext) => {
      const orderId = param(context, 'id');
      const parsed = AddItemInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('the dish is incomplete', issues(parsed.error));
      const caller = await callerOf(deps, context, orderId);
      return json(
        await addItem(deps.service, {
          orderId,
          itemId: parsed.data.itemId,
          qty: parsed.data.qty,
          note: parsed.data.note,
          caller,
        }),
        { private: true },
      );
    },

    /** `POST /orders/:id/cancel-line` — cancel part or all of one line, with a refund. */
    cancelLine: async (context: RouteContext) => {
      const orderId = param(context, 'id');
      const parsed = CancelLineInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('the cancellation is incomplete', issues(parsed.error));
      const caller = await callerOf(deps, context, orderId);
      return json(
        await cancelLine(deps.service, {
          orderId,
          lineId: parsed.data.lineId,
          qty: parsed.data.qty,
          reason: parsed.data.reason,
          caller,
        }),
        { private: true },
      );
    },

    /**
     * `POST /vendor/orders/:id/substitute` — the kitchen replaced a dish.
     *
     * Vendor-only in the router *and* re-checked in the service, because the substitution
     * changes what a customer pays and the router's role check is an authorization decision
     * that a second deployment of the same route could get wrong.
     */
    substitute: async (context: RouteContext) => {
      const orderId = param(context, 'id');
      const parsed = SubstituteInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('the substitution is incomplete', issues(parsed.error));
      const caller = await callerOf(deps, context, orderId);
      if (!caller.isAdmin && !caller.storeOwner) {
        throw forbidden('only the kitchen may substitute a dish');
      }
      return json(
        await substituteLine(deps.service, {
          orderId,
          lineId: parsed.data.lineId,
          itemId: parsed.data.itemId,
          reason: parsed.data.reason,
          caller,
        }),
        { private: true },
      );
    },

    /** `GET /orders/:id/arbitration` — the dispute file, for anyone who is a party. */
    dispute: async (context: RouteContext) => {
      const auth = context.auth;
      if (!auth) throw forbidden('sign in to read a dispute');
      const file = await readDispute(deps.service, param(context, 'id'));
      // A dispute has more parties than an order does — the rider is one, and the rider is
      // never the store's owner — so the parties are read from the order and each is named,
      // rather than reusing the edit rule from `callerOf`.
      const { data } = await deps.service.select<
        Array<{ customer_uid: string; rider_id: string | null; store_id: string }>
      >('undal_orders', {
        columns: 'customer_uid,rider_id,store_id',
        filter: { id: `eq.${file.dispute.orderId}` },
        limit: 1,
      });
      const order = data[0];
      if (!order) throw forbidden('this dispute is not yours');

      const isCustomer = order.customer_uid === auth.uid;
      const isRider = order.rider_id === auth.uid;
      let storeOwner = false;
      if (!isCustomer && !isRider && auth.role === 'vendor') {
        const { data: stores } = await deps.service.select<Array<{ id: string }>>('undal_stores', {
          columns: 'id',
          filter: { id: `eq.${order.store_id}`, owner_uid: `eq.${auth.uid}` },
          limit: 1,
        });
        storeOwner = stores.length > 0;
      }
      const isAdmin = auth.role === 'admin';
      if (!isAdmin && !isCustomer && !isRider && !storeOwner) {
        throw forbidden('this dispute is not yours');
      }

      return json(
        {
          file,
          ...arbitrationOf(file, {
            party: isAdmin ? 'admin' : isCustomer ? 'customer' : isRider ? 'rider' : 'vendor',
            canDecide: isAdmin,
          }),
        },
        { private: true },
      );
    },

    /** `POST /disputes/:id/evidence` — attach a photo, a note, a ticket. */
    evidence: async (context: RouteContext) => {
      const parsed = EvidenceInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('the evidence is incomplete', issues(parsed.error));
      const auth = context.auth;
      if (!auth) throw forbidden('sign in to attach evidence');
      return json(
        await fileEvidence(deps.service, {
          disputeId: param(context, 'id'),
          uid: auth.uid,
          kind: parsed.data.kind,
          ...(parsed.data.objectKey === undefined ? {} : { objectKey: parsed.data.objectKey }),
          ...(parsed.data.body === undefined ? {} : { body: parsed.data.body }),
        }),
        { private: true, status: 201 },
      );
    },

    /** `POST /orders/:id/schedule` — set, change or clear the delivery slot. */
    schedule: async (context: RouteContext) => {
      const orderId = param(context, 'id');
      const parsed = ScheduleInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('say when, or null for as soon as possible');
      const caller = await callerOf(deps, context, orderId);
      return json(
        await scheduleOrder(deps.service, { orderId, when: parsed.data.when, caller }),
        { private: true },
      );
    },
  };
}

function body(context: RouteContext): Promise<unknown> {
  return context.request.json().catch(() => ({}));
}

function issues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

/** Unused here but kept exported for the vendor route file, which shares the same body reader. */
export type LifecycleRole = Role;
