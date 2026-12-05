/**
 * R34's migration and its proof, checked structurally.
 *
 * The proof itself (`prove-menu-variants.sql`) runs against a real Postgres in the Undal
 * CI job — `psql --single-transaction`. This sandbox has no Postgres binary, and a proof
 * that has not been run is not a proof. Rather than claim otherwise, the tests below
 * assert the things that *can* be checked without a database, and they are the things
 * that actually break:
 *
 *   - the guard function was **replaced**, not shadowed (a second `create function` with a
 *     different signature would leave the old one live and the new one unused);
 *   - it still carries every rule 0161 established (store match, availability, the client
 *     price being overwritten) — a rewrite is where a rule goes missing;
 *   - the proof exercises each rule, and the proof's own fixtures match the real schema
 *     columns, which is how a proof fails for the wrong reason;
 *   - the migration ends by restoring the session `search_path`.
 *
 * The database-level proof is the authority. This is the smoke alarm under it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const migration = readFileSync(
  root('supabase/migrations/0177_undal_menu_variants.sql'),
  'utf8',
);
const proof = readFileSync(root('undal/supabase/checks/prove-menu-variants.sql'), 'utf8');
const schema = readFileSync(root('supabase/migrations/0154_undal_schema.sql'), 'utf8');

describe('0177 — the menu variants migration', () => {
  it('replaces the cart guard rather than adding a second one', () => {
    // `create or replace` on the same name and signature. A plain `create` would fail on
    // the second migration; a *different signature* would succeed and leave 0161's
    // version live, which is the failure mode worth pinning.
    expect(migration).toContain('create or replace function undal.guard_cart_item()');
    expect(migration).not.toMatch(/create function undal\.guard_cart_item/);
  });

  it('keeps every rule 0161 established, through the rewrite', () => {
    // A rewrite is where a rule goes missing. These five sentences are 0161's contract.
    expect(migration).toContain("raise exception 'this cart belongs to another store'");
    expect(migration).toContain("raise exception 'that item is sold out'");
    expect(migration).toContain("raise exception 'a cart item needs a cart'");
    expect(migration).toContain('new.unit_price_poisha := v_price;');
    // And the client's number is still ignored, not validated.
    expect(migration).not.toMatch(/if new\.unit_price_poisha/);
  });

  it('adds the variant rules on top', () => {
    expect(migration).toContain("raise exception 'that option belongs to another item'");
    expect(migration).toContain("raise exception 'that option is sold out'");
    expect(migration).toContain('v_price := v_price + v_delta;');
  });

  it('makes a negative delta impossible at the column', () => {
    // Not in a trigger: a constraint cannot be bypassed by a service-role write.
    expect(migration).toMatch(/price_delta_poisha integer not null default 0 check \(price_delta_poisha >= 0\)/);
  });

  it('refuses multi-select rather than silently ignoring it', () => {
    // The flag exists and is pinned to false, so the day someone turns it on the insert
    // fails loudly instead of producing a cart that holds two options for one group.
    expect(migration).toMatch(/multi_select\s+boolean not null default false[\s\S]{0,80}check \(multi_select = false\)/);
  });

  it('archives with a guard, and lets a rename through', () => {
    expect(migration).toContain('undal_variant_archive_guard');
    expect(migration).toMatch(/if old\.available and not new\.available then/);
  });

  it('counts the open carts holding an option, so the refusal can say how many', () => {
    expect(migration).toContain('open cart(s)');
  });

  it('restores the session search_path, because migrations share one connection', () => {
    const last = migration.trim().split('\n').filter((line) => line.trim() !== '').pop();
    expect(last).toBe('set search_path = public, extensions, pg_temp;');
  });

  it('uses `on delete restrict` for a cart line, so an option cannot vanish under it', () => {
    expect(migration).toMatch(/variant_id uuid\s*\n?\s*references undal\.undal_menu_variants \(id\) on delete restrict/);
  });

  it('prices one line per item and option, with a partial unique index', () => {
    // `where variant_id is not null` matters: without it, two lines of the same item with
    // *no* option would also collide, and a customer could not add two plain borhanis.
    expect(migration).toContain('undal_cart_items_item_variant_idx');
    expect(migration).toContain('where variant_id is not null');
  });
});

describe('0177 — the proof', () => {
  it('is a single transaction with a named failure', () => {
    expect(proof).toContain('\\set ON_ERROR_STOP on');
    expect(proof).toContain('pg_temp.expect');
    expect(proof).toContain('pg_temp.expect_denied');
    // No `commit;` anywhere: the CI runner wraps the file, and a bare commit would end
    // the transaction behind psql's back and leave the fixtures behind.
    expect(proof).not.toMatch(/^\s*commit\s*;/im);
  });

  it('exercises every rule the migration states', () => {
    for (const claim of [
      'a full portion must be priced 12000 + 6000',
      'a half portion must be priced at the base',
      'an item with no option is priced at its base',
      'must not be allowed to carry the biryani',
      'a sold-out option must not be addable',
      'a sold-out item must not be addable',
      'must not be archived',
      'renaming a held option must be allowed',
      'must make the cart incomplete',
      'must name the group so the screen can ask',
      'choosing the portion must complete the cart',
      'must also re-price the line',
      'must be two lines of one cart',
      'must be a quantity change, not a second line',
      'would make an option cheaper than the item',
      'one item cannot have two groups with the same name',
      'must be refused, not ignored',
    ]) {
      expect(proof, claim).toContain(claim);
    }
  });

  it('inserts only columns the real schema has', () => {
    // The failure this prevents is a proof that dies on `column "area" does not exist` and
    // gets "fixed" by loosening the assertion instead of the fixture.
    const storeInsert = /insert into undal\.undal_stores \(([^)]+)\)/i.exec(proof);
    expect(storeInsert).not.toBeNull();
    const columns = storeInsert![1]!.split(',').map((column) => column.trim());
    for (const column of columns) {
      expect(schema, `undal_stores.${column}`).toMatch(
        new RegExp(`^\\s{2}${column}\\s`, 'm'),
      );
    }
    // `type` has no default and is an enum: it must be in the fixture.
    expect(columns).toContain('type');
    expect(proof).toContain("'restaurant'");
  });

  it('states its success, so a silent run is visible in the CI log', () => {
    expect(proof).toContain("\\echo '✓ menu variants");
  });
});
