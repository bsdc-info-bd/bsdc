/**
 * Analytics and the reconciliation screen — R41.
 *
 * Everything an operator decides from, in one service:
 *
 *   * **revenue** by day and zone — the number that says whether a zone is worth operating;
 *   * **the kitchen league table** — volume, revenue, rating, and the median seconds a kitchen
 *     takes to accept, which is what a customer actually feels;
 *   * **cohort retention** — the number that says whether the platform is growing or buying its
 *     own orders;
 *   * **the outbox** — the queue that makes "the order never rang" a visible line instead of a
 *     support ticket;
 *   * **settlements** — the immutable statement of what the ledger said on a date.
 *
 * ### Two rules this file keeps
 *
 *   1. **No aggregation in TypeScript.** Every number here is a database function's output. A
 *      revenue total computed in a Worker and a revenue total computed in a report are two
 *      answers to one question, and finance will find the difference at the worst moment.
 *   2. **A window is a range, never "today".** "Today" means Dhaka's today for orders and UTC's
 *      for the ledger, and a screen that mixes the two is a screen whose totals reconcile on
 *      every day except the ones that matter. Callers pass instants; this file does not invent
 *      them.
 */
import { badRequest, type SupabaseClient } from '@undal/shared-edge';

/** PostgREST returns `bigint`/`numeric` as strings; a report that prints "15000" as a string is a bug. */
const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export interface Window {
  readonly from: string;
  readonly to: string;
}

/**
 * A validated window.
 *
 * The cap is 92 days. A year-long report over `undal_orders` is a sequential scan per row group
 * and will time out behind a bad index on the one morning somebody needs it; the operator's
 * question ("how did last month go") fits comfortably, and the settlement runs answer the
 * long-range question without scanning.
 */
export const MAX_REPORT_DAYS = 92;

export function readWindow(from: string | null, to: string | null, now = new Date()): Window {
  const toDate = to ? new Date(to) : now;
  const fromDate = from ? new Date(from) : new Date(toDate.getTime() - 7 * 24 * 60 * 60 * 1000);

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    throw badRequest('a report needs two dates');
  }
  if (toDate <= fromDate) throw badRequest('the end of the window must come after its start');
  if (toDate.getTime() - fromDate.getTime() > MAX_REPORT_DAYS * 24 * 60 * 60 * 1000) {
    throw badRequest(`a report covers at most ${MAX_REPORT_DAYS} days; use a settlement run for a longer range`);
  }
  return { from: fromDate.toISOString(), to: toDate.toISOString() };
}

export interface RevenueRow {
  readonly day: string;
  readonly zoneId: string | null;
  readonly zoneName: string | null;
  readonly orders: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly subtotalPoisha: number;
  readonly deliveryPoisha: number;
  readonly commissionPoisha: number;
  readonly taxPoisha: number;
  readonly takeRatePct: number;
}

interface RevenueSqlRow {
  day: string;
  zone_id: string | null;
  zone_name: string | null;
  orders: number | string;
  delivered: number | string;
  cancelled: number | string;
  subtotal_poisha: number | string;
  delivery_poisha: number | string;
  commission_poisha: number | string;
  tax_poisha: number | string;
  take_rate_pct: number | string;
}

export interface RevenueReport {
  readonly rows: RevenueRow[];
  /** The window's totals, summed from the rows the screen already has. */
  readonly totals: {
    readonly orders: number;
    readonly delivered: number;
    readonly cancelled: number;
    readonly subtotalPoisha: number;
    readonly deliveryPoisha: number;
    readonly commissionPoisha: number;
    readonly taxPoisha: number;
    readonly takeRatePct: number;
  };
}

/**
 * Revenue by day and zone.
 *
 * The totals are summed **from the same rows the screen renders**, not from a second query:
 * a footer that disagrees with the table above it is the single most common defect in a
 * dashboard, and the fix is to have one source for both.
 */
