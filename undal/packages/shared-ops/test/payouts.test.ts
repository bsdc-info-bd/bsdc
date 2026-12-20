/**
 * Payouts — Response 39.
 *
 * The database pins the constraints (`prove-governance.sql`). What is tested here is the
 * three-way seam:
 *
 *   * **the buttons a screen draws** come from the same `mayDecidePayout` the refusal uses, so
 *     an operator cannot be shown a button the service will reject;
 *   * **the amount is the ledger's**, and a payout that settles a row already in a live payout
 *     is refused *by the database* — the service must not paper over that 23505 with a retry;
 *   * **the balance excludes what is already claimed**, because a balance that includes it
 *     offers the same money twice on two consecutive screens.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  actionsFor,
  getPayout,
  listPayouts,
  movePayout,
  outstandingBalance,
  raisePayout,
} from '@undal/shared-ops/payouts';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const PAYOUT = '9f000000-0000-4000-8000-000000000001';
const L1 = '9a000000-0000-4000-8000-000000000001';
const L2 = '9a000000-0000-4000-8000-000000000002';

const payoutRow = (overrides: Record<string, unknown> = {}) => ({
  id: PAYOUT,
  payee_kind: 'rider',
  payee_uid: 'rider-1',
  amount_poisha: '7500',
  status: 'pending',
  method: 'bkash',
  account_ref: '01700000000',
  ledger_ids: [L1],
  requested_by: 'staff-a',
  approved_by: '',
  approved_at: null,
  paid_by: '',
  paid_at: null,
  transaction_id: '',
  reason: '',
  created_at: '2026-12-04T12:00:00.000Z',
  ...overrides,
});

function stub(options: { tables?: Record<string, unknown[]>; rpc?: Record<string, unknown> }) {
  const calls: Array<{ fn: string; body: unknown }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/rpc/')) {
      const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
      calls.push({ fn, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(options.rpc?.[fn] ?? null), { status: 200 });
    }
    const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
    const rows = options.tables?.[table] ?? [];
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` } });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const finance = { uid: 'staff-b', role: 'finance' as const };
const dispatch = { uid: 'staff-d', role: 'dispatch' as const };

/* ------------------------------------------------------------------------- */
/* The buttons                                                                */
/* ------------------------------------------------------------------------- */

describe('the actions a row offers', () => {
  it('offers nothing to a role without the scope', () => {
    expect(actionsFor(dispatch, { requestedBy: 'x', approvedBy: '', status: 'pending' })).toEqual([]);
  });

  it('offers approve and reject to finance on a pending row', () => {
    expect(actionsFor(finance, { requestedBy: 'someone-else', approvedBy: '', status: 'pending' })).toEqual([
      'approve',
      'reject',
    ]);
  });

  it('offers the payer nothing to pay when they approved it', () => {
    // The screen must not draw a button the constraint will refuse: the operator would read
    // "the person who approved a payout cannot also pay it" *after* filling in a transaction id.
    expect(actionsFor(finance, { requestedBy: 'staff-a', approvedBy: 'staff-b', status: 'approved' })).toEqual([]);
  });

  it('offers pay to a third party', () => {
    expect(
      actionsFor({ uid: 'staff-c', role: 'finance' }, { requestedBy: 'staff-a', approvedBy: 'staff-b', status: 'approved' }),
    ).toEqual(['pay']);
  });

  it('offers nothing on a paid row', () => {
    expect(actionsFor(finance, { requestedBy: 'a', approvedBy: 'b', status: 'paid' })).toEqual([]);
  });
});

/* ------------------------------------------------------------------------- */
/* Reading                                                                    */
/* ------------------------------------------------------------------------- */

describe('reading payouts', () => {
  it('coerces the amount and carries the actions', async () => {
    stub({ tables: { undal_payouts: [payoutRow()] } });
    const [payout] = await listPayouts(db(), finance);
    expect(payout!.amountPoisha).toBe(7500);
    expect(payout!.actions).toEqual(['approve', 'reject']);
  });

  it('normalises an unknown status rather than trusting it', async () => {
    stub({ tables: { undal_payouts: [payoutRow({ status: 'sent' })] } });
    const [payout] = await listPayouts(db(), finance);
    expect(payout!.status).toBe('pending');
  });

  it('says there is no such payout rather than returning an empty row', async () => {
    stub({ tables: { undal_payouts: [] } });
    await expect(getPayout(db(), finance, PAYOUT)).rejects.toThrow(/no such payout/);
  });
});

