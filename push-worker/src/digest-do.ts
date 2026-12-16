/**
 * `DigestAlarm`: the Durable Object behind the event-driven digest engine.
 *
 * One instance (named `digest`) holds the next alarm time in its own storage.
 * When the alarm fires it runs the same `runDigestPass` the hub cron calls,
 * records what the run did, and re-arms for the next 15-minute boundary. The
 * pass itself is idempotent — the database marks are what make a notification
 * delivered — so an alarm that lands beside a cron tick costs one read and no
 * duplicate sends.
 *
 * The class is deliberately plain (no `cloudflare:workers` import): the
 * Workers runtime accepts any exported class with a `(state, env)` constructor
 * as a Durable Object, and a plain class can be constructed directly in a test
 * with a three-method fake state.
 */
import type { Env } from './env';
import {
  ALARM_RECORD_KEY,
  advanceAlarmRecord,
  initialAlarmRecord,
  nextAlarmAt,
  readAlarmRecord,
  writeAlarmRecord,
  type AlarmState,
} from './digest-alarm';
import { runDigestPass } from './digest-worker';
import { jsonResponse } from './support';

/** The slice of `DurableObjectState` this class uses. */
export interface DigestAlarmState extends AlarmState {
  storage: AlarmState['storage'] & {
    setAlarm?(scheduledTime: number): Promise<void>;
  };
}

export class DigestAlarm {
  private readonly state: DigestAlarmState;
  private readonly env: Env;

  constructor(state: DigestAlarmState, env: Env) {
    this.state = state;
    this.env = env;
  }

  /** `POST /arm` (or any request): ensure the alarm is scheduled and answer status. */
  async fetch(_request: Request): Promise<Response> {
    const now = Date.now();
    const existing = await readAlarmRecord(this.state);
    const record = existing ?? initialAlarmRecord(now);
    if (existing === null) await writeAlarmRecord(this.state, record);
    await this.schedule(record.nextAt);
    return jsonResponse({
      worker: 'bsdc-push-digest',
      alarm: { ...record, scheduled: true },
      key: ALARM_RECORD_KEY,
    });
  }

  /** The alarm: run the digest pass, record what happened, re-arm. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const previous = await readAlarmRecord(this.state);
    let due = 0;
    let marked = 0;
    try {
      const stats = await runDigestPass(this.env, { now });
      due = stats.due;
      marked = stats.marked;
    } catch {
      // A failed pass is recorded as a zero run; the next alarm (or the hub
      // cron) tries again. Nothing here throws into the runtime.
    }
    const record = advanceAlarmRecord(previous, now, due, marked);
    try {
      await writeAlarmRecord(this.state, record);
    } catch {
      // Storage failures fall through to the next alarm.
    }
    await this.schedule(record.nextAt);
  }

  private async schedule(at: number): Promise<void> {
    if (typeof this.state.storage.setAlarm !== 'function') return;
    try {
      await this.state.storage.setAlarm(nextAlarmAt(Math.max(at - 1, 0)));
    } catch {
      // Nothing to do: the hub cron remains the floor.
    }
  }
}
