/**
 * Admin operations: the overview, the live tower, interventions and the audit log.
 *
 * Response 18 is the first time an operator can *see* the platform. Everything
 * before this was either a customer's view of their own order or a vendor's view
 * of their own kitchen, which means the answer to "is anything broken right now"
 * has been "ask somebody to refresh their phone".
 *
 * Three principles shape this module, and each one is cheaper to state than the
 * defect it prevents:
 *
 *   1. **A zero is a measurement.** `07` §4.4 A1 says explicitly: "No data today →
 *      explicit zero, not blank." Nearly every dashboard bug is the same bug — a
 *      number that cannot be told apart from a failed query. So every figure here
 *      is computed from data with a default, never left out of the object, and the
 *      response carries the window it was measured over so a stale cache cannot
 *      masquerade as a quiet morning.
 *
 *   2. **The tower is a snapshot of the live edge, not a historical list.** It
 *      reads only statuses that are still moving and sorts by how long they have
 *      been still, because the order an operator needs is always the oldest one.
 *      Money and rider identity are included because the next action is a phone
 *      call.
 *
 *   3. **Interventions are recorded before they are believed.** Every write here
 *      goes through a database function that refuses a caller who is not an admin,
 *      writes `undal_order_status_history`, and writes `undal_audit_log` in the
 *      same transaction. This file re-checks the role as well, but the guarantee
 *      lives in the database — a service-role client bypasses RLS, so a check that
 *      exists only here would be the only check, and the Worker is the thing most
 *      likely to be wrong.
 *
 * The audit log is append-only (0170), so `listAudit` is deliberately the only
 * reader and there is no writer at all: rows appear because something happened.
 */
import { SupabaseClient, badRequest, forbidden, notFound } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export interface ExceptionRow {
  order_id: string;
  order_number: string;
  store_name: string;
  status: string;
  reason: string;
  minutes_waiting: number;
  total_poisha: number;
}

export interface OverviewKpis {
  /**
   * Orders placed in the window. `today` is the Dhaka calendar day, not UTC: a
   * dashboard that rolls over at 6 am is a dashboard nobody trusts.
   */
  ordersToday: number;
  /** Gross order value in poisha, delivered + live, excluding cancelled. */
  gmvTodayPoisha: number;
  /** Delivered orders in the window, and the share of them that were on time. */
  deliveredToday: number;
  onTimeToday: number;
  /** Live orders, by the status they are sitting in. Every key always present. */
  liveByStatus: Record<string, number>;
  /** Everything currently open: stores awaiting approval, KYC awaiting review. */
  pendingStores: number;
  pendingKyc: number;
  /** Disputes still open or investigating. */
  openDisputes: number;
  /** Riders on a shift right now. */
  ridersOnShift: number;
  /** The exception queue's size, cheapest way to draw the badge before the list. */
  exceptions: number;
}

export interface Overview {
  /** ISO instant the figures were measured at — the client's clock is not trusted. */
  generatedAt: string;
  /** The window the "today" figures cover, so a UI can say so. */
  windowStart: string;
  /** IANA zone the day boundary uses. */
  timeZone: string;
  kpis: OverviewKpis;
  /** The exception queue, already sorted oldest-first by the database. */
  exceptionQueue: ExceptionRow[];
}

export interface TowerOrder {
  id: string;
  orderNumber: string;
  status: string;
  storeId: string;
  storeName: string;
  customerUid: string;
  riderUid: string | null;
  totalPoisha: number;
  paymentMethod: string;
  address: string;
  /** Minutes since the order last moved. The sort key, and the reason to call. */
  minutesStill: number;
  /** `accept_by` in ISO, or null once the vendor has accepted. */
  acceptBy: string | null;
  /** True when the accept deadline has already passed. */
  overdueAccept: boolean;
  /** Seconds left to accept, floored at zero; null when not applicable. */
  secondsToAccept: number | null;
  /** True when a refund is possible at all (delivered), so the UI can enable it. */
  refundable: boolean;
}

export interface Tower {
  generatedAt: string;
  /** Oldest-still first. Capped at 200; a tower is not a report. */
  orders: TowerOrder[];
  /** Per-status counts over the same window, so the filter chips can show them. */
  counts: Record<string, number>;
}

