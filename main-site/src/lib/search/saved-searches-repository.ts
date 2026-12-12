import { getSupabase } from '@/lib/supabase/client';
import type { Json } from '@/lib/supabase/types';

export type SavedSearchScope =
  | 'all'
  | 'posts'
  | 'people'
  | 'groups'
  | 'events'
  | 'jobs'
  | 'gigs'
  | 'projects'
  | 'courses'
  | 'shop';

export interface SavedSearchRow {
  readonly id: string;
  readonly query: string;
  readonly scope: SavedSearchScope;
  readonly alertEnabled: boolean;
  readonly updatedAt: string;
}

const VALID_SCOPES = new Set<string>([
  'all',
  'posts',
  'people',
  'groups',
  'events',
  'jobs',
  'gigs',
  'projects',
  'courses',
  'shop',
]);

export function normaliseSavedSearchScope(raw: string | undefined): SavedSearchScope {
  if (raw && VALID_SCOPES.has(raw)) return raw as SavedSearchScope;
  return 'all';
}

/** Lists the signed-in member's synced `saved_searches` (migration `0206`). */
export async function listSavedSearches(limit = 20): Promise<SavedSearchRow[]> {
  const { data, error } = await getSupabase()
    .from('saved_searches')
    .select('id, query, scope, alert_enabled, updated_at')
    .order('updated_at', { ascending: false })
    .limit(Math.max(1, Math.min(50, limit)));
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    query: row.query,
    scope: normaliseSavedSearchScope(row.scope),
    alertEnabled: Boolean(row.alert_enabled),
    updatedAt: row.updated_at,
  }));
}

/** Saves (or refreshes timestamp for) a search query under owner-only RLS. */
export async function saveSearchQuery(
  uid: string,
  rawQuery: string,
  scope: SavedSearchScope = 'all',
  filters: Record<string, Json> = {},
): Promise<SavedSearchRow> {
  const query = rawQuery.trim().slice(0, 160);
  if (!query) throw new Error('EMPTY_QUERY');
  const existing = await listSavedSearches(50);
  const dup = existing.find(
    (item) => item.scope === scope && item.query.trim().toLowerCase() === query.toLowerCase(),
  );
  if (dup) {
    const { data, error } = await getSupabase()
      .from('saved_searches')
      .update({ updated_at: new Date().toISOString(), filters })
      .eq('id', dup.id)
      .select('id, query, scope, alert_enabled, updated_at')
      .single();
    if (error) throw error;
    return {
      id: data.id,
      query: data.query,
      scope: normaliseSavedSearchScope(data.scope),
      alertEnabled: Boolean(data.alert_enabled),
      updatedAt: data.updated_at,
    };
  }
  const { data, error } = await getSupabase()
    .from('saved_searches')
    .insert({ uid, query, scope, filters })
    .select('id, query, scope, alert_enabled, updated_at')
    .single();
  if (error) throw error;
  return {
    id: data.id,
    query: data.query,
    scope: normaliseSavedSearchScope(data.scope),
    alertEnabled: Boolean(data.alert_enabled),
    updatedAt: data.updated_at,
  };
}

/** Toggles the `alert_enabled` flag ("Alert me on new matches"). */
export async function setSavedSearchAlert(id: string, enabled: boolean): Promise<void> {
  const { error } = await getSupabase()
    .from('saved_searches')
    .update({ alert_enabled: enabled, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

/** Removes a saved search entry. */
export async function deleteSavedSearch(id: string): Promise<void> {
  const { error } = await getSupabase().from('saved_searches').delete().eq('id', id);
  if (error) throw error;
}
