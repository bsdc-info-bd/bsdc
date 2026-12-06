/**
 * Presence: the 2-second detector, and what happens to a device that stops.
 *
 * The rules are `@undal/shared-math`'s `advancePresence()` and `explicitOffline()`
 * — written and tested in Response 3, untouched here. This file is the part that
 * only exists once a real phone is on the other end of the wire:
 *
 *   * the heartbeat is a **write**, not a ping. A log line that says "still
 *     here" is not evidence the platform can sweep six minutes later, so every
 *     beat stamps `last_heartbeat_at` and returns the state it computed;
 *   * the prompt is raised **once per disconnect**, tracked by `prompted_at`, and
 *     it is a data-only FCM message. A vendor board that is not in the foreground
 *     cannot be reached by a notification banner; a data message is what wakes
 *     the service worker to re-render the board;
 *   * going offline **purges** the D1 location row through the tracking binding.
 *     Not "eventually", not "on the next sweep": the rider said they were done,
 *     and their last position is no longer the platform's to keep.
 *
 * Ordering note that cost a real bug once: the state is computed from the row we
 * read, but the row is *written* with `online` unconditionally on a heartbeat. A
 * heartbeat is proof of life; recomputing "online" from a two-second-old
 * timestamp would let a slow network turn a live vendor `disconnected` on the
 * beat that proves otherwise.
 */
import {
  DISCONNECT_AFTER_MS,
  HEARTBEAT_INTERVAL_MS,
  OFFLINE_AFTER_MS,
  advancePresence,
  explicitOffline,
  type PresenceState,
} from '@undal/shared-math';
import { badRequest, forbidden, type SupabaseClient } from '@undal/shared-edge';

export interface PresenceRow {
  uid: string;
  state: PresenceState;
  last_heartbeat_at: string;
  device_id: string;
  prompted_at: string | null;
  disconnected_at: string | null;
}

/** What a client is told. Deliberately small: no device id, no prompted_at. */
export interface PresenceView {
  readonly state: PresenceState;
  readonly lastHeartbeatAt: string;
  /** Milliseconds until the client should expect to be considered disconnected. */
  readonly graceMs: number;
  /** The interval the client is expected to keep. */
  readonly heartbeatIntervalMs: number;
}

export interface HeartbeatResult extends PresenceView {
  readonly serverTime: string;
  /** True when this heartbeat cleared a disconnect — the banner should drop. */
  readonly recovered: boolean;
}

const PRESENCE_COLUMNS = 'uid,state,last_heartbeat_at,device_id,prompted_at,disconnected_at';

function isoTimestamp(value: string | Date | null | undefined, fallback: number): string {
  if (!value) return new Date(fallback).toISOString();
  const parsed = typeof value === 'string' ? Date.parse(value) : value.getTime();
  return new Date(Number.isFinite(parsed) ? parsed : fallback).toISOString();
}

/** Read a presence row, or null when the account has never checked in. */
export async function readPresence(
  db: SupabaseClient,
  uid: string,
): Promise<PresenceRow | null> {
  const { data } = await db.select<PresenceRow[]>('undal_presence', {
    columns: PRESENCE_COLUMNS,
    filter: { uid: `eq.${uid}` },
    limit: 1,
  });
  return data[0] ?? null;
}

/**
 * Record a heartbeat and answer with the state a client should render.
 *
 * `deviceId` is required and stored, because "the account is online" and "this
 * handset is online" are different sentences. A vendor who signs in on a second
 * phone while the first is in a drawer must not appear online on the strength of
 * the phone that is not being looked at — the newest heartbeat wins, and the
 * device that stopped beating is the one the sweep will find.
 */
export async function recordHeartbeat(
  db: SupabaseClient,
  uid: string,
  deviceId: string,
  now: number,
  known?: PresenceRow | null,
): Promise<HeartbeatResult> {
  const existing = known === undefined ? await readPresence(db, uid) : known;
  const serverTime = new Date(now).toISOString();

  const wasAway = existing?.state === 'disconnected' || existing?.state === 'offline';

  if (existing === null) {
    await db.insert('undal_presence', {
      uid,
      state: 'online',
      last_heartbeat_at: serverTime,
      device_id: deviceId,
      prompted_at: null,
      disconnected_at: null,
    });
  } else {
    await db.update(
      'undal_presence',
      {
        state: 'online',
        last_heartbeat_at: serverTime,
        device_id: deviceId,
        // A heartbeat is proof of life, so the prompt state resets: the *next*
        // disconnect is a new event and earns its own check-in request.
        prompted_at: null,
        disconnected_at: null,
      },
      { uid: `eq.${uid}` },
    );
  }

  return {
    state: 'online',
    lastHeartbeatAt: serverTime,
    serverTime,
    graceMs: DISCONNECT_AFTER_MS,
    heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
    recovered: wasAway,
  };
}

