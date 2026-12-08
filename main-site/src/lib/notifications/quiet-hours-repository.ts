import { isConfigured } from '@/lib/env';
import { getSupabase } from '@/lib/supabase/client';

export type NotificationDigestMode = 'instant' | 'hourly' | 'daily' | 'weekly' | 'off';

export interface QuietHoursPrefs {
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
  bypassOrderAlarm: boolean;
  bypassSecurity: boolean;
  digestMode: NotificationDigestMode;
}

export const DEFAULT_QUIET_HOURS: QuietHoursPrefs = {
  enabled: false,
  start: '22:00',
  end: '07:00',
  timezone: 'Asia/Dhaka',
  bypassOrderAlarm: true,
  bypassSecurity: true,
  digestMode: 'instant',
};

const DIGEST_MODES = new Set<NotificationDigestMode>([
  'instant',
  'hourly',
  'daily',
  'weekly',
  'off',
]);

function coerceRow(
  raw:
    | {
        quiet_hours_enabled?: boolean;
        quiet_hours_start?: string;
        quiet_hours_end?: string;
        quiet_hours_tz?: string;
        bypass_order_alarm?: boolean;
        bypass_security?: boolean;
        notification_digest_mode?: string;
      }
    | null
    | undefined,
): QuietHoursPrefs {
  if (!raw) return DEFAULT_QUIET_HOURS;
  const mode = (raw.notification_digest_mode ?? 'instant') as NotificationDigestMode;
  return {
    enabled: Boolean(raw.quiet_hours_enabled),
    start: raw.quiet_hours_start || '22:00',
    end: raw.quiet_hours_end || '07:00',
    timezone: raw.quiet_hours_tz || 'Asia/Dhaka',
    bypassOrderAlarm: raw.bypass_order_alarm ?? true,
    bypassSecurity: raw.bypass_security ?? true,
    digestMode: DIGEST_MODES.has(mode) ? mode : 'instant',
  };
}

/** Loads the signed-in member's Quiet Hours & digest schedule via `0205` RPC. */
export async function fetchMyQuietHours(): Promise<QuietHoursPrefs> {
  if (!isConfigured.supabase) return DEFAULT_QUIET_HOURS;
  const { data, error } = await getSupabase().rpc('my_quiet_hours');
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return coerceRow(row);
}

/** Updates Quiet Hours, bypass toggles & digest mode atomically in Postgres. */
export async function saveMyQuietHours(patch: Partial<QuietHoursPrefs>): Promise<QuietHoursPrefs> {
  if (!isConfigured.supabase) return { ...DEFAULT_QUIET_HOURS, ...patch };
  const { data, error } = await getSupabase().rpc('update_quiet_hours', {
    ...(patch.enabled !== undefined ? { p_enabled: patch.enabled } : {}),
    ...(patch.start !== undefined ? { p_start: patch.start } : {}),
    ...(patch.end !== undefined ? { p_end: patch.end } : {}),
    ...(patch.timezone !== undefined ? { p_tz: patch.timezone } : {}),
    ...(patch.bypassOrderAlarm !== undefined
      ? { p_bypass_order_alarm: patch.bypassOrderAlarm }
      : {}),
    ...(patch.bypassSecurity !== undefined ? { p_bypass_security: patch.bypassSecurity } : {}),
    ...(patch.digestMode !== undefined ? { p_digest_mode: patch.digestMode } : {}),
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return coerceRow(row);
}

/** Pure client-side mirror of `bsdc.is_in_quiet_hours` for live status indicator badges. */
export function isWithinQuietHours(prefs: QuietHoursPrefs, at: Date = new Date()): boolean {
  if (!prefs.enabled) return false;
  const fmt = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const sm = fmt.exec(prefs.start);
  const em = fmt.exec(prefs.end);
  if (!sm || !em) return false;
  const startMin = Number(sm[1]) * 60 + Number(sm[2]);
  const endMin = Number(em[1]) * 60 + Number(em[2]);
  if (startMin === endMin) return false;

  let curMin: number;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: prefs.timezone || 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    curMin = h * 60 + m;
  } catch {
    curMin = at.getUTCHours() * 60 + at.getUTCMinutes();
  }

  return startMin < endMin
    ? curMin >= startMin && curMin < endMin
    : curMin >= startMin || curMin < endMin;
}
