/**
 * The run sheet over HTTP — R47, `0210`.
 *
 * The interesting assertions here are not "the route calls the function". They are:
 *
 *   * **every refusal the SQL can raise has a sentence**, checked by reading the migration and
 *     comparing the names it raises with the names this Worker can translate. A refusal added to
 *     `0210` and not to `RUN_SHEET_SENTENCES` would arrive on a phone as a 409 carrying a raw
 *     `RUN_SHEET_WHATEVER`, which is a rider staring at an identifier;
 *   * **the reason travels as a field**, so the app renders from its own bn/en strings instead
 *     of parsing an English sentence that somebody will eventually improve;
 *   * **`RUN_SHEET_NOT_YOURS` leaks nothing** — the SQL hint names stop numbers, and those
 *     belong to a batch the caller does not have;
 *   * **an empty state explains itself** rather than rendering blank, because the rule for this
 *     product is that an empty state tells the user what is missing.
 *
 * The read that *repairs* a sheet — `GET /me/sheet` opening one that accepting never did — is in
 * `run-sheet-repair.test.ts`, because it is a different claim about the same route and burying it
 * among the refusals would hide it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BATCH,
  FAR,
  LEGS,
  MID,
  NEAR,
  calls,
  context,
  refusal,
  routes,
  stub,
} from './run-sheet-harness.js';
import { canAdvance, buildRunSheet } from '@undal/shared-math';
import {
  REFUSAL_PARITY,
  RUN_SHEET_SENTENCES,
  translateRunSheetError,
} from '../src/services/run-sheet.js';

// The repo root, four levels up from `undal/workers/dispatch/test/`. The migrations live at the
// repository root rather than under `undal/`, because the whole product shares one database.
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const MIGRATION = readFileSync(
  join(REPO, 'supabase/migrations/0210_undal_batch_run_sheet.sql'),
  'utf8',
);
expect(MIGRATION.length).toBeGreaterThan(1000);

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */

describe('every refusal in the migration has a sentence this Worker can say', () => {
  it('translates each name 0210 raises', () => {
    // Read out of the SQL, not restated beside it: this is the assertion that stops a new
    // refusal arriving on a phone as a bare identifier.
    const raised = [
      ...new Set(
        [...MIGRATION.matchAll(/'(RUN_SHEET_[A-Z_]+)'/g)]
          .map((match) => match[1])
          .filter((name): name is string => name !== undefined),
      ),
    ];
    expect(raised.length).toBeGreaterThanOrEqual(10);
    for (const name of raised) {
      expect(RUN_SHEET_SENTENCES, `${name} is raised by 0210 and has no sentence`).toHaveProperty(name);
      expect(RUN_SHEET_SENTENCES[name as keyof typeof RUN_SHEET_SENTENCES].length).toBeGreaterThan(8);
    }
  });

  it('has no sentence for a refusal the migration does not raise', () => {
    // The other direction: a sentence left behind for a refusal that was renamed is a sentence
    // nobody will ever see, and hides the rename.
    const raised = new Set(
      [...MIGRATION.matchAll(/'(RUN_SHEET_[A-Z_]+)'/g)]
        .map((match) => match[1])
        .filter((name): name is string => name !== undefined),
    );
    for (const name of Object.keys(RUN_SHEET_SENTENCES)) {
      expect(raised, `${name} has a sentence but 0210 never raises it`).toContain(name);
    }
  });

  it('maps every reason canAdvance can return, so the phone and the server agree', () => {
    const sheet = buildRunSheet({
      batchId: BATCH,
      vehicle: 'motorbike',
      storeLat: 24.8949,
      storeLng: 91.8687,
      orders: [
        { orderId: FAR, position: 1, dropoffLat: 24.93, dropoffLng: 91.89 },
        { orderId: MID, position: 2, dropoffLat: 24.91, dropoffLng: 91.88 },
        { orderId: NEAR, position: 3, dropoffLat: 24.9, dropoffLng: 91.875 },
      ],
    });
    const verdicts = [
      canAdvance(sheet, new Set(), 99),
      canAdvance(sheet, new Set([1]), 1),
      canAdvance(sheet, new Set(), 3),
      canAdvance(
        { ...sheet, stops: sheet.stops.filter((s) => s.kind === 'dropoff').map((s, i) => ({ ...s, seq: i + 1 })) },
        new Set(),
        1,
      ),
    ];
    const reasons = verdicts.filter((v) => !v.ok).map((v) => (v as { reason: string }).reason);
    expect(reasons.length).toBeGreaterThanOrEqual(4);
    for (const reason of reasons) {
      const refusal = REFUSAL_PARITY[reason];
      // Read into a local first: an indexed lookup on a `Record<string, …>` is `… | undefined`
      // under `noUncheckedIndexedAccess`, and passing that straight to `toHaveProperty` would
      // assert against `undefined` and pass for the wrong reason.
      expect(refusal, `${reason} has no SQL counterpart`).toBeDefined();
      expect(RUN_SHEET_SENTENCES).toHaveProperty(refusal as string);
    }
  });

  it('gives an unmapped SQL error a status rather than escaping as a 500', () => {
    const thrown = (() => {
      try {
        translateRunSheetError(new Error('connection reset by peer'));
      } catch (error) {
        return error as { status: number; message: string };
      }
      return { status: 0, message: '' };
    })();
    expect(thrown.status).toBe(409);
    expect(thrown.message).not.toContain('connection reset');
  });
});

