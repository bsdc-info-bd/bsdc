/**
 * The run sheet, checked from both ends at once — R47.
 *
 * Two implementations of one rule exist, and they cannot be collapsed into one:
 *
 *  1. `undal.open_run_sheet` / `undal.advance_leg` / `undal.skip_cancelled_legs` in `0210` —
 *     the enforcement. The sheet is opened by a `security definer` function on accept, and a
 *     Worker cannot run inside a Postgres function.
 *  2. `buildRunSheet` / `runSheetProgress` / `canAdvance` / `sheetWithoutOrder` in
 *     `packages/shared-math/src/run-sheet.ts` — what the rider's phone renders before the round
 *     trip, and what the dispatch Worker reasons about when it decides a batch is worth offering.
 *
 * `14-handover.md` §4 says that if two files must agree, generate one of them. That is not
 * available here, so this file does the next best thing: it reads the constants, the ordering
 * rule and the refusal names *out of the SQL* and compares them with the TypeScript, and it
 * recomputes the fixture both sides are asserted against. Change either side and one of these
 * fails, naming the other.
 *
 * The fixture is deliberately shared with `undal/supabase/checks/prove-batch-run-sheet.sql`,
 * which asserts the same numbers against a real database. Three assertions of one rule — SQL
 * executed, TypeScript computed, and this comparison — is more than two implementations
 * agreeing with themselves.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  RUN_SHEET_CONSTANTS,
  buildRunSheet,
  canAdvance,
  dropoffSequence,
  legMinutes,
  sheetWithoutOrder,
  type RunSheetInput,
} from '../packages/shared-math/src/index.js';
import { riderShareOf } from '../workers/dispatch/src/services/batch-offers.js';

// `undal/`, resolved from this file rather than from `process.cwd()`: CI runs vitest with the
// workspace as the working directory, and the migrations live one level above it.
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO = join(ROOT, '..');
const read = (path: string): string => readFileSync(join(REPO, path), 'utf8');

const MIGRATION = read('supabase/migrations/0210_undal_batch_run_sheet.sql');
// The proof is the third assertion of the same rule: it runs against a real database in CI and
// pins the literal numbers, so "the two implementations agree" is checked against something
// that was executed rather than against a string both sides happen to contain.
const PROOF = read('undal/supabase/checks/prove-batch-run-sheet.sql');
const OFFERS = read('supabase/migrations/0181_undal_batch_offers.sql');
const ONE_KITCHEN = read('supabase/migrations/0211_undal_batch_one_kitchen.sql');
const CI = read('.github/workflows/undal-ci.yml');

/* ------------------------------------------------------------------------- */
/* The fixture both sides are asserted against                                */
/* ------------------------------------------------------------------------- */

/** The kitchen: Zindabazar, where most of Sylhet's restaurants are. */
const STORE = { lat: 24.8949, lng: 91.8687 };

/**
 * Three doors at increasing distance, with `position` assigned in reverse.
 *
 * The farthest door is position 1. A sheet sorted by position would drive far, mid, near; the
 * correct sheet drives near, mid, far. Nothing about this fixture can pass by accident, and it
 * is the same fixture — same coordinates, same positions — that the SQL proof inserts.
 */
const input = (): RunSheetInput => ({
  batchId: 'batch-1',
  vehicle: 'motorbike',
  storeLat: STORE.lat,
  storeLng: STORE.lng,
  orders: [
    { orderId: 'order-far', position: 1, dropoffLat: 24.93, dropoffLng: 91.89 },
    { orderId: 'order-mid', position: 2, dropoffLat: 24.91, dropoffLng: 91.88 },
    { orderId: 'order-near', position: 3, dropoffLat: 24.9, dropoffLng: 91.875 },
  ],
});

/* ------------------------------------------------------------------------- */
/* The travel constants                                                       */
/* ------------------------------------------------------------------------- */