export async function revenue(db: SupabaseClient, window: Window): Promise<RevenueReport> {
  const rows = await db.rpc<RevenueSqlRow[]>('revenue_report', {
    p_from: window.from,
    p_to: window.to,
  });

  const mapped: RevenueRow[] = (rows ?? []).map((row) => ({
    day: row.day,
    zoneId: row.zone_id,
    zoneName: row.zone_name,
    orders: num(row.orders),
    delivered: num(row.delivered),
    cancelled: num(row.cancelled),
    subtotalPoisha: num(row.subtotal_poisha),
    deliveryPoisha: num(row.delivery_poisha),
    commissionPoisha: num(row.commission_poisha),
    taxPoisha: num(row.tax_poisha),
    takeRatePct: num(row.take_rate_pct),
  }));

  const subtotal = mapped.reduce((sum, row) => sum + row.subtotalPoisha, 0);
  const delivery = mapped.reduce((sum, row) => sum + row.deliveryPoisha, 0);
  const commission = mapped.reduce((sum, row) => sum + row.commissionPoisha, 0);
  const tax = mapped.reduce((sum, row) => sum + row.taxPoisha, 0);

  return {
    rows: mapped,
    totals: {
      orders: mapped.reduce((sum, row) => sum + row.orders, 0),
      delivered: mapped.reduce((sum, row) => sum + row.delivered, 0),
      cancelled: mapped.reduce((sum, row) => sum + row.cancelled, 0),
      subtotalPoisha: subtotal,
      // Delivery is summed apart from the subtotal on purpose: it is the customer's payment for
      // a ride, and folding it into "order value" is how a growth report overstates the market.
      deliveryPoisha: delivery,
      commissionPoisha: commission,
      taxPoisha: tax,
      // Recomputed rather than averaged: a mean of daily take rates weights a ৳200 day the
      // same as a ৳200,000 one.
      takeRatePct: subtotal === 0 ? 0 : Math.round(((commission + tax) * 10000) / subtotal) / 100,
    },
  };
}

export interface StoreRow {
  readonly storeId: string;
  readonly storeName: string;
  readonly orders: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly revenuePoisha: number;
  readonly rating: number;
  readonly prepareSeconds: number;
  readonly cancelRatePct: number;
}

interface StoreSqlRow {
  store_id: string;
  store_name: string;
  orders: number | string;
  delivered: number | string;
  cancelled: number | string;
  revenue_poisha: number | string;
  avg_rating: number | string;
  prepare_seconds: number | string;
  cancel_rate_pct: number | string;
}

export async function stores(db: SupabaseClient, window: Window): Promise<StoreRow[]> {
  const rows = await db.rpc<StoreSqlRow[]>('store_report', {
    p_from: window.from,
    p_to: window.to,
  });
  return (rows ?? []).map((row) => ({
    storeId: row.store_id,
    storeName: row.store_name,
    orders: num(row.orders),
    delivered: num(row.delivered),
    cancelled: num(row.cancelled),
    revenuePoisha: num(row.revenue_poisha),
    rating: num(row.avg_rating),
    prepareSeconds: num(row.prepare_seconds),
    cancelRatePct: num(row.cancel_rate_pct),
  }));
}

export interface RetentionRow {
  readonly cohortWeek: string;
  readonly cohortSize: number;
  readonly weekOffset: number;
  readonly returned: number;
  readonly retentionPct: number;
}

export async function retention(db: SupabaseClient, weeks: number): Promise<RetentionRow[]> {
  const rows = await db.rpc<
    Array<{
      cohort_week: string;
      cohort_size: number | string;
      week_offset: number | string;
      returned: number | string;
      retention_pct: number | string;
    }>
  >('retention', { p_weeks: Math.min(Math.max(weeks, 1), 26) });

  return (rows ?? []).map((row) => ({
    cohortWeek: row.cohort_week,
    cohortSize: num(row.cohort_size),
    weekOffset: num(row.week_offset),
    returned: num(row.returned),
    retentionPct: num(row.retention_pct),
  }));
}

/* ------------------------------------------------------------------------- */
/* Outbox health and the reconciliation screen                                */
/* ------------------------------------------------------------------------- */

export interface OutboxHealth {
  readonly pending: number;
  readonly inflight: number;
  readonly dead: number;
  readonly sentLastHour: number;
  readonly oldestPendingSeconds: number;
}

export async function outboxHealth(db: SupabaseClient): Promise<OutboxHealth> {
  const rows = await db.rpc<
    Array<{
      pending: number | string;
      inflight: number | string;
      dead: number | string;
      sent_last_hour: number | string;
      oldest_pending_seconds: number | string;
    }>
  >('outbox_health', {});
  const row = Array.isArray(rows) ? rows[0] : undefined;
  return {
    pending: num(row?.pending),
    inflight: num(row?.inflight),
    dead: num(row?.dead),
    sentLastHour: num(row?.sent_last_hour),
    oldestPendingSeconds: num(row?.oldest_pending_seconds),
  };
}

