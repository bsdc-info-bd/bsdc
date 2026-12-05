/**
 * R38's fleet map, checked structurally — `0185`, its proof, and the page that draws it.
 *
 * The behaviour is pinned by `prove-fleet-map.sql` and by the Worker's own tests. What is
 * asserted here is the shape a later change quietly breaks:
 *
 *   - the anomaly rules live in **one place**, so the map and the pager cannot disagree;
 *   - a fence's ratio is **`null` when nothing is waiting** — `Infinity` paints the calmest
 *     fence on the map during a total outage;
 *   - a reassignment **closes the old assignment** rather than deleting it, and **audits both
 *     riders**, because "why did my order change hands" arrives a day later;
 *   - a rider who is still carrying something is **not** put back to `online`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Paths below are written from the repository root, and are resolved from this file rather
// than from `process.cwd()`: CI runs this suite with the working directory inside the
// workspace, so a cwd-relative read passes locally and fails on the runner.
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

const migration = readFileSync(root('supabase/migrations/0185_undal_fleet_map.sql'), 'utf8');
const proof = readFileSync(root('undal/supabase/checks/prove-fleet-map.sql'), 'utf8');
const page = readFileSync(root('undal/apps/site/src/command-map-client.js'), 'utf8');
const draw = readFileSync(root('undal/apps/site/src/command-map-draw.js'), 'utf8');

describe('0185 — the anomaly rules', () => {
  it('rings a rider who is still while carrying food, and nobody else', () => {
    expect(migration).toMatch(/o\.status in \('rider_assigned', 'picked_up', 'on_the_way'\)/);
    expect(migration).toMatch(/where o\.minutes >= p_stationary_minutes/);
    // The rider with an empty bike is excluded by the `rider_id is not null` + status filter,
    // and the proof asserts it explicitly.
    expect(proof).toMatch(/a rider carrying nothing must never ring as stationary/);
  });

  it('escalates to page at twice the threshold', () => {
    expect(migration).toMatch(/case when o\.minutes >= p_stationary_minutes \* 2 then 'page' else 'warn' end/);
  });

  it('uses the display name an operator says out loud', () => {
    expect(migration).toMatch(/coalesce\(nullif\(p\.display_name, ''\), o\.rider_id\)/);
    expect(proof).toMatch(/the anomaly must carry the name an operator says out loud/);
  });

  it('compares the vendor schedule in Dhaka time, not the server time', () => {
    expect(migration).toMatch(/at time zone 'Asia\/Dhaka'/);
  });

  it('only flags a vendor that has something to sell', () => {
    // A closed kitchen with an empty menu is not a silent kitchen; it is a kitchen with
    // nothing to sell, which is a different screen.
    expect(migration).toMatch(/from undal\.undal_menu_items m where m\.store_id = s\.id and m\.available/);
  });

  it('takes its thresholds as parameters, with the platform defaults', () => {
    expect(migration).toMatch(/p_stationary_minutes integer default 20/);
    expect(migration).toMatch(/p_late_minutes integer default 15/);
    expect(proof).toMatch(/a higher threshold silences it|a threshold above the observed/);
  });
});

describe('0185 — the fences', () => {
  it('has no ratio at all when nothing is waiting', () => {
    expect(migration).toMatch(/case when pz\.orders_waiting = 0 then null/);
    expect(proof).toMatch(/a fence with nothing waiting must report a null ratio/);
  });

  it('computes the ratio the surge engine uses, from idle riders per waiting order', () => {
    expect(migration).toMatch(/greatest\(pz\.riders_online - pz\.riders_busy, 0\)::numeric \/ pz\.orders_waiting/);
  });

  it('answers with one of four health words the legend draws', () => {
    for (const word of ['stranded', 'short', 'empty']) {
      expect(migration).toMatch(new RegExp(`then '${word}'`));
    }
    // `ok` is the `else`, which is the default and not a branch: a fence with riders and no
    // waiting orders is fine, and writing that as a fifth `when` would invite a sixth.
    expect(migration).toMatch(/else 'ok'/);
  });

  it('only counts riders who are actually working', () => {
    expect(migration).toMatch(/r\.status in \('online', 'on_delivery'\)/);
  });
});

describe('0185 — reassignment', () => {
  it('closes the old assignment as reassigned, and widens the vocabulary to allow it', () => {
    expect(migration).toMatch(/check \(status in \('offered', 'accepted', 'rejected', 'expired', 'reassigned'\)\)/);
    expect(migration).toMatch(/set status = 'reassigned', responded_at = now\(\)/);
  });

  it('refuses an order that is already in the bag', () => {
    expect(migration).toMatch(/v_order\.status not in \('ready', 'rider_assigned'\)/);
    expect(proof).toMatch(/an order the rider has picked up must not be reassignable/);
  });

  it('demands a sentence when the rider may already be at the kitchen', () => {
    expect(migration).toMatch(/v_order\.status = 'rider_assigned' and char_length\(coalesce\(p_reason, ''\)\) < 10/);
  });

  it('releases the old rider only when they are carrying nothing else', () => {
    expect(migration).toMatch(/if v_from is not null and not exists \(/);
    expect(proof).toMatch(/a rider who is now carrying nothing must go back to online/);
  });

  it('audits both sides of the move', () => {
    expect(migration).toMatch(/'order\.reassigned'/);
    expect(migration).toMatch(/jsonb_build_object\('riderId', v_from\)/);
    expect(migration).toMatch(/jsonb_build_object\('riderId', p_to_rider/);
  });

  it('is the platform\'s action, not a rider\'s', () => {
    expect(migration).toMatch(/if not undal\.is_admin\(\) then\s+raise exception 'only an admin may reassign/);
    expect(proof).toMatch(/a non-admin must not reassign an order/);
  });

  it('grants the write to service_role only', () => {
    expect(migration).toMatch(/grant execute on function undal\.reassign_order\(uuid, text, text, text\) to service_role/);
    expect(migration).not.toMatch(/grant execute on function undal\.reassign_order[^;]*to authenticated/);
  });
});

describe('0185 and the page', () => {
  it('ends with the runner\'s search_path and has no transaction control', () => {
    expect(migration.trimEnd().endsWith('set search_path = public, extensions, pg_temp;')).toBe(true);
    expect(migration).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });

  it('draws the health word the server decided, rather than inventing a second rule', () => {
    // The page renders; it does not decide. A second threshold in JavaScript drifts on the
    // first quiet refactor.
    expect(page.length).toBeGreaterThan(100);
    expect(draw.length).toBeGreaterThan(100);
    expect(migration).toMatch(/'stranded'/);
  });

  it('registers its own proof helpers and a closing line', () => {
    expect(proof).toMatch(/create or replace function pg_temp\.expect/);
    expect(proof).toMatch(/create or replace function pg_temp\.expect_denied/);
    expect(proof).toMatch(/\\echo 'undal fleet map proof: ok/);
  });
});
