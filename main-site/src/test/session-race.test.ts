import type * as FirebaseModule from '@/lib/firebase';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { getRedirectResult, type IdTokenResult, type User } from 'firebase/auth';
import { FirebaseError } from 'firebase/app';
import { clearPendingOAuthRedirect, markPendingOAuthRedirect } from '@/lib/auth/oauth-state';
import { startAuthListener } from '@/lib/auth/session';
import { registerQueryClient } from '@/lib/query-client';
import { useAuthStore, DEFAULT_CLAIMS } from '@/store/auth-store';

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as User | null },
  authCallback: (_user: User | null) => {},
  tokenCallback: (_user: User | null) => {},
  ensure: vi.fn(),
  profile: vi.fn(),
  ensureProfile: vi.fn(),
  mirror: { fetchProfile: vi.fn() },
  DataAccessBootstrapError: class DataAccessBootstrapError extends Error {
    constructor(
      readonly status: number,
      readonly restricted = false,
    ) {
      super('auth/data-access-bootstrap-failed');
      this.name = 'DataAccessBootstrapError';
    }
  },
}));
vi.mock('firebase/auth', () => ({
  getRedirectResult: vi.fn().mockResolvedValue(null),
  onAuthStateChanged: vi.fn((_auth: unknown, callback: (user: User | null) => void) => {
    mocks.authCallback = callback;
    return vi.fn();
  }),
  onIdTokenChanged: vi.fn((_auth: unknown, callback: (user: User | null) => void) => {
    mocks.tokenCallback = callback;
    return vi.fn();
  }),
}));
vi.mock('@/lib/firebase', async (original) => ({
  ...(await original<typeof FirebaseModule>()),
  getFirebaseAuth: () => mocks.auth,
}));
vi.mock('@/lib/auth/data-access', () => ({
  ensureDataAccess: mocks.ensure,
  recordCurrentAccess: vi.fn().mockResolvedValue(undefined),
  DataAccessBootstrapError: mocks.DataAccessBootstrapError,
}));
vi.mock('@/lib/env', () => ({ isConfigured: { firebase: true, supabase: true } }));
vi.mock('@/lib/profile/firestore-backend', () => ({
  firestoreProfileBackend: { fetchProfile: mocks.mirror.fetchProfile },
}));
vi.mock('@/lib/profile/profile-service', () => ({
  fetchProfile: mocks.profile,
  ensureProfile: mocks.ensureProfile,
  bootstrapDisplayName: () => 'Member',
}));

const user = { uid: 'alice' } as User;
const token = { claims: { role: 'authenticated' } } as unknown as IdTokenResult;
const handlers = () => ({
  onSession: vi.fn(),
  onRedirectError: vi.fn(),
  onProfile: vi.fn(),
  onProfileError: vi.fn(),
  onProfileSettled: vi.fn(),
});
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const testQueryClient = new QueryClient();
registerQueryClient(testQueryClient);

beforeEach(() => {
  vi.clearAllMocks();
  clearPendingOAuthRedirect();
  testQueryClient.clear();
  mocks.auth.currentUser = user;
  mocks.profile.mockResolvedValue({ uid: user.uid });
  mocks.ensureProfile.mockResolvedValue(undefined);
});

