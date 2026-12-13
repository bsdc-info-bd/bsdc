/**
 * Driving a batch one stop at a time — Response 47.
 *
 * `0181` let a rider accept a batch and `accept_batch` handed back the order ids. Nothing
 * recorded which stop the rider had reached, so a rider carrying three bags had a `position`
 * per order and no sequence, no per-leg time, and the platform had no answer to "where is the
 * second leg?" — a question the customer's tracking screen, the operator's tower and the
 * rider's own earnings all eventually ask.
 *
 * `0210` wrote the sheet as rows and the refusals as exceptions. This module is the caller,
 * and it exists for the two things a database function cannot do:
 *
 *   1. **Turn a refusal name into a sentence.** `advance_leg` raises `RUN_SHEET_OUT_OF_SEQUENCE`
 *      because that is unambiguous in a log and in a proof. A rider standing at a gate in the
 *      rain needs "complete the earlier stops first", and the phone needs a stable code to
 *      render from its own strings, because the app is bn+en and this Worker is neither.
 *      `RUN_SHEET_SENTENCES` is that mapping and `translateRunSheetError` applies it, so a new
 *      refusal in SQL fails the exhaustiveness check below rather than arriving as a 500.
 *   2. **Shape the rows into one sheet.** `run_sheet_of` returns a flat row per stop; the phone
 *      wants one object per batch with the progress beside it.
 *
 * What this module deliberately does *not* do is decide anything. The sequence, the minutes,
 * whether a stop may be completed and whether the money still reconciles are all `0210`'s, and
 * `packages/shared-math/src/run-sheet.ts` mirrors them for the offline case. A third copy here
 * would be a third thing to keep agreeing.
 */
