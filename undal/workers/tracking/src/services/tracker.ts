/**
 * The tracker's three jobs, in the order they matter.
 *
 *  1. **Ingest a fix** — decide whether it is worth a row, refuse the ones that
 *     cannot be real, and mirror the coarse copy into Postgres on a slow cadence.
 *  2. **Purge** — the instant part. A rider who taps Offline must vanish from every
 *     store that holds them, in this order: D1 (the dot), the Postgres mirror (what
 *     dispatch reads), the session (what the sweep reads).
 *  3. **Answer where someone is** — for a participant in the order, or an admin.
 *
 * The ordering in (2) is not arbitrary. D1 goes first because it is the one a
 * customer's screen reads every two seconds, and the one the brief is emphatic
 * about (02 §2.2, "purge is not optional"). Postgres second, because dispatch is
 * the only reader that can *act* on a stale position. The session last, because it
 * is what proves the other two were purged.
 */
import {
  checkPlausibility,
  distanceMeters,
  isStale,
  roundCoordinate,
  shouldMirror,
  shouldStore,
  type PreviousFix,
} from '@undal/shared-edge';
import type { D1Database } from '../env.js';
import {
  sqlCountLocations,
  sqlGhostRiderIds,
  sqlGhostSessions,
  sqlLastMirror,
  sqlLogEvent,
  sqlOrderFix,
  sqlPurgeRider,
  sqlReadLocation,
  sqlReadSession,
  sqlUpsertLocation,
  sqlUpsertSession,
  toLocationRow,
  toSessionRow,
  type Fix,
} from '../d1.js';
import { many, one, write, writeAll } from '../store.js';

export type Mirror = (riderId: string, lat: number, lng: number) => Promise<boolean>;
export type ClearMirror = (riderId: string) => Promise<boolean>;

export interface TrackerDeps {
  readonly db: D1Database;
  readonly now: () => number;
  /** The coarse mirror into Postgres. Absent in tests that do not care. */
  readonly mirrorPosition?: Mirror;
  readonly clearPosition?: ClearMirror;
}

export interface PointInput {
  readonly riderId: string;
  readonly lat: number;
  readonly lng: number;
  readonly accuracyM: number;
  readonly speedMps: number;
  readonly headingDeg: number;
  readonly orderId: string | null;
  readonly shiftId: string | null;
  readonly force: boolean;
}

export interface PointResult {
  readonly ok: true;
  readonly stored: boolean;
  readonly reason: string;
  readonly movedM: number;
  /** True when this fix was also copied into Postgres for dispatch. */
  readonly mirrored: boolean;
  /** Unix seconds the platform is now using for this rider. */
  readonly updatedAt: number;
}