/**
 * The deliveries the platform has given up on, with the reason.
 *
 * The screen exists because a dead row is the only state the outbox cannot recover from, and a
 * count with no reason is a count an operator can only escalate. The error string is truncated
 * to 200 characters at write time, so this cannot leak a payload — `last_error` is FCM's answer,
 * never the message body.
 */
export async function deadLetters(
  db: SupabaseClient,
  limit = 50,
): Promise<
  Array<{ id: string; kind: string; channel: string; dedupeKey: string; attempts: number; lastError: string; createdAt: string }>
> {
  const { data } = await db.select<
    Array<{
      id: string;
      kind: string;
      channel: string;
      dedupe_key: string;
      attempts: number;
      last_error: string;
      created_at: string;
    }>
  >('undal_outbox', {
    columns: 'id,kind,channel,dedupe_key,attempts,last_error,created_at',
    filter: { status: 'eq.dead' },
    order: 'created_at.desc',
    limit: Math.min(Math.max(limit, 1), 200),
  });

  return data.map((row) => ({
    id: row.id,
    kind: row.kind,
    channel: row.channel,
    dedupeKey: row.dedupe_key,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
  }));
}

export interface LeaseRow {
  readonly name: string;
  readonly holder: string;
  readonly expiresAt: string;
  readonly held: boolean;
  readonly lastRunAt: string | null;
  readonly lastResult: string;
  readonly runs: number;
}

/**
 * Every job lease, and whether it is currently held.
 *
 * This is the answer to "why did the sweep stop running": a held lease with a stale holder and
 * an expiry in the past is an instance that died, and a lease nobody ever took is a cron that is
 * not firing. The two look identical on a dashboard that only shows the last run.
 */
export async function leases(db: SupabaseClient): Promise<LeaseRow[]> {
  const rows = await db.rpc<
    Array<{
      name: string;
      holder: string;
      expires_at: string;
      held: boolean;
      last_run_at: string | null;
      last_result: string;
      runs: number | string;
    }>
  >('job_leases', {});

  return (rows ?? []).map((row) => ({
    name: row.name,
    holder: row.holder,
    expiresAt: row.expires_at,
    held: row.held,
    lastRunAt: row.last_run_at,
    lastResult: row.last_result,
    runs: num(row.runs),
  }));
}

/* ------------------------------------------------------------------------- */
/* Settlements                                                                */
/* ------------------------------------------------------------------------- */

export interface SettlementRun {
  readonly id: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly source: string;
  readonly lines: number;
  readonly grossPoisha: number;
  readonly netPoisha: number;
  readonly createdAt: string;
}

export async function settlementRuns(db: SupabaseClient, limit = 30): Promise<SettlementRun[]> {
  const { data } = await db.select<
    Array<{
      id: string;
      period_start: string;
      period_end: string;
      source: string;
      lines: number;
      gross_poisha: number | string;
      net_poisha: number | string;
      created_at: string;
    }>
  >('undal_settlement_runs', {
    columns: 'id,period_start,period_end,source,lines,gross_poisha,net_poisha,created_at',
    order: 'period_start.desc',
    limit: Math.min(Math.max(limit, 1), 200),
  });

  return data.map((row) => ({
    id: row.id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    source: row.source,
    lines: row.lines,
    grossPoisha: num(row.gross_poisha),
    netPoisha: num(row.net_poisha),
    createdAt: row.created_at,
  }));
}

/**
 * Request a settlement for a window.
 *
 * Returns `null` when the window is already settled — which is not an error, and the screen says
 * so. Refusing it with a red banner would train an operator to ignore red banners; the second
 * request for a settled day is the *correct* thing to do after a click that did not seem to land.
 */
export async function settle(
  db: SupabaseClient,
  window: Window,
  actor: string,
): Promise<string | null> {
  try {
    const id = await db.rpc<string | null>('settle', {
      p_from: window.from,
      p_to: window.to,
      p_trigger: 'manual',
      p_actor: actor,
    });
    return id ?? null;
  } catch (error) {
    const detail = String((error as { detail?: unknown }).detail ?? '');
    // 23505/P0001 here is the overlap refusal, and it is the expected answer for a day that is
    // already settled. Everything else is a real failure and is re-thrown.
    if (/P0001|overlap/i.test(detail) || /23505|duplicate key/i.test(detail)) return null;
    throw error;
  }
}
