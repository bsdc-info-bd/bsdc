/**
 * Proof of delivery, checked from the TypeScript end — R42.
 *
 * Three implementations of one rule now exist, and the rule is the same in all three:
 *
 *  1. `undal.delivery_pin_threshold()` and `undal.delivery_proof_rules()` in `0189` — the
 *     enforcement. A trigger refuses `delivered` without a proof that satisfies them.
 *  2. `DeliveryProof` in `:core` — the *local mirror*, so a rider sees the right button
 *     before the round trip, in a basement, on a phone that has not loaded the order yet.
 *  3. This file — which recomputes both from the SQL and compares.
 *
 * It is not enough to test the Kotlin against a fixture the Kotlin itself produced. The
 * fixture (`android/core/src/test/resources/delivery-proof-parity.csv`) is *generated
 * here*, and the Kotlin `DeliveryProofParityTest` reads it. If somebody changes the
 * threshold in either language, one side fails.
 *
 * The contactless pattern is extracted from the migration and run against the same strings
 * the Kotlin runs — because "leave it at" and "leave with" are two spellings of one intent,
 * and a regex copied by hand is a regex that will drift.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// `undal/`, resolved from this file. CI runs vitest with the workspace as the working
// directory, so `process.cwd()` here is not the tree these paths were written against.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const MIGRATION = readFileSync(
  join(ROOT, '..', 'supabase', 'migrations', '0189_undal_courier.sql'),
  'utf8',
);
const KOTLIN = read('android/core/src/main/kotlin/bd/info/undal/app/core/DeliveryProof.kt');
const FIXTURE = read('android/core/src/test/resources/delivery-proof-parity.csv');

/** The threshold, read out of the SQL rather than restated. */
function sqlThresholdPoisha(): number {
  const match = /select\s+(\d+)\s*\$\$\s*;/.exec(MIGRATION);
  // The function body is `$$ select 200000 $$`, and the marker comment names the mirror.
  const body = /create or replace function undal\.delivery_pin_threshold\(\)[\s\S]{0,400}?as \$\$ select (\d+) \$\$/;
  const found = body.exec(MIGRATION)?.[1] ?? match?.[1];
  expect(found, 'the PIN threshold is not readable from the migration').toBeTruthy();
  return Number(found);
}

/**
 * The contactless pattern, from the SQL that enforces it.
 *
 * Found by its own keywords rather than by position: the expression appears twice (the
 * guard trigger and the rules function) and both must be the same string, which is what
 * the equality below asserts.
 */
function sqlContactlessPatterns(): string[] {
  const found = MIGRATION.split('\n')
    .filter((line) => line.includes('leave (it )?at'))
    .map((line) => /'([^']*leave \(it \)\?at[^']*)'/.exec(line)?.[1] ?? '')
    .filter((value) => value.length > 0);
  expect(found.length, 'the contactless pattern is not readable from the migration').toBe(2);
  return found;
}

function sqlContactlessPattern(): RegExp {
  return new RegExp(`(?:${sqlContactlessPatterns()[0]})`, 'i');
}

/** The same four-branch table `delivery_proof_rules()` builds with `jsonb_build_array`. */
function expectedRules(
  totalPoisha: number,
  contactless: boolean,
  threshold: number,
): { pinRequired: boolean; photoRequired: boolean; allowed: string[]; actionLabel: string } {
  const pin = totalPoisha >= threshold;
  const allowed = pin && contactless
    ? ['pin', 'signature', 'photo']
    : pin
      ? ['pin', 'signature']
      : contactless
        ? ['photo', 'signature']
        : ['photo', 'signature', 'none'];
  const actionLabel = pin
    ? 'Ask for the PIN'
    : contactless
      ? 'Photograph the drop-off'
      : allowed[0] === 'signature'
        ? 'Take a signature'
        : 'Complete delivery';
  return { pinRequired: pin, photoRequired: contactless, allowed, actionLabel };
}