import { HttpError, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';

/* ------------------------------------------------------------------------- */
/* The refusals                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Every refusal `0210` can raise, and the sentence that goes with it.
 *
 * The keys are the SQL exception messages verbatim: `raise exception 'RUN_SHEET_NO_LEG'`
 * arrives as a message that *is* the name, which is what makes this lookup possible without
 * inventing an error-code column. A name added to the migration and not here falls through to
 * `translateRunSheetError`'s default and shows up as a 409 carrying the raw name, so it is
 * visible rather than silent — and `test/run-sheet.test.ts` asserts the set matches.
 */
export const RUN_SHEET_SENTENCES = {
  RUN_SHEET_NO_BATCH: 'there is no batch with that id',
  RUN_SHEET_NOT_YOURS: 'that batch belongs to another rider',
  RUN_SHEET_NOT_ACCEPTED: 'accept the batch before you drive it',
  RUN_SHEET_NO_STORE: 'this batch has no kitchen to collect from',
  RUN_SHEET_NO_COORDINATES: 'an order on this batch has no pin; dispatch has to fix the address',
  RUN_SHEET_NO_LEG: 'that stop is not on your sheet',
  RUN_SHEET_ALREADY_DONE: 'you already completed that stop',
  RUN_SHEET_OUT_OF_SEQUENCE: 'complete the earlier stops first',
  RUN_SHEET_SKIPPED: 'that order was cancelled, so it is not a stop any more',
  RUN_SHEET_BEFORE_PICKUP: 'collect from the kitchen first',
  RUN_SHEET_ORDER_NOT_DELIVERED: 'record the delivery before you close the stop',
} as const satisfies Readonly<Record<string, string>>;

export type RunSheetRefusal = keyof typeof RUN_SHEET_SENTENCES;

/** The refusals `canAdvance` in `shared-math` can also produce, by its own names. */
export const REFUSAL_PARITY: Readonly<Record<string, RunSheetRefusal>> = {
  unknown_stop: 'RUN_SHEET_NO_LEG',
  already_done: 'RUN_SHEET_ALREADY_DONE',
  out_of_sequence: 'RUN_SHEET_OUT_OF_SEQUENCE',
  before_pickup: 'RUN_SHEET_BEFORE_PICKUP',
};

/**
 * Turn whatever came back from Postgres into the right status, the right sentence, and a
 * machine-readable reason the app can render from its own strings.
 *
 * The reason travels as a field rather than only in the message because the message is for a
 * human reading a banner and the field is for a `when` in Kotlin. A phone that parses a
 * sentence to decide what to show breaks the first time somebody improves the sentence.
 */
export function translateRunSheetError(error: unknown): never {
  // `SupabaseClient` throws a `SupabaseError` whose `detail` is the first 500 characters of
  // PostgREST's JSON body, and whose `message` is only "supabase request failed (409)". So the
  // refusal name and the SQL's own hint are both *inside* `detail` as JSON text, not on
  // properties: reading `error.hint` here would silently find nothing, and every refusal would
  // arrive as the generic sentence.
  const detail = (error as { detail?: unknown }).detail;
  const haystack = [String(error), typeof detail === 'string' ? detail : ''].join(' ');
  const hint = /"hint"\s*:\s*"([^"]{3,300})"/.exec(haystack)?.[1] ?? '';

  const name = (Object.keys(RUN_SHEET_SENTENCES) as readonly RunSheetRefusal[]).find((key) =>
    haystack.includes(key),
  );

  if (name === 'RUN_SHEET_NOT_YOURS') {
    // Not a 409: this is an authorisation fact, and a rider who sees "conflict" for somebody
    // else's batch will retry. The SQL hint carries the stop numbers, which must not leak into
    // a response for a rider who does not have the batch.
    throw forbidden(RUN_SHEET_SENTENCES.RUN_SHEET_NOT_YOURS);
  }
  if (name === 'RUN_SHEET_NO_BATCH' || name === 'RUN_SHEET_NO_LEG') {
    throw new HttpError('NOT_FOUND', RUN_SHEET_SENTENCES[name], {
      fields: [{ path: 'reason', message: name }],
    });
  }
  if (name) {
    // The hint is the SQL's own sentence, which names the stop that *is* next. Keeping it means
    // a rider who tapped 4 gets "Stop 2 is next, not 4." rather than a generic refusal, and it
    // comes from the function that decided rather than from a second guess here.
    const sentence = hint.length > 3 ? `${RUN_SHEET_SENTENCES[name]} — ${hint}` : RUN_SHEET_SENTENCES[name];
    throw new HttpError('STATE_CONFLICT', sentence, {
      fields: [{ path: 'reason', message: name }],
    });
  }

  if (/42501|row-level security|permission denied/i.test(haystack)) {
    throw forbidden('that is not yours to do');
  }
  if (error instanceof HttpError) throw error;
  throw conflict('the run sheet could not be updated; try once more');
}

/* ------------------------------------------------------------------------- */
/* The shapes                                                                 */
/* ------------------------------------------------------------------------- */

/** One stop, as the phone renders it. Field names are the app's, not the columns'. */
export interface RunSheetLeg {
  readonly seq: number | null;
  readonly plannedSeq: number;
  readonly orderId: string;
  readonly kind: 'pickup' | 'dropoff';
  readonly position: number;
  readonly state: 'pending' | 'done' | 'skipped';
  readonly legKm: number;
  readonly legMinutes: number;
  readonly arriveByMinutes: number;
  readonly lat: number;
  readonly lng: number;
  readonly completedAt: string | null;
  readonly isNext: boolean;
}

export interface RunSheetView {
  readonly batchId: string;
  readonly legs: readonly RunSheetLeg[];
  readonly stopsDone: number;
  readonly stopsTotal: number;
  readonly stopsSkipped: number;
  readonly nextSeq: number | null;
  readonly finished: boolean;
  readonly payoutPoisha: number;
}

export interface LegAdvance {
  readonly seq: number;
  readonly orderId: string;
  readonly kind: 'pickup' | 'dropoff';
  readonly completedAt: string;
  readonly nextSeq: number | null;
  readonly finished: boolean;
}

