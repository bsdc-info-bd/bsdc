/**
 * R37's order lifecycle, checked structurally — `0183`, `0184` and their proof.
 *
 * The proofs run against a real Postgres in CI. What is asserted here are the invariants that
 * later migrations quietly break, and each one has a receipt-shaped consequence:
 *
 *   - **money is re-derived from the lines**, never adjusted by a delta — a total that
 *     disagrees with its own lines reaches the invoice, the ledger and the payout, and each
 *     believes a different one;
 *   - **`cancelled_qty <= qty` and `refunded_poisha <= total_poisha`**, enforced as column
 *     checks, because a service-role write bypasses RLS and a function is optional;
 *   - **the window is a function of status**, not five scattered `if`s in the Worker;
 *   - **release clears the slot**, so a second cron tick cannot dispatch the same order twice;
 *   - **evidence is append-only**, and its party is derived from the order.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const lifecycle = readFileSync(root('supabase/migrations/0183_undal_order_lifecycle.sql'), 'utf8');
const schedule = readFileSync(root('supabase/migrations/0184_undal_schedule_and_evidence.sql'), 'utf8');
const proof = readFileSync(root('undal/supabase/checks/prove-order-lifecycle.sql'), 'utf8');
const schema = readFileSync(root('supabase/migrations/0154_undal_schema.sql'), 'utf8');

describe('0183 — money is re-derived, not adjusted', () => {
  it('re-prices from the lines that are still alive', () => {
    // Not `sum(qty)`: a cancelled quantity's money was refunded, and charging it again is
    // the bug that makes a refund look like a discount.
    expect(lifecycle).toMatch(/sum\(\(qty - cancelled_qty\) \* unit_price_poisha\)/);
    expect(lifecycle).toMatch(/where order_id = p_order\s+and qty > cancelled_qty/);
  });

  it('reads the same two pricing keys the checkout reads', () => {
    expect(lifecycle).toMatch(/setting_number\('money\.commission_rate', 0\.15\)/);
    expect(lifecycle).toMatch(/setting_number\('money\.tax_rate', 0\.05\)/);
    // Straight from the table would let a paused rule keep charging.
    expect(lifecycle).not.toMatch(/from undal\.undal_pricing_rules where key =/);
  });

  it('leaves delivery, the small fee and the rider bonus alone', () => {
    const update = lifecycle.slice(lifecycle.indexOf('update undal.undal_orders'), lifecycle.indexOf('return v_total'));
    expect(update).toMatch(/subtotal_poisha = v_subtotal/);
    expect(update).not.toMatch(/delivery_fee_poisha\s*=/);
    expect(update).not.toMatch(/rider_bonus_poisha\s*=/);
  });

  it('bounds a cancelled quantity at the quantity, at the column', () => {
    expect(lifecycle).toMatch(/undal_order_items_cancelled_within_qty/);
    expect(lifecycle).toMatch(/check \(cancelled_qty <= qty\)/);
  });

  it('bounds a refund at the total, at the column', () => {
    expect(lifecycle).toMatch(/undal_orders_refund_within_total/);
    expect(lifecycle).toMatch(/check \(refunded_poisha <= total_poisha\)/);
  });

  it('prices an add-on from the menu, never from the caller', () => {
    expect(lifecycle).toMatch(/select price_poisha, available into v_price, v_available\s+from undal\.undal_menu_items/);
    // The signature has no price parameter at all, which is the strongest form of this.
    expect(lifecycle).toMatch(/undal\.add_order_item\(\s*p_order uuid,\s*p_item uuid,\s*p_qty integer/);
  });

  it('refuses an add-on to a dish whose choices would be unpriced', () => {
    expect(lifecycle).toMatch(/undal_menu_variant_groups/);
    expect(lifecycle).toMatch(/add it from the cart so its options are priced/);
  });

  it('makes the window a function of status', () => {
    expect(lifecycle).toMatch(/create or replace function undal\.modification_window/);
    expect(lifecycle).toMatch(/when 'picked_up' then|else 'nobody'/);
  });

  it('cancels the order when nothing is left to deliver', () => {
    expect(lifecycle).toMatch(/and qty > cancelled_qty/);
    expect(lifecycle).toMatch(/perform undal\.transition_order\(p_order, 'cancelled'/);
  });

  it('writes a history row for every mutation', () => {
    // Every write path here is attributable: an add-on, a partial cancel and a substitution
    // each leave a row naming who did it and why. A silent modification is a modification
    // nobody can defend in a dispute.
    const history = lifecycle.match(/insert into undal\.undal_order_status_history/g) ?? [];
    expect(history.length).toBeGreaterThanOrEqual(2);
    expect(lifecycle).toMatch(/insert into undal\.undal_order_status_history \(order_id, to_status, actor_uid, reason\)/);
  });
});

describe('0184 — scheduling and evidence', () => {
  it('releases an order when the kitchen must start, not at the delivery time', () => {
    expect(schedule).toMatch(/o\.scheduled_for - make_interval\(mins => coalesce\(o\.prep_minutes, 20\)\) <= p_now/);
  });

  it('clears the slot on release, so a second tick cannot dispatch it twice', () => {
    expect(schedule).toMatch(/set scheduled_for = null, updated_at = p_now/);
    expect(proof).toMatch(/a released order must not be released again/);
  });

  it('refuses a slot in the past and a slot beyond the horizon', () => {
    expect(schedule).toMatch(/p_when < now\(\) - interval '1 minute'/);
    expect(schedule).toMatch(/undal\.max_schedule_days\(\)/);
    expect(schedule).toMatch(/using errcode = '22007'/);
  });

  it('derives the evidence party from the order', () => {
    expect(schedule).toMatch(/if p_uid = v_order\.customer_uid then/);
    expect(schedule).toMatch(/elsif p_uid = v_order\.rider_id then/);
    expect(schedule).toMatch(/s\.owner_uid = p_uid/);
    // The parameter list has no party: it cannot be taken from the caller because it is not
    // accepted from the caller.
    expect(schedule).toMatch(/undal\.file_dispute_evidence\(\s*p_dispute uuid,\s*p_uid text/);
  });

  it('keeps evidence append-only, by trigger', () => {
    expect(schedule).toMatch(/before update or delete on undal\.undal_dispute_evidence/);
    expect(schedule).toMatch(/dispute evidence cannot be changed once filed/);
  });

  it('refuses a photo with no object and a note with no text, at the column', () => {
    expect(schedule).toMatch(/kind <> 'photo' or char_length\(object_key\) > 0/);
    expect(schedule).toMatch(/kind <> 'note' or char_length\(body\) > 0/);
  });

  it('stores an object key, not a signed URL', () => {
    // A signed URL expires; the dispute is read six weeks later.
    expect(schedule).toMatch(/object_key\s+text not null default ''/);
    expect(schedule).not.toMatch(/https?:\/\/[^']*r2[^']*'\s*not null/);
  });

  it('refuses the kitchen ticket to anybody but the kitchen', () => {
    expect(schedule).toMatch(/p_kind = 'ticket' and v_party not in \('vendor', 'admin'\)/);
    expect(proof).toMatch(/a customer must not file the kitchen/);
  });

  it('gives the reviewer one document', () => {
    for (const key of ['dispute', 'order', 'lines', 'evidence', 'timeline']) {
      expect(schedule).toMatch(new RegExp(`'${key}',`));
    }
  });
});

describe('the two migrations together', () => {
  it('end with the runner\'s search_path and carry no transaction control', () => {
    for (const sql of [lifecycle, schedule]) {
      expect(sql.trimEnd().endsWith('set search_path = public, extensions, pg_temp;')).toBe(true);
      expect(sql).not.toMatch(/^\s*(begin|commit)\s*;/im);
    }
  });

  it('keep the modified columns on tables that already existed', () => {
    // `scheduled_for` is an ALTER on `undal_orders`, not a new table: an order is one row.
    expect(lifecycle).toMatch(/alter table undal\.undal_orders\s+add column if not exists scheduled_for/);
    expect(schema).toMatch(/create table if not exists undal\.undal_orders/);
  });

  it('grant every new function to service_role only, but the reads to authenticated too', () => {
    for (const fn of ['add_order_item', 'cancel_order_item', 'schedule_order', 'substitute_order_item', 'file_dispute_evidence']) {
      expect(lifecycle + schedule).toMatch(new RegExp(`grant execute on function undal\\.${fn}[^;]*to service_role`));
    }
    expect(schedule).toMatch(/grant execute on function undal\.delivery_expectation\(uuid\) to authenticated, service_role/);
  });
});

describe('prove-order-lifecycle.sql — the proof covers what breaks', () => {
  it('proves the add-on re-derives the total', () => {
    expect(proof).toMatch(/the subtotal must be re-derived from the lines/);
    expect(proof).toMatch(/adding a dish must not add a second delivery fee/);
  });

  it('proves both cancellation bounds', () => {
    expect(proof).toMatch(/a refund must never exceed the order total/);
    expect(proof).toMatch(/a cancelled quantity must never exceed the quantity/);
  });

  it('proves the window closes when the rider has the food', () => {
    expect(proof).toMatch(/a picked-up order must be nobody''s to change/);
    expect(proof).toMatch(/a customer must not add to a cooking order/);
  });

  it('proves the schedule release is once and only once', () => {
    expect(proof).toMatch(/must be released when the kitchen needs to begin/);
    expect(proof).toMatch(/must not be released again/);
  });

  it('proves the evidence is immutable in both directions', () => {
    expect(proof).toMatch(/evidence must be append-only/);
    expect(proof).toMatch(/evidence must not be deletable either/);
  });

  it('registers its own helpers and a closing line', () => {
    expect(proof).toMatch(/create or replace function pg_temp\.expect/);
    expect(proof).toMatch(/create or replace function pg_temp\.expect_denied/);
    expect(proof).toMatch(/\\echo 'undal order lifecycle proof: ok/);
  });
});