describe('session ordering', () => {
  it('does not publish a signed-in session from the initial token event before bootstrap', async () => {
    let resolve!: (token: IdTokenResult) => void;
    mocks.ensure.mockReturnValue(
      new Promise<IdTokenResult>((done) => {
        resolve = done;
      }),
    );
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    mocks.tokenCallback(user);
    await flush();
    expect(callbacks.onSession).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
    resolve(token);
    await flush();
    expect(callbacks.onSession).toHaveBeenCalledWith(user, DEFAULT_CLAIMS);
    expect(callbacks.onProfileSettled).toHaveBeenCalledOnce();
    stop();
  });

  it('ignores an old bootstrap after sign-out', async () => {
    let resolve!: (token: IdTokenResult) => void;
    mocks.ensure.mockReturnValue(
      new Promise<IdTokenResult>((done) => {
        resolve = done;
      }),
    );
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    mocks.auth.currentUser = null;
    mocks.authCallback(null);
    resolve(token);
    await flush();
    expect(callbacks.onSession).toHaveBeenCalledTimes(1);
    expect(callbacks.onSession).toHaveBeenLastCalledWith(null, DEFAULT_CLAIMS);
    expect(mocks.profile).not.toHaveBeenCalled();
    stop();
  });

  it('keeps the profile on screen when the read fails instead of clearing it', async () => {
    mocks.ensure.mockResolvedValue(token);
    mocks.profile.mockRejectedValueOnce(new Error('network'));
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await flush();
    // A read that did not complete is not a member with no profile: the
    // picture stays, and the failure is reported as a failure.
    expect(callbacks.onProfile).not.toHaveBeenCalled();
    expect(callbacks.onProfileError).toHaveBeenCalledWith('profile/access-failed:network');
    expect(callbacks.onProfileSettled).toHaveBeenCalledOnce();
    stop();
  });

  it('takes the previous member off the screen before loading the next one', async () => {
    mocks.ensure.mockResolvedValue(token);
    mocks.profile.mockResolvedValueOnce({ uid: 'alice' });
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await flush();
    expect(callbacks.onProfile).toHaveBeenLastCalledWith({ uid: 'alice' });

    // Bob signs in without a sign-out event in between, and his read stalls.
    const bob = { uid: 'bob' } as User;
    mocks.auth.currentUser = bob;
    mocks.profile.mockReturnValueOnce(new Promise(() => {}));
    mocks.authCallback(bob);
    await flush();
    expect(callbacks.onProfile).toHaveBeenLastCalledWith(null);
    stop();
  });

  it('does not publish an old profile after switching accounts', async () => {
    mocks.ensure.mockResolvedValue(token);
    let resolve!: (profile: unknown) => void;
    mocks.profile.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await flush();
    mocks.auth.currentUser = null;
    mocks.authCallback(null);
    resolve({ uid: user.uid });
    await flush();
    expect(callbacks.onProfile).toHaveBeenCalledTimes(1);
    expect(callbacks.onProfile).toHaveBeenLastCalledWith(null);
    stop();
  });
});

describe('auth store token refresh', () => {
  it('preserves loaded profile state for the same account, not a different account', () => {
    const store = useAuthStore.getState();
    store.reset();
    store.setSession(user, DEFAULT_CLAIMS);
    store.setProfileLoaded(true);
    store.setSession(user, { ...DEFAULT_CLAIMS, role: 'creator' });
    expect(useAuthStore.getState().profileLoaded).toBe(true);
    store.setSession({ uid: 'bob' } as User, DEFAULT_CLAIMS);
    expect(useAuthStore.getState().profileLoaded).toBe(false);
    store.reset();
  });
});

describe('redirect completion errors', () => {
  it('reports a rejected OAuth callback instead of silently dropping it', async () => {
    vi.mocked(getRedirectResult).mockRejectedValueOnce(
      new FirebaseError('auth/unauthorized-domain', 'domain'),
    );
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    await flush();
    expect(callbacks.onRedirectError).toHaveBeenCalledWith('auth.errors.unauthorizedDomain');
    stop();
  });

  it('reports redirectLost when getRedirectResult returns null after a pending OAuth redirect', async () => {
    mocks.auth.currentUser = null;
    markPendingOAuthRedirect('google');
    vi.mocked(getRedirectResult).mockResolvedValueOnce(null);
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    await flush();
    expect(callbacks.onRedirectError).toHaveBeenCalledWith('auth.errors.redirectLost');
    stop();
  });

  it('clears cached queries when switching between two accounts', async () => {
    mocks.ensure.mockResolvedValue(token);
    testQueryClient.setQueryData(['feed', 'alice'], ['alice-only']);
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await flush();
    expect(testQueryClient.getQueryData(['feed', 'alice'])).toEqual(['alice-only']);

    const bob = { uid: 'bob' } as User;
    mocks.auth.currentUser = bob;
    mocks.authCallback(bob);
    await flush();
    expect(testQueryClient.getQueryData(['feed', 'alice'])).toBeUndefined();
    stop();
  });

  it('does not publish errors after unmount', async () => {
    vi.mocked(getRedirectResult).mockRejectedValueOnce(
      new FirebaseError('auth/operation-not-allowed', 'disabled'),
    );
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    stop();
    await flush();
    expect(callbacks.onRedirectError).not.toHaveBeenCalled();
  });
});

