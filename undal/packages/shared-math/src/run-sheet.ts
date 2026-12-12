/**
 * The run sheet: a batch turned into the order a rider actually drives it.
 *
 * ### What was missing
 *
 * `0181` lets the platform plan a batch, offer it, and have a rider accept it. `accept_batch`
 * returns the orders. And then nothing: no row anywhere recorded which stop the rider had
 * reached, so a rider carrying three orders had a `position` per order and no sequence, no
 * per-leg time, and no way for the platform to answer "where is the second leg?". The offer
 * knew the shape of the trip; nobody kept it.
 *
 * This module is the shape, as a pure function, and `0210` is the same shape as rows.
 *
 * ### The two rules that must not drift
 *
 *   1. **One pickup stop for the whole batch.** Every order in a batch came from the same
 *      kitchen — `planBatches` rejects a candidate from a different store with
 *      `different_store` — so the counter is visited once. Counting a pickup per order would
 *      tell a rider to queue twice at one window, which is what `buildPlan`'s comment records
 *      as the mistake it avoided.
 *   2. **Nearest drop-off first, measured from the store.** The shortest remaining leg is
 *      served next. That is both the shorter total route and the fairer one: nobody's food
 *      rides past their own street on the way to somebody else's.
 *
 * Both are also expressed in SQL by `undal.open_run_sheet`, because the sheet is opened by a
 * database function on accept and cannot call into this package. Two implementations of one
 * rule is exactly the drift `14-handover.md` §4 warns about, so
 * `test/run-sheet-parity.test.ts` pins them together: the same fixture coordinates must
 * produce the same stop order in both, and the travel constants must appear in the migration
 * with the same values. A parity test is weaker than one implementation, and one
 * implementation is not available here — a Worker cannot run inside a `security definer`
 * function — so the next best thing is a test that fails when they disagree.
 *
 * ### Why progress is derived and not stored
 *
 * `runSheetProgress` takes the completed sequence numbers and returns the state of every
 * stop. The database stores which legs are done; *what that means* — which stop is next,
 * whether the sheet is finished, whether a drop-off is waiting on its pickup — is computed.
 * A stored "current stop" column is a second copy of a fact that can disagree with the first,
 * and the disagreement is only ever noticed by a rider standing at the wrong door.
 */
import { STOP_OVERHEAD_MINUTES, TOWN_MINUTES_PER_KM, haversineKm } from './dispatch.js';
import type { VehicleMode } from './fare.js';

/* ------------------------------------------------------------------------- */
/* The shape                                                                  */
/* ------------------------------------------------------------------------- */

/** Kilometres are kept to three decimals: a metre is below anything a rider can act on. */
function roundKm(km: number): number {
  return Math.round(km * 1000) / 1000;
}

/** Minutes are kept to one decimal, which is six seconds — below what a phone shows. */
function roundMinutes(minutes: number): number {
  return Math.round(minutes * 10) / 10;
}

/**
 * One order's place in a batch, as the offer recorded it.
 *
 * `position` is `undal_batch_offer_items.position` — 1 to 3, unique per batch, and the order
 * the plan put the orders in. It is *not* the driving order: position 3 can be dropped before
 * position 2 if it is nearer, which is the whole point of rule 2 above.
 */
export interface RunSheetOrder {
  readonly orderId: string;
  readonly position: number;
  readonly dropoffLat: number;
  readonly dropoffLng: number;
}

/** The batch a sheet is opened for. */
export interface RunSheetInput {
  readonly batchId: string;
  readonly vehicle: VehicleMode;
  /** The kitchen, once: every order in a batch came from here. */
  readonly storeLat: number;
  readonly storeLng: number;
  readonly orders: readonly RunSheetOrder[];
}

/** One stop on the sheet. */
export interface RunSheetStop {
  /** The driving order, 1-based and dense: 1, 2, 3 … with no gaps. */
  readonly seq: number;
  readonly kind: 'pickup' | 'dropoff';
  readonly orderId: string;
  /** The offer item's position. The pickup stop carries the first order's. */
  readonly position: number;
  /** Where this stop is: the kitchen's coordinates for `seq` 1, the door's for the rest. */
  readonly lat: number;
  readonly lng: number;
  /** Kilometres from the previous stop; for `seq` 1, from the kitchen. */
  readonly legKm: number;
  /** Minutes for this leg alone: travel plus the stop's own overhead. */
  readonly legMinutes: number;
  /** Minutes from the start of the sheet until this stop is reached. */
  readonly arriveByMinutes: number;
}

