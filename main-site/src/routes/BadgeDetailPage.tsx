import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, HelpCircle, Link2, Lock, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { BadgeCard } from '@/components/achievements/BadgeCard';
import { Seo } from '@/components/seo/Seo';
import { Alert, Avatar, Button, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { ROUTES } from '@/lib/site';
import { tagPath } from '@/lib/tags/trending';
import { useAuthStore } from '@/store/auth-store';
import {
  BADGE_CATEGORY_LABEL_KEYS,
  BADGE_TIER_LABEL_KEYS,
  isBadgeCategory,
  isBadgeTier,
} from '@/lib/achievements/achievement-types';

/**
 * One badge, one document: everything a member (or a crawler) could want to
 * know about how it is earned, who holds it, and what to do next. The page
 * is deliberately long-form — criteria, the full story, the steps, the
 * trivia, related rungs and recent holders — because a badge that unlocks
 * by itself deserves a page that explains itself without a support ticket.
 */
export default function BadgeDetailPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const params = useParams();
  const slug = (params['slug'] ?? '').toLowerCase();
  const uid = useAuthStore((state) => state.user?.uid ?? null);

  const badgeQuery = useQuery({
    queryKey: ['badges', 'detail', slug],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchBadge(slug);
    },
    enabled: slug.length > 0 && isConfigured.supabase,
    staleTime: 300_000,
    retry: 1,
  });

  const badge = badgeQuery.data ?? null;

  const holdersQuery = useQuery({
    queryKey: ['badges', 'holders', slug],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchBadgeHolders(slug, 12);
    },
    enabled: slug.length > 0 && isConfigured.supabase,
    staleTime: 120_000,
    retry: 1,
  });

  const memberCountQuery = useQuery({
    queryKey: ['badges', 'member-count'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchMemberCount();
    },
    enabled: isConfigured.supabase,
    staleTime: 600_000,
    retry: 1,
  });

  const wallQuery = useQuery({
    queryKey: ['badges', 'wall', uid ?? 'anon'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      if (!uid) return [];
      await module.syncMyBadges();
      return module.fetchMemberBadges(uid);
    },
    enabled: isConfigured.supabase && uid !== null,
    staleTime: 60_000,
    retry: 1,
  });

  const relatedQuery = useQuery({
    queryKey: ['badges', 'related', badge?.related.join(',') ?? ''],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchBadgesBySlugs(badge?.related ?? []);
    },
    enabled: (badge?.related.length ?? 0) > 0 && isConfigured.supabase,
    staleTime: 300_000,
    retry: 1,
  });

  const earned = useMemo(() => {
    if (!badge) return null;
    return wallQuery.data?.find((award) => award.slug === badge.slug) ?? null;
  }, [badge, wallQuery.data]);

  if (badgeQuery.isPending && slug.length > 0) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
        <PageSkeleton label={t('common.loading')} />
      </div>
    );
  }

  if (!badge) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
        <Seo
          title={`${t('badges.notFoundTitle')} — ${t('common.brand')}`}
          description={t('badges.notFoundBody')}
          path={`/badge/${slug}`}
          noindex
        />
        <EmptyState
          icon={<HelpCircle size={28} />}
          title={t('badges.notFoundTitle')}
          description={t('badges.notFoundBody')}
          action={
            <Link to={ROUTES.badges}>
              <Button variant="primary">{t('badges.backToCatalog')}</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const categoryLabel = isBadgeCategory(badge.category)
    ? t(BADGE_CATEGORY_LABEL_KEYS[badge.category])
    : badge.category;
  const tierLabel = isBadgeTier(badge.tier) ? t(BADGE_TIER_LABEL_KEYS[badge.tier]) : badge.tier;
  const memberCount = memberCountQuery.data ?? null;
  const memberCountLabel = memberCountQuery.isPending
    ? t('common.loading')
    : memberCount === null
      ? t('badges.memberCountUnavailable')
      : formatNumber(memberCount, language);
  const rarityPercent =
    memberCount !== null && memberCount > 0 && badge.holdersCount > 0
      ? Math.max(0.1, Math.round((badge.holdersCount / memberCount) * 1000) / 10)
      : null;

  const title = `${badge.name} — ${t('badges.title')} — ${t('common.brand')}`;
  const description = `${badge.tagline} ${badge.criteria}`;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <Seo
        title={title}
        description={description}
        path={`/badge/${badge.slug}`}
        keywords={[badge.slug, badge.category, badge.tier, 'achievement', 'BSDC badge']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badges.title'), path: ROUTES.badges },
          { name: badge.name, path: `/badge/${badge.slug}` },
        ]}
        jsonLd={[
          {
            '@type': 'Achievement',
            name: badge.name,
            description: badge.description,
            criteriaText: badge.criteria,
            url: `/badge/${badge.slug}`,
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: t('nav.home'), item: ROUTES.home },
              { '@type': 'ListItem', position: 2, name: t('badges.title'), item: ROUTES.badges },
              { '@type': 'ListItem', position: 3, name: badge.name, item: `/badge/${badge.slug}` },
            ],
          },
        ]}
      />

      <Link
        to={ROUTES.badges}
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-text"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {t('badges.backToCatalog')}
      </Link>

      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start">
        <span
          aria-hidden="true"
          className="flex size-20 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-surface-2 to-surface text-4xl ring-1 ring-border"
        >
          {badge.glyph}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-xs font-medium">
              {categoryLabel}
            </span>
            <span className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-xs font-medium">
              {tierLabel}
            </span>
            {earned ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-green-300/40 bg-success-soft px-2 py-0.5 text-xs font-medium text-green-700">
                <CheckCircle2 size={12} aria-hidden="true" />
                {t('badges.earnedOn', {
                  date: new Date(earned.awardedAt).toLocaleDateString(
                    language === 'bn' ? 'bn-BD' : 'en-GB',
                  ),
                })}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">
                <Lock size={12} aria-hidden="true" />
                {t('badges.notEarnedYet')}
              </span>
            )}
          </div>
          <h1 className="mt-2 text-2xl font-bold sm:text-3xl">{badge.name}</h1>
          <p className="mt-1 text-muted">{badge.tagline}</p>
        </div>
      </header>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-card border border-border bg-surface p-3">
          <p className="text-xs uppercase tracking-wide text-muted">{t('badges.stat.holders')}</p>
          <p className="mt-1 text-xl font-semibold">{formatNumber(badge.holdersCount, language)}</p>
          {rarityPercent !== null ? (
            <p className="text-xs text-muted">
              {t('badges.stat.rarity', { percent: rarityPercent })}
            </p>
          ) : null}
        </div>
        <div className="rounded-card border border-border bg-surface p-3">
          <p className="text-xs uppercase tracking-wide text-muted">{t('badges.stat.members')}</p>
          <p className="mt-1 text-xl font-semibold">{memberCountLabel}</p>
          <p className="text-xs text-muted">{t('badges.stat.membersHint')}</p>
        </div>
        <div className="rounded-card border border-border bg-surface p-3 col-span-2 sm:col-span-1">
          <p className="text-xs uppercase tracking-wide text-muted">
            {t('badges.stat.requirement')}
          </p>
          <p className="mt-1 text-sm font-medium leading-snug">{badge.criteria}</p>
        </div>
      </div>

      {!earned && !uid ? (
        <Alert tone="info" title={t('badges.signInTitle')} className="mb-6">
          {t('badges.signInPrompt')}{' '}
          <Link className="font-medium underline" to={ROUTES.login}>
            {t('auth.signIn')}
          </Link>
        </Alert>
      ) : null}

      {earned ? (
        <Alert tone="success" title={t('badges.earnedTitle')} className="mb-6">
          {t('badges.earnedBody')}
        </Alert>
      ) : null}

      <article className="prose-neutral max-w-none">
        <section className="mb-8">
          <SectionHeading title={t('badges.section.story')} level={2} />
          <p className="mt-3 whitespace-pre-line leading-relaxed text-muted">{badge.description}</p>
        </section>

        <section className="mb-8">
          <SectionHeading title={t('badges.section.criteria')} level={2} />
          <p className="mt-3 rounded-card border border-border bg-surface p-4 leading-relaxed">
            {badge.criteria}
          </p>
          <p className="mt-2 text-sm text-muted">{t('badges.criteriaNote')}</p>
        </section>

        {badge.requirementTags.length > 0 ? (
          <section className="mb-8">
            <SectionHeading title={t('tag.directoryTitle')} level={2} />
            <ul className="mt-3 flex flex-wrap gap-2">
              {badge.requirementTags.map((tag) => (
                <li key={tag}>
                  <Link
                    to={tagPath(tag)}
                    className="text-sm font-medium text-green-700 hover:underline"
                  >
                    #{tag}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="mb-8">
          <SectionHeading title={t('badges.section.how')} level={2} />
          <ol className="mt-3 space-y-3">
            {badge.howToEarn.map((step, index) => (
              <li
                key={step}
                className="flex gap-3 rounded-card border border-border bg-surface p-4"
              >
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold"
                >
                  {index + 1}
                </span>
                <span className="text-sm leading-relaxed">{step}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="mb-8">
          <SectionHeading title={t('badges.section.trivia')} level={2} />
          <ul className="mt-3 space-y-2">
            {badge.trivia.map((fact) => (
              <li key={fact} className="flex gap-2 text-sm leading-relaxed text-muted">
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-1.5 shrink-0 rounded-full bg-border"
                />
                {fact}
              </li>
            ))}
          </ul>
        </section>

        {relatedQuery.data && relatedQuery.data.length > 0 ? (
          <section className="mb-8">
            <SectionHeading title={t('badges.section.related')} level={2} />
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {relatedQuery.data.map((related) => (
                <BadgeCard key={related.slug} badge={related} />
              ))}
            </div>
          </section>
        ) : null}

        <section className="mb-8">
          <SectionHeading
            title={t('badges.section.holders')}
            level={2}
            action={
              <span className="inline-flex items-center gap-1 text-sm text-muted">
                <Users size={14} aria-hidden="true" />
                {formatNumber(badge.holdersCount, language)}
              </span>
            }
          />
          {holdersQuery.data && holdersQuery.data.length > 0 ? (
            <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {holdersQuery.data.map((holder) => (
                <li
                  key={`${holder.uid}-${holder.awardedAt}`}
                  className="flex items-center gap-3 rounded-card border border-border bg-surface p-3"
                >
                  <Avatar src={holder.avatarUrl || undefined} name={holder.displayName} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {holder.username ? `@${holder.username}` : holder.displayName}
                    </p>
                    <p className="text-xs text-muted">
                      {t('badges.holderSince', {
                        date: new Date(holder.awardedAt).toLocaleDateString(
                          language === 'bn' ? 'bn-BD' : 'en-GB',
                        ),
                      })}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">
              <Clock size={14} aria-hidden="true" className="mr-1 inline align-[-2px]" />
              {t('badges.holdersEmpty')}
            </p>
          )}
        </section>

        <section className="rounded-card border border-border bg-surface p-5">
          <SectionHeading title={t('badges.section.next')} level={2} />
          <p className="mt-2 text-sm leading-relaxed text-muted">{t('badges.nextBody')}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to={ROUTES.badges}>
              <Button variant="secondary" size="sm">
                <Link2 size={14} aria-hidden="true" className="mr-1" />
                {t('badges.backToCatalog')}
              </Button>
            </Link>
            <Link to={ROUTES.leaderboard}>
              <Button variant="primary" size="sm">
                {t('badges.ctaLeaderboard')}
              </Button>
            </Link>
          </div>
        </section>
      </article>
    </div>
  );
}
