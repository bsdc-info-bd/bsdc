/**
 * Friday rider and Saturday vendor invoices — docs/undal/04-ai-math-statemachines.md §5.
 *
 * An invoice is a *statement of what already happened*, so this module never
 * recomputes commission or tax from a rate: it sums the ledger rows the orders
 * already produced. Recomputing would let an invoice disagree with the ledger by
 * a poisha after a rate change, and the first person to notice would be a vendor
 * who is short.
 *
 * The period is a Bangladesh business week, Asia/Dhaka (UTC+6, no DST):
 *   rider invoice  — the week ending Friday 23:59:59
 *   vendor invoice — the week ending Saturday 23:59:59
 */
import { MoneyError, assertPoisha } from './money.js';

export type InvoiceKind = 'rider_friday' | 'vendor_saturday';

export interface InvoicePeriod {
  /** Inclusive start, ISO date in Asia/Dhaka, `YYYY-MM-DD`. */
  readonly start: string;
  /** Inclusive end date in Asia/Dhaka, `YYYY-MM-DD`. */
  readonly end: string;
}

export interface RiderInvoiceInput {
  readonly riderId: string;
  readonly period: InvoicePeriod;
  /** Delivery payouts actually credited (ledger kind `delivery`). */
  readonly deliveryPayoutPoisha: number;
  /** Bonus credits, including the 3% tax-funded rider bonus. */
  readonly bonusPoisha: number;
  /** Small-order-fee shares credited to the rider. */
  readonly smallFeeSharePoisha: number;
  /** Penalties (ledger kind `penalty`, stored as positive magnitudes here). */
  readonly penaltyPoisha: number;
  /** Adjustments from resolved disputes; may be negative. */
  readonly adjustmentPoisha: number;
  readonly orderCount: number;
}

export interface RiderInvoice {
  readonly kind: 'rider_friday';
  readonly riderId: string;
  readonly period: InvoicePeriod;
  readonly grossPoisha: number;
  readonly bonusesPoisha: number;
  readonly penaltiesPoisha: number;
  readonly adjustmentsPoisha: number;
  readonly netPoisha: number;
  readonly orderCount: number;
}

export interface VendorInvoiceInput {
  readonly storeId: string;
  readonly period: InvoicePeriod;
  readonly grossSubtotalPoisha: number;
  readonly commissionPoisha: number;
  readonly taxPoisha: number;
  readonly discountPoisha: number;
  readonly smallFeeSharePoisha: number;
  readonly adjustmentsPoisha: number;
  readonly orderCount: number;
}

export interface VendorInvoice {
  readonly kind: 'vendor_saturday';
  readonly storeId: string;
  readonly period: InvoicePeriod;
  readonly grossPoisha: number;
  readonly commissionPoisha: number;
  readonly taxPoisha: number;
  readonly discountPoisha: number;
  readonly smallFeeSharePoisha: number;
  readonly adjustmentsPoisha: number;
  readonly netPoisha: number;
  readonly orderCount: number;
}

/** Rider: orders + bonuses + small-fee share − penalties ± adjustments. */
export function buildRiderInvoice(input: RiderInvoiceInput): RiderInvoice {
  assertPoisha(input.deliveryPayoutPoisha, 'deliveryPayoutPoisha');
  assertPoisha(input.bonusPoisha, 'bonusPoisha');
  assertPoisha(input.smallFeeSharePoisha, 'smallFeeSharePoisha');
  assertPoisha(input.penaltyPoisha, 'penaltyPoisha');
  if (!Number.isInteger(input.adjustmentPoisha)) {
    throw new MoneyError('adjustmentPoisha must be an integer');
  }
  if (!Number.isInteger(input.orderCount) || input.orderCount < 0) {
    throw new MoneyError('orderCount must be a non-negative integer');
  }

  const gross = input.deliveryPayoutPoisha + input.smallFeeSharePoisha;
  const bonuses = input.bonusPoisha;
  const net = gross + bonuses - input.penaltyPoisha + input.adjustmentPoisha;

  if (net < 0) {
    // A rider cannot owe the platform money on a weekly invoice: the penalty
    // cap is enforced where penalties are written, so reaching here means the
    // cap is broken and the invoice must not be issued.
    throw new MoneyError(
      `rider invoice would be negative (${net} poisha); penalties must be capped before invoicing`,
    );
  }

  return {
    kind: 'rider_friday',
    riderId: input.riderId,
    period: input.period,
    grossPoisha: gross,
    bonusesPoisha: bonuses,
    penaltiesPoisha: input.penaltyPoisha,
    adjustmentsPoisha: input.adjustmentPoisha,
    netPoisha: net,
    orderCount: input.orderCount,
  };
}

