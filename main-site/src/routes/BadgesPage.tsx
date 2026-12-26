import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, Crown, Search, Sparkles, Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BadgeCard } from '@/components/achievements/BadgeCard';
import { Seo } from '@/components/seo/Seo';
import {
  Alert,
  Button,
  Chip,
  EmptyState,
  PageSkeleton,
  SectionHeading,
  StatCard,
  TextField,
} from '@/design-system';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { ROUTES, SITE } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';
import {
  BADGE_CATEGORIES,
  BADGE_CATEGORY_LABEL_KEYS,
  BADGE_TIERS,
  BADGE_TIER_LABEL_KEYS,
  type BadgeCategory,
  type BadgeTier,
} from '@/lib/achievements/achievement-types';

type CategoryFilter = 'all' | BadgeCategory;
type TierFilter = 'all' | BadgeTier;

/**
 * The catalog of every automatic badge the platform can award.
 *
 * Opening the page while signed in also runs the lazy top-up RPC, so a
 * member who just crossed a threshold sees the new tile appear without
 * having done anything but visit — awarding is the database's job.
 */
export default function BadgesPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [tier, setTier] = useState<TierFilter>('all');
  const [query, setQuery] = useState('');

  const catalog = useQuery({
    queryKey: ['badges', 'catalog'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchBadgeCatalog();
    },
    enabled: isConfigured.supabase,
    staleTime: 300_000,
    retry: 1,
  });

  const wall = useQuery({
    queryKey: ['badges', 'wall', uid ?? 'anon'],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      if (uid) {
        // The top-up is idempotent: triggers award at action time, this only
        // catches anything that needs a member context to compute. Keep the
        // returned difference so the celebration is based on a real award.
        const fresh = await module.syncMyBadges();
        const awards = await module.fetchMemberBadges(uid);
        return { awards, fresh };
      }
      return { awards: [], fresh: 0 };
    },
    enabled: isConfigured.supabase && uid !== null,
    staleTime: 60_000,
    retry: 1,
  });

  const earnedSlugs = useMemo(
    () => new Set((wall.data?.awards ?? []).map((award) => award.slug)),
    [wall.data],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (catalog.data ?? []).filter((badge) => {
      if (category !== 'all' && badge.category !== category) return false;
      if (tier !== 'all' && badge.tier !== tier) return false;
      if (needle.length > 0) {
        const haystack = `${badge.name} ${badge.tagline} ${badge.slug}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [catalog.data, category, tier, query]);

  const total = catalog.data?.length ?? 0;
  const earnedCount = earnedSlugs.size;

  const title = `${t('badges.title')} — ${t('common.brand')}`;
  const description = t('badges.seoDescription');

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <Seo
        title={title}
        description={description}
        path={ROUTES.badges}
        keywords={['badges', 'achievements', 'reputation', 'leaderboard', 'BSDC']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badges.title'), path: ROUTES.badges },
        ]}
        jsonLd={[
          {
            '@type': 'CollectionPage',
            name: t('badges.title'),
            description,
            about: { '@type': 'Thing', name: 'BSDC achievements' },
          },
        ]}
      />

      <header className="mb-6">
        <h1 className="text-2xl font-bold sm:text-3xl">{t('badges.title')}</h1>
        <p className="mt-2 max-w-2xl text-muted">{t('badges.subtitle')}</p>
      </header>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          icon={<Award size={18} />}
          label={t('badges.stats.total')}
          value={total > 0 ? formatNumber(total, language) : '—'}
          hint={t('badges.stats.totalHint')}
        />
        <StatCard
          icon={<Sparkles size={18} />}
          label={t('badges.stats.categories')}
          value={String(BADGE_CATEGORIES.length)}
          hint={t('badges.stats.categoriesHint')}
        />
        <StatCard
          icon={<Trophy size={18} />}
          label={t('badges.stats.yours')}
          value={uid ? formatNumber(earnedCount, language) : '—'}
          hint={uid ? t('badges.stats.yoursHint') : t('badges.stats.signInHint')}
        />
        <Link to={ROUTES.leaderboard} className="block">
          <StatCard
            icon={<Crown size={18} />}
            label={t('badges.stats.leaderboard')}
            value={t('badges.stats.viewTop')}
            hint={t('badges.stats.leaderboardHint')}
          />
        </Link>
      </div>

      {wall.data && wall.data.fresh > 0 ? (
        <Alert tone="success" title={t('badges.freshTitle')} className="mb-4">
          {t('badges.freshAlert', { count: wall.data.fresh })}
        </Alert>
      ) : null}

      <div className="mb-4 flex flex-col gap-3">
        <TextField
          label={t('badges.searchLabel')}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          iconStart={<Search size={16} />}
        />

        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={t('badges.filters.categories')}
        >
          <Chip selected={category === 'all'} onClick={() => setCategory('all')}>
            {t('badges.all')}
          </Chip>
          {BADGE_CATEGORIES.map((value) => (
            <Chip key={value} selected={category === value} onClick={() => setCategory(value)}>
              {t(BADGE_CATEGORY_LABEL_KEYS[value])}
            </Chip>
          ))}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t('badges.filters.tiers')}>
          <Chip selected={tier === 'all'} onClick={() => setTier('all')}>
            {t('badges.anyTier')}
          </Chip>
          {BADGE_TIERS.map((value) => (
            <Chip key={value} selected={tier === value} onClick={() => setTier(value)}>
              {t(BADGE_TIER_LABEL_KEYS[value])}
            </Chip>
          ))}
        </div>
      </div>

      {catalog.isPending ? <PageSkeleton label={t('common.loading')} /> : null}

      {catalog.isError ? (
        <Alert tone="danger" title={t('badges.loadErrorTitle')} className="mb-4">
          {t('badges.loadError')}
        </Alert>
      ) : null}

      {!catalog.isPending && !catalog.isError && filtered.length === 0 ? (
        <EmptyState
          icon={<Search size={28} />}
          title={t('badges.emptyTitle')}
          description={t('badges.emptyBody')}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setCategory('all');
                setTier('all');
                setQuery('');
              }}
            >
              {t('badges.clearFilters')}
            </Button>
          }
        />
      ) : null}

      {filtered.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((badge) => (
            <BadgeCard key={badge.slug} badge={badge} earned={earnedSlugs.has(badge.slug)} />
          ))}
        </div>
      ) : null}

      <section className="mt-10 rounded-card border border-border bg-surface p-5">
        <SectionHeading title={t('badges.howTitle')} level={2} />
        <p className="mt-2 text-sm leading-relaxed text-muted">{t('badges.howBody')}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link to={ROUTES.leaderboard}>
            <Button variant="primary" size="sm">
              {t('badges.ctaLeaderboard')}
            </Button>
          </Link>
          <Link to={ROUTES.digest}>
            <Button variant="secondary" size="sm">
              {t('badges.ctaDigest')}
            </Button>
          </Link>
          <Link to={ROUTES.tags}>
            <Button variant="secondary" size="sm">
              {t('tag.directoryTitle')}
            </Button>
          </Link>
        </div>
        <p className="mt-4 text-xs text-muted">{t('badges.footnote', { site: SITE.name })}</p>
      </section>
    </div>
  );
}
