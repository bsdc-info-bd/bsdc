import { BadgeCheck, Clock, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { BadgeSubNav } from '@/components/badge/BadgeSubNav';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  LinkButton,
  PageSkeleton,
  SectionHeading,
  type BadgeTone,
} from '@/design-system';
import { cn } from '@/lib/cn';
import { formatAbsoluteDate, formatNumber, formatRelativeTime } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import {
  BADGE_QUEUE_FILTERS,
  parseInstant,
  type BadgeApplicationStatus,
  type BadgeQueueFilter,
  type BadgeQueueItem,
} from '@/lib/badge/badge-types';
import { useBadgeQueue, useBadgeReviewer } from '@/hooks/use-badge';
import { badgeReviewPath, ROUTES } from '@/lib/site';

const FILTER_KEYS: Record<BadgeQueueFilter, string> = {
  pending: 'badge.admin.filterPending',
  approved: 'badge.admin.filterApproved',
  rejected: 'badge.admin.filterRejected',
  all: 'badge.admin.filterAll',
};

function statusTone(status: BadgeApplicationStatus): BadgeTone {
  return status === 'approved' ? 'green' : status === 'rejected' ? 'danger' : 'warn';
}

function statusKey(status: BadgeApplicationStatus): string {
  return status === 'approved'
    ? 'badge.history.statusApproved'
    : status === 'rejected'
      ? 'badge.history.statusRejected'
      : 'badge.history.statusPending';
}

/**
 * The staff queue of badge payments (`/admin/badge`).
 *
 * Oldest first, because the queue is a promise about how long somebody's money
 * sits unexamined: first in, first decided. The list is deliberately thin —
 * enough to recognise a request and see how long it has waited — and the NID
 * number, the date of birth and the document photographs are only on the review
 * page, so scrolling the queue is not the same as opening twenty identity files.
 *
 * Gated on the interface as well as in the database: `useBadgeReviewer` reads
 * the permission the way the function checks it, and `useBadgeQueue` does not
 * even fire without it. The database remains the authority — a member who edits
 * this page's JavaScript still gets a permission error from the function.
 */
export default function AdminBadgePage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const { canReview, isLoading: checkingPermission } = useBadgeReviewer();

  const [filter, setFilter] = useState<BadgeQueueFilter>('pending');
  const { items, isLoading, isError, refetch } = useBadgeQueue(filter);

  /**
   * How many of the rows on screen are still undecided. Counted from the loaded
   * page rather than from a separate total, so the number can never disagree
   * with the list beside it.
   */
  const waitingCount = useMemo(
    () => items.filter((item) => item.status === 'pending').length,
    [items],
  );

  if (checkingPermission) return <PageSkeleton label={t('common.loading')} />;

  return (
    <>
      <Seo
        title={t('badge.admin.queueSeoTitle')}
        description={t('badge.admin.queueSeoDescription')}
        path={ROUTES.adminBadge}
        noindex
      />

      <div className="fab-container max-w-5xl space-y-5 py-6 sm:py-10">
        <BadgeSubNav active="queue" scope="admin" />

        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={t('badge.admin.queueTitle')}
            description={t('badge.admin.queueSeoDescription')}
          />
          <div className="flex flex-wrap gap-2">
            <LinkButton to={ROUTES.adminBadgeStats} variant="secondary" size="sm">
              {t('badge.admin.statsTitle')}
            </LinkButton>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              iconStart={<RefreshCw size={14} aria-hidden="true" />}
              onClick={refetch}
            >
              {t('badge.admin.refresh')}
            </Button>
          </div>
        </div>

        {!canReview && (
          <EmptyState
            icon={<ShieldCheck size={28} />}
            title={t('badge.admin.deniedTitle')}
            description={t('badge.admin.deniedBody')}
          />
        )}

        {canReview && (
          <>
            <div
              role="group"
              aria-label={t('badge.admin.queueTitle')}
              className="flex flex-wrap gap-1.5"
            >
              {BADGE_QUEUE_FILTERS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={filter === option}
                  onClick={() => setFilter(option)}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                    filter === option
                      ? 'border-primary/40 bg-primary/10 text-text'
                      : 'border-border bg-surface text-muted hover:bg-surface-2 hover:text-text',
                  )}
                >
                  {t(FILTER_KEYS[option])}
                </button>
              ))}
            </div>

            {isLoading && <PageSkeleton label={t('badge.common.loading')} />}

            {isError && (
              <Alert tone="danger" title={t('badge.common.errorTitle')}>
                <span className="block">{t('badge.common.errorBody')}</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  iconStart={<RefreshCw size={14} aria-hidden="true" />}
                  onClick={refetch}
                >
                  {t('badge.common.retry')}
                </Button>
              </Alert>
            )}

            {!isLoading && !isError && items.length === 0 && (
              <EmptyState
                icon={<BadgeCheck size={28} />}
                title={t('badge.admin.queueEmpty')}
                description={t('badge.admin.queueEmptyBody')}
              />
            )}

            {!isLoading && !isError && items.length > 0 && (
              <>
                {filter === 'pending' && (
                  <p className="flex items-center gap-1.5 text-sm text-muted">
                    <Clock size={14} aria-hidden="true" />
                    {t('badge.admin.countWaiting', {
                      count: formatNumber(waitingCount, language),
                    })}
                  </p>
                )}

                <ul className="space-y-3">
                  {items.map((item: BadgeQueueItem) => {
                    const created = parseInstant(item.createdAt);
                    return (
                      <li key={item.id}>
                        <Card padded className="border-border">
                          <CardBody className="flex flex-wrap items-center gap-3">
                            <Avatar
                              src={item.avatarUrl}
                              name={item.displayName || item.username}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-text">
                                {item.displayName || item.username}
                              </p>
                              <p className="truncate text-xs text-muted">@{item.username}</p>
                              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                                <span className="font-medium text-text">
                                  {formatTaka(item.amountPoisha, language)}
                                </span>
                                <span>
                                  {t('badge.common.monthsOfCover', {
                                    count: item.months,
                                  })}
                                </span>
                                <span className="font-mono">{item.txnId}</span>
                                {created !== null && (
                                  <span title={formatAbsoluteDate(created, language)}>
                                    {formatRelativeTime(created, language)}
                                  </span>
                                )}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <Badge tone={statusTone(item.status)}>
                                {t(statusKey(item.status))}
                              </Badge>
                              {item.status === 'pending' && (
                                <LinkButton
                                  to={badgeReviewPath(item.id)}
                                  variant="primary"
                                  size="sm"
                                  iconStart={<Users size={14} aria-hidden="true" />}
                                >
                                  {t('badge.admin.openReview')}
                                </LinkButton>
                              )}
                            </div>
                          </CardBody>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
