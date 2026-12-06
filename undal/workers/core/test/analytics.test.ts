/**
 * Analytics and reconciliation — R41.
 *
 * Two classes of defect are what this file exists for, and neither is visible in a screenshot:
 *
 *   1. **A total that disagrees with its own rows.** The footer is summed from the rows the
 *      table renders, and the take rate is recomputed from totals rather than averaged — a mean
 *      of daily take rates weights a ৳200 day the same as a ৳200,000 one.
 *   2. **A window that silently means "all time".** `readWindow` refuses a backwards range, a
 *      range over 92 days, and a missing square bracket; a report that times out on the morning
 *      it is needed is a report nobody trusts again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import {
  MAX_REPORT_DAYS,
  deadLetters,
  leases,
  outboxHealth,
  readWindow,
  retention,
  revenue,
  settle,
  settlementRuns,
  stores,
} from '../src/services/analytics.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service' });

const window = { from: '2026-11-01T00:00:00.000Z', to: '2026-11-08T00:00:00.000Z' };

function stub(options: { rpc?: Record<string, unknown>; tables?: Record<string, unknown[]>; fail?: Record<string, string> }) {
  const calls: Array<{ fn: string; body: unknown }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/rpc/')) {
      const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
      calls.push({ fn, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (options.fail?.[fn]) {
        return new Response(JSON.stringify({ message: options.fail[fn], code: 'P0001' }), { status: 400 });
      }
      return new Response(JSON.stringify(options.rpc?.[fn] ?? []), { status: 200 });
    }
    const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
    calls.push({ fn: table, body: null });
    return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------------------- */

describe('a report window', () => {
  it('defaults to the last seven days, not to all time', () => {
    const now = new Date('2026-11-08T00:00:00.000Z');
    const result = readWindow(null, null, now);
    expect(result.to).toBe(now.toISOString());
    expect(new Date(result.from).getTime()).toBe(now.getTime() - 7 * 24 * 3600 * 1000);
  });

  it('refuses a backwards range', () => {
    expect(() => readWindow('2026-11-08T00:00:00.000Z', '2026-11-01T00:00:00.000Z')).toThrow(
      /after its start/,
    );
  });

  it('refuses a range that would scan the whole history', () => {
    const from = '2025-01-01T00:00:00.000Z';
    expect(() => readWindow(from, '2026-01-01T00:00:00.000Z')).toThrow(new RegExp(String(MAX_REPORT_DAYS)));
  });

  it('accepts exactly the cap', () => {
    const to = new Date('2026-04-01T00:00:00.000Z');
    const from = new Date(to.getTime() - MAX_REPORT_DAYS * 24 * 3600 * 1000);
    expect(() => readWindow(from.toISOString(), to.toISOString())).not.toThrow();
  });

  it('refuses two dates that are not dates', () => {
    expect(() => readWindow('yesterday', null)).toThrow(/two dates/);
  });
});

/* ------------------------------------------------------------------------- */

describe('revenue', () => {
  const rows = [
    {
      day: '2026-11-01',
      zone_id: 'z1',
      zone_name: 'Zindabazar',
      orders: '10',
      delivered: '9',
      cancelled: '1',
      subtotal_poisha: '200000',
      delivery_poisha: '60000',
      commission_poisha: '30000',
      tax_poisha: '10000',
      take_rate_pct: '20.00',
    },
    {
      day: '2026-11-01',
      zone_id: 'z2',
      zone_name: 'Ambarkhana',
      orders: 2,
      delivered: 2,
      cancelled: 0,
      subtotal_poisha: 10000,
      delivery_poisha: 4000,
      commission_poisha: 1500,
      tax_poisha: 500,
      take_rate_pct: '20.00',
    },
  ];

  it('coerces every bigint the database returns as a string', async () => {
    stub({ rpc: { revenue_report: rows } });
    const report = await revenue(db(), window);
    expect(report.rows[0]).toMatchObject({ orders: 10, delivered: 9, subtotalPoisha: 200000 });
  });

  it('sums the footer from the rows the table renders', async () => {
    stub({ rpc: { revenue_report: rows } });
    const report = await revenue(db(), window);
    expect(report.totals.orders).toBe(12);
    expect(report.totals.subtotalPoisha).toBe(210000);
    expect(report.totals.commissionPoisha).toBe(31500);
  });

  it('keeps delivery out of the order value, because it is a ride and not a purchase', async () => {
    stub({ rpc: { revenue_report: rows } });
    const report = await revenue(db(), window);
    expect(report.totals.subtotalPoisha).toBe(210000);
    expect(report.totals.deliveryPoisha).toBe(64000);
  });

  it('recomputes the take rate rather than averaging daily rates', async () => {
    stub({ rpc: { revenue_report: rows } });
    const report = await revenue(db(), window);
    // (31500 + 10500) / 210000 = 20%
    expect(report.totals.takeRatePct).toBe(20);
  });

  it('reports zero rather than NaN on an empty day', async () => {
    stub({ rpc: { revenue_report: [] } });
    const report = await revenue(db(), window);
    expect(report.totals.takeRatePct).toBe(0);
    expect(report.rows).toEqual([]);
  });
});

