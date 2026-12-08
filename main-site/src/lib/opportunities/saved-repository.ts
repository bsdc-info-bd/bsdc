import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';

export type SavedOpportunityKind = 'job' | 'gig' | 'event' | 'project';

export interface SavedOpportunityRow {
  readonly id: string;
  readonly kind: SavedOpportunityKind;
  readonly targetId: string;
  readonly note: string;
  readonly createdAt: string;
}

function isSavedKind(value: string): value is SavedOpportunityKind {
  return value === 'job' || value === 'gig' || value === 'event' || value === 'project';
}

/**
 * Toggles a synced bookmark for a Job, Gig, Event, or Project via `toggle_saved_opportunity` (0206).
 * Returns `true` if now saved, `false` if removed. Syncs across Web and Android in real time.
 */
export async function toggleSavedOpportunity(
  kind: SavedOpportunityKind,
  targetId: string,
  note = '',
): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('toggle_saved_opportunity', {
    p_kind: kind,
    p_target_id: targetId,
    p_note: note.trim().slice(0, 280),
  });
  if (error) throw toDataError(error);
  return Boolean(data);
}

/**
 * Lists the signed-in member's synced saved opportunities (`my_saved_opportunities`, 0206).
 */
export async function fetchMySavedOpportunities(
  kind?: SavedOpportunityKind,
  limit = 60,
): Promise<SavedOpportunityRow[]> {
  const { data, error } = await getSupabase().rpc('my_saved_opportunities', {
    p_kind: kind ?? null,
    p_limit: Math.min(Math.max(Math.trunc(limit), 1), 120),
  });
  if (error) throw toDataError(error);
  const rows = Array.isArray(data) ? data : [];
  const out: SavedOpportunityRow[] = [];
  for (const row of rows) {
    if (typeof row.kind === 'string' && isSavedKind(row.kind)) {
      out.push({
        id: row.id,
        kind: row.kind,
        targetId: row.target_id,
        note: row.note ?? '',
        createdAt: row.created_at,
      });
    }
  }
  return out;
}