describe('the travel constants are read out of the SQL, not restated beside it', () => {
  /** `round((v_leg_km * 3) + 3, 1)` — the same expression the TypeScript computes. */
  function sqlLegExpression(): { perKm: number; overhead: number } {
    const found = /round\(\(v_leg_km \* (\d+)\) \+ (\d+), 1\)/.exec(MIGRATION);
    expect(found, 'the leg-minutes expression is not readable from 0210').toBeTruthy();
    return { perKm: Number(found![1]), overhead: Number(found![2]) };
  }

  it('agrees on minutes per kilometre', () => {
    expect(sqlLegExpression().perKm).toBe(RUN_SHEET_CONSTANTS.townMinutesPerKm);
  });

  it('agrees on the overhead charged at every stop', () => {
    expect(sqlLegExpression().overhead).toBe(RUN_SHEET_CONSTANTS.stopOverheadMinutes);
  });

  it('agrees on the rounding, which is what makes the numbers comparable at all', () => {
    // Both sides round minutes to one decimal. A side that rounded to whole minutes would
    // differ by up to thirty seconds per stop, and over four stops that is a different ETA.
    expect(MIGRATION).toMatch(/round\(\(v_leg_km \* \d+\) \+ \d+, 1\)/);
    expect(legMinutes(1.234)).toBe(Math.round(legMinutes(1.234) * 10) / 10);
  });

  it('computes the same minutes for the same kilometres', () => {
    const { perKm, overhead } = sqlLegExpression();
    for (const km of [0, 0.852, 1.221, 2.442, 3.663]) {
      expect(legMinutes(km)).toBe(Math.round((km * perKm + overhead) * 10) / 10);
    }
  });
});

/* ------------------------------------------------------------------------- */
/* The sequence rule                                                          */
/* ------------------------------------------------------------------------- */

describe('the sequence rule is the same rule in both languages', () => {
  it('orders the doors by distance from the kitchen, then position, then order id', () => {
    // Extracted rather than eyeballed: the SQL `order by` is the rule, and if it stops naming
    // the store's coordinates first then the sheet is being sorted by something else.
    const found = /order by undal\.km_between\(\s*v_store\.lat, v_store\.lng,\s*o\.delivery_lat, o\.delivery_lng\s*\),\s*i\.position, o\.id/.exec(
      MIGRATION,
    );
    expect(found, '0210 no longer orders the doors nearest-first from the kitchen').toBeTruthy();
  });

  it('breaks ties the same way, so an irreproducible sheet cannot happen', () => {
    // Two doors exactly the same distance from the kitchen must still have one answer. The SQL
    // ends with `i.position, o.id`; `dropoffSequence` ends with position then `compareIds`.
    const tied = dropoffSequence(
      [
        { orderId: 'order-b', position: 2, dropoffLat: 24.91, dropoffLng: 91.88 },
        { orderId: 'order-a', position: 2, dropoffLat: 24.91, dropoffLng: 91.88 },
      ],
      STORE.lat,
      STORE.lng,
    );
    expect(tied.map((order) => order.orderId)).toEqual(['order-a', 'order-b']);
    expect(MIGRATION).toMatch(/i\.position, o\.id/);
  });

  it('visits one kitchen for the whole batch, which is what makes the sheet drivable', () => {
    const sheet = buildRunSheet(input());
    expect(sheet.stops.filter((stop) => stop.kind === 'pickup')).toHaveLength(1);
    expect(MIGRATION).toMatch(/'pickup', v_seq, v_seq/);
    // And 0211 is what makes that safe: a batch that crossed two kitchens would have two
    // counters and one pickup stop. `0181` wrote the guard but could not fire it.
    expect(ONE_KITCHEN).toMatch(/v_batch_store := v_store/);
    expect(ONE_KITCHEN).toMatch(/elsif v_store <> v_batch_store then/);
    expect(OFFERS).toMatch(/select status, rider_id, store_id into v_status, v_rider, v_store/);
  });
});

/* ------------------------------------------------------------------------- */
/* The numbers, from the shared fixture                                       */
/* ------------------------------------------------------------------------- */

