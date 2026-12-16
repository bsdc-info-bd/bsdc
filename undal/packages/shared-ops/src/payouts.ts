/**
 * Payouts — Response 39.
 *
 * Money leaving the platform, and the three things that make it safe to hand to a colleague:
 *
 *   1. **The amount is the ledger's, never the operator's.** `raise_payout` sums the rows it
 *      settles; a service that accepted a number would be a service that pays a typo.
 *   2. **Two pairs of eyes.** The approver is not the requester and the payer is not the
 *      approver — enforced by column constraints in `0186` *and* stated here first, so the
 *      screen refuses before the database does and the operator reads a sentence rather than
 *      a constraint name.
 *   3. **Every move is audited with both sides.** A vendor asking "why was my remittance
 *      refused" arrives with a date, and the audit row is what answers it.
 *
 * ### Why a payout is not a payment
 *
 * `undal_cod_remittances` (R22) is cash a rider hands *in*. A payout is money the platform
 * hands *out*. They look symmetrical and are not: a remittance is settled when the cash is
 * counted, and a payout is settled when a bank confirms — so the states, the evidence and the
 * people who may act are different, and modelling them as one table would make both wrong.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';
import { mayDecidePayout, type StaffRole } from '@undal/shared-config';

export type PayoutStatus = 'pending' | 'approved' | 'paid' | 'rejected';
export type PayeeKind = 'rider' | 'vendor';
export type PayoutAction = 'approve' | 'pay' | 'reject';

export interface Payout {
  readonly id: string;
  readonly payeeKind: PayeeKind;
  readonly payeeUid: string;
  readonly amountPoisha: number;
  readonly status: PayoutStatus;
  readonly method: 'bkash' | 'nagad' | 'bank';
  readonly accountRef: string;
  readonly ledgerIds: readonly string[];
  readonly requestedBy: string;
  readonly approvedBy: string;
  readonly approvedAt: string | null;
  readonly paidBy: string;
  readonly paidAt: string | null;
  readonly transactionId: string;
  readonly reason: string;
  readonly createdAt: string;
  /** What *this* reader may do with it, so the screen draws the right buttons. */
  readonly actions: readonly PayoutAction[];
  /** The unpaid balance for the payee, so an operator sees the whole debt, not one row. */
  readonly outstandingPoisha?: number;
}

interface PayoutRow {
  id: string;
  payee_kind: string;
  payee_uid: string;
  amount_poisha: number | string;
  status: string;
  method: string;
  account_ref: string;
  ledger_ids: string[] | null;
  requested_by: string;
  approved_by: string;
  approved_at: string | null;
  paid_by: string;
  paid_at: string | null;
  transaction_id: string;
  reason: string;
  created_at: string;
}

const num = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const ORDER = 'created_at.desc';

/**
 * The actions a reader may take, computed from the same rule the database enforces.
 *
 * There is no action for "edit": a payout's amount is the ledger's, and an operator who wants
 * a different number cancels the rows and raises a new one. Editing is how a payout comes to
 * disagree with the deliveries it settles.
 */
export function actionsFor(
  actor: { uid: string; role: StaffRole | null },
  row: { requestedBy: string; approvedBy: string; status: string },
): PayoutAction[] {
  const actions: PayoutAction[] = [];
  for (const action of ['approve', 'pay', 'reject'] as const) {
    if (mayDecidePayout(actor, row, action).ok) actions.push(action);
  }
  return actions;
}

function toPayout(row: PayoutRow, actor: { uid: string; role: StaffRole | null }): Payout {
  const status = (['pending', 'approved', 'paid', 'rejected'].includes(row.status)
    ? row.status
    : 'pending') as PayoutStatus;
  const base = {
    id: row.id,
    payeeKind: (row.payee_kind === 'vendor' ? 'vendor' : 'rider') as PayeeKind,
    payeeUid: row.payee_uid,
    amountPoisha: num(row.amount_poisha),
    status,
    method: (['bkash', 'nagad', 'bank'].includes(row.method) ? row.method : 'bkash') as Payout['method'],
    accountRef: row.account_ref,
    ledgerIds: row.ledger_ids ?? [],
    requestedBy: row.requested_by,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    paidBy: row.paid_by,
    paidAt: row.paid_at,
    transactionId: row.transaction_id,
    reason: row.reason,
    createdAt: row.created_at,
  };
  return {
    ...base,
    actions: actionsFor(actor, {
      requestedBy: base.requestedBy,
      approvedBy: base.approvedBy,
      status: base.status,
    }),
  };
}

