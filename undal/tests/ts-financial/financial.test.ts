import { describe, it, expect } from 'vitest';
import { calculateOrderLedger, formatBdt } from '@undal/shared-math';

describe('Undal Exact Paisa Financial Ledger', () => {
  it('FIN-01: does not apply small-order fee at exact 100.00 BDT (10000 paisa) boundary', () => {
    const res = calculateOrderLedger({
      items: [{ unitPricePaisa: 10000, quantity: 1, isFlashBox: false, vendorDiscountBps: 0 }],
      deliveryFeePaisa: 3000,
      riderBaseFareWithSurgePaisa: 3000,
      riderBundleBonusPaisa: 0
    });
    expect(res.smallOrderFeePaisa).toBe(0);
    expect(res.smallOrderVendorSharePaisa).toBe(0);
    expect(res.smallOrderRiderSharePaisa).toBe(0);
    expect(res.smallOrderPlatformSharePaisa).toBe(0);
    expect(res.customerTotalCodPaisa).toBe(13000);
  });

  it('FIN-02: applies 25.00 BDT small-order fee (+5 vendor, +5 rider, +15 platform) above 100.00 BDT', () => {
    const res = calculateOrderLedger({
      items: [{ unitPricePaisa: 10001, quantity: 1, isFlashBox: false, vendorDiscountBps: 0 }],
      deliveryFeePaisa: 3000,
      riderBaseFareWithSurgePaisa: 3000,
      riderBundleBonusPaisa: 0
    });
    expect(res.smallOrderFeePaisa).toBe(2500);
    expect(res.smallOrderVendorSharePaisa).toBe(500);
    expect(res.smallOrderRiderSharePaisa).toBe(500);
    expect(res.smallOrderPlatformSharePaisa).toBe(1500);
    expect(res.customerTotalCodPaisa).toBe(15501);
  });

  it('FIN-03: computes 15% commission, 5% tax, and 3% rider bonus strictly from vendor tax pool', () => {
    const res = calculateOrderLedger({
      items: [{ unitPricePaisa: 25000, quantity: 2, isFlashBox: false, vendorDiscountBps: 0 }],
      deliveryFeePaisa: 3000,
      riderBaseFareWithSurgePaisa: 3000,
      riderBundleBonusPaisa: 0
    });
    expect(res.itemSubtotalPaisa).toBe(50000);
    expect(res.vendorCommissionPaisa).toBe(7500);
    expect(res.vendorTaxPaisa).toBe(2500);
    expect(res.riderTaxBonusPaisa).toBe(1500);
    expect(res.platformRetainedTaxPaisa).toBe(1000);
    expect(res.customerTotalCodPaisa).toBe(50000 + 3000 + 2500);
    expect(res.vendorNetPayoutPaisa).toBe(50000 - 7500 - 2500 + 500);
    expect(res.riderNetPayoutPaisa).toBe(3000 + 1500 + 500);
  });

  it('FIN-04: applies 25% Flash Box campaign deduction to vendor payout and customer price', () => {
    const res = calculateOrderLedger({
      items: [{ unitPricePaisa: 40000, quantity: 1, isFlashBox: true, vendorDiscountBps: 0 }],
      deliveryFeePaisa: 3000,
      riderBaseFareWithSurgePaisa: 3000,
      riderBundleBonusPaisa: 0
    });
    expect(res.vendorPromoDeductionPaisa).toBe(10000);
    expect(res.customerTotalCodPaisa).toBe(30000 + 3000 + 2500);
    expect(formatBdt(res.customerTotalCodPaisa)).toBe('৳355.00');
  });
});