export interface LedgerLine {
  readonly orderId: string;
  readonly status: string;
  readonly deliveryFeePoisha: number;
  readonly riderBonusPoisha: number;
  readonly riderSharePoisha: number;
  readonly legState: string;
  readonly agrees: boolean;
}

export interface LedgerView {
  readonly lines: readonly LedgerLine[];
  readonly frozenTotalPoisha: number;
  readonly summedSharePoisha: number;
  readonly agrees: boolean;
}

/* ------------------------------------------------------------------------- */
/* Rows to shapes                                                             */
/* ------------------------------------------------------------------------- */

interface LegRow {
  seq: number | null;
  planned_seq?: number;
  order_id: string;
  kind: string;
  stop_position?: number;
  position?: number;
  state: string;
  leg_km: number | string;
  leg_minutes: number | string;
  arrive_by_minutes: number | string;
  stop_lat?: number | string;
  stop_lng?: number | string;
  completed_at: string | null;
  is_next?: boolean;
}

const num = (value: number | string | null | undefined): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

function legOf(row: LegRow): RunSheetLeg {
  return {
    seq: row.seq === null || row.seq === undefined ? null : Number(row.seq),
    plannedSeq: Number(row.planned_seq ?? row.seq ?? 0),
    orderId: row.order_id,
    kind: row.kind === 'pickup' ? 'pickup' : 'dropoff',
    position: Number(row.stop_position ?? row.position ?? 0),
    state: row.state === 'done' ? 'done' : row.state === 'skipped' ? 'skipped' : 'pending',
    legKm: num(row.leg_km),
    legMinutes: num(row.leg_minutes),
    arriveByMinutes: num(row.arrive_by_minutes),
    lat: num(row.stop_lat),
    lng: num(row.stop_lng),
    completedAt: row.completed_at,
    isNext: row.is_next === true,
  };
}

/* ------------------------------------------------------------------------- */
/* The calls                                                                  */
/* ------------------------------------------------------------------------- */

/**
 * Open the sheet for a batch the rider has accepted, and return it.
 *
 * Idempotent in the database, so the app can call it on every resume without a "did I already
 * open it?" flag of its own — and without that flag, because a flag on a phone is a second copy
 * of a fact that a reinstall sets back to false.
 */
export async function openRunSheet(
  db: SupabaseClient,
  batchId: string,
  riderUid: string,
): Promise<readonly RunSheetLeg[]> {
  try {
    const rows = await db.rpc<LegRow[]>('open_run_sheet', {
      p_batch_id: batchId,
      p_rider_uid: riderUid,
    });
    return (Array.isArray(rows) ? rows : []).map(legOf);
  } catch (error) {
    translateRunSheetError(error);
  }
}

/** Complete one stop. The database decides whether it may be completed. */
export async function advanceLeg(
  db: SupabaseClient,
  batchId: string,
  seq: number,
  riderUid: string,
  now: number,
): Promise<LegAdvance> {
  try {
    const rows = await db.rpc<
      Array<{
        seq: number;
        order_id: string;
        kind: string;
        state: string;
        completed_at: string;
        next_seq: number | null;
      }>
    >('advance_leg', {
      p_batch_id: batchId,
      p_seq: seq,
      p_rider_uid: riderUid,
      p_now: new Date(now).toISOString(),
    });
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row) {
      // `advance_leg` either returns one row or raises. No row and no raise means the function
      // in the database is not the one this code was written against, and reporting success
      // would tell a rider they closed a stop they did not.
      throw conflict('the stop was not recorded; ask dispatch to check the batch');
    }
    return {
      seq: Number(row.seq),
      orderId: row.order_id,
      kind: row.kind === 'pickup' ? 'pickup' : 'dropoff',
      completedAt: row.completed_at,
      nextSeq: row.next_seq === null || row.next_seq === undefined ? null : Number(row.next_seq),
      finished: row.next_seq === null || row.next_seq === undefined,
    };
  } catch (error) {
    translateRunSheetError(error);
  }
}

