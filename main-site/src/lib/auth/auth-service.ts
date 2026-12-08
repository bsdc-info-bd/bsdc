import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  type AuthProvider,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { applyPersistence, getFirebaseAuth } from '@/lib/firebase';
import { env } from '@/lib/env';
import { clearQueryCache } from '@/lib/query-client';
import { SITE } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';
import { useProfileStore } from '@/store/profile-store';
import { isSameOriginAuthDomain, readDeviceSignals, shouldPreferRedirectAuth } from './device';
import { shouldFallbackToRedirect } from './errors';
import { clearPendingOAuthRedirect, markPendingOAuthRedirect } from './oauth-state';

/** The exact provider set approved by the owner. No MFA, no phone sign-in. */
export const OAUTH_PROVIDERS = ['google', 'github', 'yahoo'] as const;
export type OAuthProviderId = (typeof OAUTH_PROVIDERS)[number];

function providerFor(id: OAuthProviderId): AuthProvider {
  switch (id) {
    case 'google': {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return provider;
    }
    case 'github': {
      const provider = new GithubAuthProvider();
      provider.addScope('read:user');
      provider.addScope('user:email');
      return provider;
    }
    case 'yahoo':
      return new OAuthProvider('yahoo.com');
  }
}

function verificationSettings(nextPath: string) {
  const url = new URL('/auth/verify', SITE.url);
  url.searchParams.set('next', nextPath);
  return { url: url.toString(), handleCodeInApp: false };
}

export interface SignupResult {
  credential: UserCredential;
  /** False when the account exists but the verification mail did not go out. */
  verificationSent: boolean;
}

/**
 * Creates the account, names it, and asks for the address to be verified.
 *
 * The verification mail is the one step here that can fail without the signup
 * having failed: an action URL whose domain is not on Firebase's list, a
 * mailbox provider refusing the send, a handset offline at that exact moment.
 * It used to throw the whole flow away — the member saw "something went wrong",
 * tried again, and got "an account already exists", which is a worse lie than
 * the first. The account is real; only the mail is missing, and the member is
 * told so and can ask for it again from the banner on every screen.
 */
export async function signUpWithEmail(input: {
  email: string;
  password: string;
  displayName: string;
  remember: boolean;
  nextPath: string;
}): Promise<SignupResult> {
  await applyPersistence(input.remember);
  const auth = getFirebaseAuth();
  const credential = await createUserWithEmailAndPassword(auth, input.email, input.password);
  await updateProfile(credential.user, { displayName: input.displayName });
  const verificationSent = await sendEmailVerification(
    credential.user,
    verificationSettings(input.nextPath),
  ).then(
    () => true,
    () => false,
  );
  return { credential, verificationSent };
}

export async function signInWithEmail(input: {
  email: string;
  password: string;
  remember: boolean;
}): Promise<UserCredential> {
  await applyPersistence(input.remember);
  return signInWithEmailAndPassword(getFirebaseAuth(), input.email, input.password);
}

/**
 * OAuth sign-in. Popups are used where possible; when a browser blocks them
 * the flow transparently falls back to a redirect (handled on return by
 * `startAuthListener`).
 */
/**
 * Which flow this device gets, decided before anything is opened.
 *
 * Pure so it can be tested; `readDeviceSignals` is the only part that touches
 * a browser.
 */
export function oauthFlowFor(
  signals: ReturnType<typeof readDeviceSignals>,
  authDomain: string = env.firebase.authDomain,
  hostname: string = typeof window !== 'undefined' ? window.location.hostname : '',
): 'redirect' | 'popup' {
  if (signals === null) return 'popup';
  return shouldPreferRedirectAuth(signals, {
    sameOriginAuth: isSameOriginAuthDomain(authDomain, hostname),
  })
    ? 'redirect'
    : 'popup';
}

export async function signInWithProvider(
  id: OAuthProviderId,
  remember = true,
): Promise<UserCredential | null> {
  const auth = getFirebaseAuth();
  const provider = providerFor(id);

  // In-app webviews and same-origin mobile redirects use redirect directly.
  if (oauthFlowFor(readDeviceSignals()) === 'redirect') {
    await applyPersistence(remember);
    markPendingOAuthRedirect(id);
    await signInWithRedirect(auth, provider);
    return null;
  }

  // When keeping the user signed in (the default), invoke signInWithPopup
  // immediately inside the click gesture so iOS Safari and Android Chrome do
  // not lose transient user activation awaiting async IndexedDB persistence.
  if (!remember) await applyPersistence(false);

  try {
    const credential = await signInWithPopup(auth, provider);
    clearPendingOAuthRedirect();
    if (remember) await applyPersistence(true);
    return credential;
  } catch (error) {
    if (shouldFallbackToRedirect(error)) {
      await applyPersistence(remember);
      markPendingOAuthRedirect(id);
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw error;
  }
}

export async function resendVerificationEmail(user: User, nextPath = '/'): Promise<void> {
  await sendEmailVerification(user, verificationSettings(nextPath));
}

export async function requestPasswordReset(email: string): Promise<void> {
  const url = new URL('/auth/login', SITE.url).toString();
  await sendPasswordResetEmail(getFirebaseAuth(), email, { url, handleCodeInApp: false });
}

/** Password changes always require a fresh re-authentication. */
export async function changePassword(current: string, next: string): Promise<void> {
  const auth = getFirebaseAuth();
  const user = auth.currentUser;
  if (!user?.email) throw new Error('auth/requires-recent-login');
  const credential = EmailAuthProvider.credential(user.email, current);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, next);
}

