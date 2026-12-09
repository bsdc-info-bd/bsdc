import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from './types';

const backend = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  fetchProfileByUsername: vi.fn(),
}));

const mirror = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  saveProfile: vi.fn(),
}));

vi.mock('@/lib/env', () => ({ isConfigured: { supabase: true, firebase: true } }));
vi.mock('./firestore-backend', () => ({
  firestoreProfileBackend: {
    name: 'firestore',
    fetchProfile: mirror.fetchProfile,
    saveProfile: mirror.saveProfile,
  },
}));
vi.mock('./supabase-backend', () => ({
  supabaseProfileBackend: {
    name: 'supabase',
    fetchProfile: backend.fetchProfile,
    fetchProfileByUsername: backend.fetchProfileByUsername,
  },
}));

import { fetchProfile, fetchProfileByIdentifier, resetProfileBackend } from './profile-service';

const member = { uid: 'agy8CtdeZCeOlsUv1CxJcR1r8K52', username: '' } as Profile;

beforeEach(() => {
  resetProfileBackend();
  vi.clearAllMocks();
});

describe('fetchProfileByIdentifier', () => {
  it('looks up a username case-insensitively before trying a UID', async () => {
    const claimed = { ...member, username: 'ada_dev' };
    backend.fetchProfileByUsername.mockResolvedValueOnce(claimed);

    await expect(fetchProfileByIdentifier('@ADA_DEV')).resolves.toBe(claimed);
    expect(backend.fetchProfileByUsername).toHaveBeenCalledWith('ada_dev');
    expect(backend.fetchProfile).not.toHaveBeenCalled();
  });

  it('falls back to the exact, case-sensitive UID for a profile without a handle', async () => {
    backend.fetchProfileByUsername.mockResolvedValueOnce(null);
    backend.fetchProfile.mockResolvedValueOnce(member);

    await expect(fetchProfileByIdentifier('@agy8CtdeZCeOlsUv1CxJcR1r8K52')).resolves.toBe(member);
    expect(backend.fetchProfileByUsername).toHaveBeenCalledWith('agy8ctdezceolsuv1cxjcr1r8k52');
    expect(backend.fetchProfile).toHaveBeenCalledWith('agy8CtdeZCeOlsUv1CxJcR1r8K52');
  });

  it('does not query storage for an empty permalink', async () => {
    await expect(fetchProfileByIdentifier(' @ ')).resolves.toBeNull();
    expect(backend.fetchProfileByUsername).not.toHaveBeenCalled();
    expect(backend.fetchProfile).not.toHaveBeenCalled();
  });
});

describe('fetchProfile resilience', () => {
  it('retries once when the first Postgres read fails', async () => {
    backend.fetchProfile
      .mockRejectedValueOnce(Object.assign(new Error('timeout'), { status: 57014 }))
      .mockResolvedValueOnce(member);

    await expect(fetchProfile(member.uid)).resolves.toBe(member);
    expect(backend.fetchProfile).toHaveBeenCalledTimes(2);
    expect(mirror.fetchProfile).not.toHaveBeenCalled();
  });

  it('answers from the Firestore mirror when Postgres stays down', async () => {
    const mirrored = { ...member, displayName: 'Ada Lovelace' };
    backend.fetchProfile.mockRejectedValue(new Error('Failed to fetch'));
    mirror.fetchProfile.mockResolvedValueOnce(mirrored);

    await expect(fetchProfile(member.uid)).resolves.toBe(mirrored);
    expect(backend.fetchProfile).toHaveBeenCalledTimes(2);
    expect(mirror.fetchProfile).toHaveBeenCalledWith(member.uid);
  });

  it('rethrows the database failure when the mirror has nothing either', async () => {
    backend.fetchProfile.mockRejectedValue(new Error('permission denied'));
    mirror.fetchProfile.mockResolvedValueOnce(null);

    await expect(fetchProfile(member.uid)).rejects.toThrow('permission denied');
  });

  it('keeps the mirror warm after a successful Postgres read', async () => {
    const claimed = { ...member, username: 'ada_dev' };
    backend.fetchProfile.mockResolvedValueOnce(claimed);
    mirror.saveProfile.mockResolvedValueOnce(claimed);

    await expect(fetchProfile(member.uid)).resolves.toBe(claimed);
    await vi.waitFor(() => {
      expect(mirror.saveProfile).toHaveBeenCalledWith(member.uid, claimed);
    });
  });
});
