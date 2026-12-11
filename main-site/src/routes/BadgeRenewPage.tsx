import { ArrowRight, CalendarClock, Info, RefreshCw, ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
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
  ProgressRing3D,
  SectionHeading,
} from '@/design-system';
import { cn } from '@/lib/cn';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import {
  coverUsedFraction,
  isCoverActive,
  parseInstant,
  planLabel,
  renewalEndsOn,
  renewalStartsFrom,
  sortBadgePlans,
  type BadgePlan,
} from '@/lib/badge/badge-types';
import { useBadgePlans, useBadgeStatus } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

/**
 * Renewing the badge (`/verified/renew`).
 *
 * The reason this page exists separately from the offer page is one line of SQL:
 * approving a request starts the new term at `greatest(now(), verified_until)`.
 * A member who pays a week early therefore buys a week at the end rather than
 * losing a week they already own, and that is worth showing against their own
 * dates before they part with money. The arithmetic is the tested
 * `renewalStartsFrom`/`renewalEndsOn` pair rather than a local calculation, so
 * the date on screen is the date an approval will actually write.
 *
 * Renewal is the same purchase as a first one — pay by bKash, then send the
 * transaction ID — so the term is chosen here and the proof is collected on the
 * apply page, which is the only place that form lives. The chosen term travels
 * in the address bar, so a member who is interrupted mid-payment comes back to
 * the term they picked rather than to a blank form.
 */
