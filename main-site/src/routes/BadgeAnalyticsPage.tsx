import {
  BarChart3,
  Eye,
  Heart,
  Lock,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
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
  LinkButton,
  PageSkeleton,
  SectionHeading,
  StatCard,
} from '@/design-system';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import { type Language } from '@/lib/mk/mk-logic';
import { parseInstant, type BadgeReach, type BadgeTopPost } from '@/lib/badge/badge-types';
import { useBadgeAnalytics } from '@/hooks/use-badge';
import { postPath, ROUTES } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

/** One reach column: all time, or the last thirty days. */
function ReachColumn({
  heading,
  reach,
  language,
}: {
  heading: string;
  reach: BadgeReach;
  language: Language;
}) {
  const { t } = useTranslation();
  const rows: readonly { icon: ReactNode; label: string; value: number }[] = [
    { icon: <Eye size={15} />, label: t('badge.analytics.views'), value: reach.views },
    { icon: <Heart size={15} />, label: t('badge.analytics.likes'), value: reach.likes },
    {
      icon: <MessageCircle size={15} />,
      label: t('badge.analytics.comments'),
      value: reach.comments,
    },
    { icon: <BarChart3 size={15} />, label: t('badge.analytics.posts'), value: reach.posts },
  ];

  return (
    <div className="min-w-0 flex-1">
      <h3 className="text-sm font-semibold text-text">{heading}</h3>
      <dl className="mt-2 space-y-1.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-1.5 text-sm text-muted">
              <span aria-hidden="true" className="text-green-700">
                {row.icon}
              </span>
              {row.label}
            </dt>
            <dd className="text-sm font-semibold tabular-nums text-text">
              {formatNumber(row.value, language)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The detailed analytics (`/verified/analytics`).
 *
 * This is the part of the badge that is not visible anywhere else, and the page
 * is honest about why it is empty when it is: `badge_my_analytics` raises a
 * permission error for a member whose cover has ended, which arrives as
 * `isBadgeRequired` rather than as a blank screen that looks like a bug. The
 * numbers themselves are counted, not estimated — every sum is coalesced to zero
 * in SQL, which t118 asserts, so "no views" reads as 0 and never as a missing
 * value.
 */
export default function BadgeAnalyticsPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);

  // Not fetched while signed out: the function would refuse, and a refusal the
  // page already knows is coming is not worth a round trip.
  const { analytics, isLoading, isError, isBadgeRequired, refetch } = useBadgeAnalytics(isSignedIn);

  if (!isSignedIn) {
    return (
      <>
        <Seo
          title={t('badge.analytics.seoTitle')}
          description={t('badge.analytics.seoDescription')}
          path={ROUTES.badgeAnalytics}
          noindex
        />
        <div className="fab-container py-6 sm:py-10">
          <BadgeSubNav active="analytics" />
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
        title={t('badge.analytics.seoTitle')}
        description={t('badge.analytics.seoDescription')}
        path={ROUTES.badgeAnalytics}
        noindex
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
          { name: t('badge.nav.analytics'), path: ROUTES.badgeAnalytics },
        ]}
      />

      <div className="fab-container max-w-4xl space-y-5 py-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading title={t('badge.analytics.title')} />
          <BadgeSubNav active="analytics" className="w-full sm:w-auto" />
        </div>

        {isLoading && <PageSkeleton label={t('badge.common.loading')} />}

        {/* Locked, which is a state rather than an error: the function refused on
            purpose because the cover has ended. */}
        {!isLoading && isBadgeRequired && analytics === null && (
          <EmptyState
            icon={<Lock size={28} />}
            title={t('badge.analytics.lockedTitle')}
            description={t('badge.analytics.lockedBody')}
            action={
              <LinkButton to={ROUTES.badge} variant="primary">
                {t('badge.analytics.unlockCta')}
              </LinkButton>
            }
          />
        )}

        {/* A refusal this page cannot explain is still worth showing as one. */}
        {isError && !isBadgeRequired && (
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

        {!isLoading && analytics !== null && (
          <>
            <div className="flex flex-wrap justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                iconStart={<RefreshCw size={14} aria-hidden="true" />}
                onClick={refetch}
              >
                {t('badge.analytics.refresh')}
              </Button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={<Users size={16} />}
                label={t('badge.analytics.followers')}
                value={formatNumber(analytics.followers, language)}
              />
              <StatCard
                icon={<Users size={16} />}
                label={t('badge.analytics.following')}
                value={formatNumber(analytics.following, language)}
              />
              <StatCard
                icon={<BarChart3 size={16} />}
                label={t('badge.analytics.posts')}
                value={formatNumber(analytics.posts, language)}
              />
              <StatCard
                icon={<TrendingUp size={16} />}
                label={t('badge.analytics.reputation')}
                value={formatNumber(analytics.reputation, language)}
              />
            </div>

            <Card padded>
              <CardHeader>
                <CardTitle>{t('badge.analytics.reachTitle')}</CardTitle>
              </CardHeader>
              <CardBody>
                <div className="flex flex-wrap gap-8">
                  <ReachColumn
                    heading={t('badge.analytics.reachAllTime')}
                    reach={analytics.reach}
                    language={language}
                  />
                  <ReachColumn
                    heading={t('badge.analytics.reach30Days')}
                    reach={analytics.last30Days}
                    language={language}
                  />
                </div>
                <p className="mt-4 border-t border-border pt-3 text-xs text-muted">
                  {t('badge.analytics.metricsNote')}
                </p>
              </CardBody>
            </Card>

            <Card padded>
              <CardHeader>
                <CardTitle>{t('badge.analytics.topPostsTitle')}</CardTitle>
              </CardHeader>
              <CardBody>
                {analytics.topPosts.length === 0 ? (
                  <p className="text-sm text-muted">{t('badge.analytics.topPostsEmpty')}</p>
                ) : (
                  <ol className="space-y-2">
                    {analytics.topPosts.map((post: BadgeTopPost, index: number) => {
                      const published = parseInstant(post.publishedAt);
                      return (
                        <li
                          key={post.id}
                          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-border p-3"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-2xs font-bold tabular-nums text-muted"
                          >
                            {formatNumber(index + 1, language)}
                          </span>
                          <Link
                            to={postPath(post.slug)}
                            className="min-w-0 flex-1 truncate text-sm font-medium text-text hover:text-primary"
                          >
                            {post.title}
                          </Link>
                          <span className="flex items-center gap-3 text-xs text-muted tabular-nums">
                            <span className="flex items-center gap-1">
                              <Eye size={13} aria-hidden="true" />
                              {formatNumber(post.viewsCount, language)}
                            </span>
                            <span className="flex items-center gap-1">
                              <Heart size={13} aria-hidden="true" />
                              {formatNumber(post.likesCount, language)}
                            </span>
                            <span className="flex items-center gap-1">
                              <MessageCircle size={13} aria-hidden="true" />
                              {formatNumber(post.commentsCount, language)}
                            </span>
                          </span>
                          <Badge tone="green">
                            {/* The server's own score, because the server also
                                chose the order: recomputing it here could show a
                                number that disagrees with the ranking above it. */}
                            {t('badge.analytics.scoreLabel')} {formatNumber(post.score, language)}
                          </Badge>
                          {published !== null && (
                            <span className="w-full text-xs text-muted sm:w-auto">
                              {formatAbsoluteDate(published, language)}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
                <p className="mt-3 text-xs text-muted">{t('badge.analytics.scoreHint')}</p>
              </CardBody>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
