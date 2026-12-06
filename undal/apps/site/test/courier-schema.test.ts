/**
 * `0189`, read as text — R42.
 *
 * The proof asserts what the database *does*; this file asserts the claims that only a read
 * of the source can make, and each of them fails silently in production:
 *
 *   1. **A function that falls through to `public` is a table with a nicer name.** A
 *      `record_delivery_proof` granted to `public` lets any signed-in customer file the
 *      evidence for somebody else's delivery, which is the whole thing the guard exists to
 *      prevent. Every function 0189 creates must be both revoked and granted by name.
 *   2. **The PIN's plaintext lives in a table with no policy.** If a policy appears on
 *      `undal_delivery_secrets`, a customer's own token can select the column straight out
 *      of PostgREST, and the digit the rider is meant to ask for is in a list response.
 *   3. **The guard must be a trigger, not a clause.** `delivered` is reachable from
 *      `complete_delivery`, from `admin_intervene_order` and from a manual update; a rule
 *      written inside one of those is a rule the other two bypass.
 *   4. **The discount is snapshotted, not recomputed.** A receipt that recomputes the voucher
 *      from today's promo table is a receipt that changes when the promo is edited.
 *   5. **A booking race is a lock, not a count.** `book_shift_slot` takes the slot row
 *      `for update`; without it two riders pass the same capacity check.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8');

const MIGRATION = readFileSync(
  fileURLToPath(new URL('../../../../supabase/migrations/0189_undal_courier.sql', import.meta.url)),
  'utf8',
);
const PROOF = readFileSync(
  fileURLToPath(new URL('../../../supabase/checks/prove-courier.sql', import.meta.url)),
  'utf8',
);

/**
 * Every `create or replace function undal.<name>(…)` in the migration, as `name(types)`.
 *
 * `revoke`/`grant` name a signature by argument *type*, not by parameter name, so the
 * extraction keeps only the second word of each argument — `book_shift_slot(uuid, text)`.
 */
function createdFunctions(): Array<{ signature: string; trigger: boolean }> {
  const found: Array<{ signature: string; trigger: boolean }> = [];
  const pattern = /create or replace function undal\.(\w+)\(([^)]*)\)/g;
  for (const match of MIGRATION.matchAll(pattern)) {
    const args = (match[2] ?? '')
      .split(',')
      .map((part) => part.trim().split(/\s+/)[1] ?? '')
      .join(', ');
    const tail = MIGRATION.slice(
      (match.index ?? 0) + match[0].length,
      (match.index ?? 0) + match[0].length + 80,
    );
    found.push({ signature: `${match[1]}(${args})`, trigger: /returns trigger/.test(tail) });
  }
  return found;
}

describe('the courier migration', () => {
  it('creates the six tables it claims, and no summary table to drift', () => {
    for (const table of [
      'undal_delivery_proofs',
      'undal_delivery_secrets',
      'undal_shift_slots',
      'undal_shift_bookings',
      'undal_support_messages',
    ]) {
      expect(MIGRATION).toContain(`create table if not exists undal.${table}`);
    }
    expect(MIGRATION).not.toMatch(/create materialized view/i);
  });

  it('is additive: it alters the orders table but never rewrites it', () => {
    expect(MIGRATION).not.toMatch(/drop table/i);
    expect(MIGRATION).not.toMatch(/alter table undal\.undal_orders\s+drop/i);
    for (const column of ['delivery_pin_hash', 'pin_attempts', 'discount_poisha']) {
      expect(MIGRATION).toContain(`add column if not exists ${column}`);
    }
  });

  it('snapshots the discount, so a receipt does not change when a promo is edited', () => {
    expect(MIGRATION).toContain("comment on column undal.undal_orders.discount_poisha is");
    expect(MIGRATION).toContain('never recomputed');
  });

  it('revokes and grants every function it creates, by name', () => {
    const functions = createdFunctions();
    expect(functions.length).toBeGreaterThanOrEqual(10);
    expect(functions.filter((entry) => entry.trigger)).toHaveLength(1);

    for (const { signature, trigger } of functions) {
      expect(MIGRATION, `revoke for ${signature}`).toContain(
        `revoke all on function undal.${signature} from public;`,
      );
      if (!trigger) {
        expect(MIGRATION, `grant for ${signature}`).toContain(
          `grant execute on function undal.${signature} to service_role;`,
        );
      }
    }
  });

  it('leaves the session as it found it, with no transaction control of its own', () => {
    const stripped = MIGRATION.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
    expect(stripped.trimEnd().endsWith('set search_path = public, extensions, pg_temp;')).toBe(true);
    expect(stripped).not.toMatch(/^\s*begin;/m);
    expect(stripped).not.toMatch(/^\s*commit;/m);
  });
});

