/**
 * COD routes — the rider's half of A6, and the operator's queue beside it.
 *
 * Four endpoints, in the order a shift goes through them:
 *
 *   GET  /me/cod                      what the rider is holding, and what is missing
 *   GET  /me/cod/remittances          what they have declared, and what was decided
 *   POST /me/cod/shifts/:id/remit     file a declaration with proof
 *   PATCH /me/cod/remittances/:id     correct a pending one
 *
 * Everything here is `rider`-only except the reads an admin may also make, and the
 * identity always comes from the session. There is no `uid` parameter anywhere in
 * this file, which is the point: the one place a rider could name someone else is
 * the shift id, and `submit_remittance` checks that against `current_uid()`.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  correctRemittance,
  declareRemittance,
  riderCashInHand,
  riderDeclarations,
} from '../services/cod-rider.js';

/**
 * The declaration, as the form sends it.
 *
 * `amountPoisha` is an integer and the schema says so before the service does:
 * ৳1,850.50 does not exist in taka, and a body that sends 185050.7 has already told
 * us the client is doing arithmetic in the wrong unit.
 */
const DeclareInput = z.object({
  amountPoisha: z.number().int().nonnegative(),
  bkashTxid: z.string().trim().max(40).default(''),
  selfieUrl: z.string().trim().max(500).default(''),
  screenshotUrls: z.array(z.string().trim().max(500)).max(4).default([]),
  senderNumber: z.string().trim().max(20).default(''),
  senderName: z.string().trim().max(100).default(''),
  note: z.string().trim().max(300).default(''),
});

const CorrectInput = z.object({
  amountPoisha: z.number().int().nonnegative(),
  reason: z.string().trim().max(300).default(''),
});

async function body(context: RouteContext): Promise<unknown> {
  try {
    return await context.request.json();
  } catch {
    throw badRequest('the request body is not JSON');
  }
}

function caller(context: RouteContext): { uid: string; role: string } {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return { uid, role: context.auth?.role ?? '' };
}

export function codRoutes(deps: Deps) {
  return {
    /**
     * What the rider is holding.
     *
     * Answered as a row of zeros for a rider who owes nothing, never a 404: the
     * rider app asks for this before it draws the shift button, and an error on a
     * clean rider's home screen is a bug that shows up for everybody who is up to
     * date.
     */
    cash: async (context: RouteContext) => {
      const { uid } = caller(context);
      return json(await riderCashInHand(deps.service, uid));
    },

    /** The declaration history, newest first — what the rider's cash screen lists. */
    declarations: async (context: RouteContext) => {
      const { uid } = caller(context);
      return json({ data: await riderDeclarations(deps.service, uid) });
    },

    /**
     * File a declaration.
     *
     * The answer carries `shortfallPoisha`, and the app is expected to show it. A
     * rider who sent ৳1,200 of ৳1,850 gets `{ ok: false, shortfallPoisha: 65000 }`
     * — the declaration is *accepted*, and the app must not present it as a
     * failure, because a rider with a shortfall has no other way to say so.
     */
    remit: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = DeclareInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the declaration is incomplete',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return json(
        await declareRemittance(deps.service, uid, param(context, 'id'), parsed.data, {
          cloud: deps.env.CLOUDINARY_CLOUD_NAME,
        }),
      );
    },

    /** Correct a pending declaration's amount. Audited on both sides. */
    correct: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = CorrectInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the correction is incomplete',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return json(
        await correctRemittance(
          deps.service,
          uid,
          param(context, 'id'),
          parsed.data.amountPoisha,
          parsed.data.reason,
        ),
      );
    },
  };
}