/* ------------------------------------------------------------------------- */

describe('POST /batch/:id/sheet', () => {
  it('opens the sheet and says which stop is next', async () => {
    stub({ rpc: { open_run_sheet: LEGS } });
    const response = await routes().open(context({ uid: 'rider-1', params: { id: BATCH } }));
    const body = (await response.json()) as { legs: unknown[]; count: number; line: string };
    expect(body.count).toBe(4);
    expect(body.line).toContain('Stop');
    expect(calls[0]!.url).toContain('/rpc/open_run_sheet');
    expect(calls[0]!.body).toMatchObject({ p_batch_id: BATCH, p_rider_uid: 'rider-1' });
  });

  it('reads the rider from the session, never from the body', async () => {
    stub({ rpc: { open_run_sheet: LEGS } });
    await routes().open(context({ uid: 'rider-7', params: { id: BATCH } }));
    // There is no field a caller could set to open somebody else's sheet.
    expect(calls[0]!.body).toEqual({ p_batch_id: BATCH, p_rider_uid: 'rider-7' });
  });

  it('refuses a caller with no session', async () => {
    stub({});
    const denied = await refusal(routes().open(context({ params: { id: BATCH } })));
    expect(denied.status).toBe(403);
  });

  it('shapes the rows into the fields the phone renders', async () => {
    stub({ rpc: { open_run_sheet: LEGS } });
    const response = await routes().open(context({ uid: 'rider-1', params: { id: BATCH } }));
    const body = (await response.json()) as {
      legs: Array<Record<string, unknown>>;
    };
    const second = body.legs[1]!;
    expect(second).toMatchObject({
      seq: 2,
      kind: 'dropoff',
      position: 3,
      legKm: 0.852,
      legMinutes: 5.6,
      arriveByMinutes: 8.6,
      state: 'pending',
    });
    // numeric columns arrive as strings from PostgREST; a phone that renders "0.852" km must not
    // have to know that.
    expect(typeof second.legKm).toBe('number');
  });

  it('explains a sheet with no stops left instead of rendering blank', async () => {
    stub({ rpc: { open_run_sheet: [] } });
    const response = await routes().open(context({ uid: 'rider-1', params: { id: BATCH } }));
    const body = (await response.json()) as { count: number; line: string };
    expect(body.count).toBe(0);
    expect(body.line).toBe('This batch has no stops left.');
  });
});

/* ------------------------------------------------------------------------- */

