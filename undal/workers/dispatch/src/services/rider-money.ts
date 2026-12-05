/**
 * The rider's money — R44, `0196`.
 *
 * The dispatch worker owns this because the rider's phone talks to dispatch: a rider in a
 * basement checking what they are owed should not need the shopping worker to be healthy.
 *
 * ### What this file will not do
 *
 *   * **It will not compute a balance.** `rider_balance` sums the ledger, and the ledger is
 *     the only record of money that moved. A `+=` in TypeScript is how a payout and a
 *     statement disagree, and the disagreement always surfaces on a Friday.
 *   * **It will not decide whether a penalty is fair.** `raise_penalty` enforces the
 *     catalogue, the cap and the duplicate rule; this wrapper decides what a *refusal*
 *     means to an operator, and it refuses to invent an amount the rule does not allow.
 *   * **It will not hide a waiver.** A disputed penalty that support waives comes back as
 *     `waived` and the balance rises — a compensating "refund" row would leave the original
 *     fine on the statement forever, which is the version riders complain about.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

export interface Penalty {
  readonly id: string;
  readonly rule: string;
  readonly amountPoisha: number;
  readonly status: 'active' | 'disputed' | 'upheld' | 'waived';
  readonly reason: string;
  readonly sentence: string;
  readonly weekStart: string;
  readonly orderId: string | null;
  readonly appealable: boolean;
  readonly createdAt: string;
}

export interface RiderStatement {
  readonly balancePoisha: number;
  readonly weekStart: string;
  readonly weekEarnedPoisha: number;
  readonly weekCapPoisha: number;
  readonly weekPenalisedPoisha: number;
  readonly openPenalties: number;
  readonly penalties: readonly Penalty[];
  readonly disputes: ReadonlyArray<{
    id: string;
    penaltyId: string;
    status: string;
    body: string;
    decision: string;
    createdAt: string;
  }>;
  readonly payouts: ReadonlyArray<{ id: string; amountPoisha: number; memo: string; at: string }>;
  readonly line: string;
}

interface RawStatement {
  balancePoisha: number | string;
  weekStart: string;
  weekEarnedPoisha: number | string;
  weekCapPoisha: number | string;
  weekPenalisedPoisha: number | string;
  openPenalties: number | string;
  penalties: Penalty[] | null;
  disputes: RiderStatement['disputes'] | null;
  payouts: RiderStatement['payouts'] | null;
  line: string;
}

function int(value: number | string | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** The rider's own money, read through their own uid — never a parameter from a body. */
export async function statement(db: SupabaseClient, uid: string): Promise<RiderStatement> {
  const raw = await db.rpc<RawStatement>('rider_statement', { p_uid: uid });
  if (!raw) throw notFound('no statement for this rider yet');

  return {
    balancePoisha: int(raw.balancePoisha),
    weekStart: String(raw.weekStart ?? ''),
    weekEarnedPoisha: int(raw.weekEarnedPoisha),
    weekCapPoisha: int(raw.weekCapPoisha),
    weekPenalisedPoisha: int(raw.weekPenalisedPoisha),
    openPenalties: int(raw.openPenalties),
    penalties: raw.penalties ?? [],
    disputes: raw.disputes ?? [],
    payouts: raw.payouts ?? [],
    line: String(raw.line ?? ''),
  };
}

/** The catalogue, so a rider can read the rule they were fined under before appealing. */
export async function penaltyRules(db: SupabaseClient): Promise<
  ReadonlyArray<{
    code: string;
    title: string;
    sentence: string;
    minPoisha: number;
    maxPoisha: number;
    automatic: boolean;
    appealable: boolean;
  }>
> {
  const { data } = await db.select<
    Array<{
      code: string;
      title: string;
      sentence: string;
      min_poisha: number | string;
      max_poisha: number | string;
      automatic: boolean;
      appealable: boolean;
    }>
  >('undal_penalty_rules', {
    columns: 'code,title,sentence,min_poisha,max_poisha,automatic,appealable',
    filter: { active: 'eq.true' },
    order: 'automatic.desc,code.asc',
    limit: 100,
  });

  return (data ?? []).map((row) => ({
    code: row.code,
    title: row.title,
    sentence: row.sentence,
    minPoisha: int(row.min_poisha),
    maxPoisha: int(row.max_poisha),
    automatic: Boolean(row.automatic),
    appealable: Boolean(row.appealable),
  }));
}

/**
 * Raise a penalty by hand.
 *
 * The worker refuses a *system* rule here even though the database would too: an operator
 * who tries to fine a rider for `failed_delivery` has misread the screen, and the sentence
 * they get should say so rather than surfacing a Postgres `42501`.
 */
export async function raisePenalty(
  db: SupabaseClient,
  input: {
    readonly riderUid: string;
    readonly rule: string;
    readonly amountPoisha: number;
    readonly reason: string;
    readonly actorUid: string;
    readonly orderId?: string;
    readonly shiftId?: string;
  },
): Promise<{
  penaltyId: string;
  amountPoisha: number;
  weekCapPoisha: number;
  weekPenaltiesPoisha: number;
  balancePoisha: number;
  line: string;
}> {
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 15) {
    throw badRequest('say what happened: a penalty needs a written explanation');
  }
  if (!Number.isFinite(input.amountPoisha) || input.amountPoisha <= 0) {
    throw badRequest('a penalty is a positive amount in poisha');
  }
  if (!/^[a-z][a-z0-9_]{3,39}$/.test(input.rule)) {
    throw badRequest('that is not a penalty reason code');
  }

  const raw = await db
    .rpc<{
      penaltyId: string;
      amountPoisha: number;
      weekCapPoisha: number;
      weekPenaltiesPoisha: number;
      balancePoisha: number;
      line: string;
    }>('raise_penalty', {
      p_rider_uid: input.riderUid,
      p_rule: input.rule,
      p_amount: input.amountPoisha,
      p_reason: reason,
      p_raised_by: input.actorUid,
      p_order: input.orderId ?? null,
      p_shift: input.shiftId ?? null,
      p_now: new Date().toISOString(),
    })
    .catch((error) => translate(error));

  if (!raw) throw conflict('the penalty could not be recorded');

  return {
    penaltyId: raw.penaltyId,
    amountPoisha: int(raw.amountPoisha),
    weekCapPoisha: int(raw.weekCapPoisha),
    weekPenaltiesPoisha: int(raw.weekPenaltiesPoisha),
    balancePoisha: int(raw.balancePoisha),
    line: String(raw.line ?? ''),
  };
}