/* ------------------------------------------------------------------------- */
/* Raising                                                                    */
/* ------------------------------------------------------------------------- */

describe('raising a payout', () => {
  it('refuses a role that cannot raise one', async () => {
    stub({});
    await expect(
      raisePayout(db(), dispatch, {
        payeeKind: 'rider',
        payeeUid: 'rider-1',
        ledgerIds: [L1],
        method: 'bkash',
        accountRef: '',
      }),
    ).rejects.toThrow(/only finance/);
  });

  it('refuses a payout with no ledger rows', async () => {
    stub({});
    await expect(
      raisePayout(db(), finance, {
        payeeKind: 'rider',
        payeeUid: 'rider-1',
        ledgerIds: [],
        method: 'bkash',
        accountRef: '',
      }),
    ).rejects.toThrow(/at least one ledger row/);
  });

  it('refuses a bank payout with no account', async () => {
    stub({});
    await expect(
      raisePayout(db(), finance, {
        payeeKind: 'vendor',
        payeeUid: 'vendor-1',
        ledgerIds: [L1],
        method: 'bank',
        accountRef: '  ',
      }),
    ).rejects.toThrow(/needs the account/);
  });

  it('never accepts an amount: the ledger decides it', async () => {
    const calls = stub({
      rpc: { raise_payout: PAYOUT },
      tables: { undal_payouts: [payoutRow({ requested_by: 'staff-b' })] },
    });
    const result = await raisePayout(db(), finance, {
      payeeKind: 'rider',
      payeeUid: 'rider-1',
      ledgerIds: [L1, L2],
      method: 'bkash',
      accountRef: '01700000000',
    });
    expect(result.amountPoisha).toBe(7500);
    // The RPC's parameters contain no amount at all — the strongest form of the rule.
    const body = calls[0]!.body as Record<string, unknown>;
    expect(Object.keys(body).some((key) => /amount/i.test(key))).toBe(false);
  });

  it('refuses when the database did not record it', async () => {
    stub({ rpc: { raise_payout: null } });
    await expect(
      raisePayout(db(), finance, {
        payeeKind: 'rider',
        payeeUid: 'rider-1',
        ledgerIds: [L1],
        method: 'bkash',
        accountRef: '',
      }),
    ).rejects.toThrow(/not recorded/);
  });
});

/* ------------------------------------------------------------------------- */
/* Moving                                                                     */
/* ------------------------------------------------------------------------- */

describe('moving a payout', () => {
  it('refuses the requester approving it, before the database is asked', async () => {
    stub({ tables: { undal_payouts: [payoutRow({ requested_by: 'staff-b' })] } });
    await expect(movePayout(db(), finance, { id: PAYOUT, action: 'approve' })).rejects.toThrow(
      /somebody else must approve/,
    );
  });

  it('insists on the transaction id a person can read back', async () => {
    stub({
      tables: { undal_payouts: [payoutRow({ requested_by: 'staff-a', approved_by: 'staff-x', status: 'approved' })] },
    });
    await expect(movePayout(db(), finance, { id: PAYOUT, action: 'pay' })).rejects.toThrow(
      /transaction id/,
    );
  });

  it('insists on a reason when rejecting', async () => {
    stub({ tables: { undal_payouts: [payoutRow({ requested_by: 'staff-a' })] } });
    await expect(movePayout(db(), finance, { id: PAYOUT, action: 'reject' })).rejects.toThrow(
      /owed a reason/,
    );
  });

  it('pays with the transaction id, and returns the row as the database left it', async () => {
    let read = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/rpc/')) return new Response('{}', { status: 200 });
      read += 1;
      const row =
        read === 1
          ? payoutRow({ requested_by: 'staff-a', approved_by: 'staff-b', status: 'approved' })
          : payoutRow({ requested_by: 'staff-a', approved_by: 'staff-b', status: 'paid', transaction_id: 'TXN-778899', paid_at: '2026-12-04T12:05:00.000Z' });
      return new Response(JSON.stringify([row]), { status: 200 });
    });

    const payout = await movePayout(db(), { uid: 'staff-c', role: 'finance' }, {
      id: PAYOUT,
      action: 'pay',
      transactionId: 'TXN-778899',
    });
    expect(payout.status).toBe('paid');
    expect(payout.transactionId).toBe('TXN-778899');
  });
});

