/**
 * The earnings parity fixture, checked from the TypeScript end.
 *
 * R33 put a second implementation of the money rules in Kotlin so a rider can see their
 * running total offline. That is only defensible if the two cannot drift, so the fixture
 * (`android/core/src/test/resources/earnings-parity.csv`) is generated from `shared-math`
 * by `scripts/gen-earnings-parity.mjs`, and this test does two things:
 *
 *   1. **Regenerates it** and fails if the committed file differs — so the fixture is never
 *      a stale copy of a rule that has since changed;
 *   2. **Recomputes every row here**, independently of the generator, so a bug in the
 *      generator cannot make both sides agree on the wrong answer.
 *
 * The Kotlin half lives in `:core`'s `EarningsParityTest`. Neither test knows the other
 * exists; they meet at the CSV.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { roundPoisha } from '../../../packages/shared-math/src/money.js';
import {
  COMMISSION_RATE,
  RIDER_BONUS_RATE,
  TAX_RATE,
} from '../../../packages/shared-config/src/constants.js';

// Both the fixture and its generator live under `undal/`, resolved from this file rather
// than from `process.cwd()` — CI runs this suite with the workspace as the directory.
const UNDAL_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const CSV = join(
  UNDAL_ROOT,
  'android',
  'core',
  'src',
  'test',
  'resources',
  'earnings-parity.csv',
);

function rows(): string[][] {
  return readFileSync(CSV, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => line.split(','));
}

describe('the earnings parity fixture', () => {
  it('is up to date with shared-math', () => {
    // The generator is the definition of the fixture; this is the assertion that no one
    // has edited the CSV by hand to make a Kotlin test pass.
    expect(() => {
      execFileSync('node', [join(UNDAL_ROOT, 'scripts', 'gen-earnings-parity.mjs'), '--check'], {
        stdio: 'pipe',
      });
    }).not.toThrow();
  });

  it('carries the commission, tax and bonus this repository actually charges', () => {
    const rateRows = rows().filter((row) => row.length === 4);
    expect(rateRows.length).toBeGreaterThanOrEqual(20);
    for (const [subtotal, commission, tax, bonus] of rateRows) {
      const poisha = Number(subtotal);
      // Recomputed here, from the rates, rather than read from the generator's output.
      expect(Number(commission)).toBe(roundPoisha(poisha * COMMISSION_RATE));
      expect(Number(tax)).toBe(roundPoisha(poisha * TAX_RATE));
      expect(Number(bonus)).toBe(roundPoisha(poisha * RIDER_BONUS_RATE));
    }
  });

  it('includes the exact halves where a different rounding mode would disagree', () => {
    // 10 poisha at 5% is exactly 0.5. `Math.round` gives 1; a half-even round would give 0.
    // If the fixture ever loses these rows, the parity test stops testing the thing most
    // likely to drift — which is the rounding mode, not the rate.
    const halves = rows()
      .filter((row) => row.length === 4)
      .filter((row) => {
        const poisha = Number(row[0]);
        return (poisha * TAX_RATE) % 1 === 0.5 || (poisha * COMMISSION_RATE) % 1 === 0.5;
      });
    expect(halves.length).toBeGreaterThan(0);
  });

  it('never records a bonus larger than the tax that funds it', () => {
    for (const [subtotal, , tax, bonus] of rows().filter((row) => row.length === 4)) {
      expect(Number(bonus), `subtotal ${subtotal}`).toBeLessThanOrEqual(Number(tax));
    }
  });

  it('records at least one period the invoice refuses, so the phone has a case to render', () => {
    // `buildRiderInvoice` throws on a negative net; the Kotlin reports `isIssueable = false`.
    // A fixture with no such row would leave the phone's refusal path untested end to end.
    const unissueable = rows().filter((row) => row.length === 8 && row[7] === 'false');
    expect(unissueable.length).toBeGreaterThanOrEqual(1);
  });

  it('states that it is generated, in the file itself', () => {
    const head = readFileSync(CSV, 'utf8').split('\n').slice(0, 3).join('\n');
    expect(head).toContain('GENERATED');
    expect(head).toContain('gen-earnings-parity.mjs');
  });
});
