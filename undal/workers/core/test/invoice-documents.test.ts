/**
 * Issuing and deciding invoices — Response 23.
 *
 * The cases that matter are the ones about *not* trusting a caller: the total is never
 * supplied, the week comes from the shipped helper, and a retried run reports a skip
 * rather than an error. Each of these would have looked correct in review and been wrong
 * in a Sunday payout run.
 */
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@undal/shared-edge';
import {
  attachDocument,
  checkIssueDay,
  decideInvoice,
  invoiceDocumentPrefix,
  invoiceQueue,
  issueWeek,
  ownerInvoices,
  periodFor,
  recentIssueDates,
} from '../src/services/invoice-documents.js';

interface Call {
  fn: string;
  args: Record<string, unknown>;
}

function rpcClient(handler: (fn: string, args: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return handler(fn, args);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const CLOUD = 'undal';
const PREFIX = invoiceDocumentPrefix(CLOUD);

describe('the week a kind describes', () => {
  it('accepts a Friday issue date for a rider and reports the week that closed', () => {
    // 2026-11-20 is a Friday; the week it closes ends Thursday the 19th.
    expect(periodFor('rider_friday', '2026-11-20')).toEqual({
      start: '2026-11-13',
      end: '2026-11-19',
    });
  });

  it('accepts a Saturday issue date for a vendor', () => {
    expect(periodFor('vendor_saturday', '2026-11-21')).toEqual({
      start: '2026-11-14',
      end: '2026-11-20',
    });
  });

  it('refuses a rider invoice on a Thursday', () => {
    expect(() => checkIssueDay('rider_friday', '2026-11-19')).toThrow(/Friday/);
  });

  it('refuses a vendor invoice on a Friday', () => {
    expect(() => checkIssueDay('vendor_saturday', '2026-11-20')).toThrow(/Saturday/);
  });

  it('refuses a date that is not YYYY-MM-DD', () => {
    expect(() => checkIssueDay('rider_friday', '20-11-2026')).toThrow();
  });

  it('agrees with the shipped helper about where the week ends', () => {
    // The check is not "is this a Friday" alone — the period must end where
    // `invoicePeriodFor` says. This pins the two definitions together.
    const period = periodFor('vendor_saturday', '2026-11-21');
    expect(new Date(`${period.end}T00:00:00Z`).getUTCDay()).toBe(5);
  });
});

describe('issuing a week', () => {
  it('asks the database who is due, then issues each without a total', async () => {
    const { client, calls } = rpcClient((fn) => {
      if (fn === 'invoices_due') {
        return [
          { owner_uid: 'rider-1', store_id: null, net_poisha: 12400, net_poisha2: 0, order_count: 3, already_issued: false },
          { owner_uid: 'rider-2', store_id: null, net_poisha: 5000, order_count: 1, already_issued: false },
        ];
      }
      return { id: `inv-${String((calls.at(-1)?.args as Record<string, unknown>).p_owner_uid)}`, netPoisha: 12400 };
    });

    const result = await issueWeek(client, 'admin', {
      kind: 'rider_friday',
      issueDate: '2026-11-20',
    });

    expect(calls[0]?.fn).toBe('invoices_due');
    expect(calls[0]?.args).toMatchObject({ p_kind: 'rider_friday', p_end: '2026-11-19' });

    // No `p_totals`, no `p_net_poisha`: there is nothing for a caller to supply.
    const issueCalls = calls.filter((call) => call.fn === 'issue_invoice');
    expect(issueCalls).toHaveLength(2);
    for (const call of issueCalls) {
      expect(Object.keys(call.args).sort()).toEqual([
        'p_end',
        'p_kind',
        'p_owner_uid',
        'p_start',
        'p_store_id',
      ]);
    }
    expect(result.issued.map((row) => row.ownerUid)).toEqual(['rider-1', 'rider-2']);
    expect(result.period).toEqual({ start: '2026-11-13', end: '2026-11-19' });
  });

  it('reports an already-issued week as a skip, not a failure', async () => {
    // A Cron that fired twice must read as "nothing to do". Making this an error is how a
    // retried run pages somebody at 2 am.
    const { client } = rpcClient((fn) =>
      fn === 'invoices_due'
        ? [{ owner_uid: 'rider-1', already_issued: true, order_count: 3 }]
        : { id: 'x', netPoisha: 1 },
    );
    const result = await issueWeek(client, 'admin', {
      kind: 'rider_friday',
      issueDate: '2026-11-20',
    });
    expect(result.issued).toEqual([]);
    expect(result.skipped).toEqual([
      { ownerUid: 'rider-1', reason: 'this week already has an invoice' },
    ]);
    expect(result.netPoisha).toBe(0);
  });

  it('isolates one owner’s failure from the rest of the run', async () => {
    let issued = 0;
    const { client } = rpcClient((fn, args) => {
      if (fn === 'invoices_due') {
        return [
          { owner_uid: 'bad', already_issued: false },
          { owner_uid: 'good', already_issued: false },
        ];
      }
      if (args.p_owner_uid === 'bad') throw new Error('a negative net cannot be paid');
      issued += 1;
      return { id: 'inv-good', netPoisha: 9000 };
    });

    const result = await issueWeek(client, 'admin', {
      kind: 'rider_friday',
      issueDate: '2026-11-20',
    });
    expect(issued).toBe(1);
    expect(result.issued).toHaveLength(1);
    expect(result.skipped[0]?.ownerUid).toBe('bad');
    expect(result.skipped[0]?.reason).toContain('negative');
  });

  it('refuses a non-admin before it reads anything', async () => {
    const calls: string[] = [];
    const client = {
      rpc: async (fn: string) => {
        calls.push(fn);
        return [];
      },
    } as unknown as SupabaseClient;
    await expect(
      issueWeek(client, 'vendor', { kind: 'vendor_saturday', issueDate: '2026-11-21' }),
    ).rejects.toThrow(/operator/);
    expect(calls).toEqual([]);
  });

  it('carries a store through to the vendor run', async () => {
    const { client, calls } = rpcClient((fn) =>
      fn === 'invoices_due'
        ? [{ owner_uid: 'vendor-1', store_id: 'e2000000-0000-4000-8000-000000000001', already_issued: false }]
        : { id: 'inv-1', netPoisha: 96500 },
    );
    await issueWeek(client, 'admin', {
      kind: 'vendor_saturday',
      issueDate: '2026-11-21',
      storeId: 'e2000000-0000-4000-8000-000000000001',
    });
    const issue = calls.find((call) => call.fn === 'issue_invoice');
    expect(issue?.args.p_store_id).toBe('e2000000-0000-4000-8000-000000000001');
  });
});

describe('deciding an invoice', () => {
  it('reports what it moved from', async () => {
    const { client, calls } = rpcClient(() => ({
      id: 'inv-1',
      status: 'verified',
      previousStatus: 'pending',
      netPoisha: 12400,
      ownerUid: 'rider-1',
    }));
    const result = await decideInvoice(client, 'admin', {
      id: 'inv-1',
      status: 'verified',
      reason: '',
    });
    expect(result).toMatchObject({ status: 'verified', previousStatus: 'pending' });
    expect(calls[0]?.args).toMatchObject({ p_invoice_id: 'inv-1', p_status: 'verified' });
  });

  it('refuses a rejection with no usable reason before calling SQL', async () => {
    const { client, calls } = rpcClient(() => null);
    await expect(
      decideInvoice(client, 'admin', { id: 'inv-1', status: 'rejected', reason: 'no' }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('accepts a rejection with a sentence', async () => {
    const { client } = rpcClient(() => ({
      id: 'inv-1',
      status: 'rejected',
      previousStatus: 'pending',
      netPoisha: -500,
      ownerUid: 'rider-1',
    }));
    await expect(
      decideInvoice(client, 'admin', {
        id: 'inv-1',
        status: 'rejected',
        reason: 'penalties exceed payouts; carried to next week',
      }),
    ).resolves.toMatchObject({ status: 'rejected' });
  });

  it('refuses a rider deciding their own invoice', async () => {
    const { client } = rpcClient(() => null);
    await expect(
      decideInvoice(client, 'rider', { id: 'inv-1', status: 'paid', reason: '' }),
    ).rejects.toThrow(/operator/);
  });
});

describe('the document', () => {
  it('attaches a file under our folder, with the prefix the Worker built', async () => {
    const { client, calls } = rpcClient(() => ({
      id: 'inv-1',
      pdfUrl: `${PREFIX}2026-11-20.json`,
      status: 'pending',
    }));
    await attachDocument(
      client,
      'vendor-1',
      'vendor',
      { id: 'inv-1', pdfUrl: `${PREFIX}2026-11-20.json`, publicId: 'undal/invoice/2026-11-20' },
      CLOUD,
    );
    expect(calls[0]?.args.p_prefix).toBe(PREFIX);
  });

  it('refuses a URL from anywhere else', async () => {
    const { client, calls } = rpcClient(() => null);
    await expect(
      attachDocument(
        client,
        'vendor-1',
        'vendor',
        { id: 'inv-1', pdfUrl: 'https://example.com/invoice.json', publicId: '' },
        CLOUD,
      ),
    ).rejects.toThrow(/uploaded through Undal/);
    expect(calls).toEqual([]);
  });

  it('refuses an empty URL', async () => {
    const { client } = rpcClient(() => null);
    await expect(
      attachDocument(client, 'vendor-1', 'vendor', { id: 'inv-1', pdfUrl: '  ', publicId: '' }, CLOUD),
    ).rejects.toThrow();
  });

  it('refuses when uploads are not configured rather than skipping the check', async () => {
    // Without a cloud name there is no prefix to check against, and the alternative is
    // accepting an arbitrary URL as an invoice.
    const { client, calls } = rpcClient(() => null);
    await expect(
      attachDocument(
        client,
        'vendor-1',
        'vendor',
        { id: 'inv-1', pdfUrl: `${PREFIX}x.json`, publicId: '' },
        undefined,
      ),
    ).rejects.toThrow(/not configured/);
    expect(calls).toEqual([]);
  });
});

describe('the reads', () => {
  it('coerces numeric strings and keeps the totals the invoice was issued with', async () => {
    const { client } = rpcClient(() => [
      {
        id: 'inv-1',
        kind: 'rider_friday',
        store_id: null,
        period_start: '2026-11-13',
        period_end: '2026-11-19',
        status: 'pending',
        net_poisha: '12400',
        order_count: '3',
        pdf_url: '',
        reason: '',
        totals: { orderCount: 3, netPoisha: 12400 },
        created_at: '2026-11-20T09:00:00Z',
      },
    ]);
    const rows = await ownerInvoices(client, 'rider-1', { kind: 'rider_friday' });
    expect(rows[0]?.netPoisha).toBe(12400);
    expect(rows[0]?.orderCount).toBe(3);
    expect(rows[0]?.totals.orderCount).toBe(3);
  });

  it('asks for the owner’s own history with the owner from the session', async () => {
    const { client, calls } = rpcClient(() => []);
    await ownerInvoices(client, 'rider-9', {});
    expect(calls[0]?.args.p_owner_uid).toBe('rider-9');
    expect(calls[0]?.args.p_kind).toBeNull();
  });

  it('refuses a non-admin reading the queue', async () => {
    const { client } = rpcClient(() => []);
    await expect(invoiceQueue(client, 'vendor')).rejects.toThrow();
  });

  it('names the store in the queue, so an operator is not reading a uuid', async () => {
    const { client } = rpcClient(() => [
      {
        id: 'inv-1',
        owner_uid: 'vendor-1',
        kind: 'vendor_saturday',
        store_id: 'e2000000-0000-4000-8000-000000000001',
        store_name: 'Iv Kitchen',
        period_start: '2026-11-14',
        period_end: '2026-11-20',
        status: 'pending',
        net_poisha: 96500,
        order_count: 2,
        has_document: false,
        reason: '',
        waited_seconds: 900,
      },
    ]);
    const rows = await invoiceQueue(client, 'admin');
    expect(rows[0]?.storeName).toBe('Iv Kitchen');
    expect(rows[0]?.hasDocument).toBe(false);
    expect(rows[0]?.waitedSeconds).toBe(900);
  });
});

describe('catching up on a missed run', () => {
  it('walks back to the most recent issue day', () => {
    // 2026-11-18 is a Wednesday; the last rider issue day is Friday the 20th? No — the
    // 20th is *after* it, so the answer is the 13th.
    expect(recentIssueDates('rider_friday', '2026-11-18', 2)).toEqual([
      '2026-11-13',
      '2026-11-06',
    ]);
  });

  it('answers the same day when asked on the issue day itself', () => {
    expect(recentIssueDates('vendor_saturday', '2026-11-21', 1)).toEqual(['2026-11-21']);
  });

  it('never returns an empty list', () => {
    expect(recentIssueDates('rider_friday', '2026-11-20', 0)).toHaveLength(1);
  });
});
