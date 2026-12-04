/**
 * Tracking, against a real SQLite.
 *
 * `shared-edge`'s `geo.test.ts` proves the arithmetic (the 100 m rule, the
 * heartbeat, the plausibility ceiling). What is proved here is that the arithmetic
 * reaches the database — the statements in `d1.ts` run, the upsert replaces instead
 * of duplicating, and the purge removes exactly the two rows it promises.
 *
 * The engine is the real one. Every assertion below reads the table afterwards.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '../src/env.js';
import { ingestPoint, liveRiders, purge, readFix, readOrderFix, sweep, type TrackerDeps } from '../src/services/tracker.js';
import { sqliteDb, isSqliteAvailable, raw } from './sqlite.js';
import { ingestPoint as _ingest } from '../src/services/tracker.js';

const available = isSqliteAvailable();

/** Dhaka, and a point `metres` due north of it. */
const ORIGIN = { lat: 23.8103, lng: 90.4125 };
const R = 6_371_008.8;
const north = (metres: number) => ({
  lat: ORIGIN.lat + (metres / R) * (180 / Math.PI),
  lng: ORIGIN.lng,
});

let clock = 1_000_000;
const now = () => clock * 1000;
const advance = (seconds: number) => {
  clock += seconds;
};

function deps(overrides: Partial<TrackerDeps> = {}): TrackerDeps & { db: D1Database } {
  return { db: sqliteDb() as unknown as D1Database, now, ...overrides };
}

const point = (riderId: string, at: { lat: number; lng: number }, extra: Partial<Parameters<typeof ingestPoint>[1]> = {}) => ({
  riderId,
  lat: at.lat,
  lng: at.lng,
  accuracyM: 8,
  speedMps: 6,
  headingDeg: 0,
  orderId: null,
  shiftId: null,
  force: false,
  ...extra,
});

afterEach(() => {
  clock = 1_000_000;
  vi.restoreAllMocks();
});

describe.skipIf(!available)('ingesting a fix', () => {
  it('writes the first fix and a session', async () => {
    const d = deps();
    const result = await ingestPoint(d, point('rider-1', ORIGIN));

    expect(result).toMatchObject({ ok: true, stored: true, reason: 'first_fix' });
    const rows = await raw(d.db, 'SELECT rider_id, lat, lng, order_id FROM rider_locations');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.['rider_id']).toBe('rider-1');
    expect(rows[0]?.['lat']).toBe(23.8103);

    const sessions = await raw(d.db, 'SELECT state FROM rider_sessions');
    expect(sessions[0]?.['state']).toBe('online');
  });

  it('replaces the row instead of adding one — the whole free-tier argument', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(10);
    await ingestPoint(d, point('rider-1', north(200)));
    advance(10);
    await ingestPoint(d, point('rider-1', north(400)));

    const rows = await raw(d.db, 'SELECT rider_id, lat FROM rider_locations');
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.['lat'])).toBeCloseTo(north(400).lat, 5);
  });

  it('skips a fix that has not moved 100 m, and says so with the distance', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(5);

    const result = await ingestPoint(d, point('rider-1', north(40)));
    expect(result).toMatchObject({ ok: true, stored: false, reason: 'still_here' });
    if (result.ok) expect(result.movedM).toBeGreaterThanOrEqual(39);

    // And the stored fix did not move.
    const rows = await raw(d.db, 'SELECT lat FROM rider_locations');
    expect(Number(rows[0]?.['lat'])).toBe(23.8103);
  });

  it('refuses an impossible jump instead of believing it', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(2);

    const result = await ingestPoint(d, point('rider-1', north(5_000)));
    expect(result).toMatchObject({ ok: false, code: 'implausible_jump' });

    // The dot is where it was, which is the point.
    const rows = await raw(d.db, 'SELECT lat FROM rider_locations');
    expect(Number(rows[0]?.['lat'])).toBe(23.8103);
  });

  it('logs the skip, so a fleet that stops reporting is visible', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(5);
    await ingestPoint(d, point('rider-1', north(10)));

    const events = await raw(d.db, "SELECT event FROM tracking_events WHERE event = 'delta_skip'");
    expect(events).toHaveLength(1);
  });

  it('stores an assignment change at once, even standing still', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(1);

    const result = await ingestPoint(
      d,
      point('rider-1', ORIGIN, { orderId: '11111111-1111-4111-8111-111111111111' }),
    );
    expect(result).toMatchObject({ stored: true, reason: 'assignment_changed' });

    const rows = await raw(d.db, 'SELECT order_id FROM rider_locations');
    expect(rows[0]?.['order_id']).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('mirrors on the first fix, and not again for ten minutes', async () => {
    const mirror = vi.fn(async () => true);
    const d = deps({ mirrorPosition: mirror });

    await ingestPoint(d, point('rider-1', ORIGIN));
    expect(mirror).toHaveBeenCalledTimes(1);
    expect(mirror).toHaveBeenCalledWith('rider-1', 23.8103, 90.4125);

    // Move enough to store, but not enough time for another mirror.
    advance(60);
    await ingestPoint(d, point('rider-1', north(300)));
    expect(mirror).toHaveBeenCalledTimes(1);

    advance(600);
    await ingestPoint(d, point('rider-1', north(600)));
    expect(mirror).toHaveBeenCalledTimes(2);
  });

  it('does not mirror when Postgres refuses', async () => {
    const mirror = vi.fn(async () => false);
    const d = deps({ mirrorPosition: mirror });

    const result = await ingestPoint(d, point('rider-1', ORIGIN));
    expect(result).toMatchObject({ stored: true, mirrored: false });

    // The watermark was not written, so the next fix tries again rather than
    // waiting ten minutes for a mirror that never happened.
    advance(60);
    await ingestPoint(d, point('rider-1', north(300)));
    expect(mirror).toHaveBeenCalledTimes(2);
  });

  it('keeps tracking when the mirror throws', async () => {
    const d = deps({
      mirrorPosition: async () => {
        throw new Error('postgres is down');
      },
    });
    const result = await ingestPoint(d, point('rider-1', ORIGIN));
    expect(result).toMatchObject({ ok: true, stored: true, mirrored: false });
  });
});

