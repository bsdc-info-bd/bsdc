/**
 * The cash half of the ops desk — the remittance queue, the decision, and what a
 * rider still owes.
 *
 * Split from `admin-ops-desk.test.ts` at the line budget, and the seam is the same
 * one the services use: `admin-ops-desk.ts` answers "what is the platform charging
 * and what is it letting through"; this half is about money that has already moved.
 * Response 22 added the shortfall to every row here, because an operator approving a
 * declaration ৳650 short is approving cash that never arrived.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  decideRemittance,
  pendingRemittances,
  riderCash,
} from '../src/services/admin-cash.js';

const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[] = [];

function stub(routes: Array<{ match: RegExp; body: unknown; status?: number }>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url: decodeURIComponent(url),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const route = routes.find((entry) => entry.match.test(url));
      if (!route) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(route.body), {
        status: route.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

/* -------------------------------------------------------------------------- */
/* Cash                                                                       */
/* -------------------------------------------------------------------------- */

describe("a rider's outstanding cash", () => {
  it('reads the block and the amount the rider is carrying', async () => {
    stub([
      {
        match: /cod_account/,
        body: [{ locked_shifts: 1, cash_poisha: '124050', pending_remittances: 1, blocked: true }],
      },
    ]);
    const cash = await riderCash(db(), 'rider-1');
    expect(cash.blocked).toBe(true);
    expect(cash.cashPoisha).toBe(124050);
    expect(cash.pendingRemittances).toBe(1);
  });

  it('answers a rider with nothing outstanding rather than throwing', async () => {
    // The rider app asks for this *before* it draws the shift button. A 404 here
    // would be a request error on every clean rider's home screen.
    stub([
      {
        match: /cod_account/,
        body: [
          {
            locked_shifts: 0,
            cash_poisha: 0,
            pending_remittances: 0,
            shortfall_poisha: 0,
            owed_poisha: 0,
            blocked: false,
          },
        ],
      },
    ]);
    const cash = await riderCash(db(), 'rider-2');
    expect(cash).toEqual({
      lockedShifts: 0,
      cashPoisha: 0,
      pendingRemittances: 0,
      shortfallPoisha: 0,
      owedPoisha: 0,
      blocked: false,
    });
  });
});

describe('deciding a remittance', () => {
  it('returns the shift status the lock was waiting for', async () => {
    stub([
      {
        match: /decide_remittance/,
        body: { id: 'r1', status: 'approved', shiftId: 's1', shiftStatus: 'approved', riderUid: 'u1', cashPoisha: '124050' },
      },
    ]);
    const result = await decideRemittance(db(), 'admin', {
      id: 'r1',
      decision: 'approved',
      reason: '',
    });
    expect(result.shiftStatus).toBe('approved');
    expect(result.cashPoisha).toBe(124050);
  });
});

describe('the remittance queue', () => {
  it('reads the queue from the function that computes the shortfall', async () => {
    stub([
      {
        match: /rpc\/admin_remittances/,
        body: [
          {
            id: 'r1',
            rider_uid: 'u1',
            shift_id: 's1',
            amount_poisha: '120000',
            owed_poisha: '185000',
            shortfall_poisha: '65000',
            bkash_txid: 'BKX8H2LQ9',
            sender_number: '01712345678',
            sender_name: 'Ao Rider',
            selfie_url: 'https://res.cloudinary.com/x/selfie.jpg',
            screenshot_urls: ['https://res.cloudinary.com/x/tx.png'],
            status: 'pending',
            reason: '',
            created_at: 'x',
            waited_seconds: 5400,
          },
          {
            id: 'r2',
            rider_uid: 'u2',
            shift_id: 's2',
            amount_poisha: 5000,
            owed_poisha: 5000,
            shortfall_poisha: 0,
            bkash_txid: 'BKZ1',
            sender_number: '',
            sender_name: '',
            selfie_url: '',
            screenshot_urls: null,
            status: 'pending',
            reason: '',
            created_at: 'y',
            waited_seconds: 60,
          },
        ],
      },
    ]);
    const rows = await pendingRemittances(db(), 'admin');

    // The numbers an operator needs before deciding: what was sent, what was
    // collected, and what is missing.
    expect(rows[0]?.amountPoisha).toBe(120000);
    expect(rows[0]?.owedPoisha).toBe(185000);
    expect(rows[0]?.shortfallPoisha).toBe(65000);
    expect(rows[0]?.waitedSeconds).toBe(5400);
    expect(rows[0]?.screenshots).toEqual(['https://res.cloudinary.com/x/tx.png']);
    // A null array is an empty list, not a crash.
    expect(rows[1]?.screenshots).toEqual([]);
    expect(rows[1]?.shortfallPoisha).toBe(0);
  });

  it('refuses a non-admin before it reads anything', async () => {
    const calls: string[] = [];
    const client = {
      rpc: async (fn: string) => {
        calls.push(fn);
        return [];
      },
    } as unknown as SupabaseClient;
    await expect(pendingRemittances(client, 'rider')).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