/** Vendor: gross − 15% − 5% − vendor-funded discounts + small-fee share ± adjustments. */
export function buildVendorInvoice(input: VendorInvoiceInput): VendorInvoice {
  for (const key of [
    'grossSubtotalPoisha',
    'commissionPoisha',
    'taxPoisha',
    'discountPoisha',
    'smallFeeSharePoisha',
  ] as const) {
    assertPoisha(input[key], key);
  }
  if (!Number.isInteger(input.adjustmentsPoisha)) {
    throw new MoneyError('adjustmentPoisha must be an integer');
  }
  if (input.discountPoisha > input.grossSubtotalPoisha) {
    throw new MoneyError('vendor discounts cannot exceed the gross subtotal');
  }

  const net =
    input.grossSubtotalPoisha -
    input.commissionPoisha -
    input.taxPoisha -
    input.discountPoisha +
    input.smallFeeSharePoisha +
    input.adjustmentsPoisha;

  if (net < 0) {
    throw new MoneyError(`vendor invoice would be negative (${net} poisha)`);
  }

  return {
    kind: 'vendor_saturday',
    storeId: input.storeId,
    period: input.period,
    grossPoisha: input.grossSubtotalPoisha,
    commissionPoisha: input.commissionPoisha,
    taxPoisha: input.taxPoisha,
    discountPoisha: input.discountPoisha,
    smallFeeSharePoisha: input.smallFeeSharePoisha,
    adjustmentsPoisha: input.adjustmentsPoisha,
    netPoisha: net,
    orderCount: input.orderCount,
  };
}

/**
 * The invoice must reconcile with the amounts it claims to summarise.
 *
 * For a vendor, everything withheld from the gross has to be explained by a
 * stated deduction and every stated credit has to be reflected: this returns
 * the unexplained poisha, and the test suite asserts it is zero.
 */
export function vendorInvoiceResidual(invoice: VendorInvoice): number {
  const explained =
    invoice.netPoisha +
    invoice.commissionPoisha +
    invoice.taxPoisha +
    invoice.discountPoisha -
    invoice.smallFeeSharePoisha -
    invoice.adjustmentsPoisha;
  return invoice.grossPoisha - explained;
}

export function riderInvoiceResidual(invoice: RiderInvoice): number {
  const explained =
    invoice.netPoisha + invoice.penaltiesPoisha - invoice.bonusesPoisha - invoice.adjustmentsPoisha;
  return invoice.grossPoisha - explained;
}

/**
 * Which invoice is due for a given Asia/Dhaka day (0 = Sunday … 6 = Saturday).
 * Friday (5) issues rider invoices, Saturday (6) issues vendor invoices.
 */
export function invoiceDueOn(dayOfWeek: number): InvoiceKind | null {
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw new MoneyError(`invalid day of week: ${dayOfWeek}`);
  }
  if (dayOfWeek === 5) return 'rider_friday';
  if (dayOfWeek === 6) return 'vendor_saturday';
  return null;
}

/**
 * The period an invoice issued on `issueDate` covers: the seven days ending the
 * day before issue, so a Friday invoice covers Saturday..Thursday.
 */
export function invoicePeriodFor(issueDate: string): InvoicePeriod {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(issueDate)) {
    throw new MoneyError(`invalid ISO date: ${issueDate}`);
  }
  const end = addDays(issueDate, -1);
  return { start: addDays(end, -6), end };
}

/** Date arithmetic on `YYYY-MM-DD`, UTC-safe (no local timezone surprises). */
export function addDays(date: string, days: number): string {
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed)) throw new MoneyError(`invalid ISO date: ${date}`);
  return new Date(parsed + days * 86_400_000).toISOString().slice(0, 10);
}