describe('the sheet both sides build from the shared fixture', () => {
  it('drives near, mid, far — the reverse of the plan position', () => {
    const sheet = buildRunSheet(input());
    expect(sheet.stops.map((stop) => stop.orderId)).toEqual([
      'order-near',
      'order-near',
      'order-mid',
      'order-far',
    ]);
    expect(sheet.stops.map((stop) => stop.position)).toEqual([3, 3, 2, 1]);
  });

  it('carries the kilometres, minutes and arrivals the SQL proof asserts', () => {
    // These are the literal strings `prove-batch-run-sheet.sql` compares against, in the same
    // order. If the TypeScript changes, this fails here and names the SQL; if the SQL changes,
    // the proof fails in CI and names this file.
    const sheet = buildRunSheet(input());
    const rendered = sheet.stops
      .map(
        (stop) =>
          `${stop.seq}|${stop.kind}|${stop.legKm.toFixed(3)}|${stop.legMinutes.toFixed(1)}` +
          `|${stop.arriveByMinutes.toFixed(1)}`,
      )
      .join(',');
    expect(rendered).toBe(
      '1|pickup|0.000|3.0|3.0,2|dropoff|0.852|5.6|8.6,' +
        '3|dropoff|1.221|6.7|15.3,4|dropoff|2.442|10.3|25.6',
    );
    expect(PROOF).toContain(
      "'1|pickup|0.000|3.0|3.0,2|dropoff|0.852|5.6|8.6,3|dropoff|1.221|6.7|15.3,4|dropoff|2.442|10.3|25.6'",
    );
  });

  it('charges the kitchen nothing for the ride to it, on both sides', () => {
    const sheet = buildRunSheet(input());
    expect(sheet.stops[0]!.legKm).toBe(0);
    expect(sheet.stops[0]!.legMinutes).toBe(RUN_SHEET_CONSTANTS.stopOverheadMinutes);
    expect(MIGRATION).toMatch(/v_leg_km := 0;/);
  });

  it('re-measures the legs after a cancellation, and the SQL asserts the same three numbers', () => {
    const reduced = sheetWithoutOrder(buildRunSheet(input()), 'order-mid');
    const last = reduced.stops[2]!;
    expect(last.legKm).toBe(3.663);
    expect(last.legMinutes).toBe(14.0);
    expect(last.arriveByMinutes).toBe(22.6);
    // The proof pins exactly these, so the re-measurement cannot silently differ.
    expect(PROOF).toContain(') = 3.663');
    expect(PROOF).toContain(') = 14.0');
    expect(PROOF).toContain(') = 22.6');
    expect(reduced.totalMinutes).toBe(22.6);
  });

  it('renumbers densely after a cancellation, which is why a skipped row gets no number', () => {
    const reduced = sheetWithoutOrder(buildRunSheet(input()), 'order-mid');
    expect(reduced.stops.map((stop) => stop.seq)).toEqual([1, 2, 3]);
    // 0210 does the same by taking the cancelled door out of the sequence entirely: `seq = null`
    // and a unique constraint that treats nulls as distinct.
    expect(MIGRATION).toMatch(/set state = 'skipped', skipped_at = p_now, seq = null/);
    expect(MIGRATION).toMatch(/row_number\(\) over \(order by l\.seq\)::integer as new_seq/);
  });

  it('closes the sequence in one statement, because row by row trips the unique constraint', () => {
    // Moving the fourth door to 3 while the cancelled third still holds 3 violates
    // `undal_batch_legs_seq_uniq` on the way past. The migration says so, and this asserts it
    // still does it in one UPDATE rather than in a loop that was "fixed" by dropping the index.
    // Sliced from the definition: the name appears in the header comment too, and slicing from
    // there would sweep in `open_run_sheet`'s loop over the doors and report a false failure.
    const renumbering = MIGRATION.slice(
      MIGRATION.indexOf('create or replace function undal.skip_cancelled_legs'),
    );
    expect(renumbering.startsWith('create or replace function undal.skip_cancelled_legs')).toBe(true);
    const loopCount = (renumbering.match(/\bloop\b/g) ?? []).length;
    expect(loopCount, 'the renumbering must not walk the sheet row by row').toBe(0);
    expect(renumbering).toMatch(/update undal\.undal_batch_legs t\s+set seq = running\.new_seq/);
  });
});

/* ------------------------------------------------------------------------- */
/* The refusals                                                               */
/* ------------------------------------------------------------------------- */

