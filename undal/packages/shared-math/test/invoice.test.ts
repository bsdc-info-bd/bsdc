import { describe, expect, it } from 'vitest';
import {
  addDays,
  buildRiderInvoice,
  buildVendorInvoice,
  invoiceDueOn,
  invoicePeriodFor,
  riderInvoiceResidual,
  vendorInvoiceResidual,
} from '../src/invoice.js';

describe('rider Friday invoice', () => {
  const invoice = buildRiderInvoice({
    riderId: 'rider-1',
    period: { start: '2026-11-28', end: '2026-12-03' },
    deliveryPayoutPoisha: 540000, // 5400 BDT across the week
    bonusPoisha: 27000, // 270 BDT of 3% bonuses
    smallFeeSharePoisha: 12500, // 125 BDT of 5 BDT shares
    penaltyPoisha: 5000, // 50 BDT
    adjustmentPoisha: 0,
    orderCount: 62,
  });

  it('adds orders + bonuses + fee share and subtracts penalties', () => {
    expect(invoice.grossPoisha).toBe(540000 + 12500);
    expect(invoice.netPoisha).toBe(540000 + 12500 + 27000 - 5000);
    expect(invoice.orderCount).toBe(62);
  });

  it('reconciles to the poisha', () => {
    expect(riderInvoiceResidual(invoice)).toBe(0);
  });

  it('refuses an invoice that would make the rider owe money', () => {
    expect(() =>
      buildRiderInvoice({
        riderId: 'rider-1',
        period: { start: '2026-11-28', end: '2026-12-03' },
        deliveryPayoutPoisha: 1000,
        bonusPoisha: 0,
        smallFeeSharePoisha: 0,
        penaltyPoisha: 5000,
        adjustmentPoisha: 0,
        orderCount: 1,
      }),
    ).toThrow(/negative/);
  });

  it('accepts a negative adjustment (a refund clawed back) when it still balances', () => {
    const adjusted = buildRiderInvoice({
      riderId: 'rider-2',
      period: { start: '2026-11-28', end: '2026-12-03' },
      deliveryPayoutPoisha: 100000,
      bonusPoisha: 0,
      smallFeeSharePoisha: 0,
      penaltyPoisha: 0,
      adjustmentPoisha: -2500,
      orderCount: 10,
    });
    expect(adjusted.netPoisha).toBe(97500);
    expect(riderInvoiceResidual(adjusted)).toBe(0);
  });
});

describe('vendor Saturday invoice', () => {
  // 100 000 BDT of delivered orders at 15% commission, 5% tax, one 25% flash
  // deal on a 10 000 BDT basket, and 40 qualifying small orders.
  const invoice = buildVendorInvoice({
    storeId: 'store-1',
    period: { start: '2026-11-29', end: '2026-12-04' },
    grossSubtotalPoisha: 10_000_000,
    commissionPoisha: 1_500_000,
    taxPoisha: 500_000,
    discountPoisha: 250_000,
    smallFeeSharePoisha: 20_000,
    adjustmentsPoisha: 0,
    orderCount: 340,
  });

  it('subtracts commission, tax and discounts and adds the fee share', () => {
    expect(invoice.netPoisha).toBe(10_000_000 - 1_500_000 - 500_000 - 250_000 + 20_000);
    expect(invoice.netPoisha).toBe(7_770_000); // 77 700 BDT
  });

  it('reconciles to the poisha', () => {
    expect(vendorInvoiceResidual(invoice)).toBe(0);
  });

  it('refuses a discount larger than the week it is deducted from', () => {
    expect(() =>
      buildVendorInvoice({
        storeId: 'store-2',
        period: { start: '2026-11-29', end: '2026-12-04' },
        grossSubtotalPoisha: 1000,
        commissionPoisha: 150,
        taxPoisha: 50,
        discountPoisha: 2000,
        smallFeeSharePoisha: 0,
        adjustmentsPoisha: 0,
        orderCount: 1,
      }),
    ).toThrow(/discounts cannot exceed/);
  });

  it('never charges a listing fee — a zero-order week nets zero, not a bill', () => {
    const quiet = buildVendorInvoice({
      storeId: 'store-3',
      period: { start: '2026-11-29', end: '2026-12-04' },
      grossSubtotalPoisha: 0,
      commissionPoisha: 0,
      taxPoisha: 0,
      discountPoisha: 0,
      smallFeeSharePoisha: 0,
      adjustmentsPoisha: 0,
      orderCount: 0,
    });
    expect(quiet.netPoisha).toBe(0);
  });
});

describe('schedule', () => {
  it('issues rider invoices on Friday and vendor invoices on Saturday', () => {
    expect(invoiceDueOn(5)).toBe('rider_friday');
    expect(invoiceDueOn(6)).toBe('vendor_saturday');
    for (const day of [0, 1, 2, 3, 4]) expect(invoiceDueOn(day)).toBeNull();
  });

  it('rejects an impossible day of week', () => {
    expect(() => invoiceDueOn(7)).toThrow();
    expect(() => invoiceDueOn(-1)).toThrow();
  });

  it('covers the seven days before the issue date', () => {
    // A Friday 2026-12-04 invoice covers the seven days before it:
    // Friday 2026-11-27 .. Thursday 2026-12-03.
    expect(invoicePeriodFor('2026-12-04')).toEqual({
      start: '2026-11-27',
      end: '2026-12-03',
    });
  });

  it('crosses month and year boundaries correctly', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(invoicePeriodFor('2027-01-01')).toEqual({ start: '2026-12-25', end: '2026-12-31' });
  });

  it('rejects a malformed date', () => {
    expect(() => invoicePeriodFor('04-12-2026')).toThrow();
    expect(() => addDays('2026-13-01', 1)).toThrow();
  });
});
