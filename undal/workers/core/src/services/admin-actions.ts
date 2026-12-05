/**
 * Admin operations, part two: the writes, the audit search and the slide-over.
 *
 * Split from `admin-ops.ts` at the 700-line ceiling, along the seam the module
 * already had: `admin-ops.ts` measures the platform (overview, tower, the day
 * boundary) and this file *changes* it (intervene, refund) and then explains the
 * change (audit search, order detail). The split is also a safety boundary — the
 * read half has no code path that can write, so a bug there cannot move money.
 */
import { SupabaseClient, badRequest, forbidden, notFound } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import {
  TOWER_COLUMNS,
  count,
  type AuditEntry,
  type AuditPage,
  type AuditQuery,
  type TowerRow,
} from './admin-ops.js';

/* -------------------------------------------------------------------------- */
/* Write: intervene                                                           */
/* -------------------------------------------------------------------------- */

const ADVANCE: Record<string, string> = {
  placed: 'confirmed',
  confirmed: 'preparing',
  preparing: 'ready',
};

/**
 * Move a stuck order on, or cancel it, as an operator.
 *
 * `expect` is what the operator was looking at. Passing it makes the write
 * conditional on the order not having moved since the tower drew the row — a
 * vendor and an operator racing to cancel the same order is otherwise a silent
 * double transition, and the history would show both.
 */
export async function intervene(
  db: SupabaseClient,
  input: {
    actorUid: string;
    actorRole: Role | null;
    orderId: string;
    to: 'cancelled' | 'advance';
    reason: string;
    expect?: string | undefined;
  },
): Promise<{ orderId: string; status: string; action: string }> {
  if (input.actorRole !== 'admin') throw forbidden('only an admin may intervene in an order');

  const reason = input.reason.trim();
  if (reason.length < 5) throw badRequest('an intervention needs a reason of at least 5 characters');

  const { data } = await db.select<TowerRow[]>('undal_orders', {
    columns: TOWER_COLUMNS,
    filter: { id: `eq.${input.orderId}` },
    limit: 1,
  });
  const current = data[0];
  if (!current) throw notFound('no such order');

  if (input.expect && current.status !== input.expect) {
    throw badRequest(
      `this order has already moved to ${current.status}; refresh the tower`,
    );
  }

  const target =
    input.to === 'cancelled' ? 'cancelled' : ADVANCE[current.status] ?? null;
  if (!target) {
    throw badRequest(`an order that is ${current.status} cannot be advanced`);
  }

  const status = await db.rpc<string>('admin_intervene_order', {
    p_order_id: input.orderId,
    p_to: target,
    p_reason: reason,
  });

  return {
    orderId: input.orderId,
    status: typeof status === 'string' ? status : target,
    action: input.to === 'cancelled' ? 'order.cancelled_by_admin' : 'order.advanced_by_admin',
  };
}

/* -------------------------------------------------------------------------- */
/* Write: refund                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Refund a delivered order.
 *
 * The dispute record is not optional and is not created here: `undal.refund_order`
 * opens it, writes the ledger row and moves the status, so a refund that is only
 * half-applied cannot exist. This route's job is to refuse the obviously wrong
 * request before the round trip.
 */
export async function refund(
  db: SupabaseClient,
  input: {
    actorUid: string;
    actorRole: Role | null;
    orderId: string;
    amountPoisha: number;
    reason: string;
  },
): Promise<{ orderId: string; disputeId: string; status: 'refunded'; amountPoisha: number }> {
  if (input.actorRole !== 'admin') throw forbidden('only an admin may refund');
  if (!Number.isInteger(input.amountPoisha) || input.amountPoisha <= 0) {
    throw badRequest('a refund is a positive number of poisha');
  }
  const reason = input.reason.trim();
  if (reason.length < 5) throw badRequest('a refund needs a reason of at least 5 characters');

  const disputeId = await db.rpc<string>('refund_order', {
    p_order_id: input.orderId,
    p_amount_poisha: input.amountPoisha,
    p_reason: reason,
  });

  if (typeof disputeId !== 'string' || disputeId.length === 0) {
    throw badRequest('the refund was refused by the database');
  }

  return {
    orderId: input.orderId,
    disputeId,
    status: 'refunded',
    amountPoisha: input.amountPoisha,
  };
}

/* -------------------------------------------------------------------------- */
/* Read: the audit log                                                        */
/* -------------------------------------------------------------------------- */

export const AUDIT_COLUMNS =
  'id,actor_uid,action,entity,entity_id,before,after,created_at';

interface AuditRow {
  id: number | string;
  actor_uid: string;
  action: string;
  entity: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  created_at: string;
}

/**
 * Search the immutable log, newest first, keyset-paginated.
 *
 * Keyset rather than `offset`: the log grows while an operator reads it, and an
 * offset page would then skip or repeat rows. `before` is the `created_at` of the
 * last row the client has, which is stable regardless of what is inserted.
 *
 * PostgREST can only express an OR as a nested `or=(...)`, so free text is a
 * prefix search on the action and a contains search on the entity id. Both are
 * case-insensitive, because an operator types "order" and not "order.admin_intervened".
 */
