import { useQuery } from '@tanstack/react-query';
import { Award, CalendarDays, Flame, Hash, TrendingUp, Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Seo } from '@/components/seo/Seo';
import { Alert, Avatar, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { ROUTES } from '@/lib/site';

/**
 * The public weekly digest: what the community did, who is rising, which
 * badges just unlocked and which tags are hot — composed on the client
 * from the same tables both platforms read. No email, no private data:
 * everything here is already public on the site itself.
 */
export default function DigestPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';

  const rising = useQuery({
    queryKey: ['leaderboard', 'posts', 'week'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchLeaderboard('posts', 'week', 6);
    },
    enabled: isConfigured.supabase,
    staleTime: 120_000,
    retry: 1,
  });

  const freshAwards = useQuery({
    queryKey: ['badges', 'recent-awards'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchRecentAwards(12);
    },
    enabled: isConfigured.supabase,
    staleTime: 120_000,
    retry: 1,
  });

  const allTime = useQuery({
    queryKey: ['leaderboard', 'reputation', 'all'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchLeaderboard('reputation', 'all', 6);
    },
    enabled: isConfigured.supabase,
    staleTime: 300_000,
    retry: 1,
  });

  const tags = useQuery({
    queryKey: ['tags', 'digest'],
    queryFn: async () => {
      const module = await import('@/lib/content/post-repository');
      return module.fetchTags(10);
    },
    enabled: isConfigured.supabase,
    staleTime: 300_000,
    retry: 1,
  });

  const weekLabel = new Date().toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const title = `${t('digest.title')} — ${t('common.brand')}`;
  const description = t('digest.seoDescription');
  const anyError = rising.isError || freshAwards.isError || allTime.isError || tags.isError;
  const anyPending =
    rising.isPending || freshAwards.isPending || allTime.isPending || tags.isPending;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <Seo
        title={title}
        description={description}
        path={ROUTES.digest}
        keywords={['digest', 'weekly', 'community', 'BSDC']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('digest.title'), path: ROUTES.digest },
        ]}
        jsonLd={[
          {
            '@type': 'Article',
            headline: title,
            description,
            datePublished: new Date().toISOString(),
          },
        ]}
      />

      <header className="mb-6">
        <p className="mb-2 inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium text-muted">
          <CalendarDays size={12} aria-hidden="true" />
          {t('digest.issue', { date: weekLabel })}
        </p>
        <h1 className="text-2xl font-bold sm:text-3xl">{t('digest.title')}</h1>
        <p className="mt-2 max-w-2xl text-muted">{t('digest.subtitle')}</p>
      </header>

      {anyError ? (
        <Alert tone="danger" title={t('digest.loadErrorTitle')} className="mb-4">
          {t('digest.loadError')}
        </Alert>
      ) : null}

      {anyPending && !anyError ? <PageSkeleton label={t('common.loading')} /> : null}

      {!anyPending && !anyError && rising.data?.length === 0 && freshAwards.data?.length === 0 ? (
        <EmptyState
          icon={<TrendingUp size={28} />}
          title={t('digest.emptyTitle')}
          description={t('digest.emptyBody')}
        />
      ) : null}

      {rising.data && rising.data.length > 0 ? (
        <section className="mb-8">
          <SectionHeading
            title={t('digest.section.rising')}
            description={t('digest.section.risingHint')}
            level={2}
            action={
              <Link to={ROUTES.leaderboard} className="text-sm font-medium underline">
                {t('digest.viewAll')}
              </Link>
            }
          />
          <ol className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {rising.data.map((row) => (
              <li
                key={row.uid}
                className="flex items-center gap-3 rounded-card border border-border bg-surface p-3"
              >
                <span className="w-6 shrink-0 text-sm font-semibold text-muted">#{row.rank}</span>
                <Avatar src={row.avatarUrl || undefined} name={row.displayName} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {row.username ? `@${row.username}` : row.displayName}
                  </p>
                  <p className="text-xs text-muted">
                    {t('digest.risingMetric', {
                      count: formatNumber(row.postsCount, language),
                    })}
                  </p>
                </div>
                <TrendingUp size={16} aria-hidden="true" className="shrink-0 text-emerald-500" />
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {freshAwards.data && freshAwards.data.length > 0 ? (
        <section className="mb-8">
          <SectionHeading
            title={t('digest.section.fresh')}
            description={t('digest.section.freshHint')}
            level={2}
            action={
              <Link to={ROUTES.badges} className="text-sm font-medium underline">
                {t('digest.exploreBadges')}
              </Link>
            }
          />
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {freshAwards.data.map((award) => (
              <li
                key={`${award.uid}-${award.slug}-${award.awardedAt}`}
                className="flex items-center gap-3 rounded-card border border-border bg-surface p-3"
              >
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-surface-2 to-surface text-lg ring-1 ring-border"
                >
                  {award.glyph}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    <Link to={`/badge/${award.slug}`} className="hover:underline">
                      {award.badgeName}
                    </Link>
                  </p>
                  <p className="truncate text-xs text-muted">
                    {award.username ? `@${award.username}` : award.displayName}
                  </p>
                </div>
                <Award size={14} aria-hidden="true" className="shrink-0 text-muted" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {allTime.data && allTime.data.length > 0 ? (
        <section className="mb-8">
          <SectionHeading
            title={t('digest.section.voices')}
            description={t('digest.section.voicesHint')}
            level={2}
            action={
              <Link to={`${ROUTES.leaderboard}`} className="text-sm font-medium underline">
                {t('digest.viewAll')}
              </Link>
            }
          />
          <ol className="mt-3 flex flex-wrap gap-2">
            {allTime.data.map((row) => (
              <li key={row.uid}>
                <Link
                  to={row.username ? `/@${row.username}` : ROUTES.home}
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-sm hover:bg-surface-2"
                >
                  <Trophy size={14} aria-hidden="true" className="text-amber-500" />
                  <span className="font-medium">
                    {row.username ? `@${row.username}` : row.displayName}
                  </span>
                  <span className="text-muted">{formatNumber(row.reputation, language)}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {tags.data && tags.data.length > 0 ? (
        <section className="mb-8">
          <SectionHeading
            title={t('digest.section.tags')}
            description={t('digest.section.tagsHint')}
            level={2}
          />
          <ul className="mt-3 flex flex-wrap gap-2">
            {tags.data.map((tag) => (
              <li key={tag.slug}>
                <Link
                  to={`/tag/${tag.slug}`}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1.5 text-sm hover:bg-surface-2"
                >
                  <Hash size={13} aria-hidden="true" className="text-muted" />
                  {tag.slug}
                  <span className="text-xs text-muted">
                    {formatNumber(tag.posts_count, language)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-card border border-border bg-surface p-5">
        <SectionHeading title={t('digest.section.own')} level={2} />
        <p className="mt-2 flex items-start gap-2 text-sm leading-relaxed text-muted">
          <Flame size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-orange-500" />
          {t('digest.ownBody')}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            to={ROUTES.badges}
            className="rounded-card bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {t('digest.ctaBadges')}
          </Link>
          <Link
            to={ROUTES.leaderboard}
            className="rounded-card border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2"
          >
            {t('digest.ctaLeaderboard')}
          </Link>
        </div>
      </section>
    </div>
  );
}
