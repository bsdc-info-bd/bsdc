import {
  BadgeCheck,
  Banknote,
  CalendarClock,
  Clock,
  RefreshCw,
  ShieldCheck,
  ThumbsDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { BadgeSubNav } from '@/components/badge/BadgeSubNav';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  LinkButton,
  PageSkeleton,
  SectionHeading,
  StatCard,
} from '@/design-system';
import { formatNumber } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import { planLabel, type BadgePlan, type BadgePlanStat } from '@/lib/badge/badge-types';
import { useBadgeAdminStats, useBadgePlans, useBadgeReviewer } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';

/**
 * Badge demand and revenue for staff (`/admin/badge/stats`).
 *
 * Every figure is counted in SQL and arrives in integer poisha, so nothing on
 * this page is estimated and no money is ever handled as a float — a taka total
 * assembled from floating point would drift on the exact numbers an owner reads
 * it for. `expiring_in_7_days` is the one number here that asks for action:
 * nothing renews itself, so a member about to lapse is only reached if somebody
 * reaches out.
 */
export default function AdminBadgeStatsPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';

  const { canReview, isLoading: checkingPermission } = useBadgeReviewer();
  const { stats, isLoading, isError, refetch } = useBadgeAdminStats();
  const { plans } = useBadgePlans();

  /** Plan ids to names, so the table reads as terms rather than as slugs. */
  const labelFor = useMemo(() => {
    const byId = new Map<string, BadgePlan>(plans.map((plan) => [plan.id, plan]));
    return (planId: string): string => {
      const plan = byId.get(planId);
      return plan === undefined ? planId : planLabel(plan, language);
    };
  }, [language, plans]);

  if (checkingPermission) return <PageSkeleton label={t('common.loading')} />;

  return (
    <>
      <Seo
        title={t('badge.admin.statsSeoTitle')}
        description={t('badge.admin.statsSeoDescription')}
        path={ROUTES.adminBadgeStats}
        noindex
      />

      <div className="fab-container max-w-5xl space-y-5 py-6 sm:py-10">
        <BadgeSubNav active="stats" scope="admin" />

        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={t('badge.admin.statsTitle')}
            description={t('badge.admin.statsSeoDescription')}
          />
          <div className="flex flex-wrap gap-2">
            <LinkButton to={ROUTES.adminBadge} variant="secondary" size="sm">
              {t('badge.admin.queueTitle')}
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

        {canReview && isLoading && <PageSkeleton label={t('badge.common.loading')} />}

        {canReview && isError && (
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

        {canReview && !isLoading && !isError && stats === null && (
          <EmptyState
            icon={<TrendingUp size={28} />}
            title={t('badge.admin.statsTitle')}
            description={t('badge.admin.statsEmpty')}
          />
        )}

        {canReview && !isLoading && stats !== null && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={<Clock size={16} />}
                label={t('badge.admin.statPending')}
                value={formatNumber(stats.pending, language)}
                hint={formatTaka(stats.pendingPoisha, language)}
              />
              <StatCard
                icon={<BadgeCheck size={16} />}
                label={t('badge.admin.statApproved')}
                value={formatNumber(stats.approved, language)}
              />
              <StatCard
                icon={<ThumbsDown size={16} />}
                label={t('badge.admin.statRejected')}
                value={formatNumber(stats.rejected, language)}
              />
              <StatCard
                icon={<Banknote size={16} />}
                label={t('badge.admin.statRevenue')}
                value={formatTaka(stats.revenuePoisha, language)}
              />
              <StatCard
                icon={<ShieldCheck size={16} />}
                label={t('badge.admin.statActiveNow')}
                value={formatNumber(stats.activeNow, language)}
              />
              <StatCard
                icon={<CalendarClock size={16} />}
                label={t('badge.admin.statExpiringSoon')}
                value={formatNumber(stats.expiringIn7Days, language)}
              />
              <StatCard
                icon={<Users size={16} />}
                label={t('badge.admin.statExpired')}
                value={formatNumber(stats.expired, language)}
              />
            </div>

            {stats.expiringIn7Days > 0 && (
              <Alert
                tone="warning"
                title={`${t('badge.admin.statExpiringSoon')} · ${formatNumber(
                  stats.expiringIn7Days,
                  language,
                )}`}
              >
                {t('badge.admin.expiringNote')}
              </Alert>
            )}

            <Card className="overflow-x-auto">
              <table className="w-full min-w-[32rem] border-collapse text-sm">
                <caption className="sr-only">{t('badge.admin.byPlanTitle')}</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className="p-2 text-start text-xs text-muted">
                      {t('badge.admin.columnPlan')}
                    </th>
                    <th scope="col" className="p-2 text-end text-xs text-muted">
                      {t('badge.admin.columnRequests')}
                    </th>
                    <th scope="col" className="p-2 text-end text-xs text-muted">
                      {t('badge.admin.columnApproved')}
                    </th>
                    <th scope="col" className="p-2 text-end text-xs text-muted">
                      {t('badge.admin.columnRevenue')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {stats.byPlan.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-3 text-center text-muted">
                        {t('badge.admin.statsEmpty')}
                      </td>
                    </tr>
                  ) : (
                    stats.byPlan.map((row: BadgePlanStat) => (
                      <tr key={row.planId} className="border-b border-border/60">
                        <th scope="row" className="p-2 text-start font-medium text-text">
                          {labelFor(row.planId)}
                        </th>
                        <td className="p-2 text-end tabular-nums text-text">
                          {formatNumber(row.requests, language)}
                        </td>
                        <td className="p-2 text-end tabular-nums text-text">
                          {formatNumber(row.approved, language)}
                        </td>
                        <td className="p-2 text-end tabular-nums text-text">
                          {formatTaka(row.revenuePoisha, language)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