/* ------------------------------------------------------------------------- */
/* The balance                                                                */
/* ------------------------------------------------------------------------- */

describe('what a payee is owed', () => {
  it('subtracts the rows a live payout already claimed', async () => {
    stub({
      tables: {
        undal_ledger: [
          { id: L1, amount_poisha: '6000', created_at: '2026-12-01T10:00:00.000Z' },
          { id: L2, amount_poisha: '1500', created_at: '2026-12-02T10:00:00.000Z' },
        ],
        undal_payouts: [{ ledger_ids: [L1] }],
      },
    });
    const balance = await outstandingBalance(db(), 'rider', 'rider-1');
    // A balance that still included L1 would offer the same ৳60 on two consecutive screens.
    expect(balance.outstandingPoisha).toBe(1500);
    expect(balance.ledgerIds).toEqual([L2]);
  });

  it('includes pending payouts in the reservation filter and requests exact counts', async () => {
    const calls: URL[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input)); calls.push(url);
      const rows = url.pathname.endsWith('/undal_ledger')
        ? [{ id: L1, amount_poisha: 6000, created_at: '2026-12-01' }]
        : [{ ledger_ids: [L1] }];
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-range': '0-0/1' } });
    });
    expect((await outstandingBalance(db(), 'rider', 'rider-1')).outstandingPoisha).toBe(0);
    const payoutQuery = calls.find((url) => url.pathname.endsWith('/undal_payouts'))!;
    expect(payoutQuery.searchParams.get('status')).toBe('in.(pending,approved,paid)');
    expect(payoutQuery.searchParams.get('limit')).toBe('501');
  });

  it('refuses a missing count or a partial result instead of returning an incomplete amount', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify([{ id: L1, amount_poisha: 1 }]), { status: 200 }));
    await expect(outstandingBalance(db(), 'rider', 'rider-1')).rejects.toThrow(/incomplete/);
  });

  it('refuses a truncated live payout queue even when the ledger query was complete', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(
      JSON.stringify([{ id: L1, amount_poisha: 6000, created_at: '2026-12-01' }]),
      { status: 200, headers: { 'content-range': '0-0/1' } },
    )).mockResolvedValueOnce(new Response('[]', { status: 200, headers: { 'content-range': '0-500/501' } }));
    await expect(outstandingBalance(db(), 'rider', 'rider-1')).rejects.toThrow(/incomplete/);
  });

  it('requests exact counts for both reads and filters eligible ledger kinds', async () => {
    const requests: Array<{ url: URL; prefer: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      requests.push({ url, prefer: new Headers(init?.headers).get('Prefer') });
      const rows = url.pathname.endsWith('/undal_ledger') ? [{ id: L1, amount_poisha: 5 }] : [];
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-range': `0-0/${rows.length}` } });
    });
    await outstandingBalance(db(), 'rider', 'rider-1');
    expect(requests.map((request) => request.prefer)).toEqual(['count=exact', 'count=exact']);
    expect(requests[0]!.url.searchParams.get('kind')).toBe('in.(sale,small_fee_share,delivery,bonus)');
  });

  it('refuses more than 500 rows instead of returning a truncated amount', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('[]', { status: 200, headers: { 'content-range': '0-500/501' } }));
    await expect(outstandingBalance(db(), 'rider', 'rider-1')).rejects.toThrow(/incomplete/);
  });

  it('refuses non-integer or unsafe amounts', async () => {
    stub({ tables: { undal_ledger: [{ id: L1, amount_poisha: '9007199254740992', created_at: '2026-12-01' }], undal_payouts: [] } });
    await expect(outstandingBalance(db(), 'rider', 'rider-1')).rejects.toThrow(/invalid amount/);
  });

  it('says zero, with no rows, when there is nothing to pay', async () => {
    stub({ tables: { undal_ledger: [] } });
    const balance = await outstandingBalance(db(), 'vendor', 'vendor-1');
    expect(balance).toMatchObject({ outstandingPoisha: 0, ledgerIds: [] });
  });

  it('ignores a payout that was rejected: it claimed nothing', async () => {
    stub({
      tables: {
        undal_ledger: [{ id: L1, amount_poisha: '6000', created_at: '2026-12-01T10:00:00.000Z' }],
        // Rejected payouts are excluded by the status filter at the source.
        undal_payouts: [],
      },
    });
    expect((await outstandingBalance(db(), 'rider', 'rider-1')).outstandingPoisha).toBe(6000);
  });
});
