/**
 * R36's batch offers and their proof, checked structurally.
 *
 * `0181` is the first migration that lets a plan turn into work a rider has in their hands,
 * so the assertions here are the invariants that would otherwise be broken by a later
 * migration that looks harmless:
 *
 *   - **one live batch offer per rider**, enforced by a partial unique index — dispatch is
 *     allowed exactly one open question per rider;
 *   - **one live offer per order across both offer tables**, which is the invariant that
 *     stops two riders arriving for one bag; it lives in `order_has_live_offer()` and every
 *     writer must consult it;
 *   - the **all-or-nothing accept**, which is why the accept is one function and not three
 *     statements in a Worker;
 *   - **`transition_order`, not a bare update**, so the batch path writes the same history
 *     rows as every other path;
 *   - **capacity counted in the live statuses** (`rider_assigned` → `on_the_way`), not in
 *     `ready`, which is still on the counter.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const migration = readFileSync(root('supabase/migrations/0181_undal_batch_offers.sql'), 'utf8');
const proof = readFileSync(root('undal/supabase/checks/prove-batch-offers.sql'), 'utf8');
const dispatch = readFileSync(root('supabase/migrations/0165_undal_dispatch.sql'), 'utf8');
const schema = readFileSync(root('supabase/migrations/0154_undal_schema.sql'), 'utf8');

describe('0181 — batches are offered to one rider', () => {
  it('allows one live batch offer per rider', () => {
    // Two open questions means a rider answers the better one and the other batch waits out
    // its minute, which for two more customers is a minute of nothing.
    expect(migration).toMatch(
      /create unique index if not exists undal_batch_offers_one_live_idx\s+on undal\.undal_batch_offers \(rider_uid\)\s+where status = 'offered'/,
    );
  });

  it('orders the stops, with no two orders or two positions sharing a slot', () => {
    expect(migration).toMatch(/unique \(batch_id, order_id\)/);
    expect(migration).toMatch(/unique \(batch_id, position\)/);
    expect(migration).toMatch(/position\s+integer not null check \(position between 1 and 3\)/);
  });

  it('refuses a batch whose orders are already offered, in either table', () => {
    // The invariant behind "two riders on one bag". It cannot be a unique index on a child
    // table, so it is a function — and the proof asserts both branches.
    expect(migration).toMatch(/create or replace function undal\.order_has_live_offer/);
    expect(migration).toMatch(/from undal\.undal_rider_assignments a[\s\S]{0,120}a\.status = 'offered'/);
    expect(migration).toMatch(/join undal\.undal_batch_offers b on b\.id = i\.batch_id[\s\S]{0,120}b\.status = 'offered'/);
    expect(migration).toMatch(/if undal\.order_has_live_offer\(v_order\) then/);
  });

  it('counts capacity in the statuses that mean "in the rider\'s hands"', () => {
    // `0165` moves an order to `rider_assigned` on accept; `ready` is still on the counter.
    // Counting `ready` would refuse a rider a batch because a kitchen is slow.
    expect(migration).toMatch(/status in \('rider_assigned', 'picked_up', 'on_the_way'\)/);
    expect(migration).not.toMatch(/status in \('assigned'/);
    expect(schema).toMatch(/'placed','confirmed','preparing','ready','rider_assigned',\n\s+'picked_up'/);
  });

  it('assigns through the state machine rather than a bare status update', () => {
    expect(migration).toMatch(/perform undal\.transition_order\(v_order, 'rider_assigned'/);
    expect(migration).not.toMatch(/set rider_id = p_rider_uid, status = 'assigned'/);
    // The function it calls must actually accept ready -> rider_assigned.
    expect(dispatch).toMatch(/'rider_assigned'/);
  });

  it('accepts all of a batch or raises', () => {
    expect(migration).toMatch(/if v_in_batch <> \(\s*select count\(\*\)/);
    expect(migration).toMatch(/the batch is no longer whole/);
  });

  it('refuses a foreign, expired or answered offer', () => {
    expect(migration).toMatch(/belongs to another rider' using errcode = '42501'/);
    expect(migration).toMatch(/this batch offer expired at %', v_batch\.expires_at using errcode = 'P0001'/);
    expect(migration).toMatch(/this batch offer is already %', v_batch\.status/);
  });

  it('keeps the payout the offer was made with', () => {
    // A rider accepts a number, not a formula: a surge band that moves while the offer is on
    // screen must not change what the receipt says.
    expect(migration).toMatch(/payout_poisha integer not null default 0 check \(payout_poisha >= 0\)/);
    expect(migration).toMatch(/p_ttl_seconds < 15 or p_ttl_seconds > 300/);
  });

  it('expires only what ran out, and says "expired" rather than naming a rider', () => {
    expect(migration).toMatch(/where status = 'offered' and expires_at <= p_now/);
    expect(migration).toMatch(/this sweep|expire_batch_offers\(p_now timestamptz default now\(\)\)/);
    expect(proof).toMatch(/an expired offer must say expired rather than naming a rider who declined/);
  });

  it('gives a rider read access to their own offers, and nobody write access', () => {
    expect(migration).toMatch(/using \(rider_uid = undal\.current_uid\(\) or undal\.is_admin\(\)\)/);
    // No insert/update policy: writes are the functions', because a rider who could write
    // `status = 'accepted'` would assign themselves orders and skip the capacity check.
    expect(migration).not.toMatch(/for update to authenticated/);
    expect(migration).not.toMatch(/for insert to authenticated/);
  });

  it('grants the four functions to service_role only', () => {
    for (const fn of ['offer_batch', 'accept_batch', 'reject_batch', 'expire_batch_offers']) {
      expect(migration).toMatch(new RegExp(`revoke all on function undal\\.${fn}`));
      expect(migration).toMatch(new RegExp(`grant execute on function undal\\.${fn}[^;]*to service_role`));
    }
  });

  it('ends with the search_path the runner expects and has no transaction control', () => {
    expect(migration.trimEnd().endsWith('set search_path = public, extensions, pg_temp;')).toBe(true);
    expect(migration).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });
});

describe('prove-batch-offers.sql — the proof covers what breaks', () => {
  it('proves the vehicle, store and capacity refusals', () => {
    expect(proof).toMatch(/a bicycle must be refused a three-order batch/);
    expect(proof).toMatch(/a batch crossing two stores must be refused/);
    expect(proof).toMatch(/capacity must count the orders a rider already holds/);
  });

  it('proves ownership, expiry and the all-or-nothing accept', () => {
    expect(proof).toMatch(/must not be acceptable by another rider/);
    expect(proof).toMatch(/an expired batch must be refused/);
    expect(proof).toMatch(/both orders must be assigned to the rider/);
  });

  it('proves the sweep is bounded and idempotent', () => {
    expect(proof).toMatch(/the sweep must expire exactly the offer that ran out/);
    expect(proof).toMatch(/the sweep must be idempotent/);
  });

  it('leaves the fixture state it asserts rather than assuming an empty database', () => {
    expect(proof).toMatch(/the table must start empty/);
    expect(proof).toMatch(/on conflict \(id\) do nothing/);
  });

  it('sets the claim to service_role, because that is what the functions check', () => {
    expect(proof).toMatch(/'role', 'service_role'/);
    expect(proof).toMatch(/must not be offerable without the service role/);
  });

  it('registers its own assertion helpers', () => {
    expect(proof).toMatch(/create or replace function pg_temp\.expect/);
    expect(proof).toMatch(/create or replace function pg_temp\.expect_denied/);
    expect(proof).toMatch(/\\echo 'undal batch offers proof: ok/);
  });
});
