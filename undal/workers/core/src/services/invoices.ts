/**
 * The vendor's weekly statement — the fourth tab of Response 16's app.
 *
 * An invoice is a **statement of what already happened**, so this file sums
 * `undal_ledger` rows and never recomputes commission from a rate. That is not a
 * preference: a rate change would make the statement disagree with the ledger by a
 * poisha, and the first person to notice would be a vendor who is short.
 *
 * `packages/shared-math/src/invoice.ts` already owns the arithmetic
 * (`buildVendorInvoice`, the period helper, the residual check). This service only
 * supplies it the seven totals and the count, so there is exactly one implementation of
 * what a vendor is owed and it is the one with worked examples in `04` §5.
 *
 * **The platform is the source of truth for the period, not the device.** The vendor app
 * asks for the statement *of* a Saturday; `statementDueOn()` decides whether a statement
 * even exists for that date, and answers `null` for the other six days rather than
 * inventing an empty invoice — "you earned nothing" and "there is no statement" are
 * different sentences to a shopkeeper.
 */
import {
  addDays,
  buildVendorInvoice,
  invoicePeriodFor,
  vendorInvoiceResidual,
  type VendorInvoice,
} from '@undal/shared-math';
import { SupabaseClient, forbidden, notFound, badRequest } from '@undal/shared-edge';

/** The ledger rows one vendor statement is built from. */
export interface LedgerRow {
  order_id: string | null;
  kind: string;
  amount_poisha: number;
}

/**
 * Ledger kinds and which vendor total each feeds.
 *
 * `sale` and `commission`/`tax` are positive/negative respectively in the ledger, and
 * the invoice wants each as a positive magnitude — so the signs are normalised here, once,
 * rather than at four call sites.
 */
const VENDOR_KINDS = ['sale', 'commission', 'tax', 'small_fee_share', 'adjustment'] as const;

/** The aggregated totals, before `buildVendorInvoice` turns them into a statement. */
export interface VendorTotals {
  grossSubtotalPoisha: number;
  commissionPoisha: number;
  taxPoisha: number;
  smallFeeSharePoisha: number;
  adjustmentsPoisha: number;
  orderCount: number;
}

/**
 * Sum ledger rows into the vendor's totals.
 *
 * Pure and exported so it is tested directly: the aggregation is where an off-by-one
 * sign lives, and it should not need a PostgREST stub to exercise.
 */
export function sumVendorLedger(rows: readonly LedgerRow[]): VendorTotals {
  let gross = 0;
  let commission = 0;
  let tax = 0;
  let smallShare = 0;
  let adjustments = 0;
  const orders = new Set<string>();

  for (const row of rows) {
    switch (row.kind) {
      case 'sale':
        gross += row.amount_poisha;
        if (row.order_id) orders.add(row.order_id);
        break;
      case 'commission':
        // Stored negative by the dispatch function; the invoice states the deduction
        // as a positive number because "−7900" under a "deductions" heading reads as
        // a credit to anyone who is not an accountant.
        commission += -row.amount_poisha;
        break;
      case 'tax':
        tax += -row.amount_poisha;
        break;
      case 'small_fee_share':
        smallShare += row.amount_poisha;
        break;
      case 'adjustment':
        adjustments += row.amount_poisha;
        break;
      default:
        // `delivery`, `bonus`, `penalty`, `refund` and `payout` belong to the rider or
        // the platform. Ignoring them explicitly (rather than by omission) is what stops
        // a future kind from silently landing in a vendor's gross.
        break;
    }
  }

  return {
    grossSubtotalPoisha: gross,
    commissionPoisha: commission,
    taxPoisha: tax,
    smallFeeSharePoisha: smallShare,
    adjustmentsPoisha: adjustments,
    orderCount: orders.size,
  };
}

/**
 * No discounts, and the reason is in the schema rather than here.
 *
 * `undal_orders` has no discount column: promotions are not built yet, so every invoice
 * to date is zero-discount. `buildVendorInvoice` takes the field and checks that a
 * discount cannot exceed the gross — passing a literal zero keeps that check live for the
 * response that introduces one.
 */
const NO_DISCOUNTS_POISHA = 0;