/** The queue, newest first, with each row's available actions already decided. */
export async function listPayouts(
  db: SupabaseClient,
  actor: { uid: string; role: StaffRole | null },
  filter: { readonly status?: PayoutStatus; readonly payeeUid?: string; readonly limit?: number } = {},
): Promise<readonly Payout[]> {
  const query: Record<string, string> = {};
  if (filter.status) query.status = `eq.${filter.status}`;
  if (filter.payeeUid) query.payee_uid = `eq.${filter.payeeUid}`;

  const { data } = await db.select<PayoutRow[]>('undal_payouts', {
    columns:
      'id,payee_kind,payee_uid,amount_poisha,status,method,account_ref,ledger_ids,requested_by,approved_by,approved_at,paid_by,paid_at,transaction_id,reason,created_at',
    ...(Object.keys(query).length ? { filter: query } : {}),
    order: ORDER,
    limit: Math.min(filter.limit ?? 100, 200),
  });
  return data.map((row) => toPayout(row, actor));
}

export async function getPayout(
  db: SupabaseClient,
  actor: { uid: string; role: StaffRole | null },
  id: string,
): Promise<Payout> {
  const { data } = await db.select<PayoutRow[]>('undal_payouts', {
    columns:
      'id,payee_kind,payee_uid,amount_poisha,status,method,account_ref,ledger_ids,requested_by,approved_by,approved_at,paid_by,paid_at,transaction_id,reason,created_at',
    filter: { id: `eq.${id}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such payout');
  return toPayout(row, actor);
}

export interface RaisePayoutInput {
  readonly payeeKind: PayeeKind;
  readonly payeeUid: string;
  readonly ledgerIds: readonly string[];
  readonly method: Payout['method'];
  readonly accountRef: string;
}

/**
 * Raise a payout from a set of ledger rows.
 *
 * The `accountRef` is required when the method is not a mobile wallet the platform already
 * knows — a bank payout with no account is a payment nobody can make, and the failure would
 * arrive at the moment an operator taps "pay".
 */
export async function raisePayout(
  db: SupabaseClient,
  actor: { uid: string; role: StaffRole | null },
  input: RaisePayoutInput,
): Promise<{ id: string; amountPoisha: number }> {
  if (actor.role !== 'owner' && actor.role !== 'admin' && actor.role !== 'finance') {
    throw forbidden('only finance may raise a payout');
  }
  if (input.ledgerIds.length === 0) {
    throw badRequest('a payout must settle at least one ledger row', [
      { path: 'ledgerIds', message: 'at least one' },
    ]);
  }
  if (input.method === 'bank' && input.accountRef.trim().length < 6) {
    throw badRequest('a bank payout needs the account it goes to', [
      { path: 'accountRef', message: 'required for a bank payout' },
    ]);
  }

  const id = await db.rpc<string>('raise_payout', {
    p_payee_kind: input.payeeKind,
    p_payee_uid: input.payeeUid,
    p_ledger_ids: [...input.ledgerIds],
    p_method: input.method,
    p_account_ref: input.accountRef.trim(),
    p_actor_uid: actor.uid,
  });
  if (!id || typeof id !== 'string') throw conflict('the payout was not recorded');

  const payout = await getPayout(db, actor, id);
  return { id, amountPoisha: payout.amountPoisha };
}

/**
 * Approve, pay or reject.
 *
 * The checks run here first — `mayDecidePayout` is the same function the screen used to draw
 * the buttons — and then the database checks again with a constraint. Two checks for one rule
 * is not redundancy when one guards a click and the other guards a row.
 */
export async function movePayout(
  db: SupabaseClient,
  actor: { uid: string; role: StaffRole | null },
  input: {
    readonly id: string;
    readonly action: PayoutAction;
    readonly transactionId?: string;
    readonly reason?: string;
  },
): Promise<Payout> {
  const current = await getPayout(db, actor, input.id);
  const verdict = mayDecidePayout(
    actor,
    { requestedBy: current.requestedBy, approvedBy: current.approvedBy, status: current.status },
    input.action,
  );
  if (!verdict.ok) throw forbidden(verdict.reason);

  if (input.action === 'pay' && (input.transactionId ?? '').trim().length < 4) {
    throw badRequest('a paid payout needs the transaction id a person can read back', [
      { path: 'transactionId', message: 'at least four characters' },
    ]);
  }
  if (input.action === 'reject' && (input.reason ?? '').trim().length < 5) {
    throw badRequest('say why: the payee is owed a reason', [
      { path: 'reason', message: 'at least five characters' },
    ]);
  }

  const target = input.action === 'approve' ? 'approved' : input.action === 'pay' ? 'paid' : 'rejected';
  await db.rpc('move_payout', {
    p_payout: input.id,
    p_to: target,
    p_actor_uid: actor.uid,
    p_transaction_id: (input.transactionId ?? '').trim(),
    p_reason: (input.reason ?? '').trim(),
  });

  return getPayout(db, actor, input.id);
}

/**
 * Unclaimed eligible positive ledger rows, not a net account balance. It does not
 * account for penalties, refunds, prior external transfers, or other liabilities.
 * The two reads are not one snapshot; the database reservation is authoritative.
 */
export interface Balance {
  readonly payeeKind: PayeeKind;
  readonly payeeUid: string;
  readonly outstandingPoisha: number;
  readonly ledgerIds: readonly string[];
}

/** Refuse a partial result instead of presenting it as a complete amount. */
function requireComplete(count: number | null, actual: number): void {
  if (count === null || !Number.isSafeInteger(count) || count !== actual || count > 500) {
    throw conflict('the payout preview is incomplete; use a reconciled finance report');
  }
}

export async function outstandingBalance(
  db: SupabaseClient,
  payeeKind: PayeeKind,
  payeeUid: string,
): Promise<Balance> {
  const ledger = await db.select<Array<{ id: string; amount_poisha: number | string; created_at: string }>>(
    'undal_ledger',
    {
      columns: 'id,amount_poisha,created_at',
      filter: { owner_uid: `eq.${payeeUid}`, amount_poisha: 'gt.0',
        kind: 'in.(sale,small_fee_share,delivery,bonus)' },
      order: 'created_at.asc',
      limit: 501,
      count: true,
    },
  );
  requireComplete(ledger.count, ledger.data.length);
  if (ledger.data.length === 0) {
    return { payeeKind, payeeUid, outstandingPoisha: 0, ledgerIds: [] };
  }

  // This is bounded deliberately. A missing exact count or a global queue above
  // the bound is an unavailable preview, never a silently truncated balance.
  const payouts = await db.select<Array<{ ledger_ids: string[] | null }>>('undal_payouts', {
    columns: 'ledger_ids',
    filter: { status: 'in.(pending,approved,paid)' },
    limit: 501,
    count: true,
  });
  requireComplete(payouts.count, payouts.data.length);
  const claimed = new Set<string>();
  for (const payout of payouts.data) for (const id of payout.ledger_ids ?? []) claimed.add(id);

  const free = ledger.data.filter((row) => !claimed.has(row.id));
  let total = 0;
  for (const row of free) {
    const amount = Number(row.amount_poisha);
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(total + amount)) {
      throw conflict('the payout preview contains an invalid amount');
    }
    total += amount;
  }
  return { payeeKind, payeeUid, outstandingPoisha: total, ledgerIds: free.map((row) => row.id) };
}
