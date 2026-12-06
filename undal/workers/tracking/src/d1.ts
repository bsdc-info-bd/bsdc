/**
 * The D1 store, in SQL.
 *
 * Deliberately not an ORM and not a query builder. D1 is SQLite and this Worker's
 * whole job is six statements; the interesting decisions are *which* statements,
 * and they are easier to review as text than as a builder chain.
 *
 * The `DB` type is structural rather than `D1Database` because the Cloudflare types
 * put `D1Database` behind a global that a plain Vitest process does not have, and
 * because a seam small enough to run against a real SQLite engine is a seam that
 * proves something. `exec` in a test is `node:sqlite`; `exec` in production is D1.
 * The `?` placeholders, the boolean-as-integer and the `RETURNING`-free upserts are
 * all conventions both engines agree on.
 *
 * Nothing here ever stores a name, a phone number, an address or an order's
 * contents (02 §2.4). A row is: which rider, two floats, when, and which order or
 * shift they are on — and the last two exist only so the purge can find the row.
 */

/**
 * Every function here returns **SQL text**, not a result.
 *
 * The first draft took an executor and ran the statement itself, which forced a
 * synchronous-looking API over an asynchronous database and produced a snapshot
 * layer to bridge them — and that snapshot returned nothing, so the delta rule
 * never saw a previous fix and every point was "the first fix". SQL as a value is
 * the fix: the service layer awaits the statement, and a test runs the same string
 * against a real SQLite. One representation, two engines, no bridge.
 */

export interface LocationRow {
  rider_id: string;
  lat: number;
  lng: number;
  accuracy_m: number;
  speed_mps: number;
  heading_deg: number;
  order_id: string | null;
  shift_id: string | null;
  updated_at: number;
}

export interface SessionRow {
  rider_id: string;
  state: string;
  device_id: string;
  started_at: number;
  updated_at: number;
}

/** The row shape `/tracking/rider/:id` answers with. */
export interface Fix {
  readonly lat: number;
  readonly lng: number;
  readonly accuracyM: number;
  readonly speedMps: number;
  readonly headingDeg: number;
  readonly orderId: string | null;
  readonly shiftId: string | null;
  /** Unix seconds. */
  readonly updatedAt: number;
}

export interface UpsertInput extends Fix {
  readonly riderId: string;
}

/**
 * Write the rider's position.
 *
 * An upsert, not an insert: one row per rider is the whole budget argument
 * (02 §2.3). `updated_at` is written from the Worker's clock rather than `now()`
 * because SQLite's `now` is `strftime` and this column is unix seconds everywhere
 * else — two clocks in one schema is how a sweep deletes live rows.
 */
export function sqlUpsertLocation(input: UpsertInput): string {
  return `INSERT INTO rider_locations
       (rider_id, lat, lng, accuracy_m, speed_mps, heading_deg, order_id, shift_id, updated_at)
     VALUES
       (${lit(input.riderId)}, ${num(input.lat)}, ${num(input.lng)}, ${num(input.accuracyM)},
        ${num(input.speedMps)}, ${num(input.headingDeg)}, ${str(input.orderId)}, ${str(input.shiftId)},
        ${num(input.updatedAt)})
     ON CONFLICT(rider_id) DO UPDATE SET
       lat = excluded.lat,
       lng = excluded.lng,
       accuracy_m = excluded.accuracy_m,
       speed_mps = excluded.speed_mps,
       heading_deg = excluded.heading_deg,
       order_id = excluded.order_id,
       shift_id = excluded.shift_id,
       updated_at = excluded.updated_at`;
}

export function sqlReadLocation(riderId: string): string {
  return `SELECT rider_id, lat, lng, accuracy_m, speed_mps, heading_deg, order_id, shift_id, updated_at
         FROM rider_locations WHERE rider_id = ${lit(riderId)}`;
}

export function sqlReadSession(riderId: string): string {
  return `SELECT rider_id, state, device_id, started_at, updated_at
         FROM rider_sessions WHERE rider_id = ${lit(riderId)}`;
}

export function sqlUpsertSession(
  input: { riderId: string; state: string; deviceId: string; startedAt: number; now: number },
): string {
  return `INSERT INTO rider_sessions (rider_id, state, device_id, started_at, updated_at)
     VALUES (${lit(input.riderId)}, ${lit(input.state)}, ${lit(input.deviceId)},
             ${num(input.startedAt)}, ${num(input.now)})
     ON CONFLICT(rider_id) DO UPDATE SET
       state = excluded.state,
       device_id = excluded.device_id,
       updated_at = excluded.updated_at`;
}

/**
 * Delete everything about one rider.
 *
 * Two statements, always together. A purge that removed the location but left the
 * session would leave a rider who is "online" with no dot — and the next sweep
 * would treat them as live. Returns what it removed so the caller can answer
 * `purged: true` truthfully rather than by assumption.
 */
