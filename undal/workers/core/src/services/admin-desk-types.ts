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
  /** Cash a filed declaration admits it did not send (Response 22). */
  shortfallPoisha: number;
  /** Everything collected on locked shifts, filed or not. */
  owedPoisha: number;
}

/** The same read, named for the rider who is looking at it. */
export type RiderCash = CodOutstanding;

/** What a rider types into the remittance form, before any check. */
export interface RemittanceDraft {
  amountPoisha: number;
  bkashTxid: string;
  selfieUrl: string;
  screenshotUrls: string[];
  senderNumber: string;
  senderName: string;
  note: string;
}

/** What the database said after a declaration was accepted. */
export interface RemittanceDeclaration {
  id: string;
  shiftId: string;
  status: string;
  amountPoisha: number;
  owedPoisha: number;
  /** Always ≥ 0: `max(0, owed − sent)`. A shortfall is recorded, never refused. */
  shortfallPoisha: number;
  exact: boolean;
  filedBy: string;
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
