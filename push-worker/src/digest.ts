/**
 * Who gets a digest, and when.
 *
 * A member chooses one of five notification rhythms (0205): `instant`, which
 * the hub delivers within the minute; `hourly`, `daily` and `weekly`, which are
 * collapsed into one summary at a member-local boundary; and `off`, which the
 * database suppresses itself. Quiet hours are enforced in the database too —
 * `push_pending_devices` and `fcm_pending_devices` do not return a row while a
 * member is inside their quiet window.
 *
 * This module is the delivery half of that preference. It reads the seven
 * columns it needs from `public.profiles` — which the database already exposes
 * to the publishable key — and answers two questions:
 *
 *   - does a member's digest boundary fall on this tick? (`digestDue`)
 *   - when a member is inside their quiet window, is their digest held?
 *     (`quietHolds`)
 *
 * An `instant` member is never touched by either question: their rows go out
 * on the next minute. A member whose preference cannot be read is treated as
 * `instant`, because an unreadable preference must never be the reason a
 * notification is late or lost.
 */
import type { Env } from './env';

export type DigestMode = 'instant' | 'hourly' | 'daily' | 'weekly' | 'off';

/** Which cohort a delivery pass serves. */
export type DigestGate = 'off' | 'instant' | 'digest';

export interface DigestPrefs {
  mode: DigestMode;
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  tz: string;
}

export interface DigestConfig {
  /** Member-local hour a daily or weekly digest is delivered, 0–23. */
  hour: number;
  /** Member-local weekday a weekly digest is delivered, 0 = Monday … 6 = Sunday. */
  weekday: number;
}

export const DEFAULT_DIGEST_HOUR = 8;
export const DEFAULT_DIGEST_WEEKDAY = 5;

const MODES: readonly DigestMode[] = ['instant', 'hourly', 'daily', 'weekly', 'off'];

/** Kinds the database treats as urgent: they bypass quiet hours and digests. */
const URGENT_KINDS = new Set([
  'security',
  'moderation',
  'account_warning',
  'system_alert',
  'report',
  'order_alarm',
  'mk_vendor_order',
  'vendor_order_new',
]);

const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const TIME_PATTERN = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

/** The digest boundary this Worker is configured with. */
export function digestConfigFrom(env: Env): DigestConfig {
  const hourRaw = Number.parseInt(String(env.DIGEST_HOUR ?? ''), 10);
  const weekdayRaw = Number.parseInt(String(env.DIGEST_WEEKDAY ?? ''), 10);
  return {
    hour: Number.isFinite(hourRaw) && hourRaw >= 0 && hourRaw <= 23 ? hourRaw : DEFAULT_DIGEST_HOUR,
    weekday:
      Number.isFinite(weekdayRaw) && weekdayRaw >= 0 && weekdayRaw <= 6
        ? weekdayRaw
        : DEFAULT_DIGEST_WEEKDAY,
  };
}

/** The gate this Worker runs with, from its own configuration (`off` = all). */
export function digestGateFrom(env: Env): DigestGate {
  const raw = (env.DIGEST_GATE ?? '').trim().toLowerCase();
  return raw === 'instant' || raw === 'digest' ? raw : 'off';
}

/**
 * Whether a notification is urgent.
 *
 * This mirrors `bsdc.notification_should_push` (0205): a brand-new order alarm
 * and a security or moderation notice are delivered even inside quiet hours and
 * even when the digest is switched off. Those rows never wait for a digest.
 */
