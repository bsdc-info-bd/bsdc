/**
 * `GET /me/sheet` — the read that repairs a sheet accepting never opened.
 *
 * Until R47 nothing opened a sheet when a batch was accepted: `accept_batch` answers with the
 * order ids and stops there. So the read has to tell "this rider has no batch" apart from "this
 * rider has a batch whose sheet was never opened", and answer the second by opening it. Every
 * assertion here is about that distinction, because getting it wrong either strands three bags or
 * invents work for a rider who is off shift.
 *
 * The route's other behaviour — progress beside the legs, the closed-sheet sentence, the fallback
 * when the progress read is empty — is in `run-sheet.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BATCH, LEGS, calls, context, refusal, routes, stub } from './run-sheet-harness.js';

afterEach(() => vi.restoreAllMocks());

describe('GET /me/sheet, when the sheet was never opened', () => {
  const accepted = [{ id: BATCH }];

  it('issues no write at all for a rider whose sheet already exists', async () => {
    stub({ rpc: { run_sheet_of: LEGS } });
    await routes().mine(context({ uid: 'rider-1', method: 'GET' }));
    // The repair is for a missing sheet only. `open_run_sheet` is idempotent, but idempotent is
    // not free, and a write on every resume is a write on every resume.
    expect(calls.some((call) => call.url.includes('open_run_sheet'))).toBe(false);
    expect(calls.some((call) => call.url.includes('undal_batch_offers'))).toBe(false);
  });

  it('opens the sheet for a batch that was accepted before this Worker could', async () => {
    stub({
      // Empty first, populated after the repair — the two reads have to differ, or the test proves
      // nothing about the write in between them.
      rpc: { run_sheet_of: (call: number) => (call === 1 ? [] : LEGS), open_run_sheet: LEGS },
      tables: { undal_batch_offers: accepted },
    });
    const response = await routes().mine(context({ uid: 'rider-1', method: 'GET' }));
    const body = (await response.json()) as {
      sheet: { batchId: string; legs: unknown[]; stopsTotal: number } | null;
      line: string;
    };
    expect(body.sheet?.batchId).toBe(BATCH);
    expect(body.sheet?.legs).toHaveLength(4);
    expect(body.sheet?.stopsTotal).toBe(4);
    expect(body.line).toBe('Stop 1 of 4 is next.');

    const opened = calls.find((call) => call.url.includes('open_run_sheet'));
    expect(opened, 'the read repaired the sheet').toBeDefined();
    // The batch comes from the rider's own accepted offer and the uid from the session: there is
    // no field a caller could set to open somebody else's sheet.
    expect(opened!.body).toEqual({ p_batch_id: BATCH, p_rider_uid: 'rider-1' });
  });

  it('looks only for a batch this rider accepted, never for one they declined', async () => {
    stub({ rpc: { run_sheet_of: [] }, tables: { undal_batch_offers: [] } });
    await routes().mine(context({ uid: 'rider-9', method: 'GET' }));

    const select = calls.find((call) => call.url.includes('undal_batch_offers'));
    expect(select, 'the repair has to find the batch first').toBeDefined();
    // The filter is the security property: an expired or rejected offer must never grow a sheet,
    // and a rider must never grow one for another rider's batch. PostgREST applies both.
    expect(select!.url).toContain('status=eq.accepted');
    expect(select!.url).toContain('rider_uid=eq.rider-9');
    expect(select!.url).not.toContain('status=eq.offered');
    expect(calls.some((call) => call.url.includes('open_run_sheet'))).toBe(false);
  });

  it('surfaces a refusal from the repair instead of hiding it behind an empty state', async () => {
    stub({
      rpc: { run_sheet_of: [] },
      tables: { undal_batch_offers: accepted },
      failures: {
        open_run_sheet: {
          status: 409,
          message: 'an order on this batch has no pin; dispatch has to fix the address',
          hint: 'RUN_SHEET_NO_COORDINATES',
        },
      },
    });
    // A silent null would tell a rider carrying three bags that they are carrying none, and would
    // hide an address dispatch has to fix.
    const denied = await refusal(routes().mine(context({ uid: 'rider-1', method: 'GET' })));
    expect(denied.status).toBe(409);
    expect(denied.fields).toContainEqual({
      path: 'reason',
      message: 'RUN_SHEET_NO_COORDINATES',
    });
  });

  it('reads the rider from the session, so nobody can ask for another rider’s sheet', async () => {
    stub({ rpc: { run_sheet_of: LEGS } });
    await routes().mine(context({ uid: 'rider-3', method: 'GET' }));
    const read = calls.find((call) => call.url.includes('run_sheet_of'));
    expect(read!.body).toEqual({ p_rider_uid: 'rider-3' });
  });

  it('refuses a caller with no session', async () => {
    stub({});
    const denied = await refusal(routes().mine(context({ method: 'GET' })));
    expect(denied.status).toBe(403);
  });
});
