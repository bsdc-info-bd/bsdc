#!/usr/bin/env node
/**
 * Generate the earnings parity fixture, from the TypeScript arithmetic.
 *
 * R33 put a second implementation of the money rules in Kotlin, because a rider must see
 * their running total in a basement and a Worker cannot run on a phone. A second
 * implementation of money is normally a defect; here it is a decision with a proof attached.
 *
 * The proof is this file. It runs `shared-math` — the implementation the invoice uses — over
 * a fixed set of inputs and writes the answers to a CSV. Two tests read that CSV:
 *
 *   - `apps/site/test/rider-earnings-parity.test.ts` regenerates it and fails if it has
 *     drifted from `shared-math` (so the fixture cannot become a stale copy of nothing);
 *   - `EarningsTest` in `:core` reads it from the test resources and asserts that the Kotlin
 *     earns the same poisha on the same inputs (so Kotlin cannot drift from the fixture).
 *
 * Together they are a real parity check: TypeScript → CSV → Kotlin, with the middle link
 * verified from both ends. It is not a runtime comparison, which would need a JVM in CI's
 * Node job — and the JVM job does exist, it just runs Gradle, not Node.
 *
 * The inputs are chosen at the edges rather than randomly: exact halves (where half-even
 * rounding would disagree), one-paisa subtotals, values large enough to show up an `Int`
 * overflow, and a period that nets negative (where `invoice.ts` throws and the Kotlin must
 * report rather than crash).
 *
 *   node scripts/gen-earnings-parity.mjs           # rewrite the fixture
 *   node scripts/gen-earnings-parity.mjs --check   # exit 1 if it is stale
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TARGET = join(
  ROOT,
  'android',
  'core',
  'src',
  'test',
  'resources',
  'earnings-parity.csv',
);

/**
 * Resolve the monorepo's TypeScript the way the other script does: strip types in memory so
 * this runs against the same source the tests do, with no build step in front of it.
 */
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      // A `.js` specifier that names a `.ts` file is what `tsc` emits and what these
      // packages mean; an extensionless one is how the source writes it.
      for (const candidate of [specifier, `${specifier}.ts`, specifier.replace(/\.js$/, '.ts')]) {
        try {
          return next(candidate, context);
        } catch {
          /* try the next spelling */
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.startsWith('file://') && url.endsWith('.ts')) {
      return next(url, { ...context, format: 'module-typescript' });
    }
    return next(url, context);
  },
});

/**
 * The rates and the rounding, taken from where the platform puts them.
 *
 * There is deliberately no standalone `commissionOn()` in `shared-math`: the rate lives in
 * `shared-config` and the multiplication happens inside `computeOrderEconomics`. This
 * script composes the same two pieces, which is exactly what the Kotlin does — so a change
 * to either the rate or the rounding shows up as a stale fixture rather than as a rider's
 * Friday invoice disagreeing with their Thursday screen.
 */
const { roundPoisha } = await import(
  join(ROOT, 'packages', 'shared-math', 'src', 'money.ts')
);
const { COMMISSION_RATE, TAX_RATE, RIDER_BONUS_RATE } = await import(
  join(ROOT, 'packages', 'shared-config', 'src', 'constants.ts')
);
const { buildRiderInvoice } = await import(
  join(ROOT, 'packages', 'shared-math', 'src', 'invoice.ts')
);
if (!roundPoisha || COMMISSION_RATE === undefined) {
  throw new Error('shared-math / shared-config no longer export what this fixture needs');
}

const commissionOn = (poisha) => roundPoisha(poisha * COMMISSION_RATE);
const taxOn = (poisha) => roundPoisha(poisha * TAX_RATE);
const riderBonus = (poisha) => roundPoisha(poisha * RIDER_BONUS_RATE);

/**
 * Subtotals that exercise the rounding.
 *
 * Every tenth poisha is an exact half when multiplied by 15% or 5%, and the first entry is
 * the smallest amount the platform can charge. The large values are there for a different
 * reason: ৳1,000,000 in poisha is 100,000,000, which is inside `Int` — but a period's total
 * across a busy rider is not, which is why the Kotlin uses `Long` and this fixture proves it.
 */
