/**
 * Where a rider is, and when it is worth saying so.
 *
 * The tracker is the only part of Undal that writes continuously. Everything else
 * writes because a person did something; this writes because a bike moved. That
 * makes the interesting question not "where is the rider" but "**when is it worth
 * writing again**", and the answer decides whether the free tier (100,000 D1 row
 * writes a day) holds a fleet of 100 riders or falls over by lunchtime.
 *
 * The rules here are arithmetic, so they live in the kernel and are tested without
 * a database, a network or a clock:
 *
 *   * **100 m** of movement, or
 *   * **a changed assignment** (an order picked up, a shift started), or
 *   * **`force`** (the rider is at the counter and the customer is watching).
 *
 * ...and every rule has the counterweight the brief is careful about: the *stale
 * sweep*. A phone that stops moving stops writing, so a rider parked at a vendor
 * for twenty minutes has a fix that is twenty minutes old — which is correct, and
 * looks identical to a rider who has gone home and left the app open.
 */

/** Movement, in metres, below which a fix is not worth a row. */
export const MOVEMENT_THRESHOLD_M = 100;

/**
 * Two fixes closer than this *in distance* are still worth storing if this long
 * has passed, because a customer watching a map needs to know the dot has not
 * frozen — and a rider at a red light is not a rider who has crashed.
 *
 * 120 s: long enough that a stationary rider writes twice a minute rather than
 * five times a second, short enough that "last seen" never reads as "gone".
 */
export const HEARTBEAT_SECONDS = 120;

/**
 * A location older than this is not a location. An hour is the brief's stale
 * horizon (02 §2.2): beyond it the rider has not just stopped moving, they have
 * stopped reporting.
 */
export const STALE_AFTER_SECONDS = 3600;

/** A fix further than this from the rider's own previous one is rejected. */
export const MAX_PLAUSIBLE_SPEED_MPS = 45;

/** The fastest any Undal rider should be moving, in km/h — for the error text. */
export const MAX_PLAUSIBLE_KMH = MAX_PLAUSIBLE_SPEED_MPS * 3.6;

/** Earth's mean radius, in metres. */
const EARTH_RADIUS_M = 6_371_008.8;

/**
 * Great-circle distance, in metres.
 *
 * Haversine rather than the flat-earth approximation: Dhaka is 24°N and the
 * approximation's error there is ~0.1%, which over a 5 km delivery is five metres
 * — small, but this number also decides whether to *write* a row, and an
 * approximation that disagrees with the client's own (exact) calculation produces
 * either a duplicate write or a silent skip every time it lands on the threshold.
 */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface PreviousFix {
  readonly lat: number;
  readonly lng: number;
  /** Unix seconds. */
  readonly updatedAt: number;
  readonly orderId: string | null;
  readonly shiftId: string | null;
}

export interface IncomingFix {
  readonly lat: number;
  readonly lng: number;
  readonly orderId: string | null;
  readonly shiftId: string | null;
  readonly force: boolean;
}

export type StoreDecision =
  | { readonly store: true; readonly reason: 'first_fix' | 'moved' | 'assignment_changed' | 'heartbeat' | 'forced'; readonly movedM: number }
  | { readonly store: false; readonly reason: 'still_here'; readonly movedM: number };

export type FixRejection = { readonly ok: false; readonly code: string; readonly message: string };

/**
 * Should this fix become a row?
 *
 * `previous === null` stores: the first fix of a shift is the one that puts the
 * rider on the map, and skipping it means dispatch cannot see them at all until
 * they move 100 m.
 *
 * The `still_here` answer carries `movedM` so a caller can log "we skipped 38 m"
 * without recomputing the distance — and so a test can assert the exact figure
 * rather than a boolean.
 */