/** The whole sheet. */
export interface RunSheet {
  readonly batchId: string;
  readonly vehicle: VehicleMode;
  readonly stops: readonly RunSheetStop[];
  readonly totalKm: number;
  readonly totalMinutes: number;
}

/** What has been done, and what that means for every stop. */
export interface RunSheetProgress {
  readonly stops: readonly RunSheetProgressStop[];
  /** The first stop not yet done, or `null` when the sheet is finished. */
  readonly nextSeq: number | null;
  readonly done: number;
  readonly total: number;
  readonly finished: boolean;
}

export interface RunSheetProgressStop extends RunSheetStop {
  readonly state: 'done' | 'next' | 'waiting';
  readonly completedAt: string | null;
}

/* ------------------------------------------------------------------------- */
/* The sequence                                                               */
/* ------------------------------------------------------------------------- */

/**
 * The drop-off order: nearest first, measured from the kitchen.
 *
 * Exported separately from `buildRunSheet` because the SQL mirror is an `order by` over
 * exactly this expression, and the parity test compares the two against one fixture rather
 * than comparing whole sheets.
 *
 * Ties are broken by `position`, then by `orderId`. Without a tiebreak, two drop-offs the
 * same distance from the store would be ordered by whatever the sort implementation felt
 * like, and the sheet in TypeScript would not match the sheet in Postgres — a difference
 * nobody could reproduce, which is the worst kind.
 */
/**
 * The last tiebreak: compare two order ids by code point.
 *
 * Not `localeCompare`. The SQL mirror ends its `order by` with the uuid itself, and Postgres
 * compares uuids as sixteen bytes. A locale-aware comparison can give punctuation a lower
 * weight than a letter, so under some collations two ids differing only around a hyphen would
 * order one way here and the other way there — a sheet that differs between TypeScript and
 * Postgres for no reason anyone could find.
 *
 * Code points do agree with Postgres for canonical lowercase uuids: the hyphens sit at the same
 * four positions in both ids, and ASCII orders `0`-`9` before `a`-`f`, which is the same order
 * their byte values have. So the two comparisons are the same comparison, which is the only
 * reason a tiebreak written twice is safe to write twice.
 */
export function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function dropoffSequence(orders: readonly RunSheetOrder[], storeLat: number, storeLng: number): readonly RunSheetOrder[] {
  return [...orders].sort((a, b) => {
    const byDistance =
      haversineKm(storeLat, storeLng, a.dropoffLat, a.dropoffLng) -
      haversineKm(storeLat, storeLng, b.dropoffLat, b.dropoffLng);
    if (byDistance !== 0) return byDistance;
    if (a.position !== b.position) return a.position - b.position;
    return compareIds(a.orderId, b.orderId);
  });
}

/**
 * Minutes for one leg.
 *
 * Travel at town speed plus the stop's own overhead, which is charged whether the stop is a
 * counter or a door: three minutes at a door is a lift, a bag handed over, and a PIN read
 * aloud. Rounded to one decimal, matching `pickupEtaMinutes`, because a sheet that says
 * 7.33333 minutes is a sheet a rider cannot read.
 */
export function legMinutes(legKm: number): number {
  if (!Number.isFinite(legKm) || legKm < 0) {
    throw new RangeError(`legMinutes: distance must be a finite number of km ≥ 0, got ${legKm}`);
  }
  return Math.round((legKm * TOWN_MINUTES_PER_KM + STOP_OVERHEAD_MINUTES) * 10) / 10;
}

/**
 * Build the sheet.
 *
 * The kitchen is stop 1 and every drop-off follows in `dropoffSequence` order. `legKm` is
 * measured stop to stop, so the first drop-off's leg runs from the kitchen and the second's
 * from the first door — which is why a batch saves kilometres rather than merely claiming to.
 */
