import { getSupabase, resetSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type { ProfileInsert, ProfileRow, ProfileUpdate } from '@/lib/supabase/types';
import { coerceProfile } from './coerce';
import {
  DEFAULT_NOTIFICATIONS,
  DEFAULT_PRIVACY,
  usernameSchema,
  type Profile,
  type ProfileBackend,
  type ProfileDraft,
  type ProfileFields,
  type ProfileSeed,
  type ProfileStats,
} from './types';

/**
 * Maps a Postgres row onto the shared profile shape.
 *
 * Null means "there is no row", never "the row was surprising": a member whose
 * skills array held one over-long string used to lose their whole profile —
 * picture, name and handle — at the next sign-in, while the public post page
 * kept showing the picture it reads straight from the column.
 */
export function rowToProfile(row: ProfileRow): Profile | null {
  return coerceProfile({
    uid: row.uid,
    // The handle is null until the member claims one; the row is still theirs.
    username: row.username ?? '',
    displayName: row.display_name,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    coverUrl: row.cover_url,
    location: row.location,
    website: row.website,
    skills: row.skills,
    interests: row.interests,
    language: row.language,
    onboardingComplete: row.onboarding_complete,
    notifications: row.notifications,
    privacy: row.privacy,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedUntil: row.verified_until,
  });
}

/** Maps the editable half of a profile onto column names. */
export function fieldsToUpdate(fields: ProfileFields): ProfileUpdate {
  const update: ProfileUpdate = {};
  if (fields.displayName !== undefined) update.display_name = fields.displayName;
  if (fields.bio !== undefined) update.bio = fields.bio;
  if (fields.avatarUrl !== undefined) update.avatar_url = fields.avatarUrl;
  if (fields.coverUrl !== undefined) update.cover_url = fields.coverUrl;
  if (fields.location !== undefined) update.location = fields.location;
  if (fields.website !== undefined) update.website = fields.website;
  if (fields.skills !== undefined) update.skills = [...fields.skills];
  if (fields.interests !== undefined) update.interests = [...fields.interests];
  if (fields.language !== undefined) update.language = fields.language;
  if (fields.onboardingComplete !== undefined) {
    update.onboarding_complete = fields.onboardingComplete;
  }
  if (fields.notifications !== undefined) update.notifications = { ...fields.notifications };
  if (fields.privacy !== undefined) update.privacy = { ...fields.privacy };
  return update;
}

/**
 * The first half of the onboarding write. This object is deliberately limited
 * to the columns granted to an authenticated member by migration 0037. In
 * particular, verification and activity fields are database-owned: including
 * either in an otherwise harmless upsert makes PostgREST reject the whole
 * profile setup with a 42501 permission error.
 */
export function onboardingInsert(uid: string, draft: ProfileDraft): ProfileInsert {
  return {
    uid,
    username: null,
    display_name: draft.displayName,
    bio: draft.bio,
    avatar_url: draft.avatarUrl,
    cover_url: draft.coverUrl,
    location: draft.location,
    website: draft.website,
    skills: [...draft.skills],
    interests: [...draft.interests],
    language: draft.language,
    onboarding_complete: draft.onboardingComplete,
    notifications: { ...DEFAULT_NOTIFICATIONS },
    privacy: { ...DEFAULT_PRIVACY },
  };
}

function unwrap<T>(data: T | null, error: { message: string; code: string } | null): T | null {
  if (error) {
    // PGRST116 is "no rows" for a single() read, which is not a failure here.
    if (error.code === 'PGRST116') return null;
    throw toDataError(error);
  }
  return data;
}

function isTransientJwtError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  if (error.code === 'PGRST301' || error.code === 'PGRST302' || error.code === 'PGRST303') {
    return true;
  }
  const msg = (error.message ?? '').toLowerCase();
  return msg.includes('jwt') || msg.includes('jws') || msg.includes('expired');
}

async function refreshActiveFirebaseToken(): Promise<boolean> {
  try {
    const { isConfigured } = await import('@/lib/env');
    if (!isConfigured.firebase) return false;
    const { getFirebaseAuth } = await import('@/lib/firebase');
    const user = getFirebaseAuth().currentUser;
    if (!user) return false;
    await user.getIdToken(true);
    resetSupabase();
    return true;
  } catch {
    return false;
  }
}

async function fetchProfile(uid: string): Promise<Profile | null> {
  let { data, error } = await getSupabase()
    .from('profiles')
    .select('*')
    .eq('uid', uid)
    .maybeSingle();
  if (error && isTransientJwtError(error) && (await refreshActiveFirebaseToken())) {
    ({ data, error } = await getSupabase()
      .from('profiles')
      .select('*')
      .eq('uid', uid)
      .maybeSingle());
  }
  const row = unwrap(data, error);
  return row ? rowToProfile(row) : null;
}

