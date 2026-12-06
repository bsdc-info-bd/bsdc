/**
 * The vendor statement — Response 16's fourth vendor tab.
 *
 * An invoice is a statement of what already happened, so these tests are about one
 * property: **the statement reconciles with the ledger, to the poisha.** Everything else
 * (the period, the Saturday rule, ownership) exists to make that sum trustworthy.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  mostRecentSaturday,
  sumVendorLedger,
  vendorStatement,
  type LedgerRow,
} from '../src/services/invoices.js';
import { SupabaseClient } from '@undal/shared-edge';

const STORE = '55555555-5555-4555-8555-555555555555';
const OWNER = 'owner-1';

function client(script: Array<{ match: RegExp; body: unknown }>): SupabaseClient {
  const select = vi.fn(async (table: string) => {
    for (const entry of script) {
      if (entry.match.test(table)) return { data: entry.body, count: null };
    }
    return { data: [], count: null };
  });
  return { select } as unknown as SupabaseClient;
}

const storeRow = { owner_uid: OWNER };

/** A week of one delivered order: the shape `dispatch_order()` writes. */
const weekRows: LedgerRow[] = [
  { order_id: 'o1', kind: 'sale', amount_poisha: 60_000 },
  { order_id: 'o1', kind: 'commission', amount_poisha: -9_000 },
  { order_id: 'o1', kind: 'tax', amount_poisha: -3_000 },
  { order_id: 'o1', kind: 'small_fee_share', amount_poisha: 500 },
  { order_id: 'o2', kind: 'sale', amount_poisha: 40_000 },
  { order_id: 'o2', kind: 'commission', amount_poisha: -6_000 },
  { order_id: 'o2', kind: 'tax', amount_poisha: -2_000 },
];

describe('summing the ledger', () => {
  it('normalises the ledger signs into positive statement lines', () => {
    const totals = sumVendorLedger(weekRows);
    expect(totals.grossSubtotalPoisha).toBe(100_000);
    expect(totals.commissionPoisha).toBe(15_000);
    expect(totals.taxPoisha).toBe(5_000);
    expect(totals.smallFeeSharePoisha).toBe(500);
    expect(totals.adjustmentsPoisha).toBe(0);
  });

  it('counts orders once, not once per ledger line', () => {
    // Four rows for one order must not read as four orders on the statement.
    expect(sumVendorLedger(weekRows).orderCount).toBe(2);
  });

  it('ignores kinds that belong to the rider or the platform', () => {
    // A `delivery` row is the rider's payout and a `bonus` is funded from tax share:
    // either landing in a vendor's gross would pay them twice.
    const totals = sumVendorLedger([
      ...weekRows,
      { order_id: 'o1', kind: 'delivery', amount_poisha: 12_000 },
      { order_id: 'o1', kind: 'bonus', amount_poisha: 1_000 },
      { order_id: 'o1', kind: 'penalty', amount_poisha: -5_000 },
    ]);
    expect(totals.grossSubtotalPoisha).toBe(100_000);
    expect(totals.smallFeeSharePoisha).toBe(500);
  });

  it('carries a negative adjustment through, and a positive one', () => {
    const totals = sumVendorLedger([
      { order_id: 'o1', kind: 'sale', amount_poisha: 10_000 },
      { order_id: null, kind: 'adjustment', amount_poisha: -1_500 },
      { order_id: null, kind: 'adjustment', amount_poisha: 400 },
    ]);
    expect(totals.adjustmentsPoisha).toBe(-1_100);
  });
});

describe('the weekly statement', () => {
  it('reconciles the ledger to the poisha', async () => {
    const db = client([
      { match: /undal_stores/, body: [storeRow] },
      { match: /undal_ledger/, body: weekRows },
    ]);

    const statement = await vendorStatement(db, OWNER, STORE, '2026-12-05');
    expect(statement.kind).toBe('vendor_saturday');
    expect(statement.grossPoisha).toBe(100_000);
    expect(statement.commissionPoisha).toBe(15_000);
    expect(statement.taxPoisha).toBe(5_000);
    expect(statement.smallFeeSharePoisha).toBe(500);
    expect(statement.netPoisha).toBe(80_500);
    expect(statement.orderCount).toBe(2);
    // The whole point: nothing is left unexplained.
    expect(statement.residualPoisha).toBe(0);
  });

  it('sums the seven days ending the day before issue', async () => {
    const db = client([
      { match: /undal_stores/, body: [storeRow] },
      { match: /undal_ledger/, body: [] },
    ]);
    const statement = await vendorStatement(db, OWNER, STORE, '2026-12-05');
    // A Saturday issue date covers the previous Sunday..Saturday week's six prior days.
    expect(statement.periodEndDate).toBe('2026-12-04');
    expect(statement.periodStartDate).toBe('2026-11-28');
  });

  it('refuses a date that is not a Saturday, and says which day to ask for', async () => {
    const db = client([{ match: /undal_stores/, body: [storeRow] }]);
    // 2026-12-03 is a Thursday: there is no statement issued on a Thursday.
    await expect(vendorStatement(db, OWNER, STORE, '2026-12-03')).rejects.toThrow(
      /issued on Saturday/,
    );
  });

  it('refuses a malformed date before it reads anything', async () => {
    const select = vi.fn();
    const db = { select } as unknown as SupabaseClient;
    await expect(vendorStatement(db, OWNER, STORE, 'December 5')).rejects.toThrow(/YYYY-MM-DD/);
    expect(select).not.toHaveBeenCalled();
  });

  it('refuses another vendor’s store rather than paying out its takings', async () => {
    // `owner_uid` on the ledger is the payer's uid, so without this check a caller
    // could pass someone else's store id and receive their statement.
    const db = client([{ match: /undal_stores/, body: [{ owner_uid: 'someone-else' }] }]);
    await expect(vendorStatement(db, OWNER, STORE, '2026-12-05')).rejects.toThrow(/another account/);
  });

  it('answers a zero statement for a quiet week rather than an error', async () => {
    const db = client([
      { match: /undal_stores/, body: [storeRow] },
      { match: /undal_ledger/, body: [] },
    ]);
    const statement = await vendorStatement(db, OWNER, STORE, '2026-12-05');
    expect(statement.netPoisha).toBe(0);
    expect(statement.orderCount).toBe(0);
    expect(statement.residualPoisha).toBe(0);
  });
});

describe('which Saturday a statement belongs to', () => {
  it('is the most recent Saturday on a Tuesday', () => {
    // 2026-12-05 is a Saturday; 2026-12-08 is a Tuesday.
    expect(mostRecentSaturday(new Date('2026-12-08T10:00:00Z'))).toBe('2026-12-05');
  });

  it('is today when today is Saturday', () => {
    expect(mostRecentSaturday(new Date('2026-12-05T10:00:00Z'))).toBe('2026-12-05');
  });

  it('rolls over at Dhaka midnight, not UTC midnight', () => {
    // 20:00 UTC on Friday 4 December is 02:00 Saturday in Dhaka, so the statement is
    // the one issued that morning — a UTC-based calculation would say a week earlier.
    expect(mostRecentSaturday(new Date('2026-12-04T20:00:00Z'))).toBe('2026-12-05');
  });
});
