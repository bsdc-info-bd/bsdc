import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type { MyModerationHistoryRow } from '@/lib/supabase/types';
import {
  isModerationCaseAddress,
  mapMyModerationRows,
  type MyModerationCase,
} from './my-moderation';

export async function fetchMyModerationHistory(limit = 200): Promise<MyModerationCase[]> {
  const { data, error } = await getSupabase()
    .rpc('my_moderation_history', { p_limit: limit })
    .returns<MyModerationHistoryRow[]>();
  if (error) throw toDataError(error);
  return mapMyModerationRows(data ?? []);
}

export async function fetchMyModerationCase(
  date: string,
  id: string,
): Promise<MyModerationCase | null> {
  if (!isModerationCaseAddress(date, id)) return null;
  const { data, error } = await getSupabase()
    .rpc('my_moderation_case', { p_report_id: id, p_utc_date: date })
    .returns<MyModerationHistoryRow[]>();
  if (error) throw toDataError(error);
  const row = data?.[0];
  return row === undefined ? null : (mapMyModerationRows([row])[0] ?? null);
}
