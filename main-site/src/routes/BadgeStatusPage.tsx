import { BadgeCheck, CalendarClock, History, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { BadgeSubNav } from '@/components/badge/BadgeSubNav';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  EmptyState,
  HolographicBadge3D,
  LinkButton,
  PageSkeleton,
  ProgressRing3D,
  SectionHeading,
  StatCard,
} from '@/design-system';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import { badgeState, badgeStateKey, coverUsedFraction, daysUrgency } from '@/lib/badge/badge-types';
import { useBadgeStatus } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

/** Parse an ISO timestamp the server sent, or null if it is absent or bad. */
function toDate(value: string | null): Date | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

/**
 * What a member owns (`/verified/status`).
 *
 * Every number here comes from `badge_my_status`, which reads the same
 * `verified_until` column the badge itself is drawn from, so this page cannot
 * disagree with the pill beside the member's name. Days remaining is the
 * server's, not a local subtraction: a device with a wrong clock would otherwise
 * show cover that has already ended.
 */
export default function BadgeStatusPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const { status, isLoading, isError, refetch } = useBadgeStatus();

  const state = badgeState(status);
  const until = toDate(status?.verifiedUntil ?? null);
  const since = toDate(status?.verifiedSince ?? null);

  const usedPercent = useMemo(() => Math.round(coverUsedFraction(status ?? null) * 100), [status]);

  const urgency = status === null ? 'calm' : daysUrgency(status.daysRemaining);

  if (!isSignedIn) {
    return (
      <>
        <Seo
          title={t('badge.status.seoTitle')}
          description={t('badge.status.seoDescription')}
          path={ROUTES.badgeStatus}
          noindex
        />
        <div className="fab-container py-6 sm:py-10">
          <BadgeSubNav active="status" />
          <EmptyState
            className="mt-6"
            icon={<ShieldCheck size={28} />}
            title={t('badge.common.signedOutTitle')}
            description={t('badge.common.signedOutBody')}
            action={
              <LinkButton to={ROUTES.login} variant="primary">
                {t('badge.common.signIn')}
              </LinkButton>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <Seo
        title={t('badge.status.seoTitle')}
        description={t('badge.status.seoDescription')}
        path={ROUTES.badgeStatus}
        noindex
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
          { name: t('badge.nav.status'), path: ROUTES.badgeStatus },
        ]}
      />

      <div className="fab-container max-w-3xl space-y-6 py-6 sm:py-10">
        <BadgeSubNav active="status" />

        <SectionHeading title={t('badge.status.title')} />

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

        {!isLoading && !isError && status !== null && (
          <>
            <Card padded className="border-primary/30">
              <CardBody className="flex flex-wrap items-center gap-5">
                <HolographicBadge3D
                  label={t('badge.status.badgeWord')}
                  tone={state === 'active' || state === 'renewalDue' ? 'emerald' : 'sapphire'}
                  size="lg"
                  {...(until === null ? {} : { subtitle: formatAbsoluteDate(until, language) })}
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold text-text">
                      {t(
                        state === 'active'
                          ? 'badge.status.activeTitle'
                          : state === 'renewalDue'
                            ? 'badge.status.renewalTitle'
                            : state === 'expired'
                              ? 'badge.status.expiredTitle'
                              : 'badge.status.noneTitle',
                      )}
                    </h2>
                    <Badge
                      tone={urgency === 'urgent' ? 'danger' : urgency === 'soon' ? 'warn' : 'green'}
                    >
                      {t(badgeStateKey(state))}
                    </Badge>
                  </div>
                  <p className="max-w-prose text-sm text-muted">
                    {t(
                      state === 'active'
                        ? 'badge.status.activeBody'
                        : state === 'renewalDue'
                          ? 'badge.status.renewalBody'
                          : state === 'expired'
                            ? 'badge.status.expiredBody'
                            : 'badge.status.noneBody',
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {state === 'expired' || state === 'none' ? (
                      <LinkButton to={ROUTES.badge} variant="primary">
                        {t('badge.status.applyNow')}
                      </LinkButton>
                    ) : (
                      <LinkButton to={ROUTES.badgeRenew} variant="primary">
                        <CalendarClock size={15} aria-hidden="true" />
                        {t('badge.status.renewNow')}
                      </LinkButton>
                    )}
                    <LinkButton to={ROUTES.badgeHistory} variant="secondary">
                      <History size={15} aria-hidden="true" />
                      {t('badge.status.seeHistory')}
                    </LinkButton>
                    <LinkButton to={ROUTES.badgeAnalytics} variant="ghost">
                      {t('badge.status.seeAnalytics')}
                    </LinkButton>
                  </div>
                </div>
              </CardBody>
            </Card>

            {status.hasPendingRequest && (
              <Alert tone="info" title={t('badge.apply.pendingTitle')}>
                {t('badge.status.pendingNote')}
              </Alert>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard
                icon={<CalendarClock size={16} />}
                label={t('badge.status.daysRemaining')}
                value={formatNumber(status.daysRemaining, language)}
                {...(until === null
                  ? {}
                  : {
                      hint: `${t('badge.status.expiresOn')} ${formatAbsoluteDate(until, language)}`,
                    })}
              />
              <StatCard
                icon={<ProgressIcon percent={usedPercent} />}
                label={t('badge.status.coverUsed')}
                value={`${formatNumber(usedPercent, language)}%`}
              />
              <StatCard
                icon={<BadgeCheck size={16} />}
                label={t('badge.status.verifiedSince')}
                value={since === null ? '—' : formatAbsoluteDate(since, language)}
              />
            </div>

            <Card padded>
              <CardHeader>
                <CardTitle>{t('badge.status.lifetimeTitle')}</CardTitle>
              </CardHeader>
              <CardBody className="flex flex-wrap items-center gap-6">
                <ProgressRing3D
                  value={usedPercent}
                  size={112}
                  label={`${formatNumber(usedPercent, language)}%`}
                  ariaLabel={t('badge.status.coverUsed')}
                />
                <dl className="grid flex-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">
                      {t('badge.status.lifetimeMonths')}
                    </dt>
                    <dd className="text-lg font-semibold tabular-nums text-text">
                      {t('badge.common.monthsOfCover', { count: status.lifetimeMonths })}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">
                      {t('badge.status.lifetimeSpent')}
                    </dt>
                    <dd className="text-lg font-semibold tabular-nums text-text">
                      {formatTaka(status.lifetimePoisha, language)}
                    </dd>
                  </div>
                </dl>
              </CardBody>
            </Card>
          </>
        )}

        {!isLoading && !isError && status === null && (
          <EmptyState
            icon={<Wallet size={28} />}
            title={t('badge.status.noneTitle')}
            description={t('badge.status.noneBody')}
            action={
              <LinkButton to={ROUTES.badge} variant="primary">
                {t('badge.status.applyNow')}
              </LinkButton>
            }
          />
        )}
      </div>
    </>
  );
}

/** The cover-used icon doubles as a tiny percentage readout. */
function ProgressIcon({ percent }: { percent: number }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      <RefreshCw size={16} />
      <span className="text-2xs font-semibold tabular-nums">{percent}%</span>
    </span>
  );
}
