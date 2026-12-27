import { BellOff, CheckCheck, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useProfileStore } from '@/store/profile-store';
import { useBadgeNudge } from '@/hooks/use-badge';
import { BadgeNudgeCard } from '@/components/badge/BadgeNudgeCard';
import { PushCard } from '@/components/notifications/PushCard';
import { QuietHoursCard } from '@/components/notifications/QuietHoursCard';
import { SmartNotificationsCard } from '@/components/notifications/SmartNotificationsCard';
import { Seo } from '@/components/seo/Seo';
import { Alert, Avatar, Button, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { useNotifications } from '@/hooks/use-interactions';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/format';
import { safeInternalPath } from '@/lib/member-insights/types';
import { localizedNotificationBody } from '@/lib/notifications/copy';
import { useRealtimeStatusStore } from '@/lib/realtime/realtime-status-store';
import { profilePath, ROUTES } from '@/lib/site';

type InboxFilter = 'all' | 'unread' | 'messages' | 'community' | 'commerce' | 'security';

const INBOX_FILTERS: ReadonlyArray<{ id: InboxFilter; en: string; bn: string }> = [
  { id: 'all', en: 'All', bn: 'সব' },
  { id: 'unread', en: 'Unread', bn: 'অপঠিত' },
  { id: 'messages', en: 'Messages', bn: 'বার্তা' },
  { id: 'community', en: 'Community', bn: 'কমিউনিটি' },
  { id: 'commerce', en: 'Commerce', bn: 'বাজার' },
  { id: 'security', en: 'Security', bn: 'নিরাপত্তা' },
];

function matchesInboxFilter(
  item: { kind: string; isUnread: boolean; targetUrl?: string | null },
  filter: InboxFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'unread') return item.isUnread;
  const k = item.kind.toLowerCase();
  const url = (item.targetUrl ?? '').toLowerCase();
  if (filter === 'messages') return k === 'message' || url.startsWith('/messages');
  if (filter === 'commerce') {
    return (
      k.includes('order') ||
      k.startsWith('mk_') ||
      url.startsWith('/vendor') ||
      url.startsWith('/market') ||
      url.startsWith('/mk')
    );
  }
  if (filter === 'security') {
    return (
      k === 'security' ||
      k === 'moderation' ||
      k === 'report' ||
      k === 'account_warning' ||
      url.startsWith('/u/moderation') ||
      url.startsWith('/settings')
    );
  }
  return (
    k === 'comment' ||
    k === 'reply' ||
    k === 'mention' ||
    k === 'follow' ||
    k === 'reaction' ||
    k === 'notice_reminder'
  );
}

/**
 * The inbox: everything the community did that concerns this member.
 *
 * The shape of a line is the database's decision, not this screen's — `my_inbox`
 * coalesces a thread into one line, resolves the actor in the same row and
 * answers where the line leads. The screen draws what it is given. It used to
 * assemble all four itself, with an embedded join the client had no relationship
 * for, and the render threw before anything was drawn: the boundary caught it and
 * said so, which is the report this was fixed from.
 *
 * Two rules are kept here because they are about this screen and not about the
 * data. Reading happens when a line is opened, not when the page is loaded: an
 * inbox that empties itself of the bold the moment it is looked at is an inbox
 * that cannot be scanned. And a line is only marked read once, however often it
 * is tapped.
 */