export async function listAudit(
  db: SupabaseClient,
  actorRole: Role | null,
  query: AuditQuery,
): Promise<AuditPage> {
  if (actorRole !== 'admin') throw forbidden('only an admin may read the audit log');

  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const filter: Record<string, string> = {};

  if (query.actor) filter.actor_uid = `eq.${query.actor}`;
  if (query.entity) filter.entity = `eq.${query.entity}`;
  if (query.action) filter.action = `eq.${query.action}`;
  if (query.before) filter.created_at = `lt.${query.before}`;

  // One extra row is the cheapest way to know whether a next page exists without
  // a second `count` query, which on this table would scan the whole log.
  const { data } = await db.select<AuditRow[]>('undal_audit_log', {
    columns: AUDIT_COLUMNS,
    filter,
    order: 'created_at.desc,id.desc',
    limit: limit + 1,
  });

  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  let entries = page.map(
    (row): AuditEntry => ({
      id: count(row.id),
      actorUid: row.actor_uid,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      before: row.before,
      after: row.after,
      createdAt: row.created_at,
    }),
  );

  const text = (query.q ?? '').trim().toLowerCase();
  if (text.length > 0) {
    // Applied in memory because PostgREST's `or` syntax cannot span `ilike` on two
    // columns together with the exact-match filters above without becoming a
    // string nobody can read. The page is at most 201 rows, so the cost is nil.
    entries = entries.filter(
      (entry) =>
        entry.action.toLowerCase().includes(text) ||
        (entry.entityId ?? '').toLowerCase().includes(text) ||
        entry.entity.toLowerCase().includes(text),
    );
  }

  const last = entries[entries.length - 1];
  return {
    entries,
    hasMore,
    nextBefore: hasMore && last ? last.createdAt : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Read: one order, for the slide-over                                        */
/* -------------------------------------------------------------------------- */

export interface AdminOrderHistory {
  fromStatus: string;
  toStatus: string;
  actorUid: string;
  reason: string;
  createdAt: string;
}

export interface AdminOrderDetail {
  id: string;
  orderNumber: string;
  status: string;
  storeName: string;
  customerUid: string;
  riderUid: string | null;
  totalPoisha: number;
  paymentMethod: string;
  address: string;
  createdAt: string;
  updatedAt: string;
  history: AdminOrderHistory[];
  /** Past interventions from the audit log — who did what, and why. */
  interventions: AuditEntry[];
  /** Disputes ever filed against this order, newest first. */
  disputes: Array<{ id: string; status: string; resolution: string; createdAt: string }>;
  refundable: boolean;
}

/**
 * The slide-over: one order and everything that ever happened to it.
 *
 * Assembled from three sources on purpose. The order row says what is true now,
 * `undal_order_status_history` says how it got there, and `undal_audit_log` says
 * who was responsible when the history row's actor is `''` — a system transition.
 * An operator deciding whether to refund needs all three, and a screen that showed
 * only the current status would make every dispute a memory test.
 */
export async function getOrderDetail(
  db: SupabaseClient,
  actorRole: Role | null,
  orderId: string,
): Promise<AdminOrderDetail> {
  if (actorRole !== 'admin') throw forbidden('only an admin may inspect an order');

  const { data } = await db.select<TowerRow[]>('undal_orders', {
    columns: TOWER_COLUMNS,
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const order = data[0];
  if (!order) throw notFound('no such order');

  const [store, history, interventions, disputes] = await Promise.all([
    db.select<Array<{ name: string }>>('undal_stores', {
      columns: 'name',
      filter: { id: `eq.${order.store_id}` },
      limit: 1,
    }),
    db.select<
      Array<{ from_status: string; to_status: string; actor_uid: string; reason: string; created_at: string }>
    >('undal_order_status_history', {
      columns: 'from_status,to_status,actor_uid,reason,created_at',
      filter: { order_id: `eq.${orderId}` },
      order: 'created_at.asc',
      limit: 100,
    }),
    db.select<AuditRow[]>('undal_audit_log', {
      columns: AUDIT_COLUMNS,
      filter: { entity: 'eq.undal_orders', entity_id: `eq.${orderId}` },
      order: 'created_at.asc',
      limit: 100,
    }),
    db.select<Array<{ id: string; status: string; resolution: string; created_at: string }>>(
      'undal_disputes',
      {
        columns: 'id,status,resolution,created_at',
        filter: { order_id: `eq.${orderId}` },
        order: 'created_at.desc',
        limit: 20,
      },
    ),
  ]);

  return {
    id: order.id,
    orderNumber: order.order_number,
    status: order.status,
    storeName: store.data?.[0]?.name ?? '',
    customerUid: order.customer_uid,
    riderUid: order.rider_id,
    totalPoisha: count(order.total_poisha),
    paymentMethod: order.payment_method,
    address: order.delivery_address,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    history: (history.data ?? []).map((row) => ({
      fromStatus: row.from_status,
      toStatus: row.to_status,
      actorUid: row.actor_uid,
      reason: row.reason,
      createdAt: row.created_at,
    })),
    interventions: (interventions.data ?? []).map((row) => ({
      id: count(row.id),
      actorUid: row.actor_uid,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      before: row.before,
      after: row.after,
      createdAt: row.created_at,
    })),
    disputes: (disputes.data ?? []).map((row) => ({
      id: row.id,
      status: row.status,
      resolution: row.resolution,
      createdAt: row.created_at,
    })),
    refundable: order.status === 'delivered',
  };
}