describe('every refusal the phone can render has a refusal the server can raise', () => {
  /**
   * `canAdvance` returns a reason rather than throwing, because the caller renders it as a
   * sentence on a phone in the rain. The server raises a named exception for the same four
   * situations. If the two sets diverge the phone says "you can" and the server says "you
   * can't", which is the worst possible disagreement to discover at a doorstep.
   */
  const PARITY: ReadonlyArray<{ reason: string; sql: string }> = [
    { reason: 'unknown_stop', sql: 'RUN_SHEET_NO_LEG' },
    { reason: 'already_done', sql: 'RUN_SHEET_ALREADY_DONE' },
    { reason: 'out_of_sequence', sql: 'RUN_SHEET_OUT_OF_SEQUENCE' },
    { reason: 'before_pickup', sql: 'RUN_SHEET_BEFORE_PICKUP' },
  ];

  it.each(PARITY)('maps $reason to $sql', ({ reason, sql }) => {
    expect(MIGRATION).toContain(`'${sql}'`);
    // And the TypeScript really can produce that reason.
    const sheet = buildRunSheet(input());
    const produced = [
      canAdvance(sheet, new Set(), 99),
      canAdvance(sheet, new Set([1]), 1),
      canAdvance(sheet, new Set(), 3),
      canAdvance(
        {
          ...sheet,
          // Renumbered, or seq 1 is not on the sheet at all and the reason is `unknown_stop`
          // rather than the one under test.
          stops: sheet.stops
            .filter((stop) => stop.kind === 'dropoff')
            .map((stop, index) => ({ ...stop, seq: index + 1 })),
        },
        new Set(),
        1,
      ),
    ].map((verdict) => (verdict.ok ? null : verdict.reason));
    expect(produced).toContain(reason);
  });

  it('has no TypeScript reason the SQL cannot raise', () => {
    const reasons = new Set(
      [
        canAdvance(buildRunSheet(input()), new Set(), 99),
        canAdvance(buildRunSheet(input()), new Set([1]), 1),
        canAdvance(buildRunSheet(input()), new Set(), 3),
      ]
        .filter((verdict) => !verdict.ok)
        .map((verdict) => (verdict as { reason: string }).reason),
    );
    for (const reason of reasons) {
      expect(PARITY.map((pair) => pair.reason)).toContain(reason);
    }
  });

  it('refuses a door whose order is not delivered, which the phone cannot know', () => {
    // The server knows the order's status and the phone does not, so this refusal exists only
    // in SQL. It is the one that stops a tap moving a payout.
    expect(MIGRATION).toContain("'RUN_SHEET_ORDER_NOT_DELIVERED'");
    expect(MIGRATION).toMatch(/if v_order\.status <> 'delivered' then/);
  });

  it('finds the kitchen by kind rather than assuming it is stop 1', () => {
    // Both sides, the same way: a sheet whose pickup row was lost must refuse the door instead
    // of reading the missing row as a completed pickup.
    expect(MIGRATION).toMatch(/where l\.batch_id = p_batch_id and l\.kind = 'pickup' and l\.state = 'done'/);
    const orphaned = {
      ...buildRunSheet(input()),
      stops: buildRunSheet(input())
        .stops.filter((stop) => stop.kind === 'dropoff')
        .map((stop, index) => ({ ...stop, seq: index + 1 })),
    };
    expect(canAdvance(orphaned, new Set(), 1)).toEqual({ ok: false, reason: 'before_pickup' });
  });
});

/* ------------------------------------------------------------------------- */
/* The money                                                                  */
/* ------------------------------------------------------------------------- */

describe('what the batch pays is one rule, written where each side needs it', () => {
  it('is the whole delivery fee plus the bonus, on both sides', () => {
    expect(riderShareOf({ rider_bonus_poisha: 500, delivery_fee_poisha: 7000 })).toBe(7500);
    expect(MIGRATION).toMatch(
      /o\.delivery_fee_poisha \+ o\.rider_bonus_poisha as rider_share_poisha/,
    );
  });

  it('compares the sum against the number frozen when the rider accepted', () => {
    // `offer_batch` froze `payout_poisha` so the figure a rider says yes to is the figure the
    // receipt shows. Reconciling is what notices that an order's economics moved afterwards.
    expect(MIGRATION).toMatch(/f\.payout_poisha = m\.total/);
    expect(MIGRATION).toMatch(/where s\.status <> 'cancelled'/);
    expect(OFFERS).toMatch(/payout_poisha integer not null default 0 check \(payout_poisha >= 0\)/);
  });

  it('keeps the cancelled door on the sheet, because the row is the record', () => {
    // Deleting it would lose the fact that a rider was asked to carry that bag, and a dispute
    // about that rider's earnings is eventually a question about that fact.
    expect(MIGRATION).toMatch(/planned_seq   integer not null check \(planned_seq between 1 and 4\)/);
    expect(MIGRATION).toMatch(/state = 'skipped', skipped_at = p_now/);
    expect(MIGRATION).not.toMatch(/delete from undal\.undal_batch_legs/);
  });
});

/* ------------------------------------------------------------------------- */
/* Registration — the defect this response found                              */
/* ------------------------------------------------------------------------- */