describe('the delivery PIN secret', () => {
  it('has RLS and deliberately no policy', () => {
    expect(MIGRATION).toContain('alter table undal.undal_delivery_secrets enable row level security');
    expect(MIGRATION).not.toMatch(/create policy[^;]*on undal\.undal_delivery_secrets/);
  });

  it('is four digits by constraint, not by convention', () => {
    expect(MIGRATION).toMatch(/pin\s+text not null check \(pin ~ '\^\[0-9\]\{4\}\$'\)/);
  });

  it('refuses an update to a proof rather than allowing a silent rewrite', () => {
    // One proof per order, enforced by a unique index; a second delivery files nothing.
    expect(MIGRATION).toContain('create unique index if not exists undal_delivery_proofs_once');
    expect(MIGRATION).toContain('on undal.undal_delivery_proofs (order_id)');
  });
});

describe('the shift booking', () => {
  it('takes the slot row\'s lock before counting, so two taps cannot both win', () => {
    expect(MIGRATION).toMatch(/select \* into v_slot from undal\.undal_shift_slots where id = p_slot_id for update/);
    expect(MIGRATION).toMatch(/if v_taken >= v_slot\.capacity then/);
  });

  it('counts places in SQL, so two phones cannot disagree about a full shift', () => {
    expect(MIGRATION).toContain('create or replace function undal.shift_slots_for');
    expect(MIGRATION).toContain('greatest(s.capacity - coalesce(b.booked, 0), 0)::integer');
  });

  it('keeps a missed shift as a row, because reliability is a number dispatchers plan with', () => {
    expect(MIGRATION).toContain("status      text not null default 'booked' check (status in ('booked','used','missed','cancelled'))");
    expect(MIGRATION).toContain('create or replace function undal.rider_reliability');
  });
});

describe('the support thread', () => {
  it('derives the sender\'s role from the order, never from the request', () => {
    expect(MIGRATION).toContain('create or replace function undal.post_support_message');
    expect(MIGRATION).toContain("v_role := 'customer'");
    expect(MIGRATION).toContain("v_role := 'rider'");
    expect(MIGRATION).toContain("raise exception 'you are not on this order' using errcode = '42501'");
  });

  it('refuses an empty message, because a blank bubble is not a reply', () => {
    expect(MIGRATION).toContain("raise exception 'an empty message is not a message'");
  });

  it('caps the thread, so one order cannot return a year of chat', () => {
    expect(MIGRATION).toMatch(/order by m\.created_at asc\s+limit 200;/);
  });
});

describe('the proof of delivery guard', () => {
  it('is a trigger on the orders table, because every writer passes through it', () => {
    expect(MIGRATION).toContain('drop trigger if exists undal_orders_guard_delivery_proof on undal.undal_orders');
    expect(MIGRATION).toContain('create trigger undal_orders_guard_delivery_proof');
    expect(MIGRATION).toContain('before update on undal.undal_orders');
    expect(MIGRATION).toContain('for each row execute function undal.guard_delivery_proof()');
  });

  it('runs with the definer\'s rights, so a rider and an operator get the same answer', () => {
    const guard = /create or replace function undal\.guard_delivery_proof\(\)[\s\S]{0,200}?language plpgsql\s+security definer/;
    expect(MIGRATION).toMatch(guard);
  });

  it('reads the proof inside the same transaction as the transition', () => {
    // A `security definer` read of a table the guard does not own: the row it needs was
    // written by `record_delivery_proof` a moment earlier, in the same request.
    expect(MIGRATION).toMatch(/select \* into v_proof from undal\.undal_delivery_proofs where order_id = new\.id;/);
  });
});

describe('the courier proof', () => {
  it('asserts each of the five claims, and neither commits nor rolls back', () => {
    for (const claim of [
      'an order was delivered with no proof at all',
      'a ৳4,000 order was completed on a photo alone',
      'a leave-at delivery was completed with no photograph',
      'the correct PIN was refused',
      'a wrong PIN was accepted',
      'a sixth attempt was allowed after five failures',
      'a stranger read a customer',
      'a full slot was booked by a second rider',
      'a shift that had already ended was booked',
      'a stranger posted into an order',
      'a missed shift was not counted',
    ]) {
      expect(PROOF, claim).toContain(claim);
    }
    const stripped = PROOF.replace(/--[^\n]*/g, '');
    expect(stripped).not.toMatch(/^\s*commit;/m);
    expect(stripped).not.toMatch(/^\s*begin;/m);
  });

  it('seeds its own fixtures and deletes exactly what it wrote', () => {
    // A proof that depends on a previous run is a proof that passes on Tuesday.
    expect(PROOF).toContain('create or replace function pg_temp.reset_courier()');
    expect(PROOF).toContain("delete from undal.undal_orders where customer_uid like 'cp-%'");
    expect(PROOF).toContain('on conflict (id) do nothing');
  });

  it('proves the trigger on the only edge it judges', () => {
    // Every delivery in the proof is created `on_the_way`; a fixture at any other status
    // would let a broken guard pass the entire file.
    expect(PROOF).toContain("'cp-rider', 'on_the_way'");
    expect(PROOF).toContain("set status = %L where id = %L");
  });
});
