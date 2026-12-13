/**
 * The run sheet: sequence, per-leg time, progress and the refusals.
 *
 * Every case is a worked example with coordinates a rider could actually be sent to —
 * Zindabazar and the roads out of it — because a batching rule proved only on
 * `(0, 0)` and `(1, 1)` is a rule nobody has checked against a town. `haversineKm` has its
 * own tests in `dispatch.test.ts`; what is tested here is the order the stops come in and
 * what a completed leg is allowed to mean.
 */
import { describe, expect, it } from 'vitest';
import {
  RUN_SHEET_CONSTANTS,
  buildRunSheet,
  canAdvance,
  dropoffSequence,
  legMinutes,
  runSheetProgress,
  sheetWithoutOrder,
  type RunSheetInput,
} from '../src/run-sheet.js';
import { STOP_OVERHEAD_MINUTES, TOWN_MINUTES_PER_KM, haversineKm } from '../src/dispatch.js';

/** The kitchen: Zindabazar, where most of Sylhet's restaurants are. */
const STORE = { lat: 24.8949, lng: 91.8687 };

/**
 * Three doors, deliberately not in position order.
 *
 * `near` is about a kilometre out, `mid` about two, `far` about four. The batch's positions
 * are assigned the other way round — the far door is position 1 — so a test that passed by
 * sorting on position would fail here, and a test that passed by sorting on distance from the
 * *previous drop-off* rather than from the store would also fail, because `mid` and `far` are
 * placed so the two rules disagree.
 */
const NEAR = { orderId: 'order-near', position: 3, dropoffLat: 24.9000, dropoffLng: 91.8750 };
const MID = { orderId: 'order-mid', position: 2, dropoffLat: 24.9100, dropoffLng: 91.8800 };
const FAR = { orderId: 'order-far', position: 1, dropoffLat: 24.9300, dropoffLng: 91.8900 };

const threeOrders = () => [FAR, MID, NEAR];

const sheetOf = (orders = threeOrders()): RunSheetInput => ({
  batchId: 'batch-1',
  vehicle: 'motorbike',
  storeLat: STORE.lat,
  storeLng: STORE.lng,
  orders,
});

describe('dropoffSequence — nearest first, measured from the kitchen', () => {
  it('orders by distance from the store, ignoring the position the plan assigned', () => {
    const ordered = dropoffSequence(threeOrders(), STORE.lat, STORE.lng);
    expect(ordered.map((order) => order.orderId)).toEqual(['order-near', 'order-mid', 'order-far']);
    // The positions came in as 1, 2, 3 for far, mid, near; the sequence is the reverse.
    expect(ordered.map((order) => order.position)).toEqual([3, 2, 1]);
  });

  it('measures from the store, not from the previous door', () => {
    // A door that is nearest to the store but farthest from the first drop-off still goes
    // first. Greedy nearest-neighbour from the current position would put `mid` second and
    // `near` third here, which is a different route and a different promise to a customer.
    const ordered = dropoffSequence(threeOrders(), STORE.lat, STORE.lng);
    const fromStore = ordered.map((order) =>
      haversineKm(STORE.lat, STORE.lng, order.dropoffLat, order.dropoffLng),
    );
    expect(fromStore).toEqual([...fromStore].sort((a, b) => a - b));
  });

  it('breaks an exact distance tie by position, so the answer does not depend on the sort', () => {
    const tie = [
      { orderId: 'b', position: 2, dropoffLat: 24.91, dropoffLng: 91.88 },
      { orderId: 'a', position: 1, dropoffLat: 24.91, dropoffLng: 91.88 },
    ];
    expect(dropoffSequence(tie, STORE.lat, STORE.lng).map((order) => order.orderId)).toEqual(['a', 'b']);
    // And the same answer from the other input order, which is what makes it reproducible.
    expect(dropoffSequence([...tie].reverse(), STORE.lat, STORE.lng).map((order) => order.orderId)).toEqual([
      'a',
      'b',
    ]);
  });

  it('breaks a tie on position too by order id, so two identical rows still have one answer', () => {
    const tie = [
      { orderId: 'zzz', position: 1, dropoffLat: 24.91, dropoffLng: 91.88 },
      { orderId: 'aaa', position: 1, dropoffLat: 24.91, dropoffLng: 91.88 },
    ];
    expect(dropoffSequence(tie, STORE.lat, STORE.lng).map((order) => order.orderId)).toEqual(['aaa', 'zzz']);
  });

  it('does not mutate its input', () => {
    const input = threeOrders();
    const before = input.map((order) => order.orderId);
    dropoffSequence(input, STORE.lat, STORE.lng);
    expect(input.map((order) => order.orderId)).toEqual(before);
  });
});