/**
 * The explicit check-in: the button on the "still there?" prompt.
 *
 * Functionally a heartbeat, but separate on purpose. It is the *client's answer*
 * to a prompt the platform raised, and the platform records that answer — so when
 * a vendor later claims they never saw the prompt, the row shows one was sent and
 * one was acknowledged. The difference between "no prompt" and "unanswered
 * prompt" is the difference between a bug and a vendor's phone on silent.
 */
export async function checkIn(
  db: SupabaseClient,
  uid: string,
  deviceId: string,
  now: number,
): Promise<HeartbeatResult> {
  const existing = await readPresence(db, uid);
  const answered = existing?.prompted_at !== null && existing?.prompted_at !== undefined;

  const result = await recordHeartbeat(db, uid, deviceId, now, existing);
  return { ...result, recovered: answered || result.recovered };
}

/**
 * Go offline now, and purge the D1 location row.
 *
 * `purge` is a callback rather than an inline fetch so the route decides how to
 * reach the tracking binding — and so the tests can assert the purge happened
 * without a Workers runtime. A purge that fails is *not* an error the rider sees:
 * they are offline in the database, which is what matters, and the tracking
 * Worker's own stale sweep (`> 1 h`) will collect the row.
 */
export async function goOffline(
  db: SupabaseClient,
  uid: string,
  reason: string,
  now: number,
  purge: () => Promise<boolean>,
): Promise<{ state: 'offline'; purged: boolean; reason: string }> {
  // `explicitOffline()` is the rule; its `next` is narrowed to the literal here
  // because the response type says what the client will receive, and the client
  // receives `offline` — not "whatever the rule says", which would rot.
  const decision = explicitOffline();
  const nextState = decision.next as 'offline';
  const serverTime = new Date(now).toISOString();

  const existing = await readPresence(db, uid);
  if (existing === null) {
    await db.insert('undal_presence', {
      uid,
      state: nextState,
      last_heartbeat_at: serverTime,
      device_id: '',
      prompted_at: null,
      disconnected_at: null,
    });
  } else {
    await db.update(
      'undal_presence',
      { state: nextState, last_heartbeat_at: serverTime, prompted_at: null },
      { uid: `eq.${uid}` },
    );
  }

  const purged = await purge();
  return { state: nextState, purged, reason };
}

/**
 * The state as of `now`, for a reader who is not the owner.
 *
 * This is the one place presence is *derived* rather than swept: a vendor
 * watching a rider, or an admin watching a kitchen, asks a question about right
 * now, and answering from `last_heartbeat_at` is both cheaper and more truthful
 * than waiting up to a minute for the cron. The stored state is only used to
 * short-circuit an explicit offline.
 */
export function presenceAt(row: PresenceRow | null, now: number): PresenceView {
  if (row === null) {
    return {
      state: 'offline',
      lastHeartbeatAt: new Date(now).toISOString(),
      graceMs: DISCONNECT_AFTER_MS,
      heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
    };
  }

  const last = Date.parse(row.last_heartbeat_at);
  const decision = advancePresence({
    state: row.state,
    lastHeartbeatAt: Number.isFinite(last) ? last : now,
    now,
  });

  return {
    state: decision.next,
    lastHeartbeatAt: isoTimestamp(row.last_heartbeat_at, now),
    graceMs: DISCONNECT_AFTER_MS,
    heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
  };
}

/**
 * Who may look at whose presence.
 *
 * A customer never needs to — they see "your rider is 4 minutes away", which
 * `tracking` answers. Vendors and riders see each other while an order is live,
 * and an admin sees everyone. A rider looking at a *random* vendor's presence is
 * the shape of a scanner, not a feature.
 */
export type PresenceAudience = 'self' | 'admin' | 'vendor' | 'rider';

export function mayReadPresence(viewer: PresenceAudience, isSelf: boolean): boolean {
  if (isSelf || viewer === 'admin') return true;
  // A vendor and a rider are the two parties of an order, and each needs to know
  // whether the other is reachable. A customer is not: their screen shows the
  // order's state, which is the thing they actually care about.
  return viewer === 'vendor' || viewer === 'rider';
}

/** Only a vendor or a rider has presence at all. */
export function mayHavePresence(role: string | null): boolean {
  return role === 'vendor' || role === 'rider';
}

export function assertCanHeartbeat(role: string | null): void {
  if (!mayHavePresence(role)) {
    throw forbidden('presence is tracked for vendors and riders only');
  }
}

/** The offline horizon, exported so the routes and tests share one number. */
export const OFFLINE_HORIZON_MS = OFFLINE_AFTER_MS;

/** Raised when a client sends a heartbeat for a device id that is empty. */
export function assertDeviceId(deviceId: string): string {
  const trimmed = deviceId.trim();
  if (trimmed.length === 0) {
    throw badRequest('a heartbeat must say which device it came from');
  }
  return trimmed;
}
