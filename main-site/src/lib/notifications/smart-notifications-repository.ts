import { isConfigured } from '@/lib/env';
import { getSupabase } from '@/lib/supabase/client';

export interface SmartNotificationPrefs {
  enabled: boolean;
  dailyTarget: number;
  fallbackEnabled: boolean;
}

export const DEFAULT_SMART_NOTIFICATION_PREFS: SmartNotificationPrefs = {
  enabled: true,
  dailyTarget: 5,
  fallbackEnabled: true,
};

type SmartNotificationRow = {
  enabled?: unknown;
  daily_target?: unknown;
  fallback_enabled?: unknown;
} | null;

/** Keep malformed or older database responses safe at the client boundary. */
export function coerceSmartNotificationPrefs(raw: SmartNotificationRow): SmartNotificationPrefs {
  if (!raw) return { ...DEFAULT_SMART_NOTIFICATION_PREFS };
  const target = raw.daily_target;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    dailyTarget:
      typeof target === 'number' && Number.isInteger(target) && target >= 5 && target <= 20
        ? target
        : 5,
    fallbackEnabled: typeof raw.fallback_enabled === 'boolean' ? raw.fallback_enabled : true,
  };
}

function firstRow(data: unknown): SmartNotificationRow {
  const row: unknown = Array.isArray(data) ? (data as unknown[])[0] : data;
  return row !== null && typeof row === 'object' && !Array.isArray(row) ? row : null;
}

/** Load only the signed-in member's recommendation preferences. */
export async function fetchMySmartNotificationPreferences(): Promise<SmartNotificationPrefs> {
  if (!isConfigured.supabase) return { ...DEFAULT_SMART_NOTIFICATION_PREFS };
  const { data, error } = await getSupabase().rpc('my_smart_notification_preferences');
  if (error) throw error;
  return coerceSmartNotificationPrefs(firstRow(data));
}

/** Update the member's own recommendation policy atomically in Postgres. */
export async function saveMySmartNotificationPreferences(
  patch: Partial<SmartNotificationPrefs>,
): Promise<SmartNotificationPrefs> {
  if (!isConfigured.supabase) return { ...DEFAULT_SMART_NOTIFICATION_PREFS, ...patch };
  const { data, error } = await getSupabase().rpc('update_smart_notification_preferences', {
    ...(patch.enabled !== undefined ? { p_enabled: patch.enabled } : {}),
    ...(patch.dailyTarget !== undefined ? { p_daily_target: patch.dailyTarget } : {}),
    ...(patch.fallbackEnabled !== undefined ? { p_fallback_enabled: patch.fallbackEnabled } : {}),
  });
  if (error) throw error;
  return coerceSmartNotificationPrefs(firstRow(data));
}
