import { isConfigured } from '@/lib/env';
import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import {
  detectDeviceTimezone,
  parseMemberInsights,
  type MemberInsights,
  type ReminderPreferences,
} from './types';

/** Reads the one server-side source shared by Web and Android. */
export async function fetchMemberInsights(timezone?: string): Promise<MemberInsights> {
  if (!isConfigured.supabase) throw new Error('supabase/not-configured');
  const { data, error } = await getSupabase().rpc('my_member_insights', {
    p_timezone: timezone ?? null,
  });
  if (error) throw toDataError(error);
  const parsed = parseMemberInsights(data);
  if (parsed === null) throw new Error('member-insights/invalid-response');
  return parsed;
}

/** Sends the device IANA zone; no location permission or GPS is involved. */
export async function syncDeviceTimezone(timezone = detectDeviceTimezone()): Promise<string> {
  if (!isConfigured.supabase) return timezone;
  const { error } = await getSupabase().rpc('sync_member_timezone', {
    p_timezone: timezone,
  });
  if (error) throw toDataError(error);
  return timezone;
}

export async function saveReminderPreferences(
  patch: Partial<ReminderPreferences>,
): Promise<void> {
  if (!isConfigured.supabase) return;
  const { error } = await getSupabase().rpc('update_member_reminder_preferences', {
    ...(patch.reminderEnabled !== undefined
      ? { p_streak_reminders_enabled: patch.reminderEnabled }
      : {}),
    ...(patch.reminderTime !== undefined ? { p_reminder_time: patch.reminderTime } : {}),
    ...(patch.miniAiEnabled !== undefined ? { p_mini_ai_enabled: patch.miniAiEnabled } : {}),
  });
  if (error) throw toDataError(error);
}
