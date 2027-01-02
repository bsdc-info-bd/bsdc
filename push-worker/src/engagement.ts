/**
 * Daily engagement guarantee — the worker side of the minimum-6 engine.
 *
 * Each hourly hub tick runs one bucket of `ensure_daily_engagement`
 * (migration 0232): deterministic `abs(hashtext(uid)) % 10` sharding, one
 * full rotation every ten hours, members under six notifications for their
 * local day receive at most one spaced community-pulse fallback, and
 * members resting in quiet hours or the 23:00–07:00 protected window are
 * reported back as `deferred` so the coordinator Durable Object can arm a
 * per-member alarm at their next allowed local boundary.
 *
 * The database owns every invariant that matters (quota cap, spacing,
 * quiet hours, dedupe). This module is a thin, fail-soft driver: a failed
 * pass is a skipped pass, because the next tick — or the GitHub Actions
 * fallback workflow — tries again.
 */
import { callRpc } from './api';
import type { Env } from './env';

export interface EngagementRow {
  uid: string;
  created: number;
  deferred: boolean;
}

export interface EngagementStats {
  rows: EngagementRow[];
  created: number;
  deferred: number;
}

/** Ten deterministic buckets; each hourly tick takes the next one. */
export const ENGAGEMENT_BUCKETS = 10;

export async function runEngagementPass(
  env: Env,
  options: {
    bucket?: number;
    of?: number;
    uid?: string;
    at?: Date;
    limit?: number;
  } = {},
): Promise<EngagementStats> {
  const at = options.at ?? new Date();
  const of = options.of ?? ENGAGEMENT_BUCKETS;
  const bucket = options.bucket ?? Math.floor(at.getTime() / 3_600_000) % of;
  const rows = await callRpc<EngagementRow[] | null>(env, 'ensure_daily_engagement', {
    p_secret: env.PUSH_FLUSH_SECRET,
    p_bucket: bucket,
    p_of: of,
    p_at: at.toISOString(),
    p_limit: options.limit ?? 200,
    ...(options.uid !== undefined ? { p_uid: options.uid } : {}),
  });
  const list = Array.isArray(rows) ? rows : [];
  let created = 0;
  let deferred = 0;
  for (const row of list) {
    if (typeof row?.created === 'number') created += row.created;
    if (row?.deferred === true) deferred += 1;
  }
  await armDeferred(env, list).catch(() => undefined);
  return { rows: list, created, deferred };
}

/**
 * Arm a coordinator alarm for every deferred member (bounded per pass).
 * The Durable Object instance is named by uid, so all of a member's
 * scheduling lives in one SQLite-backed object with one alarm.
 */
export async function armDeferred(env: Env, rows: EngagementRow[]): Promise<number> {
  const coordinator = env.COORDINATOR;
  if (coordinator === undefined || coordinator === null) return 0;
  let armed = 0;
  for (const row of rows) {
    if (row.deferred !== true || typeof row.uid !== 'string' || row.uid === '') continue;
    if (armed >= 50) break;
    try {
      const stub = coordinator.get(coordinator.idFromName(row.uid));
      // Bounded like every other outbound call in the mesh: an unanswered
      // coordinator must never stall the cron tick (or the DO's own alarm).
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        await stub.fetch('https://coordinator/arm', {
          method: 'POST',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      armed += 1;
    } catch {
      // Arming is best-effort: the hourly bucket rotation revisits the
      // member within the same local day.
    }
  }
  return armed;
}

// ---------------------------------------------------------------------------
// Local-boundary arithmetic (Intl is available in the Workers runtime).
// ---------------------------------------------------------------------------

interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

function zonedParts(timeZone: string, date: Date): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string): number => {
    const found = parts.find((p) => p.type === type);
    return found === undefined ? 0 : Number(found.value);
  };
  let hour = get('hour');
  if (hour === 24) hour = 0; // some runtimes emit 24 at midnight
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour,
    minute: get('minute'),
    second: get('second'),
  };
}

/** UTC milliseconds for a wall-clock time in `timeZone` (two-pass offset). */
function zonedToUtc(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = zonedParts(timeZone, new Date(targetAsUtc));
  const firstAsUtc = Date.UTC(
    first.year,
    first.month - 1,
    first.day,
    first.hour,
    first.minute,
    first.second,
  );
  const guess = targetAsUtc + (targetAsUtc - firstAsUtc);
  const second = zonedParts(timeZone, new Date(guess));
  const secondAsUtc = Date.UTC(
    second.year,
    second.month - 1,
    second.day,
    second.hour,
    second.minute,
    second.second,
  );
  return guess + (targetAsUtc - secondAsUtc);
}

function plusDays(year: number, month: number, day: number, add: number): [number, number, number] {
  const d = new Date(Date.UTC(year, month - 1, day + add));
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

/**
 * The next instant at which a synthesized engagement notification may land
 * for a member in `timeZone`: inside the 07:00–23:00 local window. Members
 * deferred by quiet hours re-enter at 07:00; members awake and under quota
 * retry after the two-hour spacing interval (clamped to the window).
 */
export function nextAllowedAt(timeZone: string, now: Date = new Date()): string {
  let tz = timeZone;
  try {
    zonedParts(tz, now);
  } catch {
    tz = 'Asia/Dhaka';
  }
  const local = zonedParts(tz, now);
  if (local.hour < 7) {
    return new Date(zonedToUtc(tz, local.year, local.month, local.day, 7, 0)).toISOString();
  }
  if (local.hour >= 23) {
    const [y, m, d] = plusDays(local.year, local.month, local.day, 1);
    return new Date(zonedToUtc(tz, y, m, d, 7, 0)).toISOString();
  }
  const retry = new Date(now.getTime() + 2 * 3_600_000);
  const retryLocal = zonedParts(tz, retry);
  if (retryLocal.hour < 7 || retryLocal.hour >= 23) {
    const [y, m, d] =
      retryLocal.hour >= 23
        ? plusDays(retryLocal.year, retryLocal.month, retryLocal.day, 1)
        : [retryLocal.year, retryLocal.month, retryLocal.day];
    return new Date(zonedToUtc(tz, y, m, d, 7, 0)).toISOString();
  }
  return retry.toISOString();
}