describe('transient bootstrap failure soft landing', () => {
  const longFlush = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };

  // clearAllMocks keeps queued once-implementations; a hard denial never
  // consults the mirror, so its queued answer would leak into the next test.
  beforeEach(() => {
    mocks.mirror.fetchProfile.mockReset();
  });

  it('publishes the Firestore mirror instead of walling when the bootstrap fails transiently', async () => {
    mocks.ensure.mockRejectedValue(new mocks.DataAccessBootstrapError(503));
    const mirrored = { uid: user.uid, username: 'ada_dev' };
    mocks.mirror.fetchProfile.mockResolvedValueOnce(mirrored);
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await longFlush();
    expect(callbacks.onProfileError).not.toHaveBeenCalled();
    expect(callbacks.onProfile).toHaveBeenCalledWith(mirrored);
    expect(callbacks.onSession).toHaveBeenCalledWith(user, DEFAULT_CLAIMS);
    expect(callbacks.onProfileSettled).toHaveBeenCalledOnce();
    stop();
  });

  it('never soft-lands a hard denial', async () => {
    mocks.ensure.mockRejectedValue(new mocks.DataAccessBootstrapError(451, true));
    mocks.mirror.fetchProfile.mockResolvedValueOnce({ uid: user.uid });
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await longFlush();
    expect(callbacks.onProfile).not.toHaveBeenCalled();
    expect(mocks.mirror.fetchProfile).not.toHaveBeenCalled();
    expect(callbacks.onProfileError).toHaveBeenCalledWith('profile/access-failed:http-451');
    expect(callbacks.onProfileSettled).toHaveBeenCalledOnce();
    stop();
  });

  it('soft-lands on the mirror when a hidden row refuses the bootstrap upsert', async () => {
    mocks.ensure.mockResolvedValue(token);
    // An RLS-hidden row reads as "no profile", and the upsert then throws.
    mocks.profile.mockResolvedValue(null);
    mocks.ensureProfile.mockRejectedValueOnce(new Error('permission denied for table profiles'));
    const mirrored = { uid: user.uid, username: 'ada_dev' };
    mocks.mirror.fetchProfile.mockResolvedValueOnce(mirrored);
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await longFlush();
    expect(callbacks.onProfileError).not.toHaveBeenCalled();
    expect(callbacks.onProfile).toHaveBeenCalledWith(mirrored);
    expect(callbacks.onProfileSettled).toHaveBeenCalledOnce();
    stop();
  });

  it('walls with the diagnostic code when there is no mirror to fall back to', async () => {
    mocks.ensure.mockRejectedValue(new mocks.DataAccessBootstrapError(502));
    mocks.mirror.fetchProfile.mockResolvedValueOnce(null);
    const callbacks = handlers();
    const stop = startAuthListener(callbacks);
    mocks.authCallback(user);
    await longFlush();
    expect(callbacks.onProfile).not.toHaveBeenCalled();
    expect(callbacks.onProfileError).toHaveBeenCalledWith('profile/access-failed:http-502');
    stop();
  });
});
