import { useEffect, useState } from 'react';
import { isConfigured } from '@/lib/env';
import type { PresenceRecord, PresenceState } from '@/lib/realtime/presence';
import { useAuthStore } from '@/store/auth-store';
import { useProfileStore } from '@/store/profile-store';

/** Publishes the signed-in member's presence while respecting `privacy.showActivity`. */
export function usePublishPresence(): void {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const showActivity = useProfileStore((state) => state.profile?.privacy.showActivity ?? true);

  useEffect(() => {
    if (!uid || !isConfigured.firebase || !showActivity) return;
    let stop: (() => void) | null = null;
    let cancelled = false;

    void import('@/lib/realtime/presence')
      .then(({ trackPresence }) => {
        if (!cancelled) stop = trackPresence(uid);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      stop?.();
    };
  }, [uid, showActivity]);
}

/** Watches another member's presence; honors optional block list and defaults to "offline". */
export function usePresence(uid: string | null, isBlocked = false): PresenceState {
  const [state, setState] = useState<PresenceState>('offline');

  useEffect(() => {
    if (!uid || isBlocked || !isConfigured.firebase) {
      setState('offline');
      return;
    }
    let stop: (() => void) | null = null;
    let cancelled = false;

    void import('@/lib/realtime/presence')
      .then(({ subscribeToPresence }) => {
        if (cancelled) return;
        stop = subscribeToPresence(uid, (presence: PresenceRecord) => setState(presence.state));
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      stop?.();
    };
  }, [uid, isBlocked]);

  return isBlocked ? 'offline' : state;
}
