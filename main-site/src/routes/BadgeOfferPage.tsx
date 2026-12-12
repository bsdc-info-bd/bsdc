import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Check,
  Crown,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useMemo } from 'react';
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
  EmptyState,
  HolographicBadge3D,
  LinkButton,
  PageSkeleton,
  SectionHeading,
  SpatialCard3D,
  Stepper,
  StaggerItem,
  StaggerList,
} from '@/design-system';
import { formatAbsoluteDate } from '@/lib/format';
import { buildCollectionPageJsonLd } from '@/lib/seo/engine';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import {
  badgeState,
  badgeStateKey,
  bestValuePlan,
  planDiscountPercent,
  planLabel,
  planPerk,
  sortBadgePlans,
  type BadgePlan,
} from '@/lib/badge/badge-types';
import { useBadgePlans, useBadgeStatus } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

/** The four things the badge actually does, each with the copy that says so. */
const BENEFITS = [
  {
    icon: <BadgeCheck size={20} />,
    title: 'badge.plans.benefitIdentityTitle',
    body: 'badge.plans.benefitIdentityBody',
  },
  {
    icon: <Sparkles size={20} />,
    title: 'badge.plans.benefitFeedTitle',
    body: 'badge.plans.benefitFeedBody',
  },
  {
    icon: <BarChart3 size={20} />,
    title: 'badge.plans.benefitAnalyticsTitle',
    body: 'badge.plans.benefitAnalyticsBody',
  },
  {
    icon: <ShieldCheck size={20} />,
    title: 'badge.plans.benefitSupportTitle',
    body: 'badge.plans.benefitSupportBody',
  },
] as const;