/** A refusal the route turns into a 400. Data, not a thrown HttpError. */
export interface PointRefusal {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/**
 * Ingest one fix.
 *
 * A rejected fix is a 400 with a code, never a silent 200: a client that believes
 * its location is being tracked when it is not is a rider who appears to have
 * stopped moving while they are actually lost.
 */
export async function ingestPoint(
  deps: TrackerDeps,
  input: PointInput,
): Promise<PointResult | PointRefusal> {
  const now = Math.floor(deps.now() / 1000);
  const existing = toLocationRow(await one(deps.db, sqlReadLocation(input.riderId)));

  const previous: PreviousFix | null =
    existing === null
      ? null
      : {
          lat: existing.lat,
          lng: existing.lng,
          updatedAt: existing.updated_at,
          orderId: existing.order_id,
          shiftId: existing.shift_id,
        };

  // Plausibility is decided against the *stored* fix, not against anything the
  // client says about where it was.
  const plausible = checkPlausibility(previous, { lat: input.lat, lng: input.lng }, now);
  if (!plausible.ok) {
    await write(deps.db, sqlLogEvent(input.riderId, 'delta_skip', now));
    return { ok: false, code: plausible.code, message: plausible.message };
  }

  const decision = shouldStore(
    previous,
    {
      lat: input.lat,
      lng: input.lng,
      orderId: input.orderId,
      shiftId: input.shiftId,
      force: input.force,
    },
    now,
  );

  if (!decision.store) {
    await write(deps.db, sqlLogEvent(input.riderId, 'delta_skip', now));
    return {
      ok: true,
      stored: false,
      reason: decision.reason,
      movedM: Math.round(decision.movedM),
      mirrored: false,
      updatedAt: previous?.updatedAt ?? now,
    };
  }

  const fix: Fix = {
    lat: roundCoordinate(input.lat),
    lng: roundCoordinate(input.lng),
    accuracyM: input.accuracyM,
    speedMps: input.speedMps,
    headingDeg: input.headingDeg,
    orderId: input.orderId,
    shiftId: input.shiftId,
    updatedAt: now,
  };

  await write(deps.db, sqlUpsertLocation({ riderId: input.riderId, ...fix }));

  // The session is refreshed on every stored fix, so the sweep can tell "online and
  // stationary" from "closed the app". `started_at` is preserved from the existing
  // row: an upsert that reset it would make every session look one point old.
  const session = toSessionRow(await one(deps.db, sqlReadSession(input.riderId)));
  await write(
    deps.db,
    sqlUpsertSession({
      riderId: input.riderId,
      state: 'online',
      deviceId: session?.device_id ?? '',
      startedAt: session?.started_at ?? now,
      now,
    }),
  );

  const mirrored = await maybeMirror(deps, input.riderId, fix, now);

  return {
    ok: true,
    stored: true,
    reason: decision.reason,
    movedM: Math.round(decision.movedM),
    mirrored,
    updatedAt: now,
  };
}

/**
 * Mirror into Postgres if enough time has passed.
 *
 * The throttle is per rider and lives in D1 (the last `'mirror'` event), not in the
 * Worker's memory: isolates are recycled, and a memory-only throttle would mirror
 * every fix for the first minute after every deploy — thousands of rows for a
 * hundred riders.
 *
 * A failed mirror is logged and ignored. D1 holds the fix the customer's screen
 * reads; Postgres holds a coarse copy for dispatch, which re-mirrors ten minutes
 * later anyway.
 */
async function maybeMirror(
  deps: TrackerDeps,
  riderId: string,
  fix: Fix,
  now: number,
): Promise<boolean> {
  if (deps.mirrorPosition === undefined) return false;

  const watermark = await one(deps.db, sqlLastMirror(riderId));
  const last = watermark?.['at'];
  const lastMirrored = last === null || last === undefined ? null : Number(last);
  if (!shouldMirror(lastMirrored, now)) return false;

  try {
    const ok = await deps.mirrorPosition(riderId, fix.lat, fix.lng);
    if (ok) await write(deps.db, sqlLogEvent(riderId, 'mirror', now));
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* Purge                                                                      */
/* ------------------------------------------------------------------------- */

export interface PurgeResult {
  readonly ok: true;
  readonly purged: true;
  /** Rows removed from D1. Zero is not a failure: it means there was nothing. */
  readonly locations: number;
  readonly sessions: number;
  /** Whether the Postgres mirror was cleared for this rider. */
  readonly mirrorCleared: boolean;
}

/**
 * Purge one rider from every store.
 *
 * Called by `POST /tracking/offline` and `POST /tracking/end-shift`, and by
 * `realtime`'s watchdog through the service binding with
 * `reason: 'presence_offline'`.
 *
 * Idempotent, and it must be: the rider's tap, the 5-minute watchdog and the hourly
 * sweep can all arrive within the same second.
 */
export async function purge(
  deps: TrackerDeps,
  riderId: string,
  reason: string,
): Promise<PurgeResult> {
  const now = Math.floor(deps.now() / 1000);

  // Count first, delete second. D1's `meta.changes` is the authority in production,
  // but a caller that reports "purged 1 location" when there was none is a log that
  // lies — and the count is one cheap read either way.
  const before = toLocationRow(await one(deps.db, sqlReadLocation(riderId)));
  const sessionBefore = toSessionRow(await one(deps.db, sqlReadSession(riderId)));

  await writeAll(deps.db, sqlPurgeRider(riderId));
  await write(deps.db, sqlLogEvent(riderId, 'purge', now));

  const mirrorCleared = await clearMirrorQuietly(deps, riderId, reason);

  return {
    ok: true,
    purged: true,
    locations: before === null ? 0 : 1,
    sessions: sessionBefore === null ? 0 : 1,
    mirrorCleared,
  };
}

async function clearMirrorQuietly(
  deps: TrackerDeps,
  riderId: string,
  reason: string,
): Promise<boolean> {
  if (deps.clearPosition === undefined) return false;
  try {
    void reason;
    return await deps.clearPosition(riderId);
  } catch {
    // Dispatch also filters on `undal_riders.status`, which `end_rider_shift()` has
    // already moved to offline — so a failed mirror clear is a stale map pin, not a
    // rider who keeps receiving offers.
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* Reads                                                                      */
/* ------------------------------------------------------------------------- */

export interface PublicFix {
  readonly lat: number;
  readonly lng: number;
  readonly updatedAt: string;
  readonly stale: boolean;
}

/**
 * Where is this rider — as of now.
 *
 * `null` covers three cases the caller must not distinguish: no row (never
 * tracked), a row the sweep has not yet collected, and a row purged a second ago.
 * All three mean the same thing to a map: we do not know where they are.
 */
export async function readFix(deps: TrackerDeps, riderId: string): Promise<PublicFix | null> {
  const now = Math.floor(deps.now() / 1000);
  const row = toLocationRow(await one(deps.db, sqlReadLocation(riderId)));
  if (row === null) return null;
  return {
    lat: row.lat,
    lng: row.lng,
    updatedAt: new Date(row.updated_at * 1000).toISOString(),
    stale: isStale(row.updated_at, now),
  };
}

export interface OrderFix extends PublicFix {
  readonly orderId: string;
  /** Metres from the fix to the destination, when the order has one. */
  readonly toDestinationM: number | null;
}

/**
 * Where is the rider carrying this order.
 *
 * The distance is computed here rather than in the client because the client does
 * not have the rider's position — that is the point of asking.
 */
export async function readOrderFix(
  deps: TrackerDeps,
  orderId: string,
  destination: { lat: number; lng: number } | null,
): Promise<OrderFix | null> {
  const row = await one(deps.db, sqlOrderFix(orderId));
  if (row === null) return null;

  const now = Math.floor(deps.now() / 1000);
  const fix = {
    lat: Number(row['lat']),
    lng: Number(row['lng']),
    updatedAt: new Date(Number(row['updated_at']) * 1000).toISOString(),
    stale: isStale(Number(row['updated_at']), now),
  };

  return {
    ...fix,
    orderId: String(row['order_id']),
    toDestinationM: destination === null ? null : Math.round(distanceMeters(fix, destination)),
  };
}

export interface SweepResult {
  readonly locations: number;
  readonly sessions: number;
  readonly events: number;
  /** Riders whose ghost session was removed and whose mirror was cleared. */
  readonly ghosts: string[];
  /** Riders whose stale location was removed and whose mirror was cleared. */
  readonly staleRiders: string[];
}

/**
 * The hourly sweep (02 §2.2).
 *
 * Four statements, in order of how bad a miss is: the ghost sessions are named
 * *before* they are deleted — their Postgres mirror has to go with them, and after
 * the delete there is nothing left to name them by — then stale locations, then the
 * seven-day event prune.
 *
 * Every count is taken before its delete. D1 reports `meta.changes`, but a sweep
 * that reports "removed 40" when it removed none is a log that lies, and the read
 * is one cheap query either way.
 */
export async function sweep(
  deps: TrackerDeps,
  options: { pruneEvents?: boolean } = {},
): Promise<SweepResult> {
  const now = Math.floor(deps.now() / 1000);
  const staleBefore = now - 3600;
  const eventsBefore = now - 7 * 24 * 3600;

  const ghostRows = await many(deps.db, sqlGhostRiderIds(staleBefore));
  const ghosts = ghostRows.map((row) => String(row['rider_id']));

  // The riders whose *location* is going stale are the ones dispatch must forget,
  // and the first draft missed them: it cleared the mirror only for ghosts, which
  // is precisely the set that has no location. A rider parked with the app open for
  // an hour kept a live-looking pin in Postgres after their D1 row was deleted —
  // dispatch would have offered them an order against a position nothing was
  // updating. Named before the delete, for the same reason as the ghosts.
  const staleRows = await many(
    deps.db,
    `SELECT rider_id FROM rider_locations WHERE updated_at < ${staleBefore}`,
  );
  const staleRiders = staleRows.map((row) => String(row['rider_id']));

  const locations = await countThenDelete(
    deps.db,
    `SELECT COUNT(*) AS n FROM rider_locations WHERE updated_at < ${staleBefore}`,
    `DELETE FROM rider_locations WHERE updated_at < ${staleBefore}`,
  );

  const sessions = await countThenDelete(
    deps.db,
    `SELECT COUNT(*) AS n FROM rider_sessions
      WHERE updated_at < ${staleBefore}
        AND rider_id NOT IN (SELECT rider_id FROM rider_locations)`,
    sqlGhostSessions(staleBefore),
  );

  // The prune is skipped when the caller asks, which only the tests do — running it
  // hourly in production is the point.
  const events =
    options.pruneEvents === false
      ? 0
      : await countThenDelete(
          deps.db,
          `SELECT COUNT(*) AS n FROM tracking_events WHERE created_at < ${eventsBefore}`,
          `DELETE FROM tracking_events WHERE created_at < ${eventsBefore}`,
        );

  for (const rider of [...staleRiders, ...ghosts]) {
    await clearMirrorQuietly(deps, rider, 'stale_sweep');
  }

  return { locations, sessions, events, ghosts, staleRiders };
}

async function countThenDelete(db: D1Database, countSql: string, deleteSql: string): Promise<number> {
  const row = await one(db, countSql);
  const n = Number(row?.['n'] ?? 0);
  if (n > 0) await write(db, deleteSql);
  return n;
}

/** Count of live rows, for the health summary and the admin map's footer. */
export async function liveRiders(deps: TrackerDeps): Promise<number> {
  const row = await one(deps.db, sqlCountLocations());
  return Number(row?.['n'] ?? 0);
}

/** For the tests and `/tracking/online`: does this rider have a session? */
export async function sessionState(deps: TrackerDeps, riderId: string): Promise<string | null> {
  const row = toSessionRow(await one(deps.db, sqlReadSession(riderId)));
  return row?.state ?? null;
}