export default function BadgeRenewPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const [params, setParams] = useSearchParams();

  const { status, isLoading: statusLoading, isError, refetch } = useBadgeStatus();
  const { plans, isLoading: plansLoading } = useBadgePlans();

  const ladder = useMemo(() => sortBadgePlans(plans), [plans]);
  const hasCover = isCoverActive(status?.verifiedUntil ?? null);
  const until = parseInstant(status?.verifiedUntil ?? null);
  const startsFrom = useMemo(() => renewalStartsFrom(status ?? null), [status]);
  const usedPercent = useMemo(() => Math.round(coverUsedFraction(status ?? null) * 100), [status]);

  const wantedPlan = params.get('plan');
  const activePlanId =
    wantedPlan !== null && ladder.some((plan: BadgePlan) => plan.id === wantedPlan)
      ? wantedPlan
      : null;

  const choose = (planId: string) => {
    const next = new URLSearchParams(params);
    next.set('plan', planId);
    // replace rather than push: cycling through four terms should not leave four
    // entries in the history stack that the back button then has to walk.
    setParams(next, { replace: true });
  };

  /** What each rung would buy, dated from this member's own cover. */
  const projections = useMemo(
    () =>
      ladder.map((plan: BadgePlan) => ({
        plan,
        endsOn: renewalEndsOn(startsFrom, plan.months),
      })),
    [ladder, startsFrom],
  );

  if (!isSignedIn) {
    return (
      <>
        <Seo
          title={t('badge.renew.seoTitle')}
          description={t('badge.renew.seoDescription')}
          path={ROUTES.badgeRenew}
          noindex
        />
        <div className="fab-container py-6 sm:py-10">
          <BadgeSubNav active="renew" />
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
        title={t('badge.renew.seoTitle')}
        description={t('badge.renew.seoDescription')}
        path={ROUTES.badgeRenew}
        noindex
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
          { name: t('badge.nav.renew'), path: ROUTES.badgeRenew },
        ]}
      />

      <div className="fab-container max-w-3xl space-y-6 py-6 sm:py-10">
        <BadgeSubNav active="renew" />

        <SectionHeading title={t('badge.renew.title')} description={t('badge.renew.intro')} />

        {(statusLoading || plansLoading) && <PageSkeleton label={t('badge.common.loading')} />}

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

        {!isError && !statusLoading && !hasCover && (
          <Alert tone="info" title={t('badge.renew.noCoverTitle')}>
            <span className="block">{t('badge.renew.noCoverBody')}</span>
            <LinkButton to={ROUTES.badge} variant="primary" size="sm" className="mt-2">
              {t('badge.renew.applyInstead')}
            </LinkButton>
          </Alert>
        )}

        {!isError && (statusLoading || hasCover) && (
          <Card padded>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock size={16} className="text-green-700" aria-hidden="true" />
                {t('badge.renew.currentCover')}
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-4">
              <div className="flex flex-wrap items-center gap-6">
                <ProgressRing3D
                  value={usedPercent}
                  size={104}
                  label={`${formatNumber(usedPercent, language)}%`}
                  ariaLabel={t('badge.status.coverUsed')}
                />
                <dl className="grid flex-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">
                      {t('badge.renew.currentCover')}
                    </dt>
                    <dd className="text-base font-semibold text-text">
                      {until === null ? '—' : formatAbsoluteDate(until, language)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">
                      {t('badge.renew.extendsFrom')}
                    </dt>
                    <dd className="text-base font-semibold text-text">
                      {formatAbsoluteDate(startsFrom, language)}
                    </dd>
                  </div>
                </dl>
              </div>

              {status !== null && status.daysRemaining > 0 && (
                <Badge tone="green" icon={<Info size={12} aria-hidden="true" />}>
                  {t('badge.renew.youKeep', {
                    days: formatNumber(status.daysRemaining, language),
                  })}
                </Badge>
              )}

              <div className="rounded-card border border-border bg-surface-2 p-3 text-sm">
                <p className="font-semibold text-text">{t('badge.renew.whyTitle')}</p>
                <p className="mt-1 text-muted">{t('badge.renew.whyBody1')}</p>
                <p className="mt-1 text-muted">{t('badge.renew.whyBody2')}</p>
              </div>
            </CardBody>
          </Card>
        )}

        {!isError && !plansLoading && ladder.length > 0 && (
          <section className="space-y-3">
            <SectionHeading title={t('badge.renew.chooseTerm')} level={3} />

            <fieldset>
              <legend className="sr-only">{t('badge.renew.chooseTerm')}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {projections.map(({ plan, endsOn }) => {
                  const isChosen = activePlanId === plan.id;
                  return (
                    <label
                      key={plan.id}
                      className={cn(
                        'flex cursor-pointer flex-wrap items-start gap-x-3 rounded-card border p-3 transition-colors',
                        isChosen
                          ? 'border-primary/50 bg-primary/5'
                          : 'border-border hover:bg-surface-2',
                      )}
                    >
                      <input
                        type="radio"
                        name="badge-renew-plan"
                        value={plan.id}
                        checked={isChosen}
                        onChange={() => choose(plan.id)}
                        className="mt-1 h-4 w-4 shrink-0 accent-primary"
                      />
                      {/* The plan name is this label's accessible text, and it has to
                          sit within two levels of the label for jsx-a11y to find it. */}
                      <span className="min-w-0 flex-1 text-sm font-semibold text-text">
                        {planLabel(plan, language)}
                      </span>
                      <span className="w-full pl-7 text-base font-bold tabular-nums text-text">
                        {formatTaka(plan.pricePoisha, language)}
                      </span>
                      <span className="w-full pl-7 text-xs text-muted">
                        {t('badge.apply.planPerMonth', {
                          amount: formatTaka(plan.perMonthPoisha, language),
                        })}
                      </span>
                      <span className="w-full pl-7 text-xs text-muted">
                        {t('badge.renew.wouldEndOn', {
                          date: formatAbsoluteDate(endsOn, language),
                        })}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {activePlanId === null ? (
                // A disabled button rather than a link to a form with no term:
                // arriving at the apply page with nothing chosen is a dead end
                // the member has to diagnose for themselves.
                <Button type="button" variant="primary" disabled>
                  {t('badge.renew.renewButton')}
                </Button>
              ) : (
                <LinkButton
                  to={{
                    pathname: ROUTES.badgeApply,
                    search: `?plan=${encodeURIComponent(activePlanId)}`,
                  }}
                  variant="primary"
                >
                  {t('badge.renew.renewButton')}
                  <ArrowRight size={15} aria-hidden="true" />
                </LinkButton>
              )}
              {activePlanId === null && (
                <span className="text-xs text-muted">{t('badge.renew.chooseTerm')}</span>
              )}
            </div>
          </section>
        )}

        {!isError && !plansLoading && ladder.length === 0 && (
          <EmptyState
            icon={<CalendarClock size={28} />}
            title={t('badge.plans.emptyTitle')}
            description={t('badge.plans.emptyBody')}
          />
        )}
      </div>
    </>
  );
}
