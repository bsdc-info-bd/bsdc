/**
 * `0188`, read as text — R41.
 *
 * The proof asserts what the database *does*; this file asserts the claims that only a read of
 * the source can make, and each of them fails silently in production:
 *
 *   1. **A function that falls through to `public` is a table with a nicer name.** `settle` granted
 *      to `public` lets any signed-in customer write a financial artefact; `enqueue` granted to
 *      `public` is free notification spam. Every function 0188 creates must be both revoked and
 *      granted by name.
 *   2. **The backoff lives in SQL, not in the Worker.** Two clocks are two schedules, and a Worker
 *      that computed its own delay would disagree with the row's `next_attempt_at` the moment a
 *      deploy changed the constant.
 *   3. **`trigger` is a reserved word.** The settlement column is `source`; a migration that
 *      reintroduced `trigger` would need quoting in every statement that touches it, which is a
 *      column somebody eventually mis-quotes.
 *   4. **The zone join is containment, not a centroid.** `undal_geofence_zones` has a `polygon`
 *      and no radius, so a report that invented `center_lat`/`radius_km` would be a report about a
 *      column that does not exist.
 *   5. **The referral is paid from the trigger.** R40 paid it from a Worker call after the write;
 *      a restart between the two left a customer's friend unpaid and nothing recorded it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8');

const MIGRATION = read('supabase/migrations/0188_undal_reliability.sql');
const PROOF = read('undal/supabase/checks/prove-reliability.sql');

/**
 * Every `create or replace function undal.<name>(…)` in the migration, as `name(types)`.
 *
 * `revoke`/`grant` name a signature by argument *type*, not by parameter name, so the extraction
 * keeps only the second word of each argument — `enqueue(text, text, jsonb, text, integer)`.
 */
function createdFunctions(): Array<{ signature: string; trigger: boolean }> {
  const found: Array<{ signature: string; trigger: boolean }> = [];
  const pattern = /create or replace function undal\.(\w+)\(([^)]*)\)/g;
  for (const match of MIGRATION.matchAll(pattern)) {
    const args = (match[2] ?? '')
      .split(',')
      .map((part) => part.trim().split(/\s+/)[1] ?? '')
      .join(', ');
    // A `returns trigger` function is invoked by the trigger, not by a client, so it is revoked
    // and deliberately not granted.
    const tail = MIGRATION.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 80);
    found.push({ signature: `${match[1]}(${args})`, trigger: /returns trigger/.test(tail) });
  }
  return found;
}

