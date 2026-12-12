import type { RealtimeChannel } from '@supabase/supabase-js';
import { ensureRealtimeAuth, getSupabase } from '@/lib/supabase/client';
import { computeBackoffMs, useRealtimeStatusStore } from '@/lib/realtime/realtime-status-store';
import type { NotificationRow } from '@/lib/supabase/types';

export interface NotificationStreamHandlers {
  onNotification: (row: NotificationRow, eventType: 'INSERT' | 'UPDATE') => void;
  onStatus?: (status: 'connecting' | 'live' | 'reconnecting' | 'offline') => void;
  onLatency?: (ms: number) => void;
  onReadSync?: (notificationId: string) => void;
}

const AUTH_REFRESH_MS = 45 * 60 * 1_000;

/**
 * Joins a private RLS-authorized per-member Supabase Realtime subscription over
 * `public.notifications` (`REPLICA IDENTITY FULL`, `config: { private: true }`)
 * with jittered exponential backoff reconnect, proactive token refresh, latency
 * tracking, and cross-device read-sync broadcasts.
 */
export function joinNotificationStream(
  uid: string,
  handlers: NotificationStreamHandlers,
): () => void {
  let stopped = false;
  let channel: RealtimeChannel | null = null;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const client = getSupabase();
  const topic = `notifications:${uid}:${Math.random().toString(36).slice(2, 8)}`;
  const store = useRealtimeStatusStore.getState();

  const reportStatus = (status: 'connecting' | 'live' | 'reconnecting' | 'offline') => {
    store.setStatus(status);
    handlers.onStatus?.(status);
  };

  const scheduleReconnect = () => {
    if (stopped || retryTimer !== null) return;
    const delay = computeBackoffMs(attempt);
    attempt += 1;
    store.setReconnectAttempts(attempt);
    reportStatus('reconnecting');
    const prev = channel;
    channel = null;
    if (prev !== null) {
      void client.removeChannel(prev).catch(() => undefined);
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void start();
    }, delay);
  };

  async function start(): Promise<void> {
    if (stopped) return;
    const startedAt = Date.now();
    try {
      await ensureRealtimeAuth(uid);
    } catch {
      if (stopped) return;
      scheduleReconnect();
      return;
    }
    if (stopped) return;

    reportStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    channel = client
      .channel(topic, {
        config: { private: true, broadcast: { self: false } },
      })
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `uid=eq.${uid}`,
        },
        (payload) => {
          const row = payload.new as NotificationRow | undefined;
          if (row && typeof row.id === 'string') {
            store.recordEvent();
            handlers.onNotification(row, 'INSERT');
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `uid=eq.${uid}`,
        },
        (payload) => {
          const row = payload.new as NotificationRow | undefined;
          if (row && typeof row.id === 'string') {
            store.recordEvent();
            handlers.onNotification(row, 'UPDATE');
          }
        },
      )
      .on('broadcast', { event: 'read_sync' }, ({ payload }) => {
        const id = (payload as { id?: unknown } | undefined)?.id;
        if (typeof id === 'string') {
          store.recordEvent();
          handlers.onReadSync?.(id);
        }
      })
      .subscribe((status: string) => {
        if (stopped) return;
        switch (status) {
          case 'SUBSCRIBED': {
            attempt = 0;
            const rtt = Date.now() - startedAt;
            store.recordLatency(rtt);
            handlers.onLatency?.(rtt);
            reportStatus('live');
            break;
          }
          case 'CHANNEL_ERROR':
          case 'CLOSED':
            scheduleReconnect();
            break;
          case 'TIMED_OUT':
            reportStatus('offline');
            scheduleReconnect();
            break;
        }
      });

    if (refreshTimer !== null) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      void ensureRealtimeAuth(uid).catch(() => undefined);
    }, AUTH_REFRESH_MS);
  }

  void start();

  return () => {
    stopped = true;
    if (refreshTimer !== null) clearInterval(refreshTimer);
    if (retryTimer !== null) clearTimeout(retryTimer);
    const active = channel;
    channel = null;
    if (active !== null) {
      void client.removeChannel(active).catch(() => undefined);
    }
  };
}