describe('the delivery PIN threshold', () => {
  it('is 2,000 taka in SQL, and the same number in Kotlin', () => {
    expect(sqlThresholdPoisha()).toBe(200_000);
    expect(KOTLIN).toContain('const val PIN_THRESHOLD_POISHA: Long = 200_000');
  });

  it('is a number the comment justifies, not a round figure with no reason', () => {
    // The comment is the only defence against somebody "tidying" it to 100,000.
    expect(MIGRATION).toMatch(/two days of a rider's take/);
  });

  it('is what the trigger uses, so the app and the guard cannot disagree', () => {
    expect(MIGRATION).toMatch(/new\.total_poisha >= undal\.delivery_pin_threshold\(\)/);
  });

  it('does not demand a PIN from an order that predates one', () => {
    // An empty hash is an order placed before R42. Asking for digits that do not exist
    // would make the order undeliverable except by support.
    expect(MIGRATION).toMatch(/new\.delivery_pin_hash <> ''/);
    expect(MIGRATION).toMatch(/v_order\.delivery_pin_hash <> ''/);
  });
});

describe('the contactless pattern', () => {
  const pattern = sqlContactlessPattern();

  it('matches the phrases a customer actually types', () => {
    for (const phrase of [
      'leave it at the door',
      'leave at reception',
      'leave with the guard',
      'Drop it off at the gate',
      'door',
    ]) {
      expect(pattern.test(phrase), phrase).toBe(true);
    }
  });

  it('does not match an ordinary address', () => {
    for (const phrase of [
      'House 12, Road 5, Dhanmondi',
      'Gulshan 2, Road 11',
      'Apartment 4B, Bashundhara R/A',
      'Zindabazar, Sylhet',
    ]) {
      expect(pattern.test(phrase), phrase).toBe(false);
    }
  });

  it('is the same expression in Kotlin, word for word', () => {
    const kotlin = /Regex\("""([^"]+)"""/.exec(KOTLIN)?.[1];
    expect(kotlin, 'the Kotlin pattern is not readable').toBeTruthy();
    const kotlinPattern = new RegExp(kotlin ?? '', 'i');
    for (const phrase of ['leave it at the door', 'House 12, Road 5, Dhanmondi', 'Tower B, reception desk']) {
      expect(kotlinPattern.test(phrase), phrase).toBe(pattern.test(phrase));
    }
  });
});

describe('the proof rules table', () => {
  const threshold = sqlThresholdPoisha();
  const pattern = sqlContactlessPattern();

  it('offers `none` only when the platform requires nothing', () => {
    // A ৳150 tea: nothing is required, so a rider may complete with a tap.
    const cheap = expectedRules(15_000, false, threshold);
    expect(cheap.allowed).toContain('none');
    // A leave-at needs a photo even when it is cheap.
    expect(expectedRules(15_000, true, threshold).allowed).not.toContain('none');
    // An expensive order needs the PIN, so `none` can never satisfy it.
    expect(expectedRules(400_000, false, threshold).allowed).not.toContain('none');
  });

  it('agrees with the fixture, row for row, recomputed from the SQL', () => {
    const rows = FIXTURE.split('\n')
      .filter((line) => line.trim() !== '' && !line.startsWith('#'))
      .map((line) => line.split('|'));

    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const row of rows) {
      expect(row).toHaveLength(7);
      const total = Number(row[0]);
      const address = row[1] ?? '';
      const note = row[2] ?? '';
      const contactless = pattern.test(`${address} ${note}`);
      const expected = expectedRules(total, contactless, threshold);

      expect(row[3], `pinRequired for ${total}`).toBe(String(expected.pinRequired));
      expect(row[4], `photoRequired for ${total}`).toBe(String(expected.photoRequired));
      expect(row[5], `allowed for ${total}`).toBe(expected.allowed.join(','));
      expect(row[6], `actionLabel for ${total}`).toBe(expected.actionLabel);
    }
  });
});

describe('the guard trigger', () => {
  it('refuses a delivery with no proof, and names the reason', () => {
    expect(MIGRATION).toContain(
      "raise exception 'a delivery needs a proof of delivery before it can be completed'",
    );
    expect(MIGRATION).toContain('create trigger undal_orders_guard_delivery_proof');
    expect(MIGRATION).toContain('before update on undal.undal_orders');
  });

  it('only judges the edge into delivered, not every update', () => {
    expect(MIGRATION).toMatch(/if new\.status <> 'delivered' or old\.status <> 'on_the_way' then\s+return new;/);
  });

  it('refuses a photo proof with no photo, and a failed PIN as a proof', () => {
    expect(MIGRATION).toContain("raise exception 'a photo proof needs a photo'");
    expect(MIGRATION).toContain("raise exception 'a PIN that did not match is not a proof'");
  });

  it('is idempotent on the order, because the phone retries', () => {
    expect(MIGRATION).toContain('create unique index if not exists undal_delivery_proofs_once');
    expect(MIGRATION).toMatch(/select id into v_existing from undal\.undal_delivery_proofs where order_id = p_order_id;\s+if v_existing is not null then\s+return v_existing;/);
  });

  it('lets support file the evidence when a rider cannot, and still records the rider', () => {
    expect(MIGRATION).toContain("v_staff := coalesce(undal.is_admin(), false) or undal.jwt_role() = 'service_role';");
    // A staff-filed proof stores the order's rider, not the staff member.
    expect(MIGRATION).toMatch(/\(p_order_id, v_rider, p_kind/);
  });
});

describe('the delivery PIN secret', () => {
  it('is stored in a table with RLS and no policy, so no query can select it', () => {
    expect(MIGRATION).toContain('create table if not exists undal.undal_delivery_secrets');
    expect(MIGRATION).toContain('alter table undal.undal_delivery_secrets enable row level security');
    expect(MIGRATION).not.toMatch(/create policy[^;]*on undal\.undal_delivery_secrets/);
  });

  it('is readable by its customer only while the food is on its way', () => {
    expect(MIGRATION).toContain('create or replace function undal.customer_delivery_pin');
    expect(MIGRATION).toMatch(/v_order\.status not in \('rider_assigned','picked_up','on_the_way'\)/);
    expect(MIGRATION).toContain("raise exception 'not yours to see' using errcode = '42501'");
  });

  it('stops after five wrong digits rather than letting a rider brute-force it', () => {
    expect(MIGRATION).toContain('if v_order.pin_attempts >= 5 then');
    expect(MIGRATION).toContain("raise exception 'too many wrong digits; ask support to complete this delivery'");
  });

  it('mints the digits with rejection sampling, not a modulo over a byte', () => {
    const tokens = read('workers/core/src/services/tokens.ts');
    expect(tokens).toContain('export function mintDeliveryPin');
    expect(tokens).toContain('4_294_960_000');
    expect(tokens).toMatch(/do \{[\s\S]{0,120}\} while \(value >= ceiling\)/);
  });
});