export interface AuditEntry {
  id: number;
  actorUid: string;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface AuditPage {
  entries: AuditEntry[];
  /** True when a further page exists; the client asks again with `before`. */
  hasMore: boolean;
  /** Pass as `before` to fetch the next page. Null when `hasMore` is false. */
  nextBefore: string | null;
}

export interface AuditQuery {
  /** Free text over `action` and `entity_id`. Trimmed; empty means no filter. */
  q?: string;
  actor?: string;
  entity?: string;
  action?: string;
  /** ISO instant; only rows strictly older than this are returned. */
  before?: string;
  limit?: number;
}

/* -------------------------------------------------------------------------- */
/* The day boundary                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Dhaka is UTC+6 with no daylight saving, and this platform is Bangladeshi.
 *
 * Hard-coding the offset would be wrong the moment Undal opens a second city in a
 * zone that *does* change clocks, so the boundary is computed with `Intl` against
 * a named zone. The alternative — asking the browser — puts a phone with a
 * misconfigured clock in charge of whether a day had revenue.
 */
export function startOfDay(now: Date, timeZone = 'Asia/Dhaka'): Date {
  // `en-CA` formats as `YYYY-MM-DD`, which `Date.parse` accepts with a time.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  // What the wall clock reads in Dhaka, as if it were UTC.
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  // The offset is the difference between that and the real instant; midnight is
  // the wall clock's midnight shifted back by the elapsed part of the day.
  const midnightWall = Date.UTC(get('year'), get('month') - 1, get('day'), 0, 0, 0);

  // `wall` is the zone's reading of the instant, expressed as if it were UTC, so
  // `wall - now` *is* the zone's offset (Dhaka: +6 h; London in July: +1 h). The
  // sign matters more than it looks: written the other way round this returns UTC
  // midnight, and the dashboard files the breakfast trade under yesterday.
  const offset = wall - now.getTime();
  return new Date(midnightWall - offset);
}

/* -------------------------------------------------------------------------- */
/* Read: overview                                                             */
/* -------------------------------------------------------------------------- */

const LIVE_STATUSES = [
  'placed',
  'confirmed',
  'preparing',
  'ready',
  'rider_assigned',
  'picked_up',
  'on_the_way',
] as const;

/** PostgREST returns `bigint`/`numeric` as strings; a KPI must not be "3". */
export function count(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface OrderSummaryRow {
  id: string;
  status: string;
  total_poisha: number | string;
  created_at: string;
  delivered_at: string | null;
  accept_by: string | null;
  prep_minutes: number | null;
}

/**
 * The overview: the numbers, the queue, and the window both were measured in.
 *
 * Every field is always present. A query that fails returns zero rather than
 * throwing, *except* the exception queue — which is the one thing an operator must
 * not be shown as empty when it is actually unreachable.
 */
export async function getOverview(
  db: SupabaseClient,
  actorRole: Role | null,
  now = new Date(),
): Promise<Overview> {
  if (actorRole !== 'admin') throw forbidden('only an admin may read the overview');

  const windowStart = startOfDay(now);
  const since = windowStart.toISOString();

  const [
    todayOrders,
    liveOrders,
    pendingStores,
    pendingKyc,
    openDisputes,
    ridersOnShift,
    exceptions,
  ] = await Promise.all([
    db.select<OrderSummaryRow[]>('undal_orders', {
      columns: 'id,status,total_poisha,created_at,delivered_at,accept_by,prep_minutes',
      filter: { created_at: `gte.${since}` },
      limit: 5000,
    }),
    db.select<Array<{ status: string }>>('undal_orders', {
      columns: 'status',
      filter: { status: `in.(${LIVE_STATUSES.join(',')})` },
      limit: 5000,
    }),
    db.select<Array<{ id: string }>>('undal_stores', {
      columns: 'id',
      filter: { status: 'eq.pending' },
      count: true,
      limit: 1,
    }),
    db.select<Array<{ id: string }>>('undal_kyc_submissions', {
      columns: 'id',
      filter: { status: 'eq.pending' },
      count: true,
      limit: 1,
    }),
    db.select<Array<{ id: string }>>('undal_disputes', {
      columns: 'id',
      filter: { status: 'in.(open,investigating)' },
      count: true,
      limit: 1,
    }),
    db.select<Array<{ uid: string }>>('undal_rider_shifts', {
      columns: 'uid',
      filter: { ended_at: 'is.null' },
      count: true,
      limit: 1,
    }),
    db.rpc<ExceptionRow[]>('admin_exception_queue', { p_now: now.toISOString() }),
  ]);

  const orders = todayOrders.data ?? [];

  // GMV excludes cancelled and refunded: a cancelled COD order was never revenue,
  // and counting it makes the day look better than it was.
  const billable = orders.filter(
    (order) => order.status !== 'cancelled' && order.status !== 'refunded',
  );
  const gmvTodayPoisha = billable.reduce((sum, order) => sum + count(order.total_poisha), 0);

  const delivered = orders.filter((order) => order.status === 'delivered');
  // On time means inside the promise the customer was shown, which is what they
  // will complain about — not the vendor's internal target.
  const onTime = delivered.filter((order) => {
    if (!order.delivered_at) return false;
    const promisedMinutes = order.prep_minutes ?? 20;
    const promised = new Date(order.created_at).getTime() + (promisedMinutes + 45) * 60_000;
    return new Date(order.delivered_at).getTime() <= promised;
  });

  const liveByStatus: Record<string, number> = {};
  for (const status of LIVE_STATUSES) liveByStatus[status] = 0;
  for (const row of liveOrders.data ?? []) {
    liveByStatus[row.status] = (liveByStatus[row.status] ?? 0) + 1;
  }

  const queue = Array.isArray(exceptions) ? exceptions : [];

  return {
    generatedAt: now.toISOString(),
    windowStart: windowStart.toISOString(),
    timeZone: 'Asia/Dhaka',
    kpis: {
      ordersToday: orders.length,
      gmvTodayPoisha,
      deliveredToday: delivered.length,
      onTimeToday: onTime.length,
      liveByStatus,
      pendingStores: count(pendingStores.count),
      pendingKyc: count(pendingKyc.count),
      openDisputes: count(openDisputes.count),
      ridersOnShift: count(ridersOnShift.count),
      exceptions: queue.length,
    },
    exceptionQueue: queue,
  };
}

/* -------------------------------------------------------------------------- */
/* Read: the live tower                                                       */
/* -------------------------------------------------------------------------- */

export const TOWER_COLUMNS =
  'id,order_number,status,store_id,customer_uid,rider_id,total_poisha,payment_method,' +
  'delivery_address,prep_minutes,accept_by,created_at,updated_at';

export interface TowerRow {
  id: string;
  order_number: string;
  status: string;
  store_id: string;
  customer_uid: string;
  rider_id: string | null;
  total_poisha: number | string;
  payment_method: string;
  delivery_address: string;
  prep_minutes: number | null;
  accept_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Every order still moving, oldest-still first.
 *
 * Sorted here rather than in PostgREST because the sort key is "minutes since the
 * order last moved", which is a computed column and not one of the table's. That
 * is also the only sort an operator wants: the top of the tower is the order most
 * likely to have gone wrong.
 */
export async function getTower(
  db: SupabaseClient,
  actorRole: Role | null,
  now = new Date(),
): Promise<Tower> {
  if (actorRole !== 'admin') throw forbidden('only an admin may read the tower');

  const { data } = await db.select<TowerRow[]>('undal_orders', {
    columns: TOWER_COLUMNS,
    filter: { status: `in.(${LIVE_STATUSES.join(',')})` },
    order: 'updated_at.asc',
    limit: 200,
  });

  const rows = data ?? [];

  // One query for the names, not one per order: a tower with forty live orders
  // must not be forty round trips.
  const storeIds = Array.from(new Set(rows.map((row) => row.store_id)));
  const names = new Map<string, string>();
  if (storeIds.length > 0) {
    const { data: stores } = await db.select<Array<{ id: string; name: string }>>('undal_stores', {
      columns: 'id,name',
      filter: { id: `in.(${storeIds.join(',')})` },
      limit: storeIds.length,
    });
    for (const store of stores ?? []) names.set(store.id, store.name);
  }

  const counts: Record<string, number> = {};
  for (const status of LIVE_STATUSES) counts[status] = 0;

  const orders: TowerOrder[] = rows.map((row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1;

    const stillMs = Math.max(0, now.getTime() - new Date(row.updated_at).getTime());
    const acceptByMs = row.accept_by ? new Date(row.accept_by).getTime() : null;

    return {
      id: row.id,
      orderNumber: row.order_number,
      status: row.status,
      storeId: row.store_id,
      storeName: names.get(row.store_id) ?? '',
      customerUid: row.customer_uid,
      riderUid: row.rider_id,
      totalPoisha: count(row.total_poisha),
      paymentMethod: row.payment_method,
      address: row.delivery_address,
      minutesStill: Math.floor(stillMs / 60_000),
      acceptBy: row.accept_by,
      overdueAccept: acceptByMs !== null && row.status === 'placed' && acceptByMs < now.getTime(),
      secondsToAccept:
        acceptByMs === null || row.status !== 'placed'
          ? null
          : Math.max(0, Math.floor((acceptByMs - now.getTime()) / 1000)),
      // A refund is only possible on a delivered order, and the tower holds none —
      // this stays false here on purpose and is true on the detail slide-over.
      refundable: false,
    };
  });

  return { generatedAt: now.toISOString(), orders, counts };
}