/** One rung of the ladder: what it costs, what it saves, why it is worth it. */
function PlanCard({
  plan,
  language,
  isBestValue,
}: {
  plan: BadgePlan;
  language: Language;
  isBestValue: boolean;
}) {
  const { t } = useTranslation();
  const discount = planDiscountPercent(plan);
  const label = planLabel(plan, language);

  return (
    <SpatialCard3D
      maxTilt={6}
      sheen
      elevated={isBestValue}
      className={isBestValue ? 'border-primary/40' : undefined}
    >
      <div className="flex h-full flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-base font-semibold text-text">{label}</h3>
          {isBestValue && (
            <Badge tone="green" icon={<Crown size={12} aria-hidden="true" />}>
              {t('badge.plans.bestValue')}
            </Badge>
          )}
        </div>

        <div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-text">
              {formatTaka(plan.pricePoisha, language)}
            </span>
            {plan.listPricePoisha > plan.pricePoisha && (
              <span className="text-sm text-muted line-through tabular-nums">
                {formatTaka(plan.listPricePoisha, language)}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted">
            <span className="tabular-nums">{formatTaka(plan.perMonthPoisha, language)}</span>{' '}
            {t('badge.common.perMonth')}
          </p>
          {discount > 0 && (
            <Badge tone="blue" className="mt-2">
              {t('badge.plans.savePill', { percent: discount })}
            </Badge>
          )}
        </div>

        <p className="flex-1 text-sm text-muted">{planPerk(plan, language)}</p>

        <LinkButton
          to={{ pathname: ROUTES.badgeApply, search: `?plan=${encodeURIComponent(plan.id)}` }}
          variant={isBestValue ? 'primary' : 'secondary'}
          block
        >
          {t('badge.plans.choosePlan', { plan: label })}
          <ArrowRight size={15} aria-hidden="true" />
        </LinkButton>
      </div>
    </SpatialCard3D>
  );
}

/**
 * The verified badge, as it is sold (`/verified`).
 *
 * Readable signed out on purpose: the plan ladder comes from a function granted
 * to `anon`, because a visitor who cannot see the price cannot decide to pay it.
 * The page states the term honestly — what it costs, that a person reviews the
 * payment, and that nothing renews itself — rather than selling a subscription
 * it does not have.
 */
export default function BadgeOfferPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);

  const { plans, isLoading, isError, refetch } = useBadgePlans();
  const { status } = useBadgeStatus();

  const ladder = useMemo(() => sortBadgePlans(plans), [plans]);
  const best = useMemo(() => bestValuePlan(ladder), [ladder]);
  /**
   * The headline price for the SEO strings, taken from the cheapest rung per
   * month rather than from the cheapest total: a member comparing plans is
   * comparing months, and the ladder is deliberately priced so that the longer
   * the term the cheaper the month.
   */
  const headline = useMemo(() => {
    const cheapest = ladder.reduce<BadgePlan | null>(
      (best, plan) => (best === null || plan.perMonthPoisha < best.perMonthPoisha ? plan : best),
      null,
    );
    if (cheapest === null) return { price: 0, list: 0 };
    return {
      price: Math.round(cheapest.perMonthPoisha / 100),
      // `months` is CHECKed to be at least 1 by the migration, so this cannot
      // divide by zero, but the fallback keeps the arithmetic honest anyway.
      list: Math.round(cheapest.listPricePoisha / Math.max(1, cheapest.months) / 100),
    };
  }, [ladder]);

  const coverUntil = useMemo(() => {
    if (!status?.verifiedUntil) return null;
    const parsed = Date.parse(status.verifiedUntil);
    return Number.isFinite(parsed) ? new Date(parsed) : null;
  }, [status]);

  const state = badgeState(status);

  const seoJsonLd = useMemo(
    () => [
      buildCollectionPageJsonLd({
        name: t('badge.plans.title'),
        description: t('badge.plans.seoDescription', headline),
        path: ROUTES.badge,
        items: ladder.slice(0, 6).map((plan) => ({
          name: `${planLabel(plan, language)} — ${formatTaka(plan.pricePoisha, language)}`,
          path: ROUTES.badgeApply,
          description: planPerk(plan, language),
        })),
      }),
    ],
    [headline, ladder, language, t],
  );

  return (
    <>
      <Seo
        title={t('badge.plans.seoTitle', { price: headline.price })}
        description={t('badge.plans.seoDescription', headline)}
        path={ROUTES.badge}
        keywords={['verified badge', 'badge', 'verification', 'BSDC']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
        ]}
        jsonLd={seoJsonLd}
      />

      <div className="fab-container space-y-8 py-6 sm:py-10">
        <BadgeSubNav active="plans" />

        {/* Hero */}
        <section className="grid items-center gap-6 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="space-y-3">
            <Badge tone="green" icon={<Sparkles size={12} aria-hidden="true" />}>
              {t('badge.plans.heroEyebrow')}
            </Badge>
            <h1 className="text-3xl font-bold tracking-tight text-text sm:text-4xl">
              {t('badge.plans.heroTitle')}
            </h1>
            <p className="max-w-prose text-muted">{t('badge.plans.heroBody')}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <LinkButton to={ROUTES.badgeApply} variant="primary">
                {t('badge.plans.ctaApply')}
                <ArrowRight size={15} aria-hidden="true" />
              </LinkButton>
              {isSignedIn && (
                <LinkButton to={ROUTES.badgeStatus} variant="secondary">
                  {t('badge.plans.ctaViewStatus')}
                </LinkButton>
              )}
            </div>
          </div>
          <HolographicBadge3D
            label={t('badge.status.badgeWord')}
            tone="emerald"
            size="lg"
            {...(coverUntil === null ? {} : { subtitle: formatAbsoluteDate(coverUntil, language) })}
          />
        </section>

        {/* What a member already has, so they do not buy the same cover twice. */}
        {isSignedIn && state !== 'none' && (
          <Alert tone={state === 'active' ? 'success' : 'warning'} title={t(badgeStateKey(state))}>
            <span className="block">
              {state === 'expired'
                ? t('badge.status.expiredBody')
                : state === 'renewalDue'
                  ? t('badge.status.renewalBody')
                  : coverUntil === null
                    ? t('badge.status.activeBody')
                    : t('badge.plans.alreadyVerified', {
                        date: formatAbsoluteDate(coverUntil, language),
                      })}
            </span>
            <Link
              to={state === 'active' ? ROUTES.badgeAnalytics : ROUTES.badgeRenew}
              className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {state === 'active' ? t('badge.status.seeAnalytics') : t('badge.status.renewNow')}
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </Alert>
        )}

        {isLoading && <PageSkeleton label={t('badge.common.loading')} />}

        {isError && (
          <Alert tone="danger" title={t('badge.common.errorTitle')}>
            <span className="block">{t('badge.common.errorBody')}</span>
            <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={refetch}>
              <RefreshCw size={14} aria-hidden="true" />
              {t('badge.common.retry')}
            </Button>
          </Alert>
        )}

        {!isLoading && !isError && ladder.length === 0 && (
          <EmptyState
            icon={<Crown size={28} />}
            title={t('badge.plans.emptyTitle')}
            description={t('badge.plans.emptyBody')}
            action={
              <Button type="button" variant="secondary" onClick={refetch}>
                <RefreshCw size={15} aria-hidden="true" />
                {t('badge.common.retry')}
              </Button>
            }
          />
        )}

        {ladder.length > 0 && (
          <section className="space-y-4">
            <SectionHeading title={t('badge.plans.title')} description={t('badge.plans.nidNote')} />
            <StaggerList className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {ladder.map((plan) => (
                <StaggerItem key={plan.id}>
                  <PlanCard
                    plan={plan}
                    language={language}
                    isBestValue={best !== null && best.id === plan.id}
                  />
                </StaggerItem>
              ))}
            </StaggerList>
          </section>
        )}

        {/* What the badge does */}
        <section className="space-y-4">
          <SectionHeading title={t('badge.plans.benefitsTitle')} />
          <div className="grid gap-4 sm:grid-cols-2">
            {BENEFITS.map((benefit) => (
              <Card key={benefit.title} padded>
                <CardBody className="space-y-2">
                  <div className="flex items-center gap-2 text-green-700">
                    <span aria-hidden="true">{benefit.icon}</span>
                    <h3 className="text-sm font-semibold text-text">{t(benefit.title)}</h3>
                  </div>
                  <p className="text-sm text-muted">{t(benefit.body)}</p>
                </CardBody>
              </Card>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section className="space-y-4">
          <SectionHeading title={t('badge.plans.howTitle')} />
          <Stepper
            label={t('badge.plans.howTitle')}
            current={3}
            steps={[
              t('badge.plans.howStep1Title'),
              t('badge.plans.howStep2Title'),
              t('badge.plans.howStep3Title'),
            ]}
          />
          <div className="grid gap-4 md:grid-cols-3">
            {[
              { title: 'badge.plans.howStep1Title', body: 'badge.plans.howStep1Body' },
              { title: 'badge.plans.howStep2Title', body: 'badge.plans.howStep2Body' },
              { title: 'badge.plans.howStep3Title', body: 'badge.plans.howStep3Body' },
            ].map((step) => (
              <Card key={step.title} padded>
                <CardBody>
                  <h3 className="text-sm font-semibold text-text">{t(step.title)}</h3>
                  <p className="mt-1 text-sm text-muted">{t(step.body)}</p>
                </CardBody>
              </Card>
            ))}
          </div>
        </section>

        {/* The honest part: it ends, and nothing renews itself. */}
        <Card padded className="border-primary/30 bg-primary/5">
          <CardBody className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-base font-semibold text-text">
                <Check size={17} className="text-green-700" aria-hidden="true" />
                {t('badge.plans.ctaTitle')}
              </h2>
              <p className="max-w-prose text-sm text-muted">{t('badge.plans.ctaBody')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <LinkButton to={ROUTES.badgeApply} variant="primary">
                {t('badge.plans.ctaApply')}
              </LinkButton>
              <LinkButton to={ROUTES.badgeHelp} variant="ghost">
                {t('badge.plans.faqMore')}
              </LinkButton>
            </div>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