export function sqlPurgeRider(riderId: string): string[] {
  return [
    `DELETE FROM rider_locations WHERE rider_id = ${lit(riderId)}`,
    `DELETE FROM rider_sessions WHERE rider_id = ${lit(riderId)}`,
  ];
}

/**
 * The hourly sweep (02 §2.2): locations untouched for an hour, and events older
 * than seven days.
 *
 * The event prune is in the same statement group rather than a second cron because
 * `tracking_events` grows by one row per skipped fix — the busiest table in D1 —
 * and would otherwise be the only table that never shrinks.
 */
export function sqlSweepStale(options: { staleBefore: number; eventsBefore: number }): string[] {
  return [
    `DELETE FROM rider_locations WHERE updated_at < ${num(options.staleBefore)}`,
    `DELETE FROM tracking_events WHERE created_at < ${num(options.eventsBefore)}`,
  ];
}

/** A session row with no location is a rider who is online and not moving yet. */
export function sqlGhostSessions(staleBefore: number): string {
  return `DELETE FROM rider_sessions
           WHERE updated_at < ${num(staleBefore)}
             AND rider_id NOT IN (SELECT rider_id FROM rider_locations)`;
}

/** Which ghost sessions exist, so their Postgres mirror can be cleared too. */
export function sqlGhostRiderIds(staleBefore: number): string {
  return `SELECT rider_id FROM rider_sessions
           WHERE updated_at < ${num(staleBefore)}
             AND rider_id NOT IN (SELECT rider_id FROM rider_locations)`;
}

export function sqlLogEvent(riderId: string, event: string, createdAt: number): string {
  return `INSERT INTO tracking_events (rider_id, event, created_at)
          VALUES (${lit(riderId)}, ${lit(event)}, ${num(createdAt)})`;
}

/** When this rider's position was last mirrored into Postgres, if ever. */
export function sqlLastMirror(riderId: string): string {
  return `SELECT MAX(created_at) AS at FROM tracking_events
           WHERE rider_id = ${lit(riderId)} AND event = 'mirror'`;
}

/** Everyone with a live fix inside a box. Used by the admin command map (R19). */
export function sqlRidersInBox(box: {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}): string {
  return `SELECT rider_id, lat, lng, updated_at FROM rider_locations
           WHERE lat BETWEEN ${num(box.minLat)} AND ${num(box.maxLat)}
             AND lng BETWEEN ${num(box.minLng)} AND ${num(box.maxLng)}
           ORDER BY updated_at DESC
           LIMIT 500`;
}

/** The one row carrying an order, which is what the customer's map asks for. */
export function sqlOrderFix(orderId: string): string {
  return `SELECT rider_id, lat, lng, order_id, updated_at FROM rider_locations
           WHERE order_id = ${lit(orderId)} LIMIT 1`;
}

export function sqlCountLocations(): string {
  return 'SELECT COUNT(*) AS n FROM rider_locations';
}

/* ------------------------------------------------------------------------- */
/* Row mapping                                                                */
/* ------------------------------------------------------------------------- */

export function toLocationRow(row: Record<string, unknown> | null): LocationRow | null {
  if (row === null) return null;
  return {
    rider_id: String(row['rider_id']),
    lat: Number(row['lat']),
    lng: Number(row['lng']),
    accuracy_m: Number(row['accuracy_m']),
    speed_mps: Number(row['speed_mps']),
    heading_deg: Number(row['heading_deg']),
    order_id: row['order_id'] === null || row['order_id'] === undefined ? null : String(row['order_id']),
    shift_id: row['shift_id'] === null || row['shift_id'] === undefined ? null : String(row['shift_id']),
    updated_at: Number(row['updated_at']),
  };
}

export function toSessionRow(row: Record<string, unknown> | null): SessionRow | null {
  if (row === null) return null;
  return {
    rider_id: String(row['rider_id']),
    state: String(row['state']),
    device_id: String(row['device_id']),
    started_at: Number(row['started_at']),
    updated_at: Number(row['updated_at']),
  };
}

/* ------------------------------------------------------------------------- */
/* Literals                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * SQL literals, written by hand because D1's prepared-statement binding differs
 * from `node:sqlite`'s and this layer is tested against both.
 *
 * `quote()` is the only escaping path: a rider id is a Firebase uid (safe by
 * construction) and a shift id is a uuid, but an `order_id` arrives from a request
 * body, so it is escaped rather than trusted. Numbers are `Number()`-checked,
 * because `NaN` interpolates as the literal `NaN`, which SQLite reads as a column
 * name and silently evaluates to zero — a rider at 0,0 off the coast of Africa.
 */
function quote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function lit(value: string): string {
  return quote(value);
}

function str(value: string | null): string {
  return value === null ? 'NULL' : quote(value);
}

function num(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`refusing to write a non-finite number to D1: ${value}`);
  return String(value);
}