export function isUrgentNotification(target: { kind: string; url: string }): boolean {
  const kind = (target.kind ?? '').trim().toLowerCase();
  const url = target.url ?? '';
  if (URGENT_KINDS.has(kind)) return true;
  // The database preference gate remains authoritative. This URL-scoped check
  // only prevents an explicitly enabled daily reminder waiting for a digest;
  // lookalike paths and other kinds retain the normal digest behavior.
  if (kind === 'notice_reminder' && /^\/streak([/?#]|$)/.test(url)) return true;
  if (/[?&]alarm=new(?:&|#|$)/.test(url)) return true;
  if (url.startsWith('/u/moderation') || url.startsWith('/settings/security')) return true;
  return false;
}

export interface LocalClock {
  hour: number;
  minute: number;
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
}

/** A member's wall clock at `now`, in the timezone they chose. */
export function localClock(tz: string, now: number): LocalClock {
  const zone = tz.trim().length >= 2 ? tz.trim() : 'UTC';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    }).formatToParts(new Date(now));
  } catch {
    return zone === 'UTC' ? { hour: 0, minute: 0, weekday: 0 } : localClock('UTC', now);
  }
  let hour = 0;
  let minute = 0;
  let weekday = 0;
  for (const part of parts) {
    if (part.type === 'hour') hour = Number.parseInt(part.value, 10) % 24;
    else if (part.type === 'minute') minute = Number.parseInt(part.value, 10);
    else if (part.type === 'weekday') weekday = WEEKDAYS[part.value] ?? 0;
  }
  return { hour, minute, weekday };
}

function parseMinutes(hhmm: string): number | null {
  const match = TIME_PATTERN.exec(hhmm.trim());
  if (match === null) return null;
  return Number.parseInt(match[1] ?? '0', 10) * 60 + Number.parseInt(match[2] ?? '0', 10);
}

/** Whether `now` falls inside the member's quiet window (mirrors 0205). */
export function quietHolds(pref: DigestPrefs, now: number): boolean {
  if (!pref.quietEnabled) return false;
  const start = parseMinutes(pref.quietStart);
  const end = parseMinutes(pref.quietEnd);
  if (start === null || end === null || start === end) return false;
  const clock = localClock(pref.tz, now);
  const current = clock.hour * 60 + clock.minute;
  return start < end ? current >= start && current < end : current >= start || current < end;
}

/** The minutes elapsed since `hh:mm` on the member's local clock, 0–1439. */
export function minutesSinceLocalTime(tz: string, now: number, hhmm: string): number {
  const target = parseMinutes(hhmm);
  if (target === null) return Number.MAX_SAFE_INTEGER;
  const clock = localClock(tz, now);
  return (clock.hour * 60 + clock.minute - target + 1440) % 1440;
}

function quietEndedRecently(pref: DigestPrefs, now: number): boolean {
  if (!pref.quietEnabled) return false;
  if (parseMinutes(pref.quietEnd) === null) return false;
  return minutesSinceLocalTime(pref.tz, now, pref.quietEnd) < 60;
}

/**
 * Whether this member's digest boundary falls on this tick.
 *
 *   - `hourly`: the first two minutes of each member-local hour. This keeps
 *     every member to one hourly boundary instead of firing at whatever minute
 *     of the hour their row happened to wait — and a row that arrives at 10:35
 *     waits for 11:00, at most 59 minutes, which is still hourly.
 *   - `daily`: the member-local hour equals `config.hour`.
 *   - `weekly`: as `daily`, and the weekday equals `config.weekday`.
 *   - any: the member's quiet window ended in the last hour, so a digest that
 *     quiet hours held back is released on the next tick rather than a day
 *     later.
 *
 * Quiet hours are not re-checked here: the database already suppresses the
 * pending rows while they are in force, so there is nothing to send until the
 * window passes.
 */
export function digestDue(pref: DigestPrefs, now: number, config: DigestConfig): boolean {
  if (pref.mode !== 'hourly' && pref.mode !== 'daily' && pref.mode !== 'weekly') return false;
  if (quietEndedRecently(pref, now)) return true;
  const clock = localClock(pref.tz, now);
  if (pref.mode === 'hourly') return clock.minute < 2;
  if (clock.hour !== config.hour) return false;
  if (pref.mode === 'daily') return true;
  return clock.weekday === config.weekday;
}

function normalizeMode(raw: unknown): DigestMode {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (MODES as readonly string[]).includes(value) ? (value as DigestMode) : 'instant';
}

function normalizePrefs(row: Record<string, unknown>): DigestPrefs {
  return {
    mode: normalizeMode(row['notification_digest_mode']),
    quietEnabled: row['quiet_hours_enabled'] === true,
    quietStart: typeof row['quiet_hours_start'] === 'string' ? row['quiet_hours_start'] : '22:00',
    quietEnd: typeof row['quiet_hours_end'] === 'string' ? row['quiet_hours_end'] : '07:00',
    tz: typeof row['quiet_hours_tz'] === 'string' ? row['quiet_hours_tz'] : 'Asia/Dhaka',
  };
}

const UID_PATTERN = /^[A-Za-z0-9_.:@+-]{1,128}$/;
const PROFILE_COLUMNS =
  'uid,status,notification_digest_mode,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,quiet_hours_tz';

/**
 * Reads the digest preferences of the given members.
 *
 * The publishable key is enough: `public.profiles` is granted to `anon` and the
 * `profiles_read_public` policy returns active profiles. A member whose row
 * cannot be read is simply absent from the map, which every caller treats as
 * "instant" — unknown never means "hold it back".
 */
export async function fetchDigestPrefs(
  env: Env,
  uids: readonly string[],
): Promise<Map<string, DigestPrefs>> {
  const out = new Map<string, DigestPrefs>();
  const base = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_ANON_KEY ?? '').trim();
  if (base.length === 0 || key.length === 0) return out;
  const unique = [...new Set(uids.filter((uid) => UID_PATTERN.test(uid)))];
  if (unique.length === 0) return out;

  for (let start = 0; start < unique.length; start += 100) {
    const chunk = unique.slice(start, start + 100);
    const filter = encodeURIComponent(`in.(${chunk.map((uid) => `"${uid}"`).join(',')})`);
    const url = `${base}/rest/v1/profiles?select=${encodeURIComponent(PROFILE_COLUMNS)}&uid=${filter}`;
    const headers: Record<string, string> = { apikey: key, accept: 'application/json' };
    if (!key.startsWith('sb_')) headers['authorization'] = `Bearer ${key}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(url, { headers, signal: controller.signal });
      if (!response.ok) {
        await response.text().catch(() => '');
        continue;
      }
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (row === null || typeof row !== 'object') continue;
        const record = row as Record<string, unknown>;
        const uid = typeof record['uid'] === 'string' ? record['uid'] : '';
        if (uid.length === 0) continue;
        out.set(uid, normalizePrefs(record));
      }
    } catch {
      // A preference read that fails falls back to instant delivery.
    } finally {
      clearTimeout(timeout);
    }
  }
  return out;
}