describe('POST /batch/:id/sheet/:seq/done', () => {
  it('closes a stop and reports the one after it', async () => {
    stub({
      rpc: {
        advance_leg: [
          { seq: 2, order_id: NEAR, kind: 'dropoff', state: 'done',
            completed_at: '2026-12-07T12:00:00.000Z', next_seq: 3 },
        ],
      },
    });
    const response = await routes().done(
      context({ uid: 'rider-1', params: { id: BATCH, seq: '2' } }),
    );
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ seq: 2, orderId: NEAR, nextSeq: 3, finished: false, line: 'Stop 3 is next.' });
    expect(calls[0]!.body).toMatchObject({ p_batch_id: BATCH, p_seq: 2, p_rider_uid: 'rider-1' });
  });

  it('says so when the closed stop was the last one', async () => {
    stub({
      rpc: {
        advance_leg: [
          { seq: 3, order_id: FAR, kind: 'dropoff', state: 'done',
            completed_at: '2026-12-07T12:20:00.000Z', next_seq: null },
        ],
      },
    });
    const response = await routes().done(
      context({ uid: 'rider-1', params: { id: BATCH, seq: '3' } }),
    );
    const body = (await response.json()) as { finished: boolean; nextSeq: unknown; line: string };
    expect(body.finished).toBe(true);
    expect(body.nextSeq).toBeNull();
    expect(body.line).toBe('That was the last stop on this batch.');
  });

  it('refuses a stop number outside the sheet before asking the database', async () => {
    stub({});
    for (const seq of ['0', '5', '-1', 'two']) {
      const denied = await refusal(
        routes().done(context({ uid: 'rider-1', params: { id: BATCH, seq } })),
      );
      expect(denied.status, `seq ${seq}`).toBe(400);
    }
    expect(calls.some((call) => call.url.includes('advance_leg'))).toBe(false);
  });

  it('turns an out-of-sequence refusal into a 409 carrying the reason and the SQL hint', async () => {
    stub({
      failures: {
        advance_leg: {
          status: 409,
          message: 'RUN_SHEET_OUT_OF_SEQUENCE',
          hint: 'Stop 2 is next, not 4.',
        },
      },
    });
    const denied = await refusal(
      routes().done(context({ uid: 'rider-1', params: { id: BATCH, seq: '4' } })),
    );
    expect(denied.status).toBe(409);
    expect(denied.fields).toContainEqual({ path: 'reason', message: 'RUN_SHEET_OUT_OF_SEQUENCE' });
    // The hint comes from the same function that decided, so it names the stop that is next.
    expect(denied.message).toContain('Stop 2 is next, not 4.');
    expect(denied.message).toContain('complete the earlier stops first');
  });

  it('turns "already done" into a 409, because a retry must not look like a failure', async () => {
    stub({
      failures: {
        advance_leg: {
          status: 409,
          message: 'RUN_SHEET_ALREADY_DONE',
          hint: 'Stop 2 was completed at 2026-12-07T12:00:00Z.',
        },
      },
    });
    const denied = await refusal(
      routes().done(context({ uid: 'rider-1', params: { id: BATCH, seq: '2' } })),
    );
    expect(denied.status).toBe(409);
    expect(denied.fields).toContainEqual({ path: 'reason', message: 'RUN_SHEET_ALREADY_DONE' });
  });

  it('turns a stop that is not on the sheet into a 404', async () => {
    stub({ failures: { advance_leg: { status: 404, message: 'RUN_SHEET_NO_LEG' } } });
    const denied = await refusal(
      routes().done(context({ uid: 'rider-1', params: { id: BATCH, seq: '4' } })),
    );
    expect(denied.status).toBe(404);
    expect(denied.fields).toContainEqual({ path: 'reason', message: 'RUN_SHEET_NO_LEG' });
  });

  it('turns "not delivered yet" into a 409 that says what to do first', async () => {
    stub({
      failures: {
        advance_leg: {
          status: 409,
          message: 'RUN_SHEET_ORDER_NOT_DELIVERED',
          hint: 'That order is on_the_way, not delivered.',
        },
      },
    });
    const denied = await refusal(
      routes().done(context({ uid: 'rider-1', params: { id: BATCH, seq: '2' } })),
    );
    expect(denied.status).toBe(409);
    expect(denied.message).toContain('record the delivery before you close the stop');
  });

  it("refuses another rider's batch with a 403 that leaks nothing from the hint", async () => {
    stub({
      failures: {
        advance_leg: {
          status: 403,
          message: 'RUN_SHEET_NOT_YOURS',
          // The SQL hint for other refusals names stop numbers; if one ever rode along here it
          // would describe a batch the caller does not have.
          hint: 'Stop 2 is next, not 4.',
        },
      },
    });
    const denied = await refusal(
      routes().done(context({ uid: 'rider-2', params: { id: BATCH, seq: '4' } })),
    );
    expect(denied.status).toBe(403);
    expect(denied.message).toBe('that batch belongs to another rider');
    expect(denied.message).not.toContain('Stop 2');
    expect(denied.fields ?? []).toEqual([]);
  });

  it('refuses to report success when the function returned nothing', async () => {
    // No row and no raise means the database is not running the function this code was written
    // against. Claiming the stop closed would tell a rider they are further along than they are.
    stub({ rpc: { advance_leg: [] } });
    const denied = await refusal(
      routes().done(context({ uid: 'rider-1', params: { id: BATCH, seq: '2' } })),
    );
    expect(denied.status).toBe(409);
    expect(denied.message).toContain('was not recorded');
  });
});