describe.skipIf(!available)('purging', () => {
  it('removes the location and the session, and reports both', async () => {
    const clear = vi.fn(async () => true);
    const d = deps({ clearPosition: clear });
    await ingestPoint(d, point('rider-1', ORIGIN));

    const result = await purge(d, 'rider-1', 'rider_offline');
    expect(result).toMatchObject({ ok: true, purged: true, locations: 1, sessions: 1, mirrorCleared: true });

    expect(await raw(d.db, 'SELECT * FROM rider_locations')).toHaveLength(0);
    expect(await raw(d.db, 'SELECT * FROM rider_sessions')).toHaveLength(0);
    expect(clear).toHaveBeenCalledWith('rider-1');

    // The purge is logged; the locations are not.
    const events = await raw(d.db, "SELECT event FROM tracking_events WHERE event = 'purge'");
    expect(events).toHaveLength(1);
  });

  it('is idempotent — the tap, the watchdog and the sweep can all arrive together', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));

    const first = await purge(d, 'rider-1', 'rider_offline');
    const second = await purge(d, 'rider-1', 'presence_offline');
    expect(first.locations).toBe(1);
    expect(second.locations).toBe(0);
    expect(second.sessions).toBe(0);
  });

  it('purges one rider without touching another', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    await ingestPoint(d, point('rider-2', north(500)));

    await purge(d, 'rider-1', 'rider_offline');
    const rows = await raw(d.db, 'SELECT rider_id FROM rider_locations');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.['rider_id']).toBe('rider-2');
  });

  it('still purges when the Postgres mirror refuses', async () => {
    const d = deps({ clearPosition: async () => false });
    await ingestPoint(d, point('rider-1', ORIGIN));
    const result = await purge(d, 'rider-1', 'rider_offline');

    // D1 is the store a customer's screen reads; it must not wait for Postgres.
    expect(result).toMatchObject({ purged: true, locations: 1, mirrorCleared: false });
  });
});