describe('the reliability migration', () => {
  it('creates the three tables it claims, and no summary table to drift', () => {
    for (const table of ['undal_outbox', 'undal_job_leases', 'undal_settlement_runs', 'undal_settlement_lines']) {
      expect(MIGRATION).toContain(`create table if not exists undal.${table}`);
    }
    // Analytics are computed from the facts. A materialised revenue table is a number that stops
    // being true and nobody notices — the same reason retention is a live query.
    expect(MIGRATION).not.toMatch(/create materialized view/i);
  });

  it('revokes and grants every function it creates, by name', () => {
    const functions = createdFunctions();
    expect(functions.length).toBeGreaterThanOrEqual(13);
    expect(functions.filter((entry) => entry.trigger)).toHaveLength(2);

    for (const { signature, trigger } of functions) {
      expect(MIGRATION, `revoke for ${signature}`).toContain(`revoke all on function undal.${signature} from public;`);
      if (!trigger) {
        expect(MIGRATION, `grant for ${signature}`).toContain(`grant execute on function undal.${signature} to service_role;`);
      }
    }
  });

  it('leaves the session as it found it, with no transaction control of its own', () => {
    const stripped = MIGRATION.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
    expect(stripped.trimEnd().endsWith('set search_path = public, extensions, pg_temp;')).toBe(true);
    expect(stripped).not.toMatch(/^\s*begin;/m);
    expect(stripped).not.toMatch(/^\s*commit;/m);
  });

  it('puts the backoff in the database, capped, so two clocks cannot disagree', () => {
    expect(MIGRATION).toMatch(/v_delay := least\(power\(2, v_next\)::integer, 600\)/);
    // The Worker reports an outcome. If it ever sent a delay, this would be the line that did it.
    expect(MIGRATION).toMatch(/p_outcome not in \('retry', 'dead'\)/);
  });

  it('names the settlement column `source`, because `trigger` is reserved', () => {
    expect(MIGRATION).toMatch(/source\s+text not null default 'manual' check \(source in \('manual','daily','weekly'\)\)/);
    expect(MIGRATION).not.toMatch(/^\s*trigger\s+text/m);
  });

  it('attributes a zone by containment, never by a centroid it does not have', () => {
    expect(MIGRATION).toContain('undal.point_in_ring(');
    expect(MIGRATION).toContain('where g.active');
    expect(MIGRATION).not.toContain('center_lat');
    expect(MIGRATION).not.toContain('radius_km');
  });

  it('writes the intent in the same transaction as the fact, from a trigger', () => {
    expect(MIGRATION).toContain('create trigger undal_orders_enqueue_placed');
    expect(MIGRATION).toContain('after insert on undal.undal_orders');
    expect(MIGRATION).toContain('create trigger undal_history_enqueue_delivered');
    expect(MIGRATION).toContain('after insert on undal.undal_order_status_history');
    // The referral moved into the trigger with the receipt, so a restart cannot skip it.
    expect(MIGRATION).toContain('perform undal.qualify_referral(new.order_id)');
  });

  it('gives the vendor and the customer different keys, so neither is silently dropped', () => {
    expect(MIGRATION).toContain("':placed'");
    expect(MIGRATION).toContain("':customer-confirmed'");
    expect(MIGRATION).toContain("':delivered'");
    expect(MIGRATION).toMatch(/create unique index if not exists undal_outbox_dedupe_once/);
  });

  it('makes the daily settlement a no-op rather than an error when the day is already run', () => {
    expect(MIGRATION).toMatch(/create or replace function undal\.settle_yesterday/);
    expect(MIGRATION).toContain("raise exception 'that window overlaps a settlement that already exists' using errcode = 'P0001'");
    expect(MIGRATION).toMatch(/when raise_exception then[\s\S]{0,200}return null;/);
  });

  it('gives the outbox no RLS policy, because a payload is not a customer document', () => {
    expect(MIGRATION).toContain('alter table undal.undal_outbox enable row level security');
    expect(MIGRATION).not.toMatch(/create policy[^;]*on undal\.undal_outbox/);
  });
});

describe('the reliability proof', () => {
  it('asserts each of the six claims, and neither commits nor rolls back', () => {
    for (const claim of [
      'placing an order must queue exactly one vendor ping',
      'enqueueing a fact twice must not queue two messages',
      'a transient failure must be retried',
      'a permanent failure must be dead on the first attempt',
      'reaping must find the abandoned row',
      'a second instance must be refused a live lease',
      'an expired lease must be taken over',
      'an overlapping window must be refused',
      'the daily settlement must be idempotent',
      'the revenue report must see an order placed in its window',
    ]) {
      expect(PROOF, claim).toContain(claim);
    }
    const stripped = PROOF.replace(/--[^\n]*/g, '');
    expect(stripped).not.toMatch(/^\s*commit;/m);
    expect(stripped).not.toMatch(/^\s*begin;/m);
  });

  it('seeds its own fixtures and clears the outbox rows it will assert about', () => {
    // A proof that depends on the state of a previous run is a proof that passes on Tuesday.
    expect(PROOF).toContain("delete from undal.undal_outbox where dedupe_key like 'order:00000000-0000-4000-8000-0000000000f%:%'");
    expect(PROOF).toContain('on conflict (id) do nothing');
  });
});

describe('the grants patch in 0186', () => {
  const GOVERNANCE = read('supabase/migrations/0186_undal_governance.sql');

  it('lets the compliance role read reconciliation, which is what the reports screen needs', () => {
    expect(GOVERNANCE).toContain("'reconciliation.read'");
  });
});
