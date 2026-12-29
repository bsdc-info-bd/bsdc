import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { isConfigured } from '@/lib/env';
import { ROUTES } from '@/lib/site';
import type { NotificationRow } from '@/lib/supabase/types';
import { useAuthStore } from '@/store/auth-store';

function targetRouteFor(row: NotificationRow): string {
  const explicit = typeof row.target_url === 'string' ? row.target_url.trim() : '';
  if (explicit.startsWith('/') && !explicit.startsWith('//') && !explicit.includes('\\')) {
    return explicit;
  }
  if (row.kind === 'message' && row.conversation_id) {
    return `${ROUTES.messages}/${row.conversation_id}`;
  }
  return ROUTES.notifications;
}

/**
 * Mounts once in AppShell while authenticated: lazily loads the Realtime stream
 * for `public.notifications` (keeping `@supabase/supabase-js` out of the initial
 * entry bundle) and listens to service worker wakes so badges, inbox, and
 * Messenger counters stay live across tabs.
 */
export function useNotificationRealtime(): void {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const seenIds = useRef(new Set<string>());
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  useEffect(() => {
    if (uid === null || !isConfigured.supabase) return;

    let disposed = false;
    let stopStream: (() => void) | null = null;

    const refreshAll = (includeMessages = false) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications', uid] });
      void queryClient.invalidateQueries({ queryKey: ['notifications-unread', uid] });
      if (includeMessages) {
        void queryClient.invalidateQueries({ queryKey: ['conversations', uid] });
        void queryClient.invalidateQueries({ queryKey: ['messenger-unread', uid] });
      }
    };

    void import('@/lib/notifications/notification-channel')
      .then(({ joinNotificationStream }) => {
        if (disposed) return;
        stopStream = joinNotificationStream(uid, {
          onNotification(row) {
            refreshAll(row.kind === 'message');
            if (row.read_at !== null) return;
            const dedupeKey = `${row.id}:${row.seq ?? row.created_at}`;
            if (seenIds.current.has(dedupeKey)) return;
            seenIds.current.add(dedupeKey);
            if (seenIds.current.size > 150) seenIds.current.clear();

            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

            const currentPath = pathRef.current;
            // Notifications on the /notifications page are already visible in
            // the inbox, so a toast is redundant there.
            if (currentPath === ROUTES.notifications) return;
            // Messenger chatbox: the user is IN the conversation that just
            // received a message. Facebook and Instagram show a live toast
            // for incoming messages even when the chat is open — the message
            // arrives as a new event in the thread, and the toast confirms
            // it arrived on the other end. We therefore NO LONGER suppress
            // messenger notifications when the user is in the chatbox; the
            // in-app toast fires so the user sees the arrival even while
            // viewing the thread.
            //
            // The notification data (query invalidation) was already applied
            // above via refreshAll(), so the conversation list and message
            // threads are already live. The toast here is the confirmation.

            const label = t(`notifications.kinds.${row.kind}`, {
              actor: t('notifications.someone'),
              defaultValue: t('notifications.title'),
            });
            const preview = row.body?.trim();
            const route = targetRouteFor(row);

            // Urgent vendor new-order alert triggers the continuous shared WAV loop + pulsing overlay.
            void import('@/lib/alerts/smart-alerts')
              .then(({ isOrderAlarmTarget, useAlertIslandStore }) => {
                if (isOrderAlarmTarget(row.target_url, row.kind)) {
                  void import('@/lib/mk/order-alarm').then(({ startVendorOrderAlarm }) => {
                    startVendorOrderAlarm(row.id, preview || label);
                  });
                  return;
                }
                const kind = String(row.kind).toLowerCase();
                const severity =
                  kind === 'moderation' || kind === 'security' || kind === 'report'
                    ? 'security'
                    : 'realtime';
                const domain =
                  severity === 'security'
                    ? 'security'
                    : route.startsWith('/vendor') || route.startsWith('/market')
                      ? 'commerce'
                      : 'community';
                const shown = useAlertIslandStore.getState().enqueue({
                  dedupeKey: `notif:${row.id}`,
                  domain,
                  severity,
                  title: label,
                  body: preview || t('notifications.title'),
                  primaryAction: {
                    label: t('notifications.open'),
                    href: route,
                  },
                });
                if (!shown) {
                  toast.info(label, {
                    ...(preview ? { description: preview } : {}),
                    action: {
                      label: t('notifications.open'),
                      onClick: () => navigate(route),
                    },
                  });
                }
              })
              .catch(() => {
                toast.info(label, {
                  ...(preview ? { description: preview } : {}),
                  action: {
                    label: t('notifications.open'),
                    onClick: () => navigate(route),
                  },
                });
              });
          },
          onReadSync() {
            refreshAll(false);
          },
        });
      })
      .catch(() => undefined);

    const onServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | undefined;
      if (data?.type !== 'bsdc:notification') return;
      const url = typeof data.url === 'string' ? data.url : '';
      refreshAll(url.startsWith('/messages'));
      if (/[?&]alarm=new(&|#|$)/.test(url)) {
        void import('@/lib/mk/order-alarm').then(({ startVendorOrderAlarm }) => {
          startVendorOrderAlarm(null, t('notifications.title'));
        });
      }
    };

    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    sw?.addEventListener('message', onServiceWorkerMessage);

    return () => {
      disposed = true;
      stopStream?.();
      sw?.removeEventListener('message', onServiceWorkerMessage);
    };
  }, [uid, queryClient, t, navigate]);
}