describe('every proof in the tree is executed by a workflow', () => {
  const CHECKS = join(REPO, 'undal', 'supabase', 'checks');
  // Everything in `checks/` is a proof except `launch-signals.sql`, which its own header
  // documents as the read-only half of the launch check: it writes nothing and is run against
  // the production database by `scripts/launch-check.mjs`, not by CI. Note `prove.sql` itself
  // has no hyphen, so a `startsWith('prove-')` filter silently drops the oldest proof in the
  // tree — which is the same mistake as not registering a proof, only quieter.
  const proofs = readdirSync(CHECKS)
    .filter((file) => file.endsWith('.sql') && file !== 'launch-signals.sql')
    .sort();

  /**
   * Proofs that exist and are registered nowhere, found in Response 47 by running all of them
   * against a real PostgreSQL locally. Every one of these fails when it is executed, for the
   * reason recorded beside its name, so registering it would turn CI red — and a red gate that
   * nobody can act on is worse than a written-down backlog.
   *
   * `docs/undal/09-response-log.md` R47 carries the same list with the full error text. The
   * point of naming them here is that the list cannot grow: a new proof that no workflow runs
   * fails this test, which is how `prove-batch-offers.sql` came to be written in Response 36,
   * asserted a guard that could not fire, and went on not being executed for eleven responses.
   */
  const NOT_YET_REGISTERED: Readonly<Record<string, string>> = {
    'prove-capacity.sql': 'enum undal_order_status has no "accepted"',
    'prove-cart-selections.sql': 'the line does not store the summed price',
    'prove-courier.sql': 'the PIN is readable before the food leaves the shop',
    'prove-customer-surface.sql': 'enum undal_store_type has no "restaurants"',
    'prove-demand-forecast.sql': 'a cancelled order still counts as demand',
    'prove-discovery.sql': 'no correction is offered for a misspelling with no results',
    'prove-fare-matrix.sql': 'missing FROM-clause entry for table "undal"',
    'prove-fleet-map.sql': 'undal_riders has no "lat" column',
    'prove-governance.sql': 'undal_audit_log.entity_id is left null by the fixture',
    'prove-menu-variants.sql': 'an option in an open cart cannot be removed',
    'prove-onboarding.sql': 'role changes require an admin',
    'prove-order-lifecycle.sql': 'a refund exceeds the order total in the fixture',
    'prove-penalties.sql': 'column reference "amount_poisha" is ambiguous',
    'prove-referral-and-clock.sql': 'column "p_uid" does not exist',
    'prove-reliability.sql': 'a released lease is not immediately available',
    'prove-substitutions.sql': 'only the kitchen may substitute a dish',
    'prove-support-threads.sql': 'column reference "id" is ambiguous',
    'prove-vendor-console.sql': 'a pause with no return time is accepted',
  };

  it('registers both halves of the batch surface', () => {
    expect(CI).toContain('checks/prove-batch-run-sheet.sql');
    expect(CI).toContain('checks/prove-batch-offers.sql');
  });

  it('has no unregistered proof outside the written-down backlog', () => {
    const unregistered = proofs.filter((proof) => !CI.includes(`checks/${proof}`));
    expect(unregistered.sort()).toEqual(Object.keys(NOT_YET_REGISTERED).sort());
  });

  it('keeps the backlog honest: every entry is a proof that exists', () => {
    for (const name of Object.keys(NOT_YET_REGISTERED)) {
      expect(proofs, `${name} is listed as unregistered but is not in the tree`).toContain(name);
    }
  });

  it('counts the proofs it can see, so an empty scan cannot pass', () => {
    // A test that compares two empty lists passes. Asserting the size is what stops a rename of
    // the checks directory from silently turning this into a no-op.
    expect(proofs.length).toBeGreaterThanOrEqual(43);
    expect(proofs).toContain('prove.sql');
    expect(proofs).not.toContain('launch-signals.sql');
    expect(Object.keys(NOT_YET_REGISTERED)).toHaveLength(18);
  });
});

/* ------------------------------------------------------------------------- */
/* A proof that passes must leave nothing behind                              */
/* ------------------------------------------------------------------------- */

/**
 * `psql --single-transaction` rolls back on failure and **commits on success**, so a proof
 * that passes leaves every row it did not delete in the database the next proof step runs
 * against. "CI's database is ephemeral" is true of the job and false of the step.
 *
 * That is not a hypothetical. R47 registered `prove-batch-run-sheet.sql` and
 * `prove-batch-offers.sql` in one step; the first accepts three batches, `accept_batch`
 * writes one `batch.accepted` event per order, and `undal_dispatch_events.order_id` is
 * `on delete set null` — so deleting the fixture orders *orphaned* the events instead of
 * removing them. The second proof counts `where event = 'batch.accepted'` across the whole
 * table and expects two. It failed on real Postgres with "each order in the batch must get
 * its own accepted event" while passing in isolation, which is the signature of a proof
 * that pollutes: green alone, red in sequence, and the red file is somebody else's.
 *
 * Eight proofs already leak, so the rule is a ratchet rather than a gate: the set below is
 * pinned, a new proof may not join it, and fixing one requires editing this list — which is
 * the point, because the edit is the record.
 */