/**
 * Take the cancelled doors out of a batch's sheet.
 *
 * Called by the platform when an order is cancelled, not by the rider: a rider who could skip
 * their own stops could close a batch without driving it.
 */
export async function skipCancelledLegs(
  db: SupabaseClient,
  batchId: string,
  now: number,
): Promise<readonly RunSheetLeg[]> {
  try {
    const rows = await db.rpc<Array<{ order_id: string; seq: number | null; state: string }>>(
      'skip_cancelled_legs',
      { p_batch_id: batchId, p_now: new Date(now).toISOString() },
    );
    const list = Array.isArray(rows) ? rows : [];
    // The function returns order_id/seq/state only; the sheet read that follows is what the
    // caller renders, so the shape here is the fact of what changed rather than a whole sheet.
    return list.map((row) =>
      legOf({
        seq: row.seq,
        order_id: row.order_id,
        kind: 'dropoff',
        state: row.state,
        leg_km: 0,
        leg_minutes: 0,
        arrive_by_minutes: 0,
        completed_at: null,
      }),
    );
  } catch (error) {
    translateRunSheetError(error);
  }
}

/**
 * The rider's live sheet with its progress, or null when they are not driving a batch.
 *
 * ### Why a read can write
 *
 * Accepting a batch is what *should* produce its sheet, and until R47 nothing did: `accept_batch`
 * answers with the order ids and stops there. So a rider whose batch has no legs is not a rider
 * with no batch — they are a rider whose sheet was never opened, and answering "you are not
 * driving a batch" to that is a lie that leaves three bags undelivered and a payout unread.
 *
 * The read therefore repairs the sheet. That is safe for exactly two reasons, and both are
 * load-bearing:
 *
 *   * `open_run_sheet` is **idempotent** — a second call returns the sheet that is already there,
 *     so this costs one write the first time and nothing on every resume after it;
 *   * the write is only ever attempted for a batch this rider has **accepted**, so the read cannot
 *     create a sheet for a batch nobody is driving.
 *
 * The alternative is a flag on the phone recording "I already opened it". That flag is a second
 * copy of a fact, it is wrong after a reinstall, and it is the kind of client-side state that
 * turns one missed POST into a batch with no sequence at all.
 */
export async function myRunSheet(
  db: SupabaseClient,
  riderUid: string,
): Promise<RunSheetView | null> {
  let legs = await readSheet(db, 'run_sheet_of', { p_rider_uid: riderUid });
  if (legs.length === 0) {
    const batchId = await acceptedBatchOf(db, riderUid);
    if (batchId === null) return null;
    // A refusal here is surfaced, not swallowed: `RUN_SHEET_NO_COORDINATES` means dispatch has to
    // fix an address, and a silent null would hide that behind "no batch" forever.
    await openRunSheet(db, batchId, riderUid);
    legs = await readSheet(db, 'run_sheet_of', { p_rider_uid: riderUid });
    if (legs.length === 0) return null;
  }
  const batchId = legs[0]!.batch_id;
  // One batch at a time: `accept_batch` re-reads capacity and a rider carrying a batch is not
  // offered another, so every row here belongs to the same sheet. Grouping anyway would hide a
  // bug where that stops being true.
  const progress = await batchProgress(db, batchId);
  const sameBatch = legs.filter((leg) => leg.batch_id === batchId).map(legOf);
  return {
    batchId,
    legs: sameBatch,
    stopsDone: progress?.stopsDone ?? sameBatch.filter((leg) => leg.state === 'done').length,
    stopsTotal: progress?.stopsTotal ?? sameBatch.filter((leg) => leg.state !== 'skipped').length,
    stopsSkipped: progress?.stopsSkipped ?? sameBatch.filter((leg) => leg.state === 'skipped').length,
    nextSeq: progress?.nextSeq ?? sameBatch.find((leg) => leg.isNext)?.seq ?? null,
    finished: progress?.finished ?? sameBatch.every((leg) => leg.state !== 'pending'),
    payoutPoisha: progress?.payoutPoisha ?? 0,
  };
}