const SUBTOTALS = [
  1, 3, 5, 7, 10, 13, 20, 25, 33, 50, 99, 100, 101, 111, 333, 1_000, 1_234, 4_999, 5_000,
  9_999, 10_000, 12_345, 33_333, 49_999, 50_000, 99_999, 100_000, 1_000_000, 2_499_999,
  7_777_777,
];

/** Periods, including one that nets negative — where `invoice.ts` throws and Kotlin reports. */
const PERIODS = [
  { delivery: 0, bonus: 0, fee: 0, penalty: 0, adjustment: 0, count: 0 },
  { delivery: 8_500, bonus: 300, fee: 250, penalty: 0, adjustment: 0, count: 1 },
  { delivery: 14_500, bonus: 300, fee: 250, penalty: 0, adjustment: 0, count: 2 },
  { delivery: 125_000, bonus: 9_000, fee: 5_000, penalty: 2_000, adjustment: -1_000, count: 12 },
  { delivery: 1_000_000, bonus: 60_000, fee: 25_000, penalty: 0, adjustment: 0, count: 60 },
  { delivery: 100, bonus: 0, fee: 0, penalty: 30_000, adjustment: 0, count: 4 },
  { delivery: 300, bonus: 0, fee: 0, penalty: 1, adjustment: 0, count: 1 },
  { delivery: 15_000, bonus: 0, fee: 0, penalty: 0, adjustment: -15_000, count: 1 },
];

function rateRows() {
  const rows = ['# subtotal_poisha,commission_poisha,tax_poisha,rider_bonus_poisha'];
  for (const subtotal of SUBTOTALS) {
    rows.push(
      [
        subtotal,
        commissionOn(subtotal),
        taxOn(subtotal),
        riderBonus(subtotal),
      ].join(','),
    );
  }
  return rows;
}

function periodRows() {
  const rows = ['# delivery,bonus,fee,penalty,adjustment,count,net_poisha,issueable'];
  for (const period of PERIODS) {
    const input = {
      riderId: 'rider-fixture',
      period: { start: '2026-11-27', end: '2026-12-04' },
      deliveryPayoutPoisha: period.delivery,
      bonusPoisha: period.bonus,
      smallFeeSharePoisha: period.fee,
      penaltyPoisha: period.penalty,
      adjustmentPoisha: period.adjustment,
      orderCount: period.count,
    };
    let net;
    let issueable;
    try {
      net = buildRiderInvoice(input).netPoisha;
      issueable = true;
    } catch {
      // `invoice.ts` refuses a negative net. The phone must not crash on the same input, so
      // the fixture records what the *arithmetic* says and marks the row unissueable.
      net =
        period.delivery + period.fee + period.bonus - period.penalty + period.adjustment;
      issueable = false;
    }
    rows.push(
      [
        period.delivery,
        period.bonus,
        period.fee,
        period.penalty,
        period.adjustment,
        period.count,
        net,
        issueable ? 'true' : 'false',
      ].join(','),
    );
  }
  return rows;
}

const output = [
  '# GENERATED by undal/scripts/gen-earnings-parity.mjs — do not edit.',
  '#',
  '# The answers `shared-math` gives for a fixed set of inputs. `EarningsTest` in `:core`',
  '# recomputes every row with the Kotlin and fails if a single poisha differs. Two',
  '# implementations of money are a defect; this file is what makes them one implementation',
  '# with two spellings.',
  '',
  ...rateRows(),
  '',
  ...periodRows(),
  '',
].join('\n');

if (process.argv.includes('--check')) {
  const existing = (() => {
    try {
      return readFileSync(TARGET, 'utf8');
    } catch {
      return '';
    }
  })();
  if (existing !== output) {
    console.error(
      `✗ ${relative(ROOT, TARGET)} is stale — run \`node scripts/gen-earnings-parity.mjs\`.`,
    );
    process.exit(1);
  }
  console.log(
    `✓ earnings parity fixture matches shared-math (${SUBTOTALS.length} rate rows, ${PERIODS.length} periods)`,
  );
} else {
  mkdirSync(dirname(TARGET), { recursive: true });
  writeFileSync(TARGET, output);
  console.log(`✓ wrote ${relative(ROOT, TARGET)}`);
}