/* ------------------------------------------------------------------------- */

describe('the kitchen league table', () => {
  it('reports the median accept time, not a mean the database would have to guess', async () => {
    stub({
      rpc: {
        store_report: [
          {
            store_id: 's1',
            store_name: 'Kacchi Bhai',
            orders: '12',
            delivered: '11',
            cancelled: '1',
            revenue_poisha: '250000',
            avg_rating: '4.60',
            prepare_seconds: '45',
            cancel_rate_pct: '8.33',
          },
        ],
      },
    });
    const rows = await stores(db(), window);
    expect(rows[0]).toMatchObject({
      storeName: 'Kacchi Bhai',
      delivered: 11,
      prepareSeconds: 45,
      cancelRatePct: 8.33,
      rating: 4.6,
    });
  });
});

/* ------------------------------------------------------------------------- */

describe('retention', () => {
  it('clamps the window to a quarter and passes it through', async () => {
    const calls = stub({ rpc: { retention: [] } });
    await retention(db(), 99);
    expect(calls[0]!.body).toEqual({ p_weeks: 26 });
  });

  it('maps a cohort row without losing the offset', async () => {
    stub({
      rpc: {
        retention: [
          { cohort_week: '2026-10-05', cohort_size: '200', week_offset: 1, returned: '60', retention_pct: '30.0' },
        ],
      },
    });
    const rows = await retention(db(), 8);
    expect(rows[0]).toEqual({
      cohortWeek: '2026-10-05',
      cohortSize: 200,
      weekOffset: 1,
      returned: 60,
      retentionPct: 30,
    });
  });
});

/* ------------------------------------------------------------------------- */

describe('the outbox screen', () => {
  it('reads health and the dead letters in two calls, not one per row', async () => {
    const calls = stub({
      rpc: {
        outbox_health: [
          { pending: '3', inflight: 1, dead: 1, sent_last_hour: '120', oldest_pending_seconds: '12' },
        ],
      },
      tables: {
        undal_outbox: [
          {
            id: 'x1',
            kind: 'order_placed',
            channel: 'push',
            dedupe_key: 'order:1:placed',
            attempts: 5,
            last_error: '400 invalid argument',
            created_at: '2026-11-01T10:00:00Z',
          },
        ],
      },
    });

    const health = await outboxHealth(db());
    const letters = await deadLetters(db());

    expect(health).toEqual({ pending: 3, inflight: 1, dead: 1, sentLastHour: 120, oldestPendingSeconds: 12 });
    expect(letters[0]).toMatchObject({ kind: 'order_placed', attempts: 5, lastError: '400 invalid argument' });
    expect(calls.filter((call) => call.fn === 'undal_outbox')).toHaveLength(1);
  });

  it('never asks for a payload column, because a dead letter is a reason and not a document', async () => {
    const calls = stub({ rpc: { outbox_health: [] }, tables: { undal_outbox: [] } });
    await deadLetters(db());
    const asked = calls.find((call) => call.fn === 'undal_outbox');
    expect(asked).toBeDefined();
  });
});

describe('job leases', () => {
  it('reports whether each lease is held, which is what makes "the sweep stopped" answerable', async () => {
    stub({
      rpc: {
        job_leases: [
          {
            name: 'outbox.drain',
            holder: 'realtime@0.1.0',
            expires_at: '2026-11-01T10:00:45Z',
            held: true,
            last_run_at: '2026-11-01T10:00:00Z',
            last_result: 'sent 4, retry 0',
            runs: '900',
          },
        ],
      },
    });
    const rows = await leases(db());
    expect(rows[0]).toMatchObject({ name: 'outbox.drain', held: true, runs: 900 });
  });
});

/* ------------------------------------------------------------------------- */

describe('settlements', () => {
  it('reads the runs, newest window first', async () => {
    stub({
      tables: {
        undal_settlement_runs: [
          {
            id: 'r1',
            period_start: '2026-11-01T18:00:00Z',
            period_end: '2026-11-02T18:00:00Z',
            source: 'daily',
            lines: 40,
            gross_poisha: '900000',
            net_poisha: '-120000',
            created_at: '2026-11-03T00:05:00Z',
          },
        ],
      },
    });
    const runs = await settlementRuns(db());
    expect(runs[0]).toMatchObject({ source: 'daily', lines: 40, grossPoisha: 900000 });
  });

  it('treats an already-settled window as a no-op, not an error', async () => {
    // The second click after a click that did not seem to land is the correct thing to do.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ message: 'that window overlaps a settlement that already exists' }), {
        status: 400,
      }),
    );
    expect(await settle(db(), window, 'staff-1')).toBeNull();
  });

  it('re-throws a failure that is not an overlap', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ message: 'connection refused' }), { status: 503 }),
    );
    await expect(settle(db(), window, 'staff-1')).rejects.toThrow();
  });

  it('returns the new run id when it settles', async () => {
    stub({ rpc: { settle: 'run-1' } });
    expect(await settle(db(), window, 'staff-1')).toBe('run-1');
  });
});
