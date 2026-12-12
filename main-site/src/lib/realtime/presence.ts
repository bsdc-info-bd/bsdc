import {
  onDisconnect,
  onValue,
  ref,
  serverTimestamp,
  set,
  type Unsubscribe,
} from 'firebase/database';
import { getRtdb, RTDB_PATHS } from './rtdb';

export type PresenceState = 'online' | 'away' | 'offline';

export interface PresenceRecord {
  state: PresenceState;
  changedAt: number;
  device: string;
}

function deviceLabel(): string {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  if (/mobile/i.test(ua)) return 'mobile';
  return 'web';
}

function isPresenceRecord(value: unknown): value is PresenceRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    (record['state'] === 'online' || record['state'] === 'away' || record['state'] === 'offline') &&
    typeof record['changedAt'] === 'number'
  );
}

/**
 * Publishes presence for the signed-in member and registers the onDisconnect
 * handler, so a closed laptop is reported as offline by the server rather
 * than staying online forever.
 */
export function trackPresence(uid: string): () => void {
  const database = getRtdb();
  const presenceRef = ref(database, RTDB_PATHS.presence(uid));
  const connectedRef = ref(database, '.info/connected');
  const device = deviceLabel();

  const write = (state: PresenceState) =>
    set(presenceRef, { state, changedAt: serverTimestamp(), device });

  const stopConnection: Unsubscribe = onValue(connectedRef, (snapshot) => {
    if (snapshot.val() !== true) return;
    void onDisconnect(presenceRef)
      .set({ state: 'offline', changedAt: serverTimestamp(), device })
      .then(() => write('online'))
      .catch(() => undefined);
  });

  const onVisibility = () => {
    void write(document.visibilityState === 'visible' ? 'online' : 'away');
  };
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    stopConnection();
    void write('offline').catch(() => undefined);
  };
}

/**
 * Subscribes to one member's presence. Returns an unsubscribe function.
 *
 * `firebase/database.rules.json` lets any signed-in member read any other
 * member's presence node — that is what makes the online indicator on a public
 * profile work, and a member who hides their activity simply never publishes
 * one — but it refuses a signed-out visitor. A refused read is delivered to the
 * cancel callback rather than as a rejected promise, so without the third
 * argument every anonymous profile view raises an uncaught `permission_denied`.
 * Either way the honest answer for a viewer who may not see the signal is
 * "offline".
 */
export function subscribeToPresence(
  uid: string,
  listener: (presence: PresenceRecord) => void,
): () => void {
  const presenceRef = ref(getRtdb(), RTDB_PATHS.presence(uid));
  const reportOffline = () => listener({ state: 'offline', changedAt: 0, device: 'unknown' });
  return onValue(
    presenceRef,
    (snapshot) => {
      const value: unknown = snapshot.val();
      if (isPresenceRecord(value)) listener(value);
      else reportOffline();
    },
    reportOffline,
  );
}