export async function logout(): Promise<void> {
  clearPendingOAuthRedirect();
  await signOut(getFirebaseAuth());
  clearQueryCache();
  useProfileStore.getState().setProfile(null);
  useAuthStore.getState().reset();
  void import('@/lib/supabase/client')
    .then(({ resetSupabase }) => resetSupabase())
    .catch(() => undefined);
  void import('@/lib/trust/trust-repository')
    .then(({ clearVerificationHistory }) => clearVerificationHistory())
    .catch(() => undefined);
  void import('@/lib/mk/wishlist-repository')
    .then(({ clearLocalMarketplaceMemory }) => clearLocalMarketplaceMemory())
    .catch(() => undefined);
}

/**
 * Real "Sign out everywhere" (SEC-15): asks `/api/auth/revoke-sessions` to
 * invalidate all Firebase refresh tokens (`validSince = now`) and wipe every
 * registered Web Push / FCM device in Postgres, then signs out locally.
 */
export async function revokeAllSessions(): Promise<{
  readonly tokensRevoked: boolean;
  readonly devicesCleared: boolean;
}> {
  let tokensRevoked = false;
  let devicesCleared = false;
  const user = getFirebaseAuth().currentUser;
  if (user !== null) {
    try {
      const idToken = await user.getIdToken();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      try {
        const response = await fetch('/api/auth/revoke-sessions', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${idToken}`,
            'content-type': 'application/json',
          },
          body: '{}',
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json().catch(() => ({}))) as {
            tokensRevoked?: unknown;
            devicesCleared?: unknown;
          };
          tokensRevoked = data.tokensRevoked === true;
          devicesCleared = data.devicesCleared === true;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fall through to direct device-cleanup RPC and local sign-out.
    }
    if (!devicesCleared) {
      try {
        const { getSupabase } = await import('@/lib/supabase/client');
        const { error } = await getSupabase().rpc('clear_my_push_devices');
        if (!error) devicesCleared = true;
      } catch {
        // Never block local sign-out if offline.
      }
    }
  }
  await logout();
  return { tokensRevoked, devicesCleared };
}

/**
 * Deletes the member's account, in the only order that can work.
 *
 * Google Play requires an in-app path to account deletion, and the privacy
 * policy promises one. The work is split across two systems that cannot see each
 * other: Postgres holds the data (`public.delete_my_account()`, migration 0119)
 * and Firebase holds the login. The database cannot call Firebase, and Firebase
 * cannot call the database, so the client drives both — and the token that
 * authorises the RPC is only valid while the Firebase user still exists. That
 * fixes the order:
 *
 *   1. the RPC, while the session is alive;
 *   2. the Firebase user;
 *   3. the local sign-out.
 *
 * If step 2 fails, step 1 has already happened and cannot be undone: the data is
 * gone and the login is not. That is a real state, not an error to hide, so this
 * throws `auth/delete-pending` with the session cleared — and the RPC is
 * idempotent, so signing in again and repeating finishes the job. The one cause
 * worth naming is `auth/requires-recent-login`, which Firebase raises when the
 * session is old; the member is told to sign in again and retry rather than being
 * shown "something went wrong".
 */
export async function deleteMyAccount(): Promise<void> {
  const auth = getFirebaseAuth();
  const user = auth.currentUser;
  if (!user) throw new Error('auth/no-current-user');

  const { getSupabase } = await import('@/lib/supabase/client');
  const { error } = await getSupabase().rpc('delete_my_account');
  if (error) {
    // 42501 is the RPC refusing this caller: either the session was already
    // gone, or this is the owner account, which must transfer ownership first.
    const ownerRefused = error.code === '42501' && /owner/i.test(error.message);
    throw new Error(ownerRefused ? 'auth/delete-owner-refused' : 'auth/delete-failed');
  }

  try {
    await deleteUser(user);
  } catch {
    // The data is gone; only the login remains. Signing out and telling the
    // member is the honest outcome — the RPC is idempotent, so a fresh sign-in
    // and a second tap finishes what Firebase refused. `auth/requires-recent-
    // login` lands here too, and has the same remedy.
    await logout().catch(() => undefined);
    throw new Error('auth/delete-pending');
  }

  await logout().catch(() => undefined);
  clearQueryCache();
  useProfileStore.getState().setProfile(null);
  useAuthStore.getState().reset();
}

export async function updateDisplayName(displayName: string): Promise<void> {
  const user = getFirebaseAuth().currentUser;
  if (!user) throw new Error('auth/no-current-user');
  await updateProfile(user, { displayName });
}

export async function updatePhotoUrl(photoURL: string): Promise<void> {
  const user = getFirebaseAuth().currentUser;
  if (!user) throw new Error('auth/no-current-user');
  await updateProfile(user, { photoURL });
}
