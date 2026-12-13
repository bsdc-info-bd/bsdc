/**
 * The run sheet over HTTP — R47, `0210`.
 *
 *   POST /batch/:id/sheet                 open the sheet for a batch you accepted   (rider)
 *   GET  /me/sheet                        the sheet you are driving, with progress  (rider)
 *   POST /batch/:id/sheet/:seq/done       close one stop                           (rider)
 *   GET  /batch/:id/progress              how far along one batch is        (rider, admin)
 *   GET  /batch/:id/ledger                what it pays against what was accepted    (admin)
 *   POST /batch/:id/sheet/cancellations   take the cancelled doors out     (platform secret)
 *
 * ### Who may call what
 *
 * Every rider route reads **the caller's own uid** from the session. There is no `?riderUid=`
 * anywhere in this file and there cannot be: a parameter like that is the shape of the bug where
 * one rider closes another rider's stops. `0210` repeats the check inside the function, so a
 * route that got this wrong would still refuse.
 *
 * The cancellation route is the platform's, not the rider's. A rider who could skip their own
 * stops could close a batch without driving it, and the skipped row is what a later dispute
 * about their earnings is read from.
 *
 * ### Why `:seq` is a number and not an order id
 *
 * The sheet is an order, and the rider's screen shows "stop 2 of 4". Closing a stop by its
 * number is what the phone can do without holding the whole sheet in memory, and it is what
 * makes an out-of-order tap refuseable: `advance_leg` compares the number with the highest
 * completed one. Closing by order id would need the same comparison after a lookup, and would
 * let a client that had cached an old sheet name a door that is no longer on it.
 */
import { badRequest, forbidden, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  advanceLeg,
  batchProgress,
  myRunSheet,
  openRunSheet,
  reconcileBatchLedger,
  skipCancelledLegs,
} from '../services/run-sheet.js';

/**
 * A stop number. Bounded because the sheet is bounded: one kitchen plus a motorbike's three
 * bags is four, and `0210` checks the same bound on the column. A number outside it is not a
 * sheet question, so it is refused here rather than sent to Postgres to be refused there.
 */
const SeqParam = z.coerce.number().int().min(1).max(4);

const BatchId = z.string().trim().min(1).max(64);

function uidOf(context: RouteContext): string {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return uid;
}

function seqOf(context: RouteContext): number {
  const parsed = SeqParam.safeParse(param(context, 'seq'));
  if (!parsed.success) {
    throw badRequest('a stop number is 1 to 4', [
      { path: 'seq', message: 'must be a whole number from 1 to 4' },
    ]);
  }
  return parsed.data;
}

function batchIdOf(context: RouteContext): string {
  const parsed = BatchId.safeParse(param(context, 'id'));
  if (!parsed.success) throw badRequest('that is not a batch id');
  return parsed.data;
}

/**
 * The platform's secret, compared in constant time.
 *
 * Not `presented === expected`: a short-circuiting compare stops at the first differing byte, so
 * how long it takes says how much of the secret the caller had right. The length check stays,
 * because the loop below reads `expected` by index and an empty secret must refuse rather than
 * compare equal to nothing.
 */
function serviceCall(context: RouteContext, deps: Deps): void {
  const presented = context.request.headers.get('X-Internal-Secret') ?? '';
  const expected = deps.env.UNDAL_INTERNAL_SECRET ?? '';
  if (expected.length === 0 || presented.length !== expected.length) {
    throw badRequest('this route is for the platform, not a phone');
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) throw badRequest('this route is for the platform, not a phone');
}