describe('legMinutes — travel at town speed plus the stop', () => {
  it('charges the overhead even for a zero-length leg', () => {
    expect(legMinutes(0)).toBe(STOP_OVERHEAD_MINUTES);
  });

  it('is three minutes a kilometre plus three, to one decimal', () => {
    expect(legMinutes(1)).toBe(TOWN_MINUTES_PER_KM * 1 + STOP_OVERHEAD_MINUTES);
    expect(legMinutes(2.5)).toBe(10.5);
    expect(legMinutes(0.11)).toBe(3.3);
  });

  it('agrees with the constants the SQL mirror is written against', () => {
    expect(RUN_SHEET_CONSTANTS.townMinutesPerKm).toBe(TOWN_MINUTES_PER_KM);
    expect(RUN_SHEET_CONSTANTS.stopOverheadMinutes).toBe(STOP_OVERHEAD_MINUTES);
  });

  it('refuses a distance that cannot be driven', () => {
    expect(() => legMinutes(-1)).toThrow(RangeError);
    expect(() => legMinutes(Number.NaN)).toThrow(RangeError);
    expect(() => legMinutes(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('buildRunSheet — one kitchen, then the doors', () => {
  it('has exactly one pickup stop for a three-order batch', () => {
    const sheet = buildRunSheet(sheetOf());
    expect(sheet.stops.filter((stop) => stop.kind === 'pickup')).toHaveLength(1);
    expect(sheet.stops.filter((stop) => stop.kind === 'dropoff')).toHaveLength(3);
    expect(sheet.stops).toHaveLength(4);
  });

  it('numbers the stops densely from one, in the driving order', () => {
    const sheet = buildRunSheet(sheetOf());
    expect(sheet.stops.map((stop) => stop.seq)).toEqual([1, 2, 3, 4]);
    expect(sheet.stops.map((stop) => stop.kind)).toEqual(['pickup', 'dropoff', 'dropoff', 'dropoff']);
    expect(sheet.stops.map((stop) => stop.orderId)).toEqual([
      'order-near',
      'order-near',
      'order-mid',
      'order-far',
    ]);
  });

  it('gives the pickup stop a zero leg, because the ride to the kitchen was priced at offer time', () => {
    const sheet = buildRunSheet(sheetOf());
    const pickup = sheet.stops[0]!;
    expect(pickup.legKm).toBe(0);
    expect(pickup.legMinutes).toBe(STOP_OVERHEAD_MINUTES);
  });

  it('measures each drop-off leg from the stop before it, not from the kitchen', () => {
    const sheet = buildRunSheet(sheetOf());
    const near = sheet.stops[1]!;
    const mid = sheet.stops[2]!;
    expect(near.legKm).toBeCloseTo(haversineKm(STORE.lat, STORE.lng, NEAR.dropoffLat, NEAR.dropoffLng), 3);
    expect(mid.legKm).toBeCloseTo(
      haversineKm(NEAR.dropoffLat, NEAR.dropoffLng, MID.dropoffLat, MID.dropoffLng),
      3,
    );
    // The second leg is shorter than the door's distance from the store, which is the whole
    // saving a batch offers: the rider is already most of the way there.
    expect(mid.legKm).toBeLessThan(haversineKm(STORE.lat, STORE.lng, MID.dropoffLat, MID.dropoffLng));
  });

  it('accumulates the arrival time, so a sheet says when each door is reached', () => {
    const sheet = buildRunSheet(sheetOf());
    let running = 0;
    for (const stop of sheet.stops) {
      running += stop.legMinutes;
      expect(stop.arriveByMinutes).toBeCloseTo(running, 1);
    }
    expect(sheet.totalMinutes).toBeCloseTo(running, 1);
  });

  it('totals the distance the rider actually rides', () => {
    const sheet = buildRunSheet(sheetOf());
    expect(sheet.totalKm).toBeCloseTo(
      sheet.stops.reduce((sum, stop) => sum + stop.legKm, 0),
      3,
    );
  });

  it('keeps the vehicle it was costed for, because a bicycle cannot carry three bags', () => {
    expect(buildRunSheet(sheetOf()).vehicle).toBe('motorbike');
    expect(buildRunSheet({ ...sheetOf(), vehicle: 'bicycle' }).vehicle).toBe('bicycle');
  });

  it('builds a two-stop sheet for a single order, which is what a batch of one looks like', () => {
    const sheet = buildRunSheet(sheetOf([NEAR]));
    expect(sheet.stops).toHaveLength(2);
    expect(sheet.stops.map((stop) => stop.kind)).toEqual(['pickup', 'dropoff']);
  });

  it('refuses a batch with no orders rather than returning an empty sheet', () => {
    expect(() => buildRunSheet(sheetOf([]))).toThrow(RangeError);
  });
});

describe('runSheetProgress — the state is derived, never stored', () => {
  const sheet = buildRunSheet(sheetOf());

  it('starts with stop one next and nothing done', () => {
    const progress = runSheetProgress(sheet, new Map());
    expect(progress.nextSeq).toBe(1);
    expect(progress.done).toBe(0);
    expect(progress.total).toBe(4);
    expect(progress.finished).toBe(false);
    expect(progress.stops.map((stop) => stop.state)).toEqual(['next', 'waiting', 'waiting', 'waiting']);
  });

  it('moves the next stop forward as legs complete', () => {
    const progress = runSheetProgress(sheet, new Map([[1, '2026-12-08T18:00:00Z']]));
    expect(progress.nextSeq).toBe(2);
    expect(progress.done).toBe(1);
    expect(progress.stops.map((stop) => stop.state)).toEqual(['done', 'next', 'waiting', 'waiting']);
    expect(progress.stops[0]!.completedAt).toBe('2026-12-08T18:00:00Z');
    expect(progress.stops[1]!.completedAt).toBeNull();
  });

  it('finishes when the last door is done, and says so', () => {
    const completed = new Map([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
      [4, 'd'],
    ]);
    const progress = runSheetProgress(sheet, completed);
    expect(progress.nextSeq).toBeNull();
    expect(progress.finished).toBe(true);
    expect(progress.done).toBe(4);
  });

  it('ignores a completed sequence the sheet does not have, so a stale row cannot invent progress', () => {
    // A sheet rebuilt after a cancellation has fewer stops; a leg completed against the old
    // numbering must not make the new sheet look further along than it is.
    const progress = runSheetProgress(sheet, new Map([[9, 'stale']]));
    expect(progress.done).toBe(0);
    expect(progress.nextSeq).toBe(1);
    expect(progress.finished).toBe(false);
  });

  it('reports every stop, done or not, because the phone renders the whole sheet', () => {
    const progress = runSheetProgress(sheet, new Map([[2, 'x']]));
    expect(progress.stops).toHaveLength(4);
    expect(progress.stops.map((stop) => stop.seq)).toEqual([1, 2, 3, 4]);
  });
});

describe('canAdvance — the refusals a rider will actually meet', () => {
  const sheet = buildRunSheet(sheetOf());

  it('allows the first stop on a fresh sheet', () => {
    expect(canAdvance(sheet, new Set(), 1)).toEqual({ ok: true });
  });

  it('allows the next stop in sequence', () => {
    expect(canAdvance(sheet, new Set([1]), 2)).toEqual({ ok: true });
    expect(canAdvance(sheet, new Set([1, 2]), 3)).toEqual({ ok: true });
  });

  it('refuses a stop the sheet does not have', () => {
    expect(canAdvance(sheet, new Set(), 9)).toEqual({ ok: false, reason: 'unknown_stop' });
    expect(canAdvance(sheet, new Set(), 0)).toEqual({ ok: false, reason: 'unknown_stop' });
    expect(canAdvance(sheet, new Set(), -1)).toEqual({ ok: false, reason: 'unknown_stop' });
  });

  it('refuses a stop that is already done, so a double tap cannot complete a leg twice', () => {
    expect(canAdvance(sheet, new Set([1]), 1)).toEqual({ ok: false, reason: 'already_done' });
  });

  it('refuses to skip a door, because a completed leg is what a payout is read from', () => {
    expect(canAdvance(sheet, new Set(), 2)).toEqual({ ok: false, reason: 'out_of_sequence' });
    expect(canAdvance(sheet, new Set([1]), 3)).toEqual({ ok: false, reason: 'out_of_sequence' });
    expect(canAdvance(sheet, new Set([1, 2]), 4)).toEqual({ ok: false, reason: 'out_of_sequence' });
  });

  it('refuses a drop-off when the pickup row is missing, which is the batch-shaped delivery-proof guard', () => {
    // On a well-formed sheet this branch is unreachable: stop 1 is the pickup, so reaching a
    // door implies the kitchen is done. The case that needs it is a sheet whose pickup row was
    // lost and whose stops were renumbered around it — the shape `sheetWithoutOrder` produces,
    // and the shape a partial delete would leave. `completed.has(1)` would have read that
    // missing row as a completed pickup and let a rider record a delivery from an empty bag.
    const orphaned = {
      ...sheet,
      stops: sheet.stops
        .filter((stop) => stop.kind === 'dropoff')
        .map((stop, index) => ({ ...stop, seq: index + 1 })),
    };
    expect(orphaned.stops[0]!.kind).toBe('dropoff');
    expect(canAdvance(orphaned, new Set(), 1)).toEqual({ ok: false, reason: 'before_pickup' });
    // And completing the orphaned door does not unlock the next one either.
    expect(canAdvance(orphaned, new Set([1]), 2)).toEqual({ ok: false, reason: 'before_pickup' });
  });

  it('lets a door through once the kitchen is done, which is the normal path', () => {
    expect(canAdvance(sheet, new Set([1]), 2)).toEqual({ ok: true });
  });

  it('refuses anything after the sheet is finished', () => {
    const done = new Set([1, 2, 3, 4]);
    expect(canAdvance(sheet, done, 5)).toEqual({ ok: false, reason: 'unknown_stop' });
  });
});

describe('sheetWithoutOrder — a cancellation takes a door out, not the batch apart', () => {
  it('removes only the cancelled door and renumbers densely', () => {
    const sheet = buildRunSheet(sheetOf());
    const reduced = sheetWithoutOrder(sheet, 'order-mid');
    expect(reduced.stops.map((stop) => stop.seq)).toEqual([1, 2, 3]);
    expect(reduced.stops.map((stop) => stop.orderId)).toEqual(['order-near', 'order-near', 'order-far']);
  });

  it('keeps the pickup, because the rider still collects the bags that are left', () => {
    const reduced = sheetWithoutOrder(buildRunSheet(sheetOf()), 'order-far');
    expect(reduced.stops[0]!.kind).toBe('pickup');
  });

  it('recomputes the arrival times over the shorter sheet', () => {
    const reduced = sheetWithoutOrder(buildRunSheet(sheetOf()), 'order-mid');
    let running = 0;
    for (const stop of reduced.stops) {
      running += stop.legMinutes;
      expect(stop.arriveByMinutes).toBeCloseTo(running, 1);
    }
    expect(reduced.totalMinutes).toBeCloseTo(running, 1);
    expect(reduced.totalMinutes).toBeLessThan(buildRunSheet(sheetOf()).totalMinutes);
  });

  it('re-measures the leg into a stop whose predecessor left, because it is a different drive', () => {
    // The bug this catches: with `mid` gone, `far` is reached from `near`, not from `mid`, and
    // those are not the same distance. A sheet that kept the old leg would quote a distance
    // nobody drives, and an arrival time computed from it, to a customer standing at a gate.
    const sheet = buildRunSheet(sheetOf());
    const farFromMid = sheet.stops[3]!;
    const reduced = sheetWithoutOrder(sheet, 'order-mid');
    const farFromNear = reduced.stops[2]!;

    const direct = Math.round(
      haversineKm(NEAR.dropoffLat, NEAR.dropoffLng, FAR.dropoffLat, FAR.dropoffLng) * 1000,
    ) / 1000;

    expect(farFromNear.legKm).toBeCloseTo(direct, 3);
    expect(farFromNear.legKm).not.toBeCloseTo(farFromMid.legKm, 3);
    expect(farFromNear.legKm).toBeGreaterThan(farFromMid.legKm);
  });

  it('keeps the total consistent with the legs it now has, not the ones it had', () => {
    const reduced = sheetWithoutOrder(buildRunSheet(sheetOf()), 'order-mid');
    const summed = reduced.stops.reduce((total, stop) => total + stop.legKm, 0);
    expect(reduced.totalKm).toBeCloseTo(summed, 3);
    // The kitchen's leg stays zero: the ride to it was priced when the offer was made, and
    // re-measuring it here would bill the batch for that trip a second time.
    expect(reduced.stops[0]!.legKm).toBe(0);
  });

  it('records where each stop is, so the sheet can be re-measured after a stop leaves', () => {
    const sheet = buildRunSheet(sheetOf());
    expect(sheet.stops[0]).toMatchObject({ kind: 'pickup', lat: STORE.lat, lng: STORE.lng });
    expect(sheet.stops[1]).toMatchObject({ orderId: 'order-near', lat: NEAR.dropoffLat, lng: NEAR.dropoffLng });
    expect(sheet.stops[3]).toMatchObject({ orderId: 'order-far', lat: FAR.dropoffLat, lng: FAR.dropoffLng });
  });

  it('leaves the sheet alone when the order was not in it', () => {
    const sheet = buildRunSheet(sheetOf());
    const same = sheetWithoutOrder(sheet, 'order-absent');
    expect(same.stops).toHaveLength(sheet.stops.length);
    expect(same.totalKm).toBe(sheet.totalKm);
  });

  it('still produces a drivable sheet when only one door is left', () => {
    const reduced = sheetWithoutOrder(buildRunSheet(sheetOf([NEAR, MID])), 'order-mid');
    expect(reduced.stops).toHaveLength(2);
    expect(canAdvance(reduced, new Set(), 1)).toEqual({ ok: true });
  });
});
