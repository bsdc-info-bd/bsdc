import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  type DocumentData,
} from 'firebase/firestore';
import { getDb } from '@/lib/firebase';
import { coerceProfile } from './coerce';
import {
  usernameSchema,
  type Profile,
  type ProfileBackend,
  type ProfileDraft,
  type ProfileFields,
  type ProfileSeed,
} from './types';

/**
 * Firestore backend: the fast profile cache plus the username uniqueness
 * index. It is the active backend only when Supabase is not configured, and
 * it is always kept in step by the facade in profile-service.ts.
 */
function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function fromDocument(uid: string, data: DocumentData): Profile | null {
  // The cache is coerced exactly like the row it mirrors, so a document that
  // predates a field, or holds one odd value, still describes a member.
  return coerceProfile({
    ...data,
    uid,
    createdAt: toIso(data['createdAt']),
    updatedAt: toIso(data['updatedAt']),
  });
}

async function fetchProfile(uid: string): Promise<Profile | null> {
  const snapshot = await getDoc(doc(getDb(), 'users', uid));
  if (!snapshot.exists()) return null;
  return fromDocument(uid, snapshot.data());
}

async function fetchProfileByUsername(username: string): Promise<Profile | null> {
  const normalized = username.trim().toLowerCase();
  const indexSnapshot = await getDoc(doc(getDb(), 'usernames', normalized));
  if (!indexSnapshot.exists()) return null;
  const uid = (indexSnapshot.data() as Record<string, unknown>)['uid'];
  if (typeof uid !== 'string') return null;
  return fetchProfile(uid);
}

async function isUsernameAvailable(username: string): Promise<boolean> {
  const parsed = usernameSchema.safeParse(username);
  if (!parsed.success) return false;
  const snapshot = await getDoc(doc(getDb(), 'usernames', parsed.data));
  return !snapshot.exists();
}

/**
 * Claims a username and writes the profile atomically, so two members can
 * never end up holding the same handle.
 */
async function saveProfile(uid: string, draft: ProfileDraft): Promise<Profile> {
  const username = usernameSchema.parse(draft.username);
  const db = getDb();
  const usernameRef = doc(db, 'usernames', username);
  const profileRef = doc(db, 'users', uid);

  await runTransaction(db, async (transaction) => {
    const [usernameSnapshot, profileSnapshot] = await Promise.all([
      transaction.get(usernameRef),
      transaction.get(profileRef),
    ]);

    const ownedByOther =
      usernameSnapshot.exists() &&
      (usernameSnapshot.data() as Record<string, unknown>)['uid'] !== uid;
    if (ownedByOther) throw new Error('profile/username-taken');

    const previousUsername = profileSnapshot.exists()
      ? ((profileSnapshot.data() as Record<string, unknown>)['username'] as string | undefined)
      : undefined;

    if (previousUsername && previousUsername !== username) {
      transaction.delete(doc(db, 'usernames', previousUsername));
    }

    transaction.set(usernameRef, { uid, updatedAt: serverTimestamp() });
    transaction.set(
      profileRef,
      {
        uid,
        username,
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
        createdAt: profileSnapshot.exists()
          ? ((profileSnapshot.data() as Record<string, unknown>)['createdAt'] ?? serverTimestamp())
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  });

  const saved = await fetchProfile(uid);
  if (!saved) throw new Error('profile/save-failed');
  return saved;
}

/**
 * The keys a partial update may carry, and only these.
 *
 * The Firestore policy validates the *merged* document against
 * `completedProfile`, whose `hasOnly([...])` list is the authority: one key
 * outside it fails the whole write, and because these writes are fire-and-forget
 * (`profile-service.ts` swallows mirror failures) the member would see a save
 * that silently did not happen. `ProfileFields` is derived from the whole
 * `Profile` type, so it is wider than the policy on purpose — `verifiedUntil`
 * belongs to the badge's approval function alone, exactly as the Postgres column
 * does, and `uid`/`username`/`createdAt` are immutable here. This list is the
 * same twelve fields `fieldsToUpdate` maps for Supabase, and
 * `src/test/firebase-rules-parity.test.ts` fails if the two backends or the
 * policy drift apart.
 */
const PARTIAL_UPDATE_KEYS = [
  'displayName',
  'bio',
  'avatarUrl',
  'coverUrl',
  'location',
  'website',
  'skills',
  'interests',
  'language',
  'onboardingComplete',
  'notifications',
  'privacy',
] as const satisfies readonly (keyof ProfileFields)[];

/** Used by the settings screen for partial updates that keep the handle. */
async function updateProfileFields(uid: string, fields: ProfileFields): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  for (const key of PARTIAL_UPDATE_KEYS) {
    if (fields[key] !== undefined) payload[key] = fields[key];
  }
  await setDoc(doc(getDb(), 'users', uid), payload, { merge: true });
}

/** The cache-only bootstrap: writes the doc once and never overwrites it. */
async function ensureProfile(uid: string, seed: ProfileSeed): Promise<void> {
  const db = getDb();
  const ref = doc(db, 'users', uid);
  const snapshot = await getDoc(ref);
  if (snapshot.exists()) return;
  const displayName = seed.displayName.trim().slice(0, 60) || 'Member';
  await setDoc(ref, {
    uid,
    displayName,
    onboardingComplete: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export const firestoreProfileBackend: ProfileBackend = {
  name: 'firestore',
  fetchProfile,
  fetchProfileByUsername,
  isUsernameAvailable,
  saveProfile,
  updateProfileFields,
  ensureProfile,
};