describe('a proof that passes leaves nothing for the next proof to trip over', () => {
  const registered = [
    ...new Set(
      [...CI.matchAll(/supabase\/checks\/([A-Za-z0-9_.-]+\.sql)/g)]
        .map((match) => match[1])
        .filter((name): name is string => name !== undefined),
    ),
  ];

  /** Tables a proof inserts into but never deletes from, read out of its own SQL. */
  function leaks(name: string): string[] {
    const sql = read(`undal/supabase/checks/${name}`);
    const inserted = new Set(
      [...sql.matchAll(/insert\s+into\s+undal\.(\w+)/gi)].map((m) => (m[1] ?? '').toLowerCase()),
    );
    const deleted = new Set(
      [...sql.matchAll(/delete\s+from\s+undal\.(\w+)/gi)].map((m) => (m[1] ?? '').toLowerCase()),
    );
    return [...inserted].filter((table) => !deleted.has(table)).sort();
  }

  /** The proofs that leaked before this rule existed. Grandfathered, not excused. */
  const GRANDFATHERED: Readonly<Record<string, readonly string[]>> = {
    'prove.sql': ['undal_ledger', 'undal_orders', 'undal_stores'],
    'prove-identity.sql': ['undal_audit_log'],
    'prove-brain.sql': ['undal_order_status_history'],
    'prove-rls.sql': ['undal_ledger', 'undal_orders', 'undal_profiles', 'undal_stores'],
    'prove-vouchers.sql': ['undal_profiles', 'undal_stores'],
    'prove-fraud.sql': ['undal_profiles', 'undal_rider_penalties'],
    'prove-onboarding-flow.sql': ['undal_invoices', 'undal_profiles'],
    'prove-batch-offers.sql': ['undal_orders', 'undal_stores'],
  };

  it('finds the proofs the workflow runs, so an empty scan cannot pass', () => {
    expect(registered.length).toBeGreaterThanOrEqual(25);
    expect(registered).toContain('prove-batch-run-sheet.sql');
    expect(registered).toContain('prove-batch-offers.sql');
  });

  it('lets no registered proof leak a table nobody wrote down', () => {
    for (const name of registered) {
      const found = leaks(name);
      const allowed = [...(GRANDFATHERED[name] ?? [])];
      const extra = found.filter((table) => !allowed.includes(table));
      expect(extra, `${name} inserts into ${extra.join(', ')} and never deletes from it`).toEqual([]);
    }
  });

  it('keeps the ratchet honest: a fixed proof has to be taken off the list', () => {
    // The other direction. A grandfathered entry whose proof now cleans up after itself is a
    // list that lies, and the next person to read it will believe a leak is still there.
    for (const [name, tables] of Object.entries(GRANDFATHERED)) {
      expect(registered, `${name} is grandfathered but no longer registered`).toContain(name);
      const found = leaks(name);
      const stale = tables.filter((table) => !found.includes(table));
      expect(stale, `${name} now deletes from ${stale.join(', ')} — remove it from the list`).toEqual([]);
    }
  });

  it('is not one of the leakers itself', () => {
    // The proof this response added, asserted separately because a ratchet that grandfathered
    // its own author would be a rule written to be broken.
    expect(leaks('prove-batch-run-sheet.sql')).toEqual([]);
  });

  it('deletes the events a batch accept writes, before the orders they point at', () => {
    const sql = read('undal/supabase/checks/prove-batch-run-sheet.sql');
    expect(sql).toContain('delete from undal.undal_dispatch_events');
    // `order_id` is `on delete set null`, so this delete only works while the orders are still
    // there: the statement has to come first, and the assertion is on the order of the two.
    const events = sql.indexOf('delete from undal.undal_dispatch_events');
    const orders = sql.indexOf('delete from undal.undal_orders');
    expect(events).toBeGreaterThan(-1);
    expect(orders).toBeGreaterThan(-1);
    expect(events, 'the events must be deleted before the orders they reference').toBeLessThan(orders);
  });
});
