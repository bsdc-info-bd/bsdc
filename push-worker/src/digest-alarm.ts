/**
 * The alarm clock behind the event-driven digest engine.
 *
 * The hub's once-a-minute cron is the floor: it asks `bsdc-push-digest` for a
 * tick on every minute, so a digest always eventually goes out. This module is
 * the accelerator that sits above that floor. A Durable Object holds the next
 * alarm time in its own storage, wakes on its own alarm, runs the digest pass
 * itself, and re-arms — so digests are driven by a scheduled event at the next
 * boundary rather than by hoping a cron tick lands at the right second, and
 * they keep moving even if the hub cron drifts or a tick is dropped.
 *
 * The alarm clock ticks every 15 minutes. Member timezones include quarter-hour
 * offsets (Nepal +05:45, Chatham +12:45), so a top-of-hour alarm alone would
 * miss the local hour boundary for those members; a 15-minute grid lands on
 * every whole-, half- and quarter-hour boundary in the world. The digest pass
 * itself decides who is actually due (`digestDue` in `digest.ts`), so a tick
 * where nobody is due is a cheap read and no send.
 *
 * The Durable Object binding is optional (`DIGEST_ALARM`). Without it this
 * module still answers the pure scheduling questions and the mesh behaves
 * exactly as before: the cron drives every digest.
 */

/** The alarm grid: every 15 minutes from the epoch. */
export const ALARM_INTERVAL_MS = 15 * 60 * 1000;

/** The next grid boundary strictly after `now`. */
export function nextAlarmAt(now: number): number {
  const interval = ALARM_INTERVAL_MS;
  return Math.floor(now / interval) * interval + interval;
}

/** A compact status record stored beside the alarm time on the Durable Object. */
export interface DigestAlarmRecord {
  /** Epoch milliseconds of the next scheduled alarm. */
  nextAt: number;
  /** Epoch milliseconds of the last alarm run, or 0 before the first. */
  lastRunAt: number;
  /** Members a digest was sent to on the last run. */
  lastDue: number;
  /** Notifications marked delivered on the last run. */
  lastMarked: number;
}

/** The record a fresh Durable Object starts with. */
export function initialAlarmRecord(now: number): DigestAlarmRecord {
  return { nextAt: nextAlarmAt(now), lastRunAt: 0, lastDue: 0, lastMarked: 0 };
}

/** The record after one alarm run, re-armed for the next boundary. */
export function advanceAlarmRecord(
  previous: DigestAlarmRecord | null,
  now: number,
  due: number,
  marked: number,
): DigestAlarmRecord {
  return {
    // A tick that took longer than the grid moves forward, never re-fires the past.
    nextAt: nextAlarmAt(Math.max(now, previous?.nextAt ?? now)),
    lastRunAt: now,
    lastDue: due,
    lastMarked: marked,
  };
}

/**
 * The slice of `DurableObjectState` the alarm engine uses.
 *
 * Declared structurally so the pure scheduling logic (and its tests) do not
 * need the Workers runtime's full Durable Object types, and so a test double is
 * three methods wide.
 */
export interface AlarmStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

export interface AlarmState {
  storage: AlarmStorage;
  /** Schedules the next alarm firing (the runtime's `state.storage.setAlarm`). */
  setAlarm?(scheduledTime: number): Promise<void>;
}

/** The key the record is stored under. */
export const ALARM_RECORD_KEY = 'digest-alarm';

/**
 * Reads the stored record, or `null` when none has been written yet.
 * A corrupt record is treated as absent: the next alarm rebuilds it.
 */
export async function readAlarmRecord(state: AlarmState): Promise<DigestAlarmRecord | null> {
  try {
    const raw = await state.storage.get<DigestAlarmRecord>(ALARM_RECORD_KEY);
    if (raw === undefined || raw === null || typeof raw !== 'object') return null;
    const record = raw as Partial<DigestAlarmRecord>;
    if (typeof record.nextAt !== 'number' || !Number.isFinite(record.nextAt)) return null;
    return {
      nextAt: record.nextAt,
      lastRunAt: typeof record.lastRunAt === 'number' ? record.lastRunAt : 0,
      lastDue: typeof record.lastDue === 'number' ? record.lastDue : 0,
      lastMarked: typeof record.lastMarked === 'number' ? record.lastMarked : 0,
    };
  } catch {
    return null;
  }
}

/** Writes the record. A storage failure is logged and swallowed by the caller. */
export async function writeAlarmRecord(
  state: AlarmState,
  record: DigestAlarmRecord,
): Promise<void> {
  await state.storage.put(ALARM_RECORD_KEY, record);
}