export function buildRunSheet(input: RunSheetInput): RunSheet {
  if (input.orders.length === 0) {
    throw new RangeError('buildRunSheet: a batch with no orders has no sheet');
  }
  const ordered = dropoffSequence(input.orders, input.storeLat, input.storeLng);
  // The pickup is the counter, visited once. It carries the nearest order's position because
  // a sheet row has to name an order, and the rider collects that one's bag first.
  const first = ordered[0] as RunSheetOrder;

  const stops: RunSheetStop[] = [];
  let previousLat = input.storeLat;
  let previousLng = input.storeLng;
  let arriveByMinutes = 0;

  // Stop 1: the kitchen. The leg to it is not the batch's — the rider travels there from
  // wherever they were, which `pickupEtaMinutes` already priced when the offer was made — so
  // the leg is zero and only the overhead is charged.
  arriveByMinutes += legMinutes(0);
  stops.push({
    seq: 1,
    kind: 'pickup',
    orderId: first.orderId,
    position: first.position,
    lat: input.storeLat,
    lng: input.storeLng,
    legKm: 0,
    legMinutes: legMinutes(0),
    arriveByMinutes: roundMinutes(arriveByMinutes),
  });

  let totalKm = 0;
  for (const order of ordered) {
    const roundedKm = roundKm(haversineKm(previousLat, previousLng, order.dropoffLat, order.dropoffLng));
    totalKm += roundedKm;
    const minutes = legMinutes(roundedKm);
    arriveByMinutes += minutes;
    stops.push({
      seq: stops.length + 1,
      kind: 'dropoff',
      orderId: order.orderId,
      position: order.position,
      lat: order.dropoffLat,
      lng: order.dropoffLng,
      legKm: roundedKm,
      legMinutes: minutes,
      arriveByMinutes: roundMinutes(arriveByMinutes),
    });
    previousLat = order.dropoffLat;
    previousLng = order.dropoffLng;
  }

  return {
    batchId: input.batchId,
    vehicle: input.vehicle,
    stops,
    totalKm: roundKm(totalKm),
    totalMinutes: roundMinutes(arriveByMinutes),
  };
}

/* ------------------------------------------------------------------------- */
/* Progress                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * What a set of completed stops means.
 *
 * `completed` maps a `seq` to the instant it was completed. A stop is `done` when it is in
 * the map, `next` when it is the lowest sequence number that is not, and `waiting` otherwise.
 * Nothing here refuses an out-of-order completion — that is `canAdvance`'s job, and it is a
 * separate function because the database has to refuse the write while the phone only has to
 * render the result.
 */
export function runSheetProgress(
  sheet: RunSheet,
  completed: ReadonlyMap<number, string>,
): RunSheetProgress {
  // The next stop is the lowest sequence number this sheet has that is not completed. Read
  // off the sheet rather than off the completed set, so a `seq` in the map that this sheet
  // does not have — a stale row, a sheet rebuilt after a cancellation — cannot invent a next
  // stop or skip one.
  const next = sheet.stops.map((stop) => stop.seq).find((seq) => !completed.has(seq)) ?? null;

  const stops: RunSheetProgressStop[] = sheet.stops.map((stop) => ({
    ...stop,
    state: completed.has(stop.seq) ? 'done' : stop.seq === next ? 'next' : 'waiting',
    completedAt: completed.get(stop.seq) ?? null,
  }));

  return {
    stops,
    nextSeq: next,
    done: stops.filter((stop) => stop.state === 'done').length,
    total: sheet.stops.length,
    finished: next === null,
  };
}

/**
 * May this stop be completed now?
 *
 * Two refusals, both of which a rider will hit in real life:
 *
 *   * **Out of sequence.** The sheet is an order, not a set. Completing stop 3 before stop 2
 *     is either a mis-tap or a rider who drove past a door, and in both cases the platform
 *     must not record a delivery that has not happened — a completed leg is what an ETA, a
 *     customer's tracking screen and a payout are all read from.
 *   * **A drop-off before its pickup.** Nothing is in the bag yet. This is the batch-shaped
 *     version of the single-order rule `guard_delivery_proof` already enforces, and it is
 *     stated here as well because the sheet is where a rider tries it.
 *
 * Returns a reason rather than throwing, because the caller turns it into a sentence a rider
 * reads on a phone in the rain.
 */