export default function NotificationsPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const profile = useProfileStore((state) => state.profile);
  // A recommendation, not a notification: read off the cover timestamp the
  // store already holds, so the inbox costs no extra request to decide whether
  // to ask.
  const nudge = useBadgeNudge(profile?.verifiedUntil);
  const { notifications, isLoading, isError, markAllRead, markRead, clearRead, isClearing } =
    useNotifications();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const rtStatus = useRealtimeStatusStore((s) => s.status);
  const rtLatency = useRealtimeStatusStore((s) => s.latencyMs);
  const filteredNotifications = useMemo(
    () => notifications.filter((item) => matchesInboxFilter(item, filter)),
    [notifications, filter],
  );
  const hasUnread = notifications.some((item) => item.isUnread);
  const hasRead = notifications.some((item) => !item.isUnread);
  const marked = useRef(new Set<string>());

  // A line that is opened is a line that is read. It is recorded here rather
  // than on mount so the list keeps its bold until somebody acts on it.
  const read = (id: string): void => {
    if (marked.current.has(id)) return;
    marked.current.add(id);
    markRead([id]);
  };

  useEffect(() => {
    marked.current.clear();
  }, [notifications]);

  return (
    <>
      <Seo
        title={t('notifications.metaTitle')}
        description={t('notifications.metaDescription')}
        path={ROUTES.notifications}
        noindex
      />
      <div className="fab-container py-6 sm:py-10">
        <SectionHeading
          title={t('notifications.title')}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {hasRead ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearRead}
                  loading={isClearing}
                  title={t('notifications.clearHint')}
                >
                  <Trash2 aria-hidden className="size-4" />
                  {t('notifications.clearRead')}
                </Button>
              ) : null}
              {hasUnread ? (
                <Button variant="ghost" size="sm" onClick={markAllRead}>
                  <CheckCheck aria-hidden className="size-4" />
                  {t('notifications.markAllRead')}
                </Button>
              ) : null}
            </div>
          }
        />

        <div className="mt-4 space-y-3">
          <PushCard variant="prompt" />
          <QuietHoursCard />
          <SmartNotificationsCard />
          {profile && nudge.visible ? (
            <BadgeNudgeCard language={language} onDismiss={nudge.dismiss} />
          ) : null}
        </div>

        {/* Category filter pills + live private Realtime status indicator */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap gap-1.5"
            role="tablist"
            aria-label={language === 'bn' ? 'বিজ্ঞপ্তি ফিল্টার' : 'Notification filters'}
          >
            {INBOX_FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(f.id)}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-medium transition',
                    active
                      ? 'bg-primary text-on-primary shadow-sm'
                      : 'border border-border bg-surface text-text hover:border-primary',
                  )}
                >
                  {language === 'bn' ? f.bn : f.en}
                </button>
              );
            })}
          </div>
          {rtStatus === 'live' ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted">
              <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
              {language === 'bn' ? 'লাইভ' : 'Live'}
              {rtLatency !== null ? ` · ${rtLatency}ms` : ''}
            </span>
          ) : null}
        </div>

        {isLoading ? <PageSkeleton label={t('common.loading')} /> : null}
        {isError ? (
          <Alert tone="danger" title={t('notifications.failed')}>
            {t('notifications.failedHint')}
          </Alert>
        ) : null}

        {!isLoading && !isError && filteredNotifications.length === 0 ? (
          <EmptyState
            icon={<BellOff size={22} />}
            title={t('notifications.emptyTitle')}
            description={t('notifications.emptyBody')}
          />
        ) : null}

        <ul className="mt-4 flex flex-col gap-2">
          {filteredNotifications.map((item) => {
            const actorName = item.actor?.displayName || t('notifications.someone');
            const rowClass = cn(
              'flex items-start gap-3 rounded-xl border border-border bg-surface p-3 transition hover:border-primary',
              item.isUnread && 'border-green-500 bg-green-700/[0.04]',
            );
            const target = safeInternalPath(item.targetUrl, ROUTES.notifications);
            const content = (
              <>
                {item.actor ? (
                  <Avatar src={item.actor.avatarUrl} name={actorName} size="sm" />
                ) : (
                  <Avatar name={actorName} size="sm" />
                )}
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm', item.isUnread && 'font-semibold')}>
                    {t(`notifications.kinds.${item.kind}`, { actor: actorName })}
                    {/* One line for a thread is one line that says how many
                        are behind it, because "nine messages" is the thing the
                        member wants to know. */}
                    {item.occurrences > 1 ? (
                      <span className="ml-1 font-normal text-muted">
                        {t('notifications.andMore', { count: item.occurrences - 1 })}
                      </span>
                    ) : null}
                  </p>
                  {item.body.length > 0 ? (
                    <p className="fab-truncate mt-0.5 text-xs text-muted">
                      {localizedNotificationBody(item.body, language)}
                    </p>
                  ) : null}
                  <p className="mt-0.5 text-2xs text-muted">
                    {formatRelativeTime(new Date(item.lastAt), language)}
                  </p>
                </div>
                {item.isUnread ? (
                  <span
                    aria-label={t('notifications.unreadOne')}
                    className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
                  />
                ) : null}
              </>
            );

            return (
              <li key={item.id}>
                {/* A message line is about the thread; every other line opens
                    the thing it is about, or the person who did it. The href
                    is a path either way, so the row is a link that a keyboard
                    can reach and a middle-click can open. */}
                {item.kind === 'message' && item.conversationId !== null ? (
                  <Link to={target} className={rowClass} onClick={() => read(item.id)}>
                    {content}
                  </Link>
                ) : item.actor && item.kind === 'follow' ? (
                  <Link
                    to={profilePath(item.actor.username, item.actor.uid)}
                    className={rowClass}
                    onClick={() => read(item.id)}
                  >
                    {content}
                  </Link>
                ) : (
                  <Link to={target} className={rowClass} onClick={() => read(item.id)}>
                    {content}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