/* ------------------------------------------------------------------------- */

describe('GET /me/sheet', () => {
  it('returns the sheet with its progress beside it', async () => {
    stub({
      rpc: {
        run_sheet_of: LEGS.map((leg, index) => ({ ...leg, batch_id: BATCH, is_next: index === 0 })),
        batch_progress: [
          { stops_total: 4, stops_done: 0, stops_skipped: 0, next_seq: 1, finished: false,
            payout_poisha: 18750 },
        ],
      },
    });
    const response = await routes().mine(context({ uid: 'rider-1', method: 'GET' }));
    const body = (await response.json()) as { sheet: Record<string, unknown>; line: string };
    expect(body.sheet).toMatchObject({
      batchId: BATCH,
      stopsTotal: 4,
      nextSeq: 1,
      finished: false,
      payoutPoisha: 18750,
    });
    expect(body.line).toBe('Stop 1 of 4 is next.');
  });

  it('tells a rider with no batch that they have no batch', async () => {
    stub({ rpc: { run_sheet_of: [] } });
    const response = await routes().mine(context({ uid: 'rider-1', method: 'GET' }));
    const body = (await response.json()) as { sheet: unknown; line: string };
    expect(body.sheet).toBeNull();
    expect(body.line).toBe('You are not driving a batch right now.');
  });

  it('says so when every stop is closed', async () => {
    stub({
      rpc: {
        run_sheet_of: LEGS.map((leg) => ({ ...leg, batch_id: BATCH, state: 'done', is_next: false })),
        batch_progress: [
          { stops_total: 4, stops_done: 4, stops_skipped: 0, next_seq: null, finished: true,
            payout_poisha: 18750 },
        ],
      },
    });
    const response = await routes().mine(context({ uid: 'rider-1', method: 'GET' }));
    const body = (await response.json()) as { line: string };
    expect(body.line).toBe('Every stop on this batch is closed.');
  });

  it('still renders a sheet when the progress read returns nothing', async () => {
    // `batch_progress` returns no rows for a batch the caller may not see. The legs are already
    // in hand, so the counts fall back to being derived from them rather than failing the read.
    stub({
      rpc: {
        run_sheet_of: LEGS.map((leg, index) => ({ ...leg, batch_id: BATCH, is_next: index === 1,
          state: index === 0 ? 'done' : 'pending' })),
        batch_progress: [],
      },
    });
    const response = await routes().mine(context({ uid: 'rider-1', method: 'GET' }));
    const body = (await response.json()) as { sheet: Record<string, unknown>; line: string };
    expect(body.sheet).toMatchObject({ stopsDone: 1, stopsTotal: 4, nextSeq: 2 });
    expect(body.line).toBe('Stop 2 of 4 is next.');
  });
});

/* ------------------------------------------------------------------------- */

describe('GET /batch/:id/ledger', () => {
  it('reports a batch that reconciles', async () => {
    stub({
      rpc: {
        reconcile_batch_ledger: [
          { order_id: NEAR, status: 'delivered', delivery_fee_poisha: 5000,
            rider_bonus_poisha: 250, rider_share_poisha: 5250, leg_state: 'done',
            frozen_total_poisha: 18750, summed_share_poisha: 18750, agrees: true },
        ],
      },
    });
    const response = await routes().ledger(
      context({ uid: 'admin-1', role: 'admin', params: { id: BATCH }, method: 'GET' }),
    );
    const body = (await response.json()) as { agrees: boolean; line: string };
    expect(body.agrees).toBe(true);
    expect(body.line).toContain('reconciles to the payout the rider accepted');
  });

  it('names both numbers when a batch does not reconcile', async () => {
    stub({
      rpc: {
        reconcile_batch_ledger: [
          { order_id: NEAR, status: 'delivered', delivery_fee_poisha: 5000,
            rider_bonus_poisha: 250, rider_share_poisha: 5250, leg_state: 'done',
            frozen_total_poisha: 18750, summed_share_poisha: 12750, agrees: false },
          { order_id: MID, status: 'cancelled', delivery_fee_poisha: 6000,
            rider_bonus_poisha: 0, rider_share_poisha: 6000, leg_state: 'skipped',
            frozen_total_poisha: 18750, summed_share_poisha: 12750, agrees: false },
        ],
      },
    });
    const response = await routes().ledger(
      context({ uid: 'admin-1', role: 'admin', params: { id: BATCH }, method: 'GET' }),
    );
    const body = (await response.json()) as { agrees: boolean; line: string; lines: unknown[] };
    expect(body.agrees).toBe(false);
    expect(body.line).toContain('18750');
    expect(body.line).toContain('12750');
    expect(body.lines).toHaveLength(2);
  });

  it('reports 404 rather than an empty ledger when there is nothing to read', async () => {
    // The SQL returns no rows for a batch the caller may not see. An empty ledger that reads as
    // "it reconciles" would be the wrong answer to the right question.
    stub({ rpc: { reconcile_batch_ledger: [] } });
    const denied = await refusal(
      routes().ledger(context({ uid: 'admin-1', role: 'admin', params: { id: BATCH }, method: 'GET' })),
    );
    expect(denied.status).toBe(404);
  });
});

