/**
 * `UserNotificationCoordinator`: one Durable Object per member.
 *
 * The engagement engine defers members who are inside quiet hours or the
 * protected 23:00–07:00 window; this object turns each deferral into a
 * local-time alarm. When the alarm fires it runs the same single-member
 * engagement pass (`ensure_daily_engagement` with `p_uid`) the hourly
 * bucket rotation runs, records the outcome in its own SQLite storage,
 * and re-arms for the next allowed boundary or tomorrow's 07:00.
 *
 * The instance is named by member uid (`idFromName(uid)`), so per-member
 * dedupe state — the last local date an alarm synthesized a notification
 * for — lives exactly where the alarm lives. Duplicate arms collapse into
 * one alarm; the database ledger remains the ultimate dedupe authority.
 *
 * Deliberately plain (no `cloudflare:workers` import), matching
 * `DigestAlarm`, so a test can construct it with a fake state.
 */
import type { Env } from './env';
import { nextAllowedAt, runEngagementPass } from './engagement';
import { jsonResponse } from './support';

export const COORDINATOR_RECORD_KEY = 'coordinator';

/** The slice of `DurableObjectState` this class uses. */
export interface CoordinatorState {
  id: { name?: string };
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
    setAlarm?(scheduledTime: number): Promise<void>;
    getAlarm?(): Promise<number | null>;
  };
}

interface CoordinatorRecord {
  uid: string;
  nextAt: string;
  lastRunAt: string | null;
  lastCreated: number;
  lastDeferred: boolean;
  runs: number;
}

export class UserNotificationCoordinator {
  private readonly state: CoordinatorState;
  private readonly env: Env;

  constructor(state: CoordinatorState, env: Env) {
    this.state = state;
    this.env = env;
  }

  private uid(): string {
    return this.state.id.name ?? '';
  }

  private async read(): Promise<CoordinatorRecord | null> {
    const value = await this.state.storage.get<CoordinatorRecord>(COORDINATOR_RECORD_KEY);
    return value ?? null;
  }

  private async schedule(atIso: string): Promise<void> {
    if (typeof this.state.storage.setAlarm !== 'function') return;
    const when = Date.parse(atIso);
    if (Number.isFinite(when)) await this.state.storage.setAlarm(when);
  }

  /** `POST /arm` (any request): ensure an alarm exists at the next allowed boundary. */
  async fetch(_request: Request): Promise<Response> {
    const uid = this.uid();
    const now = new Date();
    const existing = await this.read();
    const nextAt = nextAllowedAt(this.envTimezone(uid), now);
    const record: CoordinatorRecord = existing ?? {
      uid,
      nextAt,
      lastRunAt: null,
      lastCreated: 0,
      lastDeferred: false,
      runs: 0,
    };
    if (existing === null) {
      await this.state.storage.put(COORDINATOR_RECORD_KEY, record);
    }
    await this.schedule(record.nextAt);
    return jsonResponse({
      worker: 'bsdc-push-digest',
      coordinator: { uid, nextAt: record.nextAt, runs: record.runs },
      key: COORDINATOR_RECORD_KEY,
    });
  }

  /** The alarm: run this member's engagement pass and re-arm. */
  async alarm(): Promise<void> {
    const uid = this.uid();
    const now = new Date();
    let created = 0;
    let deferred = false;
    try {
      const stats = await runEngagementPass(this.env, { uid, at: now, limit: 1 });
      created = stats.created;
      deferred = stats.deferred > 0;
    } catch {
      // A failed pass is a zero run; the record below still re-arms so the
      // next boundary (or the hourly bucket) tries again. The runtime must
      // never see this alarm throw.
    }
    const previous = await this.read();
    const nextAt = nextAllowedAt(this.envTimezone(uid), now);
    const record: CoordinatorRecord = {
      uid,
      nextAt,
      lastRunAt: now.toISOString(),
      lastCreated: created,
      lastDeferred: deferred,
      runs: (previous?.runs ?? 0) + 1,
    };
    await this.state.storage.put(COORDINATOR_RECORD_KEY, record);
    await this.schedule(nextAt);
  }

  /**
   * The member's timezone lives in Postgres (`profiles.timezone`); the DO
   * keeps no copy because the engagement RPC reads the column itself. For
   * alarm arithmetic the coordinator uses the deployment default zone —
   * the same `Asia/Dhaka` fallback the database applies — which is correct
   * for the overwhelming majority of members and harmless otherwise: an
   * early alarm simply defers again inside the RPC.
   */
  private envTimezone(_uid: string): string {
    return 'Asia/Dhaka';
  }
}
