/**
 * The customer's wallet, checked from both ends at once — R49.
 *
 * Two things about money on a phone can be wrong in a way no test on either side alone will catch:
 *
 *  1. **The kinds of credit.** `packages/shared-math/src/customer.ts` declares
 *     `CreditEntry['kind']` as five names, and the phone's `CreditKind` enum carries a wire name
 *     for each. A sixth kind added on the server decodes on the phone as `Unknown`, and a row of
 *     money with no explanation is the support ticket the wallet exists to prevent. Neither side
 *     can see the other: `shared-math` has no idea what an Android enum holds, and the Kotlin
 *     compiler has never heard of TypeScript.
 *  2. **The field names on the wire.** The wallet arrives as
 *     `{ balancePoisha, grantedPoisha, spentPoisha, byKind, entries }` and a reorder as
 *     `{ added, skipped: [{ name, reason }] }`. A `@SerialName` that does not match the server's
 *     key does not fail — `kotlinx.serialization` falls back to the default, so the balance reads
 *     `৳0` and the skipped list reads empty, on a screen that compiled, passed every unit test and
 *     looks fine. That is the most expensive class of bug this platform has, and it is only
 *     visible by comparing the two files.
 *
 * So this file reads the Kotlin and runs the TypeScript over it: the fixture's entries and the
 * totals it declares are parsed *out of* `MoneyFixtures.kt`, `summariseWallet` is run over them,
 * and the two must agree to the poisha. The same is done for `creditAllowance` and for the four
 * cases `MoneyPresenterTest` asserts, so the checkout toggle and the server cannot drift.
 *
 * This is the shape `android-capacity-parity.test.ts` and `run-sheet-parity.test.ts` already use.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { creditAllowance, summariseWallet } from '@undal/shared-math';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const MATH = read('packages/shared-math/src/customer.ts');
const KOTLIN_API = read('android/app/src/customer/kotlin/bd/info/undal/app/customer/data/MoneyApi.kt');
const KOTLIN_FIXTURE = read(
  'android/app/src/testCustomer/kotlin/bd/info/undal/app/customer/money/MoneyFixtures.kt',
);
const KOTLIN_PRESENTER = read(
  'android/app/src/customer/kotlin/bd/info/undal/app/customer/money/MoneyViewModel.kt',
);
const SERVICE = read('workers/core/src/services/customer.ts');

/**
 * The five kinds `CreditEntry['kind']` admits, read out of the union rather than restated.
 *
 * Scoped to the `CreditEntry` interface because `customer.ts` declares a second `readonly kind:`
 * (`'store' | 'item'`, for a voucher's target) and a file-wide regex would read that one instead.
 */