export function runSheetRoutes(deps: Deps) {
  const db = () => deps.service;
  const noStore = { headers: { 'cache-control': 'no-store' } } as const;

  return {
    /**
     * `POST /batch/:id/sheet` — open the sheet and return it.
     *
     * A POST that is safe to retry, because `open_run_sheet` returns the sheet that is already
     * there on a second call. The app calls it on accept and on every resume, so it must not
     * need a "did I already open it?" flag of its own: a flag on a phone is a second copy of a
     * fact, and a reinstall sets it back to false.
     */
    async open(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const legs = await openRunSheet(db(), batchIdOf(context), uid);
      return json(
        {
          legs,
          count: legs.length,
          // The sheet's own sentence, so an empty state is explained rather than blank. There is
          // no empty state for an accepted batch, but a rider who reaches this after a
          // redispatch deserves to be told what they are looking at.
          line:
            legs.length === 0
              ? 'This batch has no stops left.'
              : `Stop ${legs.find((leg) => leg.isNext)?.seq ?? '—'} of ` +
                `${legs.filter((leg) => leg.state !== 'skipped').length} is next.`,
        },
        { status: 200, ...noStore },
      );
    },

    /** `GET /me/sheet` — the rider's live sheet, or an explanation that they have none. */
    async mine(context: RouteContext): Promise<Response> {
      const view = await myRunSheet(db(), uidOf(context));
      return json(
        {
          sheet: view,
          line:
            view === null
              ? 'You are not driving a batch right now.'
              : view.finished
                ? 'Every stop on this batch is closed.'
                : `Stop ${view.nextSeq ?? '—'} of ${view.stopsTotal} is next.`,
        },
        { ...noStore, headers: { 'cache-control': 'private, no-store' } },
      );
    },

    /**
     * `POST /batch/:id/sheet/:seq/done` — close one stop.
     *
     * The database decides whether it may be closed: in sequence, not already closed, kitchen
     * first, and — for a door — only once the order is `delivered`. This route only translates
     * the refusal into a sentence and a code the app can render.
     */
    async done(context: RouteContext): Promise<Response> {
      const uid = uidOf(context);
      const result = await advanceLeg(db(), batchIdOf(context), seqOf(context), uid, deps.now());
      return json(
        {
          ...result,
          line: result.finished
            ? 'That was the last stop on this batch.'
            : `Stop ${result.nextSeq} is next.`,
        },
        { status: 200, ...noStore },
      );
    },

    /** `GET /batch/:id/progress` — the three numbers a tower row shows. */
    async progress(context: RouteContext): Promise<Response> {
      const view = await batchProgress(db(), batchIdOf(context));
      return json(
        {
          progress: view,
          line:
            view === null
              ? 'There is no sheet for that batch, or it is not yours to see.'
              : `${view.stopsDone} of ${view.stopsTotal} stops closed.` +
                (view.stopsSkipped > 0 ? ` ${view.stopsSkipped} cancelled.` : ''),
        },
        noStore,
      );
    },

    /**
     * `GET /batch/:id/ledger` — what the batch pays against what the rider accepted.
     *
     * An operator's route: the frozen total is what a receipt shows and the summed shares are
     * what the orders now say, and when those differ somebody has to look. A rider sees their
     * own earnings on `/me/earnings`; this is the reconciliation, not the balance.
     */
    async ledger(context: RouteContext): Promise<Response> {
      const view = await reconcileBatchLedger(db(), batchIdOf(context));
      return json(
        {
          ...view,
          line: view.agrees
            ? 'Every order on this batch reconciles to the payout the rider accepted.'
            : `This batch does not reconcile: the rider accepted ${view.frozenTotalPoisha} ` +
              `and the live orders sum to ${view.summedSharePoisha}.`,
        },
        noStore,
      );
    },

    /**
     * `POST /batch/:id/sheet/cancellations` — take the cancelled doors out.
     *
     * Called by core when an order is cancelled while a rider is carrying it. The remaining
     * doors are still real, so the batch does not become undeliverable; the cancelled one loses
     * its stop number and the legs after it are re-measured, because the stop before them is
     * gone and quoting the old distance would give a customer an ETA for a drive nobody makes.
     */
    async cancellations(context: RouteContext): Promise<Response> {
      serviceCall(context, deps);
      const legs = await skipCancelledLegs(db(), batchIdOf(context), deps.now());
      const skipped = legs.filter((leg) => leg.state === 'skipped').length;
      return json(
        {
          legs,
          skipped,
          remaining: legs.filter((leg) => leg.state !== 'skipped').length,
          line:
            skipped === 0
              ? 'No order on this batch has been cancelled.'
              : `${skipped} door${skipped === 1 ? '' : 's'} left the sheet; the stops after ` +
                'it were re-measured.',
        },
        { status: 200, ...noStore },
      );
    },
  };
}
