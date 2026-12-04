import { describe, expect, it } from 'vitest';
import { MoneyError } from '../src/money.js';
import { allocationResidual, computeOrderEconomics, subtotalOf } from '../src/order.js';

describe('subtotalOf', () => {
  it('sums qty × unit price in poisha', () => {
    expect(
      subtotalOf([
        { qty: 2, unitPricePoisha: 8500 },
        { qty: 1, unitPricePoisha: 8000 },
      ]),
    ).toBe(25000);
  });

  it('refuses an order with no lines and a bad quantity', () => {
    expect(() => subtotalOf([])).toThrow(MoneyError);
    expect(() => subtotalOf([{ qty: 0, unitPricePoisha: 100 }])).toThrow(MoneyError);
    expect(() => subtotalOf([{ qty: 1.5, unitPricePoisha: 100 }])).toThrow(MoneyError);
  });
});

describe('computeOrderEconomics — worked example C (250 BDT order)', () => {
  // docs/undal/04-ai-math-statemachines.md §7, Example C.
  const economics = computeOrderEconomics({
    lines: [{ qty: 1, unitPricePoisha: 25000 }],
    deliveryFeePoisha: 10821,
  });

  it('matches every figure the blueprint states', () => {
    expect(economics.subtotalPoisha).toBe(25000);
    expect(economics.smallOrderFeePoisha).toBe(2500);
    expect(economics.commissionPoisha).toBe(3750); // 15%
    expect(economics.taxPoisha).toBe(1250); // 5%
    expect(economics.riderBonusPoisha).toBe(750); // 3%, funded from the tax
    expect(economics.vendorNetPoisha).toBe(20500); // 25000 − 3750 − 1250 + 500
    // 3750 commission + (2500 − 500 − 500) fee remainder + (1250 − 750) tax
    // residual. The blueprint's first draft said 5250, which dropped the 5 BDT
    // fee remainder; 5750 is the figure that makes vendor + platform + rider
    // shares add back to the subtotal (20500 + 5750 = 26250 = 25000 + 2500).
    expect(economics.platformNetPoisha).toBe(5750);
  });

  it('charges the customer subtotal + fee + delivery', () => {
    expect(economics.totalPoisha).toBe(25000 + 2500 + 10821);
  });

  it('leaves no poisha unaccounted for', () => {
    // total = vendor + platform + rider small-fee share + bonus + delivery
    expect(allocationResidual(economics)).toBe(0);
  });
});

describe('computeOrderEconomics — the small-order boundary', () => {
  it('adds no fee at exactly 100 BDT and no shares for anybody', () => {
    const economics = computeOrderEconomics({
      lines: [{ qty: 1, unitPricePoisha: 10000 }],
      deliveryFeePoisha: 4000,
    });
    expect(economics.smallOrderFeePoisha).toBe(0);
    expect(economics.smallOrderRiderSharePoisha).toBe(0);
    expect(economics.smallOrderVendorSharePoisha).toBe(0);
    expect(economics.totalPoisha).toBe(14000);
  });

  it('adds the fee one poisha above 100 BDT', () => {
    const economics = computeOrderEconomics({
      lines: [{ qty: 1, unitPricePoisha: 10001 }],
      deliveryFeePoisha: 4000,
    });
    expect(economics.smallOrderFeePoisha).toBe(2500);
    expect(economics.smallOrderRiderSharePoisha).toBe(500);
    expect(economics.smallOrderVendorSharePoisha).toBe(500);
    expect(allocationResidual(economics)).toBe(0);
  });
});

describe('computeOrderEconomics — vendor-funded discount', () => {
  it('charges commission and tax on the discounted subtotal, not the list price', () => {
    const economics = computeOrderEconomics({
      lines: [{ qty: 1, unitPricePoisha: 40000 }],
      deliveryFeePoisha: 5000,
      discountPoisha: 10000, // 25% flash deal funded by the vendor
    });
    expect(economics.subtotalPoisha).toBe(30000);
    expect(economics.commissionPoisha).toBe(4500);
    expect(economics.taxPoisha).toBe(1500);
    expect(economics.riderBonusPoisha).toBe(900);
    // The customer pays the discounted subtotal, never the list price.
    expect(economics.totalPoisha).toBe(30000 + 2500 + 5000);
    expect(allocationResidual(economics)).toBe(0);
  });

  it('refuses a discount larger than the order', () => {
    expect(() =>
      computeOrderEconomics({
        lines: [{ qty: 1, unitPricePoisha: 5000 }],
        deliveryFeePoisha: 0,
        discountPoisha: 5001,
      }),
    ).toThrow(MoneyError);
  });
});

describe('computeOrderEconomics — invariants over a range of baskets', () => {
  it('never pays a rider bonus the tax cannot fund', () => {
    for (let subtotal = 1; subtotal <= 50000; subtotal += 137) {
      const economics = computeOrderEconomics({
        lines: [{ qty: 1, unitPricePoisha: subtotal }],
        deliveryFeePoisha: 0,
      });
      expect(economics.riderBonusPoisha).toBeLessThanOrEqual(economics.taxPoisha);
      expect(allocationResidual(economics)).toBe(0);
    }
  });

  it('never leaves the vendor with a negative net on a normal order', () => {
    for (let subtotal = 100; subtotal <= 200000; subtotal += 997) {
      const economics = computeOrderEconomics({
        lines: [{ qty: 1, unitPricePoisha: subtotal }],
        deliveryFeePoisha: 0,
      });
      // Commission 15% + tax 5% = 20%, so the vendor always keeps ≥ 80%.
      expect(economics.vendorNetPoisha).toBeGreaterThanOrEqual(Math.floor(subtotal * 0.8));
    }
  });
});