describe.skipIf(!available)('reading a position', () => {
  it('answers null after a purge rather than the last known point', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    await purge(d, 'rider-1', 'rider_offline');

    // "We do not know" and "they were here an hour ago" are different answers, and
    // the map draws them differently.
    expect(await readFix(d, 'rider-1')).toBeNull();
  });

  it('marks a fix older than an hour as stale', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(3_601);

    const fix = await readFix(d, 'rider-1');
    expect(fix?.stale).toBe(true);
  });

  it('finds the rider by order, and measures the distance to the door', async () => {
    const d = deps();
    const orderId = '22222222-2222-4222-8222-222222222222';
    await ingestPoint(d, point('rider-1', ORIGIN, { orderId }));

    const fix = await readOrderFix(d, orderId, north(400));
    expect(fix?.orderId).toBe(orderId);
    expect(fix?.toDestinationM).toBe(400);

    // ... and nothing for an order no rider is carrying.
    expect(await readOrderFix(d, '33333333-3333-4333-8333-333333333333', null)).toBeNull();
  });

  it('counts live riders for the summary', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    await ingestPoint(d, point('rider-2', north(500)));
    expect(await liveRiders(d)).toBe(2);
  });
});

describe.skipIf(!available)('the hourly sweep', () => {
  it('removes a location untouched for an hour and clears its mirror', async () => {
    const clear = vi.fn(async () => true);
    const d = deps({ clearPosition: clear });
    await ingestPoint(d, point('rider-1', ORIGIN));

    advance(3_601);
    const result = await sweep(d, { pruneEvents: false });
    expect(result.locations).toBe(1);
    expect(result.staleRiders).toEqual(['rider-1']);
    expect(await raw(d.db, 'SELECT * FROM rider_locations')).toHaveLength(0);
    // Dispatch must lose the pin too, or it offers work to a rider whose phone has
    // been silent for an hour.
    expect(clear).toHaveBeenCalledWith('rider-1');
  });

  it('leaves a fresh fix alone', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(60);

    const result = await sweep(d, { pruneEvents: false });
    expect(result.locations).toBe(0);
    expect(await raw(d.db, 'SELECT * FROM rider_locations')).toHaveLength(1);
  });

  it('removes a ghost session and names it', async () => {
    const d = deps();
    // A session with no location: the phone said hello and then never reported.
    await raw(d.db, 'SELECT 1');
    const db = d.db;
    await (db as unknown as { prepare(q: string): { all(): Promise<unknown> } })
      .prepare(
        `INSERT INTO rider_sessions (rider_id, state, device_id, started_at, updated_at)
         VALUES ('rider-ghost', 'online', '', ${clock - 4_000}, ${clock - 4_000})`,
      )
      .all();

    const result = await sweep(d, { pruneEvents: false });
    expect(result.sessions).toBe(1);
    expect(result.ghosts).toEqual(['rider-ghost']);
  });

  it('prunes events older than seven days and keeps younger ones', async () => {
    const d = deps();
    await ingestPoint(d, point('rider-1', ORIGIN));
    advance(5);
    await ingestPoint(d, point('rider-1', north(10))); // one delta_skip

    // Seven days *and a minute*: the rule is a strict `<`, and the skip was written
    // a second after the clock started. A test that lands exactly on the boundary
    // would be asserting the comparison operator, not the retention promise.
    advance(7 * 24 * 3600 + 60);
    const result = await sweep(d);
    expect(result.events).toBeGreaterThanOrEqual(1);
    expect(await raw(d.db, "SELECT * FROM tracking_events WHERE event = 'delta_skip'")).toHaveLength(0);
  });

  it('reports zero for an empty store rather than failing', async () => {
    const d = deps();
    expect(await sweep(d)).toMatchObject({ locations: 0, sessions: 0, events: 0, ghosts: [] });
  });
});

/* The engine itself, asserted — a test file that silently skips is a green build
   that proves nothing. */
describe('the test engine', () => {
  it('has node:sqlite, so the SQL above really ran', () => {
    expect(available).toBe(true);
  });
});

void _ingest;