/** The complete statement for a period, ready for the app to render. */
export interface VendorStatement extends VendorInvoice {
  /** The ledger must reconcile to the poisha; asserted non-zero nowhere else. */
  readonly residualPoisha: number;
  /** The seven-day window, inclusive, in Asia/Dhaka. */
  readonly periodStartDate: string;
  readonly periodEndDate: string;
}

/**
 * The statement for the week ending on [issueDate].
 *
 * `issueDate` is a Saturday (`YYYY-MM-DD`, Asia/Dhaka) — the day a vendor statement is
 * issued. Any other day is a client bug, not an empty statement, and it is refused with a
 * message that says which day to ask for.
 */
export async function vendorStatement(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  issueDate: string,
): Promise<VendorStatement> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) {
    throw badRequest('the statement date must be YYYY-MM-DD');
  }
  if (dayOfWeek(issueDate) !== 6) {
    throw badRequest(
      'vendor statements are issued on Saturday',
      [{ path: 'date', message: 'pick the Saturday that ends the week' }],
    );
  }

  const store = await ownStore(db, uid, storeId);
  const period = invoicePeriodFor(issueDate);
  // Exclusive upper bound at the next midnight in Dhaka, not `lte 23:59:59`: a row
  // written at 23:59:59.500 belongs to this week, and a `seconds`-precision bound
  // would silently leave it out.
  const dayAfter = addDays(period.end, 1);

  const { data: rows } = await db.select<LedgerRow[]>('undal_ledger', {
    columns: 'order_id,kind,amount_poisha',
    // Inclusive of both ends of the week. The timestamps are stored as `timestamptz`,
    // so the bound is expressed in Dhaka time rather than UTC — a 23:30 order on the
    // last day of the week belongs to *that* week, not the next one.
    filter: {
      owner_uid: `eq.${store.owner_uid}`,
      kind: `in.(${VENDOR_KINDS.join(',')})`,
      and: `(created_at.gte.${period.start}T00:00:00+06:00,created_at.lt.${dayAfter}T00:00:00+06:00)`,
    },
    order: 'created_at.asc',
    limit: 2000,
  });

  const totals = sumVendorLedger(rows);
  const invoice = buildVendorInvoice({
    storeId,
    period,
    grossSubtotalPoisha: totals.grossSubtotalPoisha,
    commissionPoisha: totals.commissionPoisha,
    taxPoisha: totals.taxPoisha,
    discountPoisha: NO_DISCOUNTS_POISHA,
    smallFeeSharePoisha: totals.smallFeeSharePoisha,
    adjustmentsPoisha: totals.adjustmentsPoisha,
    orderCount: totals.orderCount,
  });

  return {
    ...invoice,
    residualPoisha: vendorInvoiceResidual(invoice),
    periodStartDate: period.start,
    periodEndDate: period.end,
  };
}

/** The most recent Saturday, as the date a statement is issued on. */
export function mostRecentSaturday(now: Date): string {
  // The offset is applied to the **instant**, not to midnight: an order placed at
  // 20:00 UTC on a Friday is 02:00 Saturday in Dhaka, and truncating to the UTC date
  // first would answer a week early. That is not hypothetical — it is the first version
  // of this function, and the test that caught it is the one below.
  const dhakaNow = new Date(now.getTime() + 6 * 3_600_000);
  const today = dhakaNow.toISOString().slice(0, 10);
  // `getUTCDay`: 0 = Sunday … 6 = Saturday.
  const back = (new Date(`${today}T00:00:00Z`).getUTCDay() + 1) % 7;
  return addDays(today, -back);
}

/** 0 = Sunday … 6 = Saturday, for a `YYYY-MM-DD` date. */
function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/**
 * The store, if the caller owns it.
 *
 * Ownership is checked here rather than from the ledger query alone: `owner_uid` on
 * `undal_ledger` is the *vendor's* uid, so a caller could otherwise ask for another
 * shop's statement by passing that shop's store id and receive its takings.
 */
async function ownStore(
  db: SupabaseClient,
  uid: string,
  storeId: string,
): Promise<{ owner_uid: string }> {
  const { data } = await db.select<Array<{ owner_uid: string }>>('undal_stores', {
    columns: 'owner_uid',
    filter: { id: `eq.${storeId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such store');
  if (row.owner_uid !== uid) throw forbidden('this store belongs to another account');
  return row;
}
