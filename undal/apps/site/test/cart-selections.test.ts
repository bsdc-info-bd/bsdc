/**
 * R35's migration and its proof, checked structurally.
 *
 * The proof (`prove-cart-selections.sql`) runs against a real Postgres in the Undal CI
 * job. This sandbox has no Postgres binary, so the tests below assert what *can* be
 * checked here — and they are the things that actually break in a rewrite:
 *
 *   - the guard was replaced, not shadowed, and still carries every rule 0161 and 0177
 *     established (a rewrite is where a rule goes missing);
 *   - the price is `base + sum(selections)` and there is no second assignment to
 *     `unit_price_poisha` that could win;
 *   - the unique `(cart_item_id, group_id)` exists, because that is the only thing that
 *     stops two options of one group sharing a line when a client writes PostgREST
 *     directly;
 *   - the backfill is idempotent, so a re-run converges instead of doubling a delta;
 *   - the proof's fixtures name columns the real schema has — the failure that gets
 *     "fixed" by loosening an assertion instead of the fixture.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const migration = readFileSync(root('supabase/migrations/0178_undal_cart_selections.sql'), 'utf8');
const proof = readFileSync(root('undal/supabase/checks/prove-cart-selections.sql'), 'utf8');
const cartItems = readFileSync(root('supabase/migrations/0161_undal_cart_checkout.sql'), 'utf8');

describe('0178 — cart line selections', () => {
  it('replaces the cart guard rather than adding a second one', () => {
    expect(migration).toContain('create or replace function undal.guard_cart_item()');
    expect(migration).not.toMatch(/create function undal\.guard_cart_item/);
  });

  it('keeps every rule 0161 established, through the second rewrite', () => {
    expect(migration).toContain("raise exception 'this cart belongs to another store'");
    expect(migration).toContain("raise exception 'that item is sold out'");
    expect(migration).toContain("raise exception 'a cart item needs a cart'");
    // The client's number is still ignored, not validated.
    expect(migration).not.toMatch(/if new\.unit_price_poisha/);
  });

  it('keeps the store-match rule 0161 wrote, word for word', () => {
    // The original sentence, so a future rewrite can be diffed against it rather than
    // against a summary of it.
    expect(cartItems).toContain('this cart belongs to another store');
    expect(migration).toContain('this cart belongs to another store');
  });

  it('prices the line from the sum of its selections', () => {
    // `reprice_cart_line` is the one place the sum exists.
    expect(migration).toMatch(/coalesce\(sum\(s\.price_delta_poisha\), 0\)/);
    expect(migration).toContain('set unit_price_poisha = v_base + v_delta');
    // And the headline label is derived, in the same statement, from group position.
    expect(migration).toMatch(/order by g\.position, v\.position/);
  });

  it('allows exactly one option per group on a line', () => {
    // A constraint, not a trigger: a service-role write cannot dodge it.
    expect(migration).toMatch(
      /constraint undal_cart_item_selections_group_uniq unique \(cart_item_id, group_id\)/,
    );
  });

  it('cascades a line deletion to its own selections, and restricts a variant', () => {
    expect(migration).toMatch(
      /cart_item_id\s+uuid not null references undal\.undal_cart_items \(id\) on delete cascade/,
    );
    expect(migration).toMatch(
      /variant_id\s+uuid not null references undal\.undal_menu_variants \(id\) on delete restrict/,
    );
  });

  it('caps the note at the column, not only in the Worker', () => {
    expect(migration).toContain('undal_cart_items_note_len');
    expect(migration).toMatch(/check \(note is null or length\(note\) <= 280\)/);
  });

  it('backfills idempotently, so a re-run does not double a delta', () => {
    expect(migration).toContain('on conflict (cart_item_id, group_id) do nothing');
  });

  it('answers a required group per group, not "any selection at all"', () => {
    expect(migration).toMatch(/where l\.item_id = rg\.item_id\s*\n\s*and s\.group_id = rg\.group_id/);
  });

  it('counts an archived option held as a second group', () => {
    // 0177 counted `cart_items.variant_id` only, which held the first option.
    expect(migration).toContain('from undal.undal_cart_item_selections s');
    expect(migration).toContain('open cart(s)');
  });

  it('leaves transaction control to the runner, and restores the session path', () => {
    // This migration creates a table *and* backfills it, so it must be atomic — but the
    // atomicity comes from the runner's `--single-transaction`, not from a bare `commit;`,
    // which would end the runner's transaction behind its back.
    expect(migration).not.toMatch(/^\s*(begin|commit)\s*;/im);
    const last = migration
      .trim()
      .split('\n')
      .filter((line) => line.trim() !== '')
      .pop();
    expect(last).toBe('set search_path = public, extensions, pg_temp;');
  });

  it('enables RLS on the new table with an owner policy', () => {
    expect(migration).toContain(
      'alter table undal.undal_cart_item_selections enable row level security;',
    );
    expect(migration).toContain('undal_cart_item_selections_owner');
  });
});

describe('0178 — the proof', () => {
  it('is a single transaction with a named failure', () => {
    expect(proof).toContain('\\set ON_ERROR_STOP on');
    expect(proof).toContain('pg_temp.expect');
    expect(proof).toContain('pg_temp.expect_denied');
    // No `commit;`: the CI runner wraps the file, and a bare commit would end the
    // transaction behind psql's back and leave the fixtures behind.
    expect(proof).not.toMatch(/^\s*commit\s*;/im);
  });

  it('exercises every claim the migration makes', () => {
    for (const claim of [
      'must re-price to 12000 + 6000 + 3000',
      'must store the summed price',
      'headline option must be the Full portion',
      'must not hold both the Half and the Full portion',
      'second option must not be archivable',
      'must not be re-priced as if it were not',
      'must be reported as missing Portion',
      'choosing only a borhani must still leave Portion unanswered',
      'must cascade to its own selections',
      'must not touch another line',
      'must be refused by the column',
      'must not change its price',
    ]) {
      expect(proof, claim).toContain(claim);
    }
  });

  it('fixtures a dish with two groups, because one group cannot tell 0177 from 0178', () => {
    // The whole point of R35. A one-group fixture would pass against the old migration.
    expect(proof).toContain("'Portion', true, 0");
    expect(proof).toContain("'Drink', false, 1");
  });

  it('inserts only columns the real schema has', () => {
    const storeInsert = /insert into undal\.undal_stores \(([^)]+)\)/i.exec(proof);
    expect(storeInsert).not.toBeNull();
    const schema = readFileSync(root('supabase/migrations/0154_undal_schema.sql'), 'utf8');
    for (const column of storeInsert![1]!.split(',').map((entry) => entry.trim())) {
      expect(schema, `undal_stores.${column}`).toMatch(new RegExp(`^\\s{2}${column}\\s`, 'm'));
    }
  });

  it('states its success, so a silent run is visible in the CI log', () => {
    expect(proof).toContain('cart selections proof: ok');
  });
});
