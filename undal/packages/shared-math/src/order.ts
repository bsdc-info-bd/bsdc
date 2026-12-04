/**
 * Order economics — docs/undal/04-ai-math-statemachines.md §2.4.
 *
 * One function decides who gets what poisha on a delivered order. It is used by
 * checkout (to quote the total), by delivery (to write the ledger) and by the
 * Saturday vendor invoice (to explain the deductions back to the vendor). Three
 * places that must never disagree, so they share one implementation.
 */
import {
  COMMISSION_RATE,
  RIDER_BONUS_RATE,
  SMALL_ORDER_RIDER_SHARE_POISHA,
  SMALL_ORDER_VENDOR_SHARE_POISHA,
  TAX_RATE,
  MoneyError,
  assertPoisha,
  roundPoisha,
  smallOrderFeePoisha,
} from './money.js';

export interface OrderLineInput {
  readonly qty: number;
  readonly unitPricePoisha: number;
}

export interface OrderEconomicsInput {
  readonly lines: readonly OrderLineInput[];
  /** Delivery fee quoted by the fare engine; zero for pickup. */
  readonly deliveryFeePoisha: number;
  /** Vendor-funded promotional discount applied to the subtotal, in poisha. */
  readonly discountPoisha?: number;
}

export interface OrderEconomics {
  readonly subtotalPoisha: number;
  readonly discountPoisha: number;
  readonly smallOrderFeePoisha: number;
  readonly deliveryFeePoisha: number;
  /** What the customer pays, in poisha. */
  readonly totalPoisha: number;
  /** 15% of the discounted subtotal. */
  readonly commissionPoisha: number;
  /** 5% of the discounted subtotal, collected from the vendor. */
  readonly taxPoisha: number;
  /** 3% of the discounted subtotal, funded out of the tax, paid to the rider. */
  readonly riderBonusPoisha: number;
  /** Vendor: subtotal − commission − tax − discount + small-fee share. */
  readonly vendorNetPoisha: number;
  /** Platform: commission + small-fee remainder, plus the residual tax share. */
  readonly platformNetPoisha: number;
  readonly smallOrderRiderSharePoisha: number;
  readonly smallOrderVendorSharePoisha: number;
}

/** Sum of `qty × unitPrice` over every line, in poisha. */
export function subtotalOf(lines: readonly OrderLineInput[]): number {
  if (lines.length === 0) {
    throw new MoneyError('an order must have at least one line');
  }
  let subtotal = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.qty) || line.qty < 1) {
      throw new MoneyError(`invalid quantity: ${line.qty}`);
    }
    assertPoisha(line.unitPricePoisha, 'unitPricePoisha');
    subtotal += line.qty * line.unitPricePoisha;
  }
  return assertPoisha(subtotal, 'subtotalPoisha');
}

/**
 * Every taka on a delivered order, allocated once.
 *
 * Commission, tax and the rider bonus are computed on the *discounted* subtotal:
 * a vendor who funds a 25% flash deal does not pay commission on money the
 * customer never paid. Commission and tax round half-up; the rider bonus is
 * carved out of the tax, so `tax − riderBonus` (the platform's residual share)
 * is never negative for any subtotal, because 3% < 5%.
 */
export function computeOrderEconomics(input: OrderEconomicsInput): OrderEconomics {
  const rawSubtotal = subtotalOf(input.lines);
  const discount = input.discountPoisha ?? 0;
  assertPoisha(discount, 'discountPoisha');
  if (discount > rawSubtotal) {
    throw new MoneyError('discount cannot exceed the subtotal');
  }
  const subtotal = rawSubtotal - discount;
  assertPoisha(input.deliveryFeePoisha, 'deliveryFeePoisha');

  const fee = smallOrderFeePoisha(subtotal);
  const commission = roundPoisha(subtotal * COMMISSION_RATE);
  const tax = roundPoisha(subtotal * TAX_RATE);
  const riderBonus = roundPoisha(subtotal * RIDER_BONUS_RATE);

  if (riderBonus > tax) {
    // Impossible while RIDER_BONUS_RATE < TAX_RATE, but a future rate change
    // must fail loudly here rather than quietly pay a rider from thin air.
    throw new MoneyError(
      `rider bonus ${riderBonus} exceeds the tax it is funded from ${tax}`,
    );
  }

  const riderShare = fee === 0 ? 0 : SMALL_ORDER_RIDER_SHARE_POISHA;
  const vendorShare = fee === 0 ? 0 : SMALL_ORDER_VENDOR_SHARE_POISHA;

  const total = subtotal + fee + input.deliveryFeePoisha;
  const vendorNet = subtotal - commission - tax + vendorShare;
  // The platform keeps its share of the tax (tax − bonus) plus the small-order
  // fee remainder plus the commission. Delivery goes to the rider, so it is not
  // part of this figure.
  const platformNet = commission + (fee - riderShare - vendorShare) + (tax - riderBonus);

  return {
    subtotalPoisha: subtotal,
    discountPoisha: discount,
    smallOrderFeePoisha: fee,
    deliveryFeePoisha: input.deliveryFeePoisha,
    totalPoisha: total,
    commissionPoisha: commission,
    taxPoisha: tax,
    riderBonusPoisha: riderBonus,
    vendorNetPoisha: vendorNet,
    platformNetPoisha: platformNet,
    smallOrderRiderSharePoisha: riderShare,
    smallOrderVendorSharePoisha: vendorShare,
  };
}

/**
 * Allocation identity: every poisha of the customer's total lands somewhere.
 *
 *   total = vendorNet + platformNet + riderShare + taxResidualPaidToPlatform
 *           + riderBonus + delivery
 *
 * Rather than restate the formula, this returns the signed difference; the test
 * suite asserts it is zero and CI fails if a future change breaks the books.
 */
export function allocationResidual(economics: OrderEconomics): number {
  const accounted =
    economics.vendorNetPoisha +
    economics.platformNetPoisha +
    economics.smallOrderRiderSharePoisha +
    economics.riderBonusPoisha +
    economics.deliveryFeePoisha;
  return economics.totalPoisha - accounted;
}