/* ------------------------------------------------------------------------- */

describe('GET /batch/:id/progress', () => {
  it('counts the cancelled doors separately from the closed ones', async () => {
    stub({
      rpc: {
        batch_progress: [
          { stops_total: 3, stops_done: 2, stops_skipped: 1, next_seq: 3, finished: false,
            payout_poisha: 18750 },
        ],
      },
    });
    const response = await routes().progress(
      context({ uid: 'rider-1', params: { id: BATCH }, method: 'GET' }),
    );
    const body = (await response.json()) as { line: string };
    expect(body.line).toBe('2 of 3 stops closed. 1 cancelled.');
  });

  it('explains a progress read that returned nothing', async () => {
    stub({ rpc: { batch_progress: [] } });
    const response = await routes().progress(
      context({ uid: 'rider-1', params: { id: BATCH }, method: 'GET' }),
    );
    const body = (await response.json()) as { progress: unknown; line: string };
    expect(body.progress).toBeNull();
    expect(body.line).toContain('not yours to see');
  });
});

/* ------------------------------------------------------------------------- */

describe('POST /batch/:id/sheet/cancellations', () => {
  it('takes the cancelled doors out and says how many are left', async () => {
    stub({
      rpc: {
        skip_cancelled_legs: [
          { order_id: NEAR, seq: 1, state: 'done' },
          { order_id: FAR, seq: 2, state: 'pending' },
          { order_id: MID, seq: null, state: 'skipped' },
        ],
      },
    });
    const response = await routes().cancellations(context({ params: { id: BATCH } }));
    const body = (await response.json()) as { skipped: number; remaining: number; line: string };
    expect(body.skipped).toBe(1);
    expect(body.remaining).toBe(2);
    expect(body.line).toContain('re-measured');
  });

  it('says so when nothing was cancelled', async () => {
    stub({
      rpc: {
        skip_cancelled_legs: [
          { order_id: NEAR, seq: 1, state: 'done' },
          { order_id: MID, seq: 2, state: 'pending' },
        ],
      },
    });
    const response = await routes().cancellations(context({ params: { id: BATCH } }));
    const body = (await response.json()) as { skipped: number; line: string };
    expect(body.skipped).toBe(0);
    expect(body.line).toBe('No order on this batch has been cancelled.');
  });

  it('requires the platform secret, and refuses a wrong one with a 400 not a 401', async () => {
    stub({});
    // A 401 would tell a caller they had found the right shape and the wrong value.
    const wrong = await refusal(
      routes().cancellations(context({ params: { id: BATCH }, secret: 'not-the-secret-xx' })),
    );
    expect(wrong.status).toBe(400);

    const missing = await refusal(
      routes().cancellations(context({ params: { id: BATCH }, secret: null })),
    );
    expect(missing.status).toBe(400);

    expect(calls.some((call) => call.url.includes('skip_cancelled_legs'))).toBe(false);
  });

  it('refuses a secret of the right length but the wrong bytes', async () => {
    stub({});
    const denied = await refusal(
      routes().cancellations(context({ params: { id: BATCH }, secret: 'dispatch-secreT' })),
    );
    expect(denied.status).toBe(400);
  });
});