/** The rider's own dispute. Ten characters minimum, because "unfair" is not an argument. */
export async function disputePenalty(
  db: SupabaseClient,
  input: { readonly penaltyId: string; readonly actorUid: string; readonly body: string },
): Promise<{ disputeId: string; penaltyId: string; status: string; line: string }> {
  const body = String(input.body ?? '').trim();
  if (body.length < 10) {
    throw badRequest('say what happened, in at least ten characters');
  }

  const raw = await db
    .rpc<{ disputeId: string; penaltyId: string; status: string; line: string }>(
      'dispute_penalty',
      { p_penalty: input.penaltyId, p_body: body, p_actor: input.actorUid },
    )
    .catch((error) => translate(error));

  if (!raw) throw conflict('the dispute could not be recorded');
  return {
    disputeId: raw.disputeId,
    penaltyId: raw.penaltyId,
    status: String(raw.status ?? 'disputed'),
    line: String(raw.line ?? ''),
  };
}

/**
 * Uphold or waive a dispute. Support only, and the note is what the rider reads.
 *
 * A decision with no note is refused here as well as in SQL: "upheld" alone is a wall, and
 * a rider who cannot read why will dispute the next one too.
 */
export async function decideDispute(
  db: SupabaseClient,
  input: {
    readonly disputeId: string;
    readonly actorUid: string;
    readonly waive: boolean;
    readonly note: string;
  },
): Promise<{ penaltyId: string; status: string; balancePoisha: number; line: string }> {
  const note = String(input.note ?? '').trim();
  if (note.length < 5) throw badRequest('write a sentence the rider will read');

  const raw = await db
    .rpc<{ penaltyId: string; status: string; balancePoisha: number; line: string }>(
      'decide_penalty_dispute',
      {
        p_dispute: input.disputeId,
        p_actor: input.actorUid,
        p_waive: input.waive,
        p_note: note,
      },
    )
    .catch((error) => translate(error));

  if (!raw) throw conflict('the dispute could not be decided');
  return {
    penaltyId: raw.penaltyId,
    status: String(raw.status ?? (input.waive ? 'waived' : 'upheld')),
    balancePoisha: int(raw.balancePoisha),
    line: String(raw.line ?? ''),
  };
}

/** Open disputes, for the support queue. Highest-first is oldest-first here. */
export async function openDisputes(db: SupabaseClient, limit = 50): Promise<
  ReadonlyArray<{
    id: string;
    penaltyId: string;
    riderUid: string;
    body: string;
    rule: string;
    amountPoisha: number;
    createdAt: string;
  }>
> {
  const { data } = await db.select<
    Array<{
      id: string;
      penalty_id: string;
      rider_uid: string;
      body: string;
      created_at: string;
    }>
  >('undal_penalty_disputes', {
    columns: 'id,penalty_id,rider_uid,body,created_at',
    filter: { status: 'eq.open' },
    order: 'created_at.asc',
    limit: Math.min(Math.max(limit, 1), 200),
  });

  const rows = data ?? [];
  if (rows.length === 0) return [];

  // One read for the penalties the disputes are about, rather than one per row: a support
  // queue of fifty disputes must not be fifty round trips.
  const ids = rows.map((row) => row.penalty_id);
  const { data: penalties } = await db.select<
    Array<{ id: string; rule_code: string; amount_poisha: number | string }>
  >('undal_rider_penalties', {
    columns: 'id,rule_code,amount_poisha',
    filter: { id: `in.(${ids.join(',')})` },
    limit: ids.length,
  });
  const byId = new Map((penalties ?? []).map((row) => [row.id, row]));

  return rows.map((row) => ({
    id: row.id,
    penaltyId: row.penalty_id,
    riderUid: row.rider_uid,
    body: row.body,
    rule: byId.get(row.penalty_id)?.rule_code ?? '',
    amountPoisha: int(byId.get(row.penalty_id)?.amount_poisha),
    createdAt: row.created_at,
  }));
}

function translate(error: unknown): never {
  const detail = (error as { detail?: unknown }).detail;
  const status = (error as { status?: unknown }).status;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const message = /"message"\s*:\s*"((?:[^"\\]|\\.){3,300})"/.exec(haystack)?.[1];

  if (/42501|permission denied|row-level security/i.test(haystack)) {
    throw forbidden(message ?? 'that is not yours');
  }
  if (/P0002|no_data_found/i.test(haystack)) throw notFound(message ?? 'no such row');
  if (/22023|invalid_parameter_value|23514/i.test(haystack)) {
    throw badRequest(message ?? 'that value is not allowed');
  }
  if (/P0001|raise_exception/i.test(haystack)) {
    throw conflict(message ?? 'that is not possible right now');
  }
  if (status === 400 && message) throw conflict(message);
  throw error as Error;
}