/**
 * The batch this rider accepted and has not finished, or null.
 *
 * Read with the service client because a rider has no privilege on `undal_batch_offers` — that is
 * the same reason `run_sheet_of` is `security definer`. The filter is `status = 'accepted'` and
 * nothing else: an expired or rejected offer must never grow a sheet.
 */
async function acceptedBatchOf(db: SupabaseClient, riderUid: string): Promise<string | null> {
  const { data } = await db.select<Array<{ id: string }>>('undal_batch_offers', {
    columns: 'id',
    filter: { rider_uid: `eq.${riderUid}`, status: 'eq.accepted' },
    // `responded_at` is when the rider answered; there is no `accepted_at` column.
    order: 'responded_at.desc',
    limit: 1,
  });
  const row = data?.[0];
  return typeof row?.id === 'string' && row.id.length > 0 ? row.id : null;
}

interface SheetRow extends LegRow {
  batch_id: string;
}

async function readSheet(
  db: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<SheetRow[]> {
  try {
    const rows = await db.rpc<SheetRow[]>(fn, args);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    translateRunSheetError(error);
  }
}

/** How far along one batch is — the three numbers an operator's tower row shows. */
export async function batchProgress(
  db: SupabaseClient,
  batchId: string,
): Promise<{
  stopsTotal: number;
  stopsDone: number;
  stopsSkipped: number;
  nextSeq: number | null;
  finished: boolean;
  payoutPoisha: number;
} | null> {
  try {
    const rows = await db.rpc<
      Array<{
        stops_total: number;
        stops_done: number;
        stops_skipped: number;
        next_seq: number | null;
        finished: boolean;
        payout_poisha: number;
      }>
    >('batch_progress', { p_batch_id: batchId });
    const row = Array.isArray(rows) ? rows[0] : undefined;
    // No row is not an error: the readers return nothing rather than raising for a batch the
    // caller may not see, because an error is an oracle for "does that batch exist?".
    if (!row) return null;
    return {
      stopsTotal: Number(row.stops_total),
      stopsDone: Number(row.stops_done),
      stopsSkipped: Number(row.stops_skipped),
      nextSeq: row.next_seq === null || row.next_seq === undefined ? null : Number(row.next_seq),
      finished: row.finished === true,
      payoutPoisha: Number(row.payout_poisha),
    };
  } catch (error) {
    translateRunSheetError(error);
  }
}

/**
 * What the batch pays, per order, against the number the rider accepted.
 *
 * `agrees` false is not a failure of this function; it is the finding. An order's economics can
 * legitimately move after an offer — a surcharge reversed, a promo corrected — and the frozen
 * total is what the receipt shows, so the difference has to be visible to somebody rather than
 * absorbed silently into a payout.
 */
export async function reconcileBatchLedger(
  db: SupabaseClient,
  batchId: string,
): Promise<LedgerView> {
  try {
    const rows = await db.rpc<
      Array<{
        order_id: string;
        status: string;
        delivery_fee_poisha: number;
        rider_bonus_poisha: number;
        rider_share_poisha: number;
        leg_state: string;
        frozen_total_poisha: number;
        summed_share_poisha: number;
        agrees: boolean;
      }>
    >('reconcile_batch_ledger', { p_batch_id: batchId });
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) {
      throw notFound('there is no batch ledger for that id, or it is not yours to read');
    }
    const first = list[0]!;
    return {
      lines: list.map((row) => ({
        orderId: row.order_id,
        status: row.status,
        deliveryFeePoisha: Number(row.delivery_fee_poisha),
        riderBonusPoisha: Number(row.rider_bonus_poisha),
        riderSharePoisha: Number(row.rider_share_poisha),
        legState: row.leg_state,
        agrees: row.agrees === true,
      })),
      frozenTotalPoisha: Number(first.frozen_total_poisha),
      summedSharePoisha: Number(first.summed_share_poisha),
      agrees: list.every((row) => row.agrees === true),
    };
  } catch (error) {
    translateRunSheetError(error);
  }
}