export function shouldStore(previous: PreviousFix | null, incoming: IncomingFix, now: number): StoreDecision {
  if (incoming.force) {
    // `force` is for the two moments a stale dot is a lie: at the vendor's counter
    // and at the customer's door. It is not a way for a client to spam — the
    // route's rate limit and the plausibility check still apply.
    const movedM = previous === null ? 0 : distanceMeters(previous, incoming);
    return { store: true, reason: 'forced', movedM };
  }

  if (previous === null) return { store: true, reason: 'first_fix', movedM: 0 };

  const movedM = distanceMeters(previous, incoming);

  // Assignment changes first: a rider who is handed an order while standing still
  // must be written immediately, or the customer's map watches a rider who appears
  // to be doing nothing for two minutes.
  if (previous.orderId !== incoming.orderId || previous.shiftId !== incoming.shiftId) {
    return { store: true, reason: 'assignment_changed', movedM };
  }

  if (movedM >= MOVEMENT_THRESHOLD_M) return { store: true, reason: 'moved', movedM };

  if (now - previous.updatedAt >= HEARTBEAT_SECONDS) {
    return { store: true, reason: 'heartbeat', movedM };
  }

  return { store: false, reason: 'still_here', movedM };
}

/**
 * Reject a fix that could not be real.
 *
 * The one that matters is the jump: a rider whose phone hands over from GPS to a
 * cell tower fix can appear 4 km away for one report, and a customer watching that
 * dot believes the rider has teleported past them. Two checks, both cheap:
 *
 *   * **Bounds.** Dhaka is at 23.8°N, 90.4°E; a latitude of 0 or 91 is a broken
 *     client, not a rider in the Bay of Bengal.
 *   * **Implausible speed.** More than 45 m/s (162 km/h) since the last fix is a
 *     bad fix, not a fast bike. `force` does not exempt it — this is the one check
 *     that protects the customer's screen from a lie.
 */
export function checkPlausibility(
  previous: PreviousFix | null,
  incoming: { lat: number; lng: number },
  now: number,
): FixRejection | { ok: true } {
  if (!Number.isFinite(incoming.lat) || !Number.isFinite(incoming.lng)) {
    return { ok: false, code: 'invalid_coordinate', message: 'that is not a coordinate' };
  }
  if (Math.abs(incoming.lat) > 90 || Math.abs(incoming.lng) > 180) {
    return { ok: false, code: 'invalid_coordinate', message: 'that is not a coordinate' };
  }
  if (previous === null) return { ok: true };

  const elapsed = Math.max(1, now - previous.updatedAt);
  const speed = distanceMeters(previous, incoming) / elapsed;
  if (speed > MAX_PLAUSIBLE_SPEED_MPS) {
    return {
      ok: false,
      code: 'implausible_jump',
      message: `that would be ${Math.round(speed * 3.6)} km/h — the fix before it was ${elapsed} s ago`,
    };
  }
  return { ok: true };
}

/** Is a stored fix still worth trusting? Used by the reader and the sweep. */
export function isStale(updatedAt: number, now: number, staleAfterSeconds = STALE_AFTER_SECONDS): boolean {
  return now - updatedAt > staleAfterSeconds;
}

/**
 * The coarse mirror dispatch reads.
 *
 * Postgres cannot query D1, and dispatch cannot fan out to forty riders per order,
 * so every stored fix is mirrored into `undal_dispatch_events` as a small JSON
 * payload — but only every few fixes. Ten minutes is the compromise: a rider who
 * has been still for ten minutes still appears on dispatch's map at their last
 * known corner, and a fleet of 100 writes 600 rows an hour instead of 30,000.
 */
export const MIRROR_INTERVAL_SECONDS = 600;

export function shouldMirror(lastMirroredAt: number | null, now: number): boolean {
  if (lastMirroredAt === null) return true;
  return now - lastMirroredAt >= MIRROR_INTERVAL_SECONDS;
}

/**
 * Rounded to five decimal places (~1.1 m) before it leaves the tracker.
 *
 * Not a privacy measure — the row is purged, not anonymised — but a determinism
 * one: two fixes taken a metre apart should produce the same payload, and the
 * mirror's deduplication is a string comparison.
 */
export function roundCoordinate(value: number): number {
  return Math.round(value * 100_000) / 100_000;
}
