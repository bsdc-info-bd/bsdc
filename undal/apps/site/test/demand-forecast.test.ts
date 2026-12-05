/**
 * R36's demand forecast, checked structurally — `0182` and its proof.
 *
 * The arithmetic is pinned by `prove-demand-forecast.sql` and by the Worker's own tests. What
 * is asserted here are the choices that a later migration could quietly undo:
 *
 *   - **delivered only.** A cancelled order counted as demand makes an operator staff for
 *     food nobody ate;
 *   - **occupied time from the history rows**, not from `created_at`, or the kitchen's prep
 *     reads as a rider shortage;
 *   - **a slot with no history returns no row**, so "none" and "zero" stay distinguishable;
 *   - **the shortfall is floored at zero**, because surplus is not a staffing event;
 *   - both functions are **`stable` and aggregate-only** — no customer, address or order id
 *     leaves them, which is what makes them readable at `authenticated`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const migration = readFileSync(root('supabase/migrations/0182_undal_demand_forecast.sql'), 'utf8');
const proof = readFileSync(root('undal/supabase/checks/prove-demand-forecast.sql'), 'utf8');

describe('0182 — the demand forecast', () => {
  it('counts delivered orders and nothing else', () => {
    expect(migration).toMatch(/where o\.status = 'delivered'/);
    // Not `not in ('cancelled')`: a refund is money returned, not demand.
    expect(migration).toMatch(/o\.created_at >= now\(\) - make_interval\(days => greatest\(p_days, 1\)\)/);
  });

  it('groups by slot of the week, so a forecast is a row and not a projection', () => {
    expect(migration).toMatch(/extract\(dow from o\.created_at\)::integer as dow/);
    expect(migration).toMatch(/extract\(hour from o\.created_at\)::integer as hour_of_day/);
    expect(migration).toMatch(/group by observed\.dow, observed\.hour_of_day/);
  });

  it('measures a rider\'s occupied time from the history rows', () => {
    expect(migration).toMatch(/from undal\.undal_order_status_history h/);
    expect(migration).toMatch(/h\.to_status in \('rider_assigned', 'delivered'\)/);
    // The fallback is prep + 15, which is what §2.3 assumes when there is no history.
    expect(migration).toMatch(/coalesce\(o\.prep_minutes, 20\) \+ 15/);
  });

  it('returns no row for a slot it has never seen, so "none" is not "zero"', () => {
    expect(migration).not.toMatch(/generate_series/);
    expect(migration).toMatch(/enough_data boolean/);
    expect(proof).toMatch(/a slot with no history must return no row at all/);
  });

  it('rounds riders up, because half a rider is a rider who is not there', () => {
    expect(migration).toMatch(/ceil\(/);
    expect(proof).toMatch(/riders needed must round up/);
  });

  it('uses the same zone geometry as dispatch, not a column that does not exist', () => {
    // `undal_stores` has no `zone_id`; a forecast that invented one would disagree with the
    // map that draws the same stores.
    expect(migration).toMatch(/undal\.zone_for_point\(s\.lat, s\.lng\) = p_zone/);
    expect(migration).not.toMatch(/s\.zone_id|stores[\s\S]{0,40}zone_id\s*=/);
  });

  it('floors the shortfall at zero', () => {
    expect(migration).toMatch(/greatest\(d\.riders_needed - coalesce\(sh\.riders, 0\), 0\)/);
    expect(proof).toMatch(/a shortfall must never be negative/);
  });

  it('keeps the comparison on the forecast\'s own slot set', () => {
    expect(migration).toMatch(/with demand as \(\s*select \* from undal\.demand_forecast/);
    expect(migration).toMatch(/left join shifts sh on sh\.dow = d\.dow and sh\.hour_of_day = d\.hour_of_day/);
    expect(proof).toMatch(/must not add or drop slots/);
  });

  it('is aggregate-only, and says so', () => {
    // Two `stable` functions reading other people's orders. The grant is the safety boundary;
    // the absence of a customer column is the privacy one.
    expect(migration).toMatch(/create or replace function undal\.demand_forecast[\s\S]{0,400}language sql\s+stable\s+security definer/);
    expect(migration).not.toMatch(/customer_uid in \(select/);
    expect(migration).toMatch(/revoke all on function undal\.demand_forecast/);
    expect(migration).toMatch(/grant execute on function undal\.demand_vs_staffing\(uuid, integer\) to authenticated, service_role/);
  });

  it('ends with the runner\'s search_path, and has no transaction control', () => {
    expect(migration.trimEnd().endsWith('set search_path = public, extensions, pg_temp;')).toBe(true);
    expect(migration).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });
});

describe('prove-demand-forecast.sql — the proof covers what breaks', () => {
  it('proves a cancelled order is not demand', () => {
    expect(proof).toMatch(/a cancelled order must not count as demand/);
  });

  it('proves real occupied time beats a guess', () => {
    expect(proof).toMatch(/occupied time must use the history rows/);
    expect(proof).toMatch(/20:00:00\+06/);
  });

  it('proves the threshold is a threshold', () => {
    expect(proof).toMatch(/two observations must not clear a threshold of three/);
    expect(proof).toMatch(/two observations must clear a threshold of two/);
  });

  it('proves the zone filter is geometry, not luck', () => {
    expect(proof).toMatch(/the far kitchen must not be inside the proof zone/);
    expect(proof).toMatch(/zone_for_point\(23\.70, 90\.40\) is null/);
  });

  it('registers its own helper and a closing line', () => {
    expect(proof).toMatch(/create or replace function pg_temp\.expect/);
    expect(proof).toMatch(/\\echo 'undal demand forecast proof: ok/);
  });
});
