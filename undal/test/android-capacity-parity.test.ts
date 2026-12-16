/**
 * Capacity, checked from all three ends at once — R48.
 *
 * How many bags a vehicle carries is written three times, in three languages, and each one is the
 * enforcement for something the others cannot do:
 *
 *  1. `0181_undal_batch_offers.sql` — `v_capacity integer := case p_vehicle when 'bicycle' then 2
 *     when 'motorbike' then 3 else 0 end`. The planning step will not put a fourth order on a
 *     motorbike, and this is the copy that decides what gets offered at all.
 *  2. `packages/shared-math/src/brain-v2.ts` — `CAPACITY`, which ranks riders by how much supply
 *     they are worth.
 *  3. `android/.../rider/data/BatchApi.kt` — `BatchVehicle`, which is what the phone shows a rider
 *     *before* they accept, and what refuses an offer that cannot fit the bag.
 *
 * `14-handover.md` §4 says that if two files must agree, generate one of them. There is nothing to
 * generate here: a plpgsql `case`, a TypeScript record and a Kotlin enum are three different
 * kinds of thing, and collapsing them would mean shipping a code generator to a phone. So this
 * file does what `run-sheet-parity.test.ts` does for the run sheet — it reads the numbers *out of*
 * each implementation and compares them, so a change to one is a failure that names the other two.
 *
 * The phone's copy is the one most likely to drift, because nothing on the phone can see the
 * database: a rider told "3 bags" who is then offered 4 has been lied to by their own screen.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO = join(ROOT, '..');
const read = (path: string): string => readFileSync(join(REPO, path), 'utf8');

const SQL = read('supabase/migrations/0181_undal_batch_offers.sql');
const BRAIN = read('undal/packages/shared-math/src/brain-v2.ts');
const KOTLIN = read('undal/android/app/src/rider/kotlin/bd/info/undal/app/rider/data/BatchApi.kt');
const FARE_MATRIX = read('supabase/migrations/0180_undal_fare_matrix.sql');

/** `motorbike → 3`, read out of the plpgsql `case` rather than repeated beside it. */
function sqlCapacity(): Record<string, number> {
  const line = SQL.split('\n').find((each) => each.includes('v_capacity integer'));
  expect(line, 'the planning capacity is not in 0181 any more').toBeDefined();
  const found: Record<string, number> = {};
  for (const match of (line ?? '').matchAll(/when '(\w+)' then (\d+)/g)) {
    found[match[1] ?? ''] = Number(match[2]);
  }
  return found;
}

/** The same numbers out of `CAPACITY` in shared-math. */
function tsCapacity(): Record<string, number> {
  const block = /const CAPACITY[^=]*=\s*\{([^}]*)\}/s.exec(BRAIN);
  expect(block, 'shared-math no longer has a CAPACITY record').not.toBeNull();
  const found: Record<string, number> = {};
  for (const match of (block?.[1] ?? '').matchAll(/(\w+):\s*(\d+)/g)) {
    found[match[1] ?? ''] = Number(match[2]);
  }
  return found;
}

/** And out of the Kotlin enum, whose entries are `Motorbike("motorbike", 3, …)`. */
function kotlinCapacity(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const match of KOTLIN.matchAll(/^\s+\w+\("(\w*)",\s*(\d+),/gm)) {
    const wire = match[1] ?? '';
    if (wire.length > 0) found[wire] = Number(match[2]);
  }
  return found;
}

/** The `else 0` branch: what an unknown vehicle is worth, in each language. */
function sqlUnknownCapacity(): number {
  const line = SQL.split('\n').find((each) => each.includes('v_capacity integer')) ?? '';
  const match = /else (\d+) end/.exec(line);
  expect(match, 'the plpgsql capacity no longer has an else branch').not.toBeNull();
  return Number(match?.[1] ?? -1);
}

function kotlinUnknownCapacity(): number {
  const match = /Unknown\("(\w*)",\s*(\d+),/.exec(KOTLIN);
  expect(match, 'the phone no longer has an Unknown vehicle').not.toBeNull();
  expect(match?.[1], 'Unknown must not carry a wire name, or it would match a real vehicle').toBe('');
  return Number(match?.[2] ?? -1);
}

/** Which vehicles exist at all, from the check constraint that admits them. */
function sqlVehicles(source: string): string[] {
  const match = /check \(vehicle in \(([^)]*)\)\)/.exec(source);
  expect(match, 'the vehicle check constraint is gone').not.toBeNull();
  return (match?.[1] ?? '')
    .split(',')
    .map((each) => each.trim().replace(/'/g, ''))
    .filter((each) => each.length > 0);
}

describe('how many bags a vehicle carries is one number, written three times', () => {
  it('finds a capacity in all three implementations, so an empty scan cannot pass', () => {
    expect(Object.keys(sqlCapacity()).length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(tsCapacity()).length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(kotlinCapacity()).length).toBeGreaterThanOrEqual(2);
  });

  it('agrees on every vehicle, by name and by number', () => {
    const sql = sqlCapacity();
    const ts = tsCapacity();
    const kotlin = kotlinCapacity();
    expect(Object.keys(kotlin).sort(), 'the phone knows a different set of vehicles').toEqual(
      Object.keys(sql).sort(),
    );
    expect(Object.keys(ts).sort(), 'shared-math knows a different set of vehicles').toEqual(
      Object.keys(sql).sort(),
    );
    for (const vehicle of Object.keys(sql)) {
      expect(ts[vehicle], `${vehicle} in shared-math`).toBe(sql[vehicle]);
      expect(kotlin[vehicle], `${vehicle} on the phone`).toBe(sql[vehicle]);
    }
  });

  it('is the number the brief fixes: motorbike 3, bicycle 2', () => {
    // Pinned absolutely as well as relatively. Three implementations that all drift to 4 together
    // would pass a comparison and still be wrong, and `04` §2.5 is the document that says so.
    expect(sqlCapacity()).toEqual({ motorbike: 3, bicycle: 2 });
    expect(tsCapacity()).toEqual({ motorbike: 3, bicycle: 2 });
    expect(kotlinCapacity()).toEqual({ motorbike: 3, bicycle: 2 });
  });

  it('treats a vehicle it does not know as carrying nothing, in both languages that decide', () => {
    // `else 0` in plpgsql and `Unknown.capacity = 0` on the phone are the same decision: never
    // guess a capacity. Guessing high puts three bags on a bicycle; guessing low loses a batch the
    // platform already planned.
    expect(sqlUnknownCapacity()).toBe(0);
    expect(kotlinUnknownCapacity()).toBe(0);
  });

  it('admits exactly two vehicles at the column that stores them', () => {
    // The batch offer and the fare matrix both constrain `vehicle`, and a third vehicle added to
    // one of them is a batch the phone will refuse forever.
    expect(sqlVehicles(SQL).sort()).toEqual(['bicycle', 'motorbike']);
    expect(sqlVehicles(FARE_MATRIX).sort()).toEqual(['bicycle', 'motorbike']);
    expect(Object.keys(kotlinCapacity()).sort()).toEqual(['bicycle', 'motorbike']);
  });
});
