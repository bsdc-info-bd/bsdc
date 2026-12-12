/**
 * Governance routes — Response 39.
 *
 * Six reads and four writes, all of them about the panel's own operators:
 *
 *   GET  /admin/me                 who am I, what may I do, is my factor confirmed
 *   GET  /admin/staff              the staff list, without anybody's secret
 *   GET  /admin/reads              the read audit, filtered
 *   GET  /admin/payouts            the queue, each row with only the actions it allows
 *   GET  /admin/payouts/balance    what a payee is owed, from the ledger
 *   POST /admin/payouts            raise one from ledger rows
 *   POST /admin/payouts/:id/move   approve, pay or reject
 *   POST /admin/mfa/verify         the second factor, during sign-in
 *
 * ### The one rule that shapes every handler here
 *
 * A route resolves the caller to a `StaffMember` **first**, and the scope check is against
 * that member's role — not against `admin`. `roles: ['admin']` in the router stays, because an
 * operator is still an admin account; what changes is that `finance` cannot reach the fare
 * matrix even though the router would let the request in. Two layers, and the narrow one is
 * the one that names the refusal.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  auditRead,
  base32Decode,
  confirmFactor,
  listStaff,
  requireScope,
  scopeRefusal,
  staffMember,
  touchSession,
  verifyTotp,
  whoAmI,
  type StaffMember,
} from '@undal/shared-ops/governance';
import {
  getPayout,
  listPayouts,
  movePayout,
  outstandingBalance,
  raisePayout,
} from '@undal/shared-ops/payouts';

const PayoutQuery = z.object({
  status: z.enum(['pending', 'approved', 'paid', 'rejected']).optional(),
  payeeUid: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const RaiseInput = z.object({
  payeeKind: z.enum(['rider', 'vendor']),
  payeeUid: z.string().trim().min(1).max(100),
  ledgerIds: z.array(z.string().uuid()).min(1).max(500),
  method: z.enum(['bkash', 'nagad', 'bank']).default('bkash'),
  accountRef: z.string().trim().max(120).default(''),
});

const MoveInput = z.object({
  action: z.enum(['approve', 'pay', 'reject']),
  transactionId: z.string().trim().max(80).optional(),
  reason: z.string().trim().max(500).optional(),
});

const ReadAuditQuery = z.object({
  actor: z.string().trim().max(100).optional(),
  resource: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const MfaInput = z.object({
  code: z.string().trim().min(6).max(8),
});

export function governanceRoutes(deps: Deps) {
  /** Resolve the caller, refusing a non-staff account and an expired session. */
  const me = async (context: RouteContext): Promise<StaffMember> => {
    const auth = context.auth;
    if (!auth) throw forbidden('sign in to use the panel');
    const member = await whoAmI(deps.service, auth.uid);
    // Touching the clock on every staff read is what makes the timeout real: a session that is
    // only checked at sign-in is a session that never times out.
    await touchSession(deps.service, auth.uid);
    return member;
  };

  return {
    /** `GET /admin/me` — the caller's own ticket, which is also the panel's header. */
    whoAmI: async (context: RouteContext) => {
      const member = await me(context);
      return json(
        {
          staff: member,
          // The scopes the page should draw buttons for, and the sentence for the ones it
          // should not — computed once here rather than re-derived in the page, which would be
          // a second opinion about the same table.
          can: member.scopes.includes('*') ? 'all' : member.scopes,
          mfaPrompt: member.mfaRequired && !member.mfaConfirmed,
        },
        { private: true },
      );
    },

    /** `GET /admin/staff` — the roster, without anybody's second-factor secret. */
    staff: async (context: RouteContext) => {
      const member = await me(context);
      requireScope(member, 'audit.read');
      const staff = await listStaff(deps.service);
      // Reading the roster is reading colleagues' names and roles; it is audited like any
      // other personal read, because a "who is compliance" query is a precursor to a request.
      await auditRead(deps.service, {
        resource: 'undal_staff',
        fields: ['uid', 'role', 'display_name'],
        reason: 'panel roster',
      });
      return json({ staff }, { private: true });
    },

    /** `GET /admin/reads` — who read whose data, and why. */
    reads: async (context: RouteContext) => {
      const member = await me(context);
      requireScope(member, 'audit.read');
      const query = new URL(context.request.url).searchParams;
      const parsed = ReadAuditQuery.safeParse({
        actor: query.get('actor') ?? undefined,
        resource: query.get('resource') ?? undefined,
        limit: query.get('limit') ?? undefined,
      });
      if (!parsed.success) throw badRequest('the filter is not valid');

      const filter: Record<string, string> = {};
      if (parsed.data.actor) filter.actor_uid = `eq.${parsed.data.actor}`;
      if (parsed.data.resource) filter.resource = `eq.${parsed.data.resource}`;

      const { data } = await deps.service.select<
        Array<{
          actor_uid: string;
          actor_role: string;
          resource: string;
          target: string;
          fields: string[] | null;
          reason: string;
          created_at: string;
        }>
      >('undal_read_audit', {
        columns: 'actor_uid,actor_role,resource,target,fields,reason,created_at',
        ...(Object.keys(filter).length ? { filter } : {}),
        order: 'created_at.desc',
        limit: parsed.data.limit ?? 100,
      });

      return json(
        {
          reads: data.map((row) => ({
            actorUid: row.actor_uid,
            actorRole: row.actor_role,
            resource: row.resource,
            target: row.target,
            fields: row.fields ?? [],
            reason: row.reason,
            at: row.created_at,
          })),
        },
        { private: true },
      );
    },

    /** `POST /admin/mfa/verify` — the second factor, during sign-in. */
    verifyMfa: async (context: RouteContext) => {
      const auth = context.auth;
      if (!auth) throw forbidden('sign in first');
      const parsed = MfaInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('a code is six digits');

      // The secret is read through a `security definer` function that only an admin can call,
      // and it is never returned here; a member with no factor gets the instruction instead.
      const rows = await deps.service.rpc<Array<{ totp_secret: string }>>('staff_totp_secret', {
        p_uid: auth.uid,
      });
      const secret = Array.isArray(rows) ? rows[0]?.totp_secret : undefined;

      if (!secret) {
        throw badRequest('no second factor is issued for this account; ask an admin to enrol you');
      }

      // A malformed secret is a provisioning bug, not a bad code: saying "that code is wrong"
      // to somebody whose secret is corrupt sends them to their authenticator for an hour.
      base32Decode(secret);

      const result = await verifyTotp(secret, parsed.data.code, Date.now());
      if (!result.ok) throw forbidden('that code is not valid right now');

      const confirmed = await confirmFactor(deps.service, auth.uid, true);
      return json({ confirmed, step: result.step }, { private: true });
    },

    /** `GET /admin/payouts` — the queue, each row carrying only the actions it allows. */
    payouts: async (context: RouteContext) => {
      const member = await me(context);
      requireScope(member, 'payouts.read');
      const query = new URL(context.request.url).searchParams;
      const parsed = PayoutQuery.safeParse({
        status: query.get('status') ?? undefined,
        payeeUid: query.get('payeeUid') ?? undefined,
        limit: query.get('limit') ?? undefined,
      });
      if (!parsed.success) throw badRequest('the filter is not valid');

      const payouts = await listPayouts(deps.service, member, {
        ...(parsed.data.status === undefined ? {} : { status: parsed.data.status }),
        ...(parsed.data.payeeUid === undefined ? {} : { payeeUid: parsed.data.payeeUid }),
        ...(parsed.data.limit === undefined ? {} : { limit: parsed.data.limit }),
      });
      return json({ payouts }, { private: true });
    },

    /** `GET /admin/payouts/:id` — one payout, with the sentence if this reader cannot act. */
    payout: async (context: RouteContext) => {
      const member = await me(context);
      requireScope(member, 'payouts.read');
      const payout = await getPayout(deps.service, member, param(context, 'id'));
      return json({ payout, refusal: scopeRefusal(member, 'payouts.approve') }, { private: true });
    },

    /** `GET /admin/payouts/balance?payeeKind=&payeeUid=` — what the ledger says is owed. */
    balance: async (context: RouteContext) => {
      const member = await me(context);
      requireScope(member, 'payouts.read');
      const query = new URL(context.request.url).searchParams;
      const kind = query.get('payeeKind');
      const uid = query.get('payeeUid');
      if (kind !== 'rider' && kind !== 'vendor') throw badRequest('say whether this is a rider or a vendor');
      if (!uid) throw badRequest('say whose balance');
      return json(await outstandingBalance(deps.service, kind, uid), { private: true });
    },

    /** `POST /admin/payouts` — raise one from ledger rows. The amount is the ledger's. */
    raise: async (context: RouteContext) => {
      const member = await me(context);
      requireScope(member, 'payouts.read');
      const parsed = RaiseInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'the payout is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await raisePayout(deps.service, member, {
          payeeKind: parsed.data.payeeKind,
          payeeUid: parsed.data.payeeUid,
          ledgerIds: parsed.data.ledgerIds,
          method: parsed.data.method,
          accountRef: parsed.data.accountRef,
        }),
        { private: true, status: 201 },
      );
    },

    /** `POST /admin/payouts/:id/move` — approve, pay or reject, checked twice. */
    move: async (context: RouteContext) => {
      const member = await me(context);
      const parsed = MoveInput.safeParse(await body(context));
      if (!parsed.success) throw badRequest('say what to do with this payout');

      return json(
        await movePayout(deps.service, member, {
          id: param(context, 'id'),
          action: parsed.data.action,
          ...(parsed.data.transactionId === undefined ? {} : { transactionId: parsed.data.transactionId }),
          ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
        }),
        { private: true },
      );
    },
  };
}

function body(context: RouteContext): Promise<unknown> {
  return context.request.json().catch(() => ({}));
}