function tsKinds(): string[] {
  const entry = /export interface CreditEntry \{([\s\S]*?)\n\}/.exec(MATH);
  expect(entry, "shared-math no longer declares a CreditEntry interface").not.toBeNull();
  const match = /readonly kind: ([^;]+);/.exec(entry?.[1] ?? '');
  expect(match, "shared-math's CreditEntry no longer declares a kind union").not.toBeNull();
  return [...(match?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map((each) => each[1] ?? '');
}

/** The wire names the phone's `CreditKind` enum carries, in declaration order. */
function kotlinKinds(): string[] {
  const block = /enum class CreditKind[\s\S]*?\n    ;/.exec(KOTLIN_API);
  expect(block, 'the phone no longer has a CreditKind enum').not.toBeNull();
  const found = [...(block?.[0] ?? '').matchAll(/^\s{4}\w+\(\s*\n\s+"([^"]*)",/gm)].map(
    (each) => each[1] ?? '',
  );
  // `Unknown` carries an empty wire name on purpose so it can never shadow a real kind, and it is
  // not one of the five the server's ledger writes.
  return found.filter((each) => each.length > 0);
}

/** Every `@SerialName` on one Kotlin data class, in declaration order. */
function serialNames(source: string, className: string): string[] {
  const block = new RegExp(`data class ${className}\\(([\\s\\S]*?)\\n\\)`).exec(source);
  expect(block, `the phone no longer has a ${className}`).not.toBeNull();
  return [...(block?.[1] ?? '').matchAll(/@SerialName\("([^"]+)"\)/g)].map((each) => each[1] ?? '');
}

/** `internal const val WALLET_REFERRAL_POISHA = 10_000L` → `{ WALLET_REFERRAL_POISHA: 10000 }`. */
function kotlinConstants(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const match of KOTLIN_FIXTURE.matchAll(/internal const val (\w+) = (-?[\d_]+)L/g)) {
    found[match[1] ?? ''] = Number((match[2] ?? '0').replace(/_/g, ''));
  }
  return found;
}

/** One poisha figure that may be a literal or a reference to a constant in the same file. */
function resolvePoisha(raw: string, constants: Record<string, number>): number {
  const literal = raw.replace(/_/g, '').replace(/L$/, '');
  if (/^-?\d+$/.test(literal)) return Number(literal);
  const value = constants[raw];
  expect(value, `the fixture's ${raw} is not a constant in the same file`).toBeDefined();
  return value ?? Number.NaN;
}

/**
 * The wallet fixture's entries, read out of the Kotlin.
 *
 * Parsed rather than retyped here: a second copy of the fixture is a second thing to drift, and the
 * whole point is that the *phone's* numbers are the ones being checked.
 */
function kotlinEntries(): Array<{ kind: string; amountPoisha: number }> {
  const constants = kotlinConstants();
  const block = /internal fun walletEntries\(\)[\s\S]*?\n\)/.exec(KOTLIN_FIXTURE);
  expect(block, 'the fixture no longer builds walletEntries()').not.toBeNull();
  const found = [
    ...(block?.[0] ?? '').matchAll(
      /kind = "([a-z]+)",\s*\n\s*amountPoisha = ([\w-]+),/g,
    ),
  ].map((each) => ({
    kind: each[1] ?? '',
    amountPoisha: resolvePoisha(each[2] ?? '0', constants),
  }));
  return found;
}

/** The totals the fixture declares, read out of the Kotlin constants. */
function kotlinTotals(): { granted: number; spent: number; balance: number } {
  const constants = kotlinConstants();
  return {
    granted: constants['WALLET_GRANTED_POISHA'] ?? Number.NaN,
    spent: constants['WALLET_SPENT_POISHA'] ?? Number.NaN,
    balance: constants['WALLET_BALANCE_POISHA'] ?? Number.NaN,
  };
}

describe('the kinds of credit are one list, written twice', () => {
  it('finds kinds on both sides, so an empty scan cannot pass', () => {
    expect(tsKinds().length).toBeGreaterThanOrEqual(5);
    expect(kotlinKinds().length).toBeGreaterThanOrEqual(5);
  });

  it('agrees on the five kinds, by name', () => {
    expect(kotlinKinds().sort()).toEqual(tsKinds().sort());
    expect(tsKinds()).toEqual(['referral', 'goodwill', 'refund', 'promo', 'spend']);
  });

  it('gives every kind a label and a sentence on the phone, so no row is unexplained', () => {
    const block = /enum class CreditKind[\s\S]*?\n    ;/.exec(KOTLIN_API)?.[0] ?? '';
    // Each entry carries four strings: wire, label, labelBn, sentence. A kind with a blank
    // sentence would render as a number with nothing beside it.
    for (const entry of block.matchAll(/^\s{4}(\w+)\(\s*\n\s+"([^"]*)",\s*\n\s+"([^"]+)",\s*\n\s+"([^"]+)",\s*\n\s+"([^"]+)",/gm)) {
      expect(entry[3], `${entry[1]} needs an English label`).toBeTruthy();
      expect(entry[4], `${entry[1]} needs a Bangla label`).toBeTruthy();
      expect(entry[5], `${entry[1]} needs the sentence that explains it`).toBeTruthy();
    }
  });

  it('keeps Unknown off the wire, so it can never shadow a real kind', () => {
    const unknown = /Unknown\(\s*\n\s+"([^"]*)",/.exec(KOTLIN_API);
    expect(unknown, 'the phone no longer has an Unknown credit kind').not.toBeNull();
    expect(unknown?.[1], 'Unknown must carry an empty wire name').toBe('');
  });
});

describe('the wallet the phone shows is the wallet shared-math computes', () => {
  it('finds entries and totals in the fixture, so an empty scan cannot pass', () => {
    expect(kotlinEntries().length).toBeGreaterThanOrEqual(4);
    expect(Number.isFinite(kotlinTotals().balance)).toBe(true);
  });

  it('totals the fixture exactly, to the poisha', () => {
    const summary = summariseWallet(kotlinEntries());
    const declared = kotlinTotals();

    expect(summary.grantedPoisha, 'what the fixture says was granted').toBe(declared.granted);
    expect(summary.spentPoisha, 'what the fixture says was spent').toBe(declared.spent);
    expect(summary.balancePoisha, 'what the fixture says is left').toBe(declared.balance);
  });

  it('counts a spend as spending and a grant as granting, by sign alone', () => {
    const summary = summariseWallet(kotlinEntries());
    const entries = kotlinEntries();

    // ৳170 granted across three kinds, ৳60 spent in one — and the balance is the difference,
    // which is the only reason a wallet can be trusted to show one number.
    expect(summary.grantedPoisha).toBe(17_000);
    expect(summary.spentPoisha).toBe(6_000);
    expect(summary.balancePoisha).toBe(summary.grantedPoisha - summary.spentPoisha);
    expect(entries.filter((each) => each.amountPoisha < 0)).toHaveLength(1);
  });

  it('groups by kind the way the phone groups by kind', () => {
    const summary = summariseWallet(kotlinEntries());

    expect(summary.byKind).toEqual({
      referral: 10_000,
      goodwill: 5_000,
      promo: 2_000,
      spend: -6_000,
    });
    // The phone reads `byKind` off the wire and adds labels; it must never re-total, or the
    // breakdown and the balance could disagree on the same screen.
    expect(KOTLIN_PRESENTER).toContain('wallet.byKind.entries');
  });
});

describe('how much credit an order may use is one rule', () => {
  it('caps at the order total, which is what the phone asserts', () => {
    expect(creditAllowance(6_000, 9_000)).toBe(6_000);
    expect(creditAllowance(10_000, 9_000)).toBe(9_000);
    expect(creditAllowance(9_000, 9_000)).toBe(9_000);
  });

  it('spends nothing when there is no order or no credit', () => {
    expect(creditAllowance(6_000, 0)).toBe(0);
    expect(creditAllowance(0, 9_000)).toBe(0);
    expect(creditAllowance(-1, 9_000)).toBe(0);
  });

  it('is written the same way on the phone: the smaller of the two, and zero below either', () => {
    const body = /fun allowance\([\s\S]*?\n    \}/.exec(KOTLIN_PRESENTER);
    expect(body, 'the phone no longer has MoneyPresenter.allowance').not.toBeNull();
    expect(body?.[0]).toContain('if (orderTotalPoisha <= 0 || balancePoisha <= 0) return 0');
    expect(body?.[0]).toContain('minOf(orderTotalPoisha, balancePoisha)');
  });
});

describe('the field names on the wire are the names the phone decodes', () => {
  it('reads the wallet under the keys the service returns', () => {
    // `{ ...summariseWallet(entries), entries }` spreads WalletSummary, so the wallet's keys are
    // the summary's four plus `entries`.
    expect(serialNames(KOTLIN_API, 'WalletDto')).toEqual([
      'balancePoisha',
      'grantedPoisha',
      'spentPoisha',
      'byKind',
      'entries',
    ]);
    expect(SERVICE).toContain('return { ...summariseWallet(entries), entries };');
  });

  it('reads each entry under the keys the service builds', () => {
    expect(serialNames(KOTLIN_API, 'WalletEntryDto')).toEqual([
      'kind',
      'amountPoisha',
      'memo',
      'at',
    ]);
    expect(SERVICE).toContain('kind: row.kind as CreditEntry[\'kind\'],');
    expect(SERVICE).toContain('amountPoisha: num(row.amount_poisha),');
    expect(SERVICE).toContain('memo: row.memo,');
    expect(SERVICE).toContain('at: row.created_at,');
  });

  it('reads a reorder under the keys the service returns', () => {
    expect(serialNames(KOTLIN_API, 'ReorderDto')).toEqual(['added', 'skipped']);
    expect(serialNames(KOTLIN_API, 'SkippedLineDto')).toEqual(['name', 'reason']);
    expect(SERVICE).toContain('return { added: num(result?.added), skipped: result?.skipped ?? [] };');
  });

  it('calls the two routes the core Worker registers, with the /v1 prefix the phone adds', () => {
    const core = read('workers/core/src/index.ts');
    expect(core).toContain(".get('/me/wallet', shopper.wallet)");
    expect(core).toContain(".post('/orders/:id/reorder', shopper.reorder)");
    // The phone's `/v1` prefix is stripped by `http.ts` before the router sees it; both sides are
    // right and neither may be "fixed" (see `14-handover.md`).
    expect(KOTLIN_API).toContain('core.get("/v1/me/wallet")');
    expect(KOTLIN_API).toContain('core.postEmpty("/v1/orders/$orderId/reorder")');
  });
});
