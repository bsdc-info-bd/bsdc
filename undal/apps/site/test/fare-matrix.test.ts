/**
 * R36's fare matrix and its proof, checked structurally.
 *
 * The proof (`prove-fare-matrix.sql`) runs against a real Postgres in CI. This sandbox has
 * none, so the tests below assert what can be checked here — and they are the things that
 * actually break in a matrix:
 *
 *   - `nulls not distinct` on the unique index, without which the *default* row is not
 *     unique and two saves leave two rows of which the engine reads an arbitrary one;
 *   - a resolver that always answers exactly one row, because a `union` that returns two
 *     makes the Worker read whichever PostgREST hands back first;
 *   - `source` telling the operator whether the number is theirs or inherited — a screen
 *     that cannot say "default" is a screen where nobody knows what they are editing;
 *   - a refusal for a zone priced below the default, since that is a typo with a
 *     receipt-shaped consequence;
 *   - an audit row with the value it replaced, not only the value it wrote.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const migration = readFileSync(root('supabase/migrations/0180_undal_fare_matrix.sql'), 'utf8');
const proof = readFileSync(root('undal/supabase/checks/prove-fare-matrix.sql'), 'utf8');
const constants = readFileSync(root('undal/packages/shared-config/src/constants.ts'), 'utf8');
const schema = readFileSync(root('supabase/migrations/0154_undal_schema.sql'), 'utf8');

describe('0180 — the zone pricing matrix', () => {
  it('makes the default row unique with `nulls not distinct`', () => {
    // The single most load-bearing line in the migration. A plain unique index treats every
    // (null, 'motorbike') as distinct, so a second save silently adds a shadow row.
    expect(migration).toMatch(
      /create unique index if not exists undal_fare_matrix_cell_idx\s+on undal\.undal_fare_matrix \(zone_id, vehicle\) nulls not distinct/,
    );
  });

  it('caps the numbers a cell may carry, at the column', () => {
    // Not in the Worker: a service-role write bypasses RLS and the function is optional.
    expect(migration).toMatch(/surge_cap\s+numeric\(4, 2\) not null default 2\.20[\s\S]{0,80}surge_cap >= 1\.00 and surge_cap <= 3\.00/);
    expect(migration).toMatch(/poisha_per_km\s+integer not null check \(poisha_per_km between 1 and 20000\)/);
    expect(migration).toMatch(/vehicle\s+text not null check \(vehicle in \('motorbike', 'bicycle'\)\)/);
    // A rate of 0 would make distance free, which is not a discount but a bug.
    expect(migration).toContain('poisha_per_km between 1 and 20000');
  });

  it('resolves to exactly one row, with the compiled constants as the last resort', () => {
    expect(migration).toMatch(/where not exists \(select 1 from resolved\)/);
    expect(migration).toContain("'constant'::text");
    // Three sources, named, because the operator's screen must say which one applied.
    for (const source of ["'zone'", "'default'", "'constant'"]) {
      expect(migration, source).toContain(source);
    }
  });

  it('refuses a zone priced below the platform default', () => {
    expect(migration).toContain('a zone may not be priced below the platform default');
    // And it compares against the *default cell*, not a compiled number, so an operator who
    // raises the default raises the floor with it.
    expect(migration).toMatch(/where zone_id is null and vehicle = p_vehicle and active/);
  });

  it('audits the write with both sides', () => {
    expect(migration).toContain("'fare_matrix.updated'");
    expect(migration).toMatch(/insert into undal\.undal_audit_log \(actor_uid, action, entity, entity_id, before, after\)/);
  });

  it('is admin-only, in the function and in the policy', () => {
    expect(migration).toContain("raise exception 'only an admin may change the fare matrix'");
    expect(migration).toContain('using (undal.is_admin())');
    expect(migration).toContain('with check (undal.is_admin())');
  });

  it('seeds the two defaults from the compiled constants, idempotently', () => {
    expect(migration).toMatch(/\(null, 'motorbike', 20, 1200, 2\.20/);
    expect(migration).toMatch(/\(null, 'bicycle',\s+20,\s+800, 2\.20/);
    expect(migration).toContain('on conflict (zone_id, vehicle) do nothing');
  });

  it('carries the same numbers the compiled constants do', () => {
    // The one thing a matrix must not do is disagree with the code it replaced: a seeded
    // default of 1300 poisha/km beside a constant of 1200 is a fare that changes on deploy.
    expect(constants).toMatch(/MOTORBIKE_RATE_POISHA_PER_KM = (\d+)/);
    const bike = Number(/MOTORBIKE_RATE_POISHA_PER_KM = (\d+)/.exec(constants)?.[1]);
    expect(migration).toContain(`motorbike', 20, ${bike}, 2.20`);
    expect(constants).toMatch(/BICYCLE_RATE_POISHA_PER_KM = (\d+)/);
    const bicycle = Number(/BICYCLE_RATE_POISHA_PER_KM = (\d+)/.exec(constants)?.[1]);
    expect(migration).toContain(`20,  ${bicycle}, 2.20`);
  });

  it('restores the session search_path, because migrations share one connection', () => {
    const last = migration
      .trim()
      .split('\n')
      .filter((line) => line.trim() !== '')
      .pop();
    expect(last).toBe('set search_path = public, extensions, pg_temp;');
  });

  it('leaves transaction control to the runner', () => {
    expect(migration).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });
});

describe('0180 — the proof', () => {
  it('is a single transaction with a named failure', () => {
    expect(proof).toContain('\\set ON_ERROR_STOP on');
    expect(proof).toContain('pg_temp.expect');
    expect(proof).toContain('pg_temp.expect_denied');
    expect(proof).not.toMatch(/^\s*commit\s*;/im);
  });

  it('exercises every claim the migration makes', () => {
    for (const claim of [
      'must seed exactly two default rows',
      'a null zone must resolve to one default row',
      'must fall back to exactly one default row',
      'must say it came from the default',
      'an unknown zone id must still resolve to one row',
      'a bicycle must be cheaper per kilometre',
      'a zone cell must win over the default',
      'the zone answer must say it came from the zone',
      'a paused zone cell must not apply',
      'a second default row for one vehicle must be refused',
      'a second cell for one zone and vehicle must be refused',
      'a surge ceiling above 3.0x must be refused',
      'a surge ceiling below 1.0x must be refused',
      'an unknown vehicle must be refused',
      'a zero per-km rate must be refused',
      'the 12 km preview at the ceiling',
      'saving a zone cell must return the value it wrote',
      'must leave an audit row',
      'must carry the value it replaced',
      'a zone priced below the platform default must be refused',
      'a non-admin must not be able to write the fare matrix',
    ]) {
      expect(proof, claim).toContain(claim);
    }
  });

  it('gives the admin path a profile row, not just a claim', () => {
    // `undal.is_admin()` reads `undal_profiles.role`; a proof that only sets a JWT claim
    // would prove the claim is trusted, which is not what the code does.
    expect(proof).toContain("insert into undal.undal_profiles (uid, role, display_name)");
    expect(proof).toContain("values ('admin-1', 'admin'");
  });

  it('inserts only columns the real schema has', () => {
    const zoneInsert = /insert into undal\.undal_geofence_zones \(([^)]+)\)/i.exec(proof);
    expect(zoneInsert).not.toBeNull();
    for (const column of zoneInsert![1]!.split(',').map((entry) => entry.trim())) {
      expect(schema, `undal_geofence_zones.${column}`).toMatch(
        new RegExp(`^\\s{2}${column}\\s`, 'm'),
      );
    }
  });

  it('states its success, so a silent run is visible in the CI log', () => {
    expect(proof).toContain('undal fare matrix proof: ok');
  });
});
