import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  bdtToPoisha,
  formatPoisha,
  roundPoisha,
  smallOrderFeePoisha,
} from '../src/money.js';

describe('roundPoisha', () => {
  it('rounds half away from zero, including debits', () => {
    // Math.round(-0.5) is -0 in JS, which would turn a 0.5 poisha debit into a
    // 0 poisha debit and make the ledger untraceable.
    expect(roundPoisha(0.5)).toBe(1);
    expect(roundPoisha(-0.5)).toBe(-1);
    expect(roundPoisha(2.4)).toBe(2);
    expect(roundPoisha(-2.4)).toBe(-2);
    expect(roundPoisha(2.5)).toBe(3);
  });

  it('refuses non-finite input instead of silently producing NaN money', () => {
    expect(() => roundPoisha(Number.NaN)).toThrow(MoneyError);
    expect(() => roundPoisha(Number.POSITIVE_INFINITY)).toThrow(MoneyError);
  });
});

describe('bdtToPoisha', () => {
  it('converts a BDT price to integer poisha', () => {
    expect(bdtToPoisha(12.34)).toBe(1234);
    expect(bdtToPoisha(0)).toBe(0);
    expect(bdtToPoisha(19.99)).toBe(1999);
  });

  it('rejects negative and non-finite amounts', () => {
    expect(() => bdtToPoisha(-1)).toThrow(MoneyError);
    expect(() => bdtToPoisha(Number.NaN)).toThrow(MoneyError);
  });
});

describe('formatPoisha', () => {
  it('shows decimals only when poisha exist', () => {
    expect(formatPoisha(10821)).toBe('৳108.21');
    expect(formatPoisha(10500)).toBe('৳105');
    expect(formatPoisha(0)).toBe('৳0');
  });

  it('groups thousands and uses a true minus for negatives', () => {
    expect(formatPoisha(123456789)).toBe('৳1,234,567.89');
    expect(formatPoisha(-3750)).toBe('\u2212৳37.50');
  });
});

describe('small order fee', () => {
  it('applies only above 100 BDT, never at exactly 100', () => {
    expect(smallOrderFeePoisha(9999)).toBe(0);
    expect(smallOrderFeePoisha(10000)).toBe(0);
    expect(smallOrderFeePoisha(10001)).toBe(2500);
    expect(smallOrderFeePoisha(25000)).toBe(2500);
  });
});
