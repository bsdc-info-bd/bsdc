/**
 * Money in poisha. Integers only, always.
 *
 * 1 BDT = 100 poisha. Every amount that can reach a customer, a vendor, a rider
 * or an invoice is an integer number of poisha in this system. Floats appear
 * only for rates and distances, and every conversion to money goes through the
 * single rounding function below, so two components can never disagree by a
 * taka because one rounded half-up and the other truncated.
 */

/** Thrown when a caller hands us something that is not a usable amount. */
export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/*
 * The rates themselves live in `@undal/shared-config`, which is the single
 * source every Worker, app and test reads. They are re-exported here so the
 * maths modules can be imported on their own, but they are *not* redeclared:
 * a second definition is how a screen ends up showing 14% while the ledger
 * charges 15%. `shared-config/test/config.test.ts` fails the build on any
 * duplicate declaration anywhere in the workspace.
 */
export {
  BICYCLE_RATE_POISHA_PER_KM,
  COMMISSION_RATE,
  MOTORBIKE_RATE_POISHA_PER_KM,
  RAIN_PREMIUM_RATE,
  RIDER_BONUS_RATE,
  SMALL_ORDER_FEE_POISHA,
  SMALL_ORDER_RIDER_SHARE_POISHA,
  SMALL_ORDER_THRESHOLD_POISHA,
  SMALL_ORDER_VENDOR_SHARE_POISHA,
  STORM_PREMIUM_RATE,
  TAX_RATE,
  TRAFFIC_BLOCK_MINUTES,
  TRAFFIC_PER_BLOCK_POISHA,
} from '@undal/shared-config';

/**
 * Re-exported for callers that only want the maths package. The values are the
 * ones above; importing them keeps a single definition in the workspace.
 */
import {
  SMALL_ORDER_FEE_POISHA as FEE,
  SMALL_ORDER_THRESHOLD_POISHA as THRESHOLD,
} from '@undal/shared-config';

/**
 * Round to the nearest poisha, half away from zero.
 *
 * `Math.round` rounds -0.5 towards +Infinity, which silently turns a 0.5 poisha
 * debit into a 0 poisha debit. Debits (commission, tax, payout) are negative in
 * the ledger, so the sign has to be handled explicitly rather than inherited
 * from the platform's default.
 */
export function roundPoisha(value: number): number {
  if (!Number.isFinite(value)) {
    throw new MoneyError(`cannot round a non-finite amount: ${value}`);
  }
  const sign = value < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(value));
}

/** Assert that an amount is a non-negative integer number of poisha. */
export function assertPoisha(amount: number, label = 'amount'): number {
  if (!Number.isInteger(amount)) {
    throw new MoneyError(`${label} must be an integer number of poisha, got ${amount}`);
  }
  if (amount < 0) {
    throw new MoneyError(`${label} must not be negative, got ${amount}`);
  }
  return amount;
}

/** BDT (float, e.g. from a price sheet) to poisha. */
export function bdtToPoisha(bdt: number): number {
  if (!Number.isFinite(bdt) || bdt < 0) {
    throw new MoneyError(`invalid BDT amount: ${bdt}`);
  }
  return roundPoisha(bdt * 100);
}

/** Poisha to BDT, for display only. Never feed the result back into a sum. */
export function poishaToBdt(poisha: number): number {
  return assertPoisha(poisha) / 100;
}

/**
 * Format for display: `৳108.21` when there are poisha, `৳105` when there are
 * not. Tabular numerals are a CSS concern; this only produces the string.
 */
export function formatPoisha(poisha: number): string {
  const safe = Number.isInteger(poisha) ? poisha : roundPoisha(poisha);
  const sign = safe < 0 ? '\u2212' : ''; // true minus, not a hyphen
  const abs = Math.abs(safe);
  const bdt = Math.floor(abs / 100);
  const frac = abs % 100;
  const grouped = String(bdt).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === 0 ? `${sign}৳${grouped}` : `${sign}৳${grouped}.${String(frac).padStart(2, '0')}`;
}

/** True when the 25 BDT small-order fee applies. Strictly greater than 100 BDT. */
export function smallOrderFeeApplies(subtotalPoisha: number): boolean {
  assertPoisha(subtotalPoisha, 'subtotalPoisha');
  return subtotalPoisha > THRESHOLD;
}

/** The 25 BDT fee, or zero. Never a partial fee. */
export function smallOrderFeePoisha(subtotalPoisha: number): number {
  return smallOrderFeeApplies(subtotalPoisha) ? FEE : 0;
}