export function canAdvance(
  sheet: RunSheet,
  completed: ReadonlySet<number>,
  seq: number,
): { readonly ok: true } | { readonly ok: false; readonly reason: 'unknown_stop' | 'already_done' | 'out_of_sequence' | 'before_pickup' } {
  const stop = sheet.stops.find((candidate) => candidate.seq === seq);
  if (stop === undefined) return { ok: false, reason: 'unknown_stop' };
  if (completed.has(seq)) return { ok: false, reason: 'already_done' };

  const highest = sheet.stops
    .map((candidate) => candidate.seq)
    .filter((candidate) => completed.has(candidate))
    .reduce((max, candidate) => (candidate > max ? candidate : max), 0);
  if (seq !== highest + 1) return { ok: false, reason: 'out_of_sequence' };

  // Found by kind rather than assumed to be `seq` 1. On a well-formed sheet the pickup *is*
  // stop 1, which makes this branch unreachable — reaching any drop-off already implies stop 1
  // is done. It is kept for the sheet that is not well formed: a pickup row lost to a partial
  // delete, or a renumbered sheet whose first stop is a door. Assuming `completed.has(1)`
  // would call that a completed pickup and let a rider record a delivery from an empty bag,
  // and the SQL guard in `0210` checks the same thing the same way so the two cannot disagree
  // about which sheet is broken.
  const pickup = sheet.stops.find((candidate) => candidate.kind === 'pickup');
  if (stop.kind === 'dropoff' && (pickup === undefined || !completed.has(pickup.seq))) {
    return { ok: false, reason: 'before_pickup' };
  }
  return { ok: true };
}

/**
 * The legs a cancelled order takes out of the sheet.
 *
 * An order can be cancelled while a rider is carrying it — a customer changes their mind, a
 * vendor 86s the last plate. The batch does not become undeliverable: the remaining doors are
 * still real. So the cancelled order's drop-off is marked `skipped` rather than deleted, and
 * the sheet's sequence closes up around it. Deleting the row would lose the fact that the
 * rider was asked to carry it, which is what a dispute about that rider's earnings is
 * eventually about.
 */
export function sheetWithoutOrder(sheet: RunSheet, orderId: string): RunSheet {
  // Only doors leave. The kitchen stays however many bags were cancelled, because the rider
  // still collects the ones that remain — and the pickup stop names the nearest order, which
  // can be the cancelled one, so filtering on `orderId` alone would remove the kitchen too.
  const kept = sheet.stops.filter((stop) => !(stop.kind === 'dropoff' && stop.orderId === orderId));
  if (kept.length === 0) return { ...sheet, stops: [], totalKm: 0, totalMinutes: 0 };

  let arriveByMinutes = 0;
  let previousLat = kept[0]!.lat;
  let previousLng = kept[0]!.lng;
  const stops = kept.map((stop, index) => {
    // The leg *into* this stop is measured from the stop before it, and the stop before it has
    // changed: with the middle door gone, the last door is now reached from the first. Keeping
    // the old leg would quote a distance nobody drives and an arrival time that follows from it.
    const legKm = index === 0 ? 0 : roundKm(haversineKm(previousLat, previousLng, stop.lat, stop.lng));
    const minutes = legMinutes(legKm);
    arriveByMinutes = roundMinutes(arriveByMinutes + minutes);
    previousLat = stop.lat;
    previousLng = stop.lng;
    return { ...stop, seq: index + 1, legKm, legMinutes: minutes, arriveByMinutes };
  });

  return {
    ...sheet,
    stops,
    totalKm: roundKm(stops.reduce((sum, stop) => sum + stop.legKm, 0)),
    totalMinutes: arriveByMinutes,
  };
}

/** The constants the SQL mirror has to agree with, in one place for the parity test. */
export const RUN_SHEET_CONSTANTS = {
  townMinutesPerKm: TOWN_MINUTES_PER_KM,
  stopOverheadMinutes: STOP_OVERHEAD_MINUTES,
} as const;
