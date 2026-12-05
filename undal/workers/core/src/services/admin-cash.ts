/**
 * Cases, cash and promotions — A7's dispute half, A6's remittance queue, and the
 * one place a vendor's discount ceiling is enforced.
 *
 * Split from `admin-ops-desk.ts` at the line budget, and the seam is real: the
 * desk file answers "what is the platform charging and what is it letting through",
 * and this one is about money that has already moved. A refund settles a case; a
 * remittance releases a shift; a promotion decides how much of a vendor's margin
 * is on offer. All three are audited, all three are irreversible, and none of them
 * is visible to the customer who paid.
 */
import { SupabaseClient, badRequest, conflict, forbidden } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';
import { asObject, firstRow, num } from './admin-desk-shared.js';
import type {
  CodOutstanding,
  DisputeRow,
  PromoInput,
  RemittanceDecision,
} from './admin-desk-types.js';

export type { CodOutstanding, DisputeRow, PromoInput, RemittanceDecision };

/* -------------------------------------------------------------------------- */
/* Disputes                                                                   */
/* -------------------------------------------------------------------------- */


/**
 * The case list.
 *
 * `refundPoisha` is the amount already refunded against the order, which is what
 * makes the list answer "which of these are settled with money" without a second
 * request per row.
 */
export async function listDisputes(
  db: SupabaseClient,
  role: Role,
  query: { status?: string | null; before?: string | null; limit?: number } = {},
): Promise<DisputeRow[]> {
  if (role !== 'admin') throw forbidden('only an admin may read the case list');

  const rows = await db.rpc<Array<Record<string, unknown>>>('admin_disputes', {
    p_status: query.status ?? null,
    p_before: query.before ?? null,
    p_limit: Math.min(Math.max(query.limit ?? 50, 1), 200),
  });
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    id: String(row.id),
    orderId: String(row.order_id),
    orderNumber: String(row.order_number ?? ''),
    storeName: String(row.store_name ?? ''),
    openedBy: String(row.opened_by),
    status: String(row.status),
    resolution: String(row.resolution ?? ''),
    refundPoisha: num(row.refund_poisha),
    openedAt: String(row.opened_at),
    updatedAt: String(row.updated_at),
  }));
}

/** Move a case forward. The database owns the state machine; this only maps errors. */
export async function advanceDispute(
  db: SupabaseClient,
  role: Role,
  input: { id: string; status: 'investigating' | 'resolved' | 'closed'; resolution: string },
): Promise<{ id: string; orderId: string; from: string; status: string; refunds: number }> {
  if (role !== 'admin') throw forbidden('only an admin may move a case');

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('resolve_dispute', {
      p_dispute_id: input.id,
      p_status: input.status,
      p_resolution: input.resolution,
    }),
  );
  if (!result) throw conflict('the case could not be moved');

  return {
    id: String(result.id),
    orderId: String(result.orderId ?? ''),
    from: String(result.from ?? ''),
    status: String(result.status),
    refunds: num(result.refunds),
  };
}

/* -------------------------------------------------------------------------- */
/* Cash                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A rider's outstanding cash.
 *
 * This is the number that decides whether `start_rider_shift` will refuse them, so
 * the rider app asks for it before the shift button is drawn — a button that
 * throws on tap is worse than a sentence explaining why.
 */
export async function riderCash(db: SupabaseClient, uid: string): Promise<CodOutstanding> {
  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('cod_outstanding', { p_rider_uid: uid }),
  );
  return {
    lockedShifts: num(result?.locked_shifts),
    cashPoisha: num(result?.cash_poisha),
    pendingRemittances: num(result?.pending_remittances),
    blocked: result?.blocked === true,
  };
}

export async function decideRemittance(
  db: SupabaseClient,
  role: Role,
  input: { id: string; decision: 'approved' | 'rejected'; reason: string },
): Promise<RemittanceDecision> {
  if (role !== 'admin') throw forbidden('only an admin may verify a remittance');

  const result = firstRow<Record<string, unknown>>(
    await db.rpc<unknown>('decide_remittance', {
      p_remittance_id: input.id,
      p_decision: input.decision,
      p_reason: input.reason,
    }),
  );
  if (!result) throw conflict('the remittance could not be decided');

  return {
    id: String(result.id),
    status: String(result.status),
    shiftId: String(result.shiftId ?? ''),
    shiftStatus: String(result.shiftStatus ?? ''),
    riderUid: String(result.riderUid ?? ''),
    cashPoisha: num(result.cashPoisha),
  };
}

/** The remittances waiting on an operator, newest first, with the cash each carries. */
export async function pendingRemittances(
  db: SupabaseClient,
  role: Role,
): Promise<
  Array<{
    id: string;
    riderUid: string;
    shiftId: string;
    cashPoisha: number;
    bkashTxid: string;
    senderNumber: string;
    senderName: string;
    selfieUrl: string;
    screenshots: string[];
    createdAt: string;
  }>
> {
  if (role !== 'admin') throw forbidden('only an admin may read remittances');

  const { data } = await db.select<
    Array<{
      id: string;
      rider_uid: string;
      shift_id: string;
      bkash_txid: string;
      sender_number: string;
      sender_name: string;
      selfie_url: string;
      screenshot_urls: string[] | null;
      created_at: string;
      undal_rider_shifts: { cod_collected_poisha: number | string } | Array<{ cod_collected_poisha: number | string }> | null;
    }>
  >('undal_cod_remittances', {
    columns:
      'id,rider_uid,shift_id,bkash_txid,sender_number,sender_name,selfie_url,screenshot_urls,created_at,undal_rider_shifts(cod_collected_poisha)',
    filter: { status: 'eq.pending' },
    order: 'created_at.asc',
    limit: 100,
  });

  return (data ?? []).map((row) => {
    const shift = Array.isArray(row.undal_rider_shifts)
      ? row.undal_rider_shifts[0]
      : row.undal_rider_shifts;
    return {
      id: row.id,
      riderUid: row.rider_uid,
      shiftId: row.shift_id,
      cashPoisha: num(shift?.cod_collected_poisha),
      bkashTxid: row.bkash_txid,
      senderNumber: row.sender_number,
      senderName: row.sender_name,
      selfieUrl: row.selfie_url,
      screenshots: Array.isArray(row.screenshot_urls) ? row.screenshot_urls : [],
      createdAt: row.created_at,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Promotions                                                                 */
/* -------------------------------------------------------------------------- */


export async function savePromo(
  db: SupabaseClient,
  role: Role,
  input: PromoInput,
): Promise<{ id: string }> {
  if (role !== 'admin') throw forbidden('only an admin may change a promotion');

  if (!Number.isFinite(input.discountPct) || input.discountPct <= 0 || input.discountPct > 60) {
    throw badRequest('a discount is between 1 and 60 percent');
  }
  const starts = Date.parse(input.startsAt);
  const ends = Date.parse(input.endsAt);
  if (!Number.isFinite(starts) || !Number.isFinite(ends)) {
    throw badRequest('a promotion window needs two dates');
  }
  if (ends <= starts) throw badRequest('a promotion ends after it starts');

  const id = await db.rpc<string | null>('save_promo', {
    p_id: input.id,
    p_store_id: input.storeId,
    p_discount_pct: input.discountPct,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
    p_max_discount_poisha: input.maxDiscountPoisha,
    p_active: input.active,
  });
  const resolved = typeof id === 'string' ? id : Array.isArray(id) ? String(id[0]) : '';
  if (!resolved) throw conflict('the promotion could not be saved');
  return { id: resolved };
}
