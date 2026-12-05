/**
 * The shapes the operator desk returns.
 *
 * In their own module because two service files and their tests all need them, and
 * an interface duplicated in two places is the one that drifts. It is a *type-only*
 * module: not one line of it reaches the bundle.
 */

export interface DisputeRow {
  id: string;
  orderId: string;
  orderNumber: string;
  storeName: string;
  openedBy: string;
  status: string;
  resolution: string;
  refundPoisha: number;
  openedAt: string;
  updatedAt: string;
}

export interface CodOutstanding {
  lockedShifts: number;
  cashPoisha: number;
  pendingRemittances: number;
  blocked: boolean;
}

export interface RemittanceDecision {
  id: string;
  status: string;
  shiftId: string;
  shiftStatus: string;
  riderUid: string;
  cashPoisha: number;
}

export interface PromoInput {
  id: string | null;
  storeId: string;
  discountPct: number;
  startsAt: string;
  endsAt: string;
  maxDiscountPoisha: number | null;
  active: boolean;
}