async function fetchProfileByUsername(username: string): Promise<Profile | null> {
  const { data, error } = await getSupabase()
    .from('profiles')
    .select('*')
    .eq('username', username.trim().toLowerCase())
    .maybeSingle();
  const row = unwrap(data, error);
  return row ? rowToProfile(row) : null;
}

async function isUsernameAvailable(username: string): Promise<boolean> {
  const parsed = usernameSchema.safeParse(username);
  if (!parsed.success) return false;
  const supabase = getSupabase();

  const [reserved, taken] = await Promise.all([
    supabase
      .from('reserved_usernames')
      .select('username')
      .eq('username', parsed.data)
      .maybeSingle(),
    supabase.from('profiles').select('uid').eq('username', parsed.data).maybeSingle(),
  ]);

  if (reserved.error && reserved.error.code !== 'PGRST116') throw toDataError(reserved.error);
  if (taken.error && taken.error.code !== 'PGRST116') throw toDataError(taken.error);

  return reserved.data === null && taken.data === null;
}

/**
 * Upserts the row, then claims the handle through `claim_username()`, whose
 * uniqueness check and reserved-word check run inside the database.
 */
async function saveProfile(uid: string, draft: ProfileDraft): Promise<Profile> {
  const username = usernameSchema.parse(draft.username);
  const supabase = getSupabase();

  const { error: upsertError } = await supabase
    .from('profiles')
    .upsert(onboardingInsert(uid, draft), { onConflict: 'uid', ignoreDuplicates: true });
  if (upsertError) throw toDataError(upsertError);

  const { error: updateError } = await supabase
    .from('profiles')
    .update(
      fieldsToUpdate({
        displayName: draft.displayName,
        bio: draft.bio,
        avatarUrl: draft.avatarUrl,
        coverUrl: draft.coverUrl,
        location: draft.location,
        website: draft.website,
        skills: draft.skills,
        interests: draft.interests,
        language: draft.language,
        onboardingComplete: draft.onboardingComplete,
      }),
    )
    .eq('uid', uid);
  if (updateError) throw toDataError(updateError);

  const { data, error } = await supabase.rpc('claim_username', { p_username: username });
  if (error) throw toDataError(error);

  const profile = data ? rowToProfile(data) : null;
  if (!profile) throw new Error('profile/save-failed');
  return profile;
}

/**
 * Writes the editable columns and checks that a row was actually written.
 *
 * An UPDATE that matches no row is not an error in Postgres — it is zero rows
 * and a success — so without this check a save against a missing or
 * unreadable profile would report success, show the member their new picture,
 * and lose it at the next sign-in. `select('uid')` asks PostgREST for the
 * rows it changed, which is what makes the difference visible.
 */
async function updateProfileFields(uid: string, fields: ProfileFields): Promise<void> {
  const update = fieldsToUpdate(fields);
  if (Object.keys(update).length === 0) return;
  const { data, error } = await getSupabase()
    .from('profiles')
    .update(update)
    .eq('uid', uid)
    .select('uid');
  if (error) throw toDataError(error);
  if ((data ?? []).length === 0) throw new Error('profile/not-found');
}

/**
 * The first-sign-in bootstrap. Inserts the member's row only when it is
 * absent; `username` stays null because a handle is the member's to choose.
 * ignoreDuplicates makes this a no-op on every later sign-in.
 */
async function ensureProfile(uid: string, seed: ProfileSeed): Promise<void> {
  const displayName = seed.displayName.trim().slice(0, 60) || 'Member';
  let { error } = await getSupabase()
    .from('profiles')
    .upsert(
      { uid, username: null, display_name: displayName },
      { onConflict: 'uid', ignoreDuplicates: true },
    );
  if (error && isTransientJwtError(error) && (await refreshActiveFirebaseToken())) {
    ({ error } = await getSupabase()
      .from('profiles')
      .upsert(
        { uid, username: null, display_name: displayName },
        { onConflict: 'uid', ignoreDuplicates: true },
      ));
  }
  if (error) throw toDataError(error);
}

async function fetchStats(uid: string): Promise<ProfileStats> {
  const { data, error } = await getSupabase()
    .from('profiles')
    .select('followers_count, following_count, posts_count, reputation')
    .eq('uid', uid)
    .maybeSingle();
  if (error && error.code !== 'PGRST116') throw toDataError(error);
  return {
    followers: data?.followers_count ?? 0,
    following: data?.following_count ?? 0,
    posts: data?.posts_count ?? 0,
    reputation: data?.reputation ?? 0,
  };
}

export const supabaseProfileBackend: ProfileBackend = {
  name: 'supabase',
  fetchProfile,
  fetchProfileByUsername,
  isUsernameAvailable,
  saveProfile,
  updateProfileFields,
  ensureProfile,
  fetchStats,
};
