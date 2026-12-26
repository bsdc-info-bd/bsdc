import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Crown, Medal, TrendingUp, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Seo } from '@/components/seo/Seo';
import { Alert, Avatar, Chip, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { profilePath, ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';
import type { LeaderboardSort, LeaderboardWindow } from '@/lib/achievements/achievement-types';

const SORTS: readonly LeaderboardSort[] = [
  'reputation',
  'badges',
  'posts',
  'comments',
  'followers',
];
const WINDOWS: readonly LeaderboardWindow[] = ['all', 'month', 'week'];
/** The RPC windows only reshape the activity sorts; reputation is all-time. */
const WINDOWED_SORTS: readonly LeaderboardSort[] = ['posts', 'comments'];

/**
 * The community's ranking feed, straight from `public.leaderboard` — the
 * same RPC the Android app calls, so both platforms show one table.
 *
 * Reputation and badges are all-time ladders; posts and comments can be
 * sliced week/month to answer "who is hot right now" as well as "who has
 * always been here".
 */
export default function LeaderboardPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const [sort, setSort] = useState<LeaderboardSort>('reputation');
  const [window, setWindow] = useState<LeaderboardWindow>('all');

  const effectiveWindow: LeaderboardWindow = WINDOWED_SORTS.includes(sort) ? window : 'all';

  const board = useQuery({
    queryKey: ['leaderboard', sort, effectiveWindow],
    queryFn: async () => {
      const module = await import('@/lib/achievements/achievement-repository');
      return module.fetchLeaderboard(sort, effectiveWindow, 50);
    },
    enabled: isConfigured.supabase,
    staleTime: 60_000,
    retry: 1,
  });

  const rows = useMemo(() => board.data ?? [], [board.data]);
  const podium = useMemo(() => rows.slice(0, 3), [rows]);
  const rest = useMemo(() => rows.slice(3), [rows]);
  const yourRow = uid ? rows.find((row) => row.uid === uid) : undefined;

  const title = `${t('leaderboard.title')} — ${t('common.brand')}`;
  const description = t('leaderboard.seoDescription');

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <Seo
        title={title}
        description={description}
        path={ROUTES.leaderboard}
        keywords={['leaderboard', 'reputation', 'ranking', 'BSDC top members']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('leaderboard.title'), path: ROUTES.leaderboard },
        ]}
        jsonLd={[
          {
            '@type': 'CollectionPage',
            name: t('leaderboard.title'),
            description,
          },
        ]}
      />

      <header className="mb-6">
        <h1 className="text-2xl font-bold sm:text-3xl">{t('leaderboard.title')}</h1>
        <p className="mt-2 max-w-2xl text-muted">{t('leaderboard.subtitle')}</p>
      </header>

      <div className="mb-4 flex flex-col gap-3">
        <div role="group" aria-label={t('leaderboard.sortLabel')} className="flex flex-wrap gap-2">
          {SORTS.map((value) => (
            <Chip key={value} selected={sort === value} onClick={() => setSort(value)}>
              {t(`leaderboard.sort.${value}`)}
            </Chip>
          ))}
        </div>
        {WINDOWED_SORTS.includes(sort) ? (
          <div
            role="group"
            aria-label={t('leaderboard.windowLabel')}
            className="flex flex-wrap gap-2"
          >
            {WINDOWS.map((value) => (
              <Chip key={value} selected={window === value} onClick={() => setWindow(value)}>
                {t(`leaderboard.window.${value}`)}
              </Chip>
            ))}
          </div>
        ) : null}
      </div>

      {yourRow ? (
        <Alert tone="info" title={t('leaderboard.yourRankTitle')} className="mb-4">
          {t('leaderboard.yourRank', {
            rank: yourRow.rank,
            metric: t(`leaderboard.sort.${sort}`),
          })}
        </Alert>
      ) : null}

      {board.isPending ? <PageSkeleton label={t('common.loading')} /> : null}

      {board.isError ? (
        <Alert tone="danger" title={t('leaderboard.loadErrorTitle')} className="mb-4">
          {t('leaderboard.loadError')}
        </Alert>
      ) : null}

      {!board.isPending && !board.isError && rows.length === 0 ? (
        <EmptyState
          icon={<TrendingUp size={28} />}
          title={t('leaderboard.emptyTitle')}
          description={t('leaderboard.emptyBody')}
        />
      ) : null}

      {podium.length > 0 ? (
        <ol className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {podium.map((row, index) => (
            <li
              key={row.uid}
              className={
                index === 0
                  ? 'rounded-card border border-rating/40 bg-surface p-4 text-center sm:-translate-y-1'
                  : 'rounded-card border border-border bg-surface p-4 text-center'
              }
            >
              <span aria-hidden="true" className="mx-auto mb-2 block w-fit">
                {index === 0 ? (
                  <Crown size={22} className="text-rating" />
                ) : (
                  <Medal size={20} className={index === 1 ? 'text-muted' : 'text-warn-text'} />
                )}
              </span>
              <Link to={profilePath(row.username ?? '', row.uid)} className="mx-auto block w-fit">
                <Avatar
                  src={row.avatarUrl || undefined}
                  name={row.displayName}
                  size="md"
                  className="mx-auto"
                />
              </Link>
              <Link
                to={profilePath(row.username ?? '', row.uid)}
                className="mt-2 block truncate font-semibold hover:underline"
              >
                {row.username ? `@${row.username}` : row.displayName}
              </Link>
              <p className="text-sm text-muted">
                #{row.rank} · {formatNumber(metricOf(row, sort), language)}{' '}
                {t(`leaderboard.sort.${sort}`)}
              </p>
            </li>
          ))}
        </ol>
      ) : null}

      {rest.length > 0 ? (
        <section>
          <SectionHeading title={t('leaderboard.tableTitle')} level={2} />
          <ol className="mt-3 divide-y divide-border overflow-hidden rounded-card border border-border bg-surface">
            {rest.map((row) => (
              <li
                key={row.uid}
                className={
                  row.uid === uid
                    ? 'flex items-center gap-3 bg-blue-soft/40 px-4 py-3'
                    : 'flex items-center gap-3 px-4 py-3'
                }
              >
                <span className="w-8 shrink-0 text-sm font-semibold text-muted">#{row.rank}</span>
                <Link to={profilePath(row.username ?? '', row.uid)} className="shrink-0">
                  <Avatar src={row.avatarUrl || undefined} name={row.displayName} size="sm" />
                </Link>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    <Link to={profilePath(row.username ?? '', row.uid)} className="hover:underline">
                      {row.username ? `@${row.username}` : row.displayName}
                    </Link>
                  </p>
                  <p className="truncate text-xs text-muted">{row.displayName}</p>
                </div>
                <div className="shrink-0 text-right text-sm">
                  <p className="font-semibold">{formatNumber(metricOf(row, sort), language)}</p>
                  <p className="text-xs text-muted">
                    {t('leaderboard.reputationShort', {
                      value: formatNumber(row.reputation, language),
                    })}
                  </p>
                  <Link to={ROUTES.badges} className="text-xs text-green-700 hover:underline">
                    {formatNumber(row.badgeCount, language)} {t('leaderboard.sort.badges')}
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <p className="mt-6 flex items-center gap-2 text-sm text-muted">
        <User size={14} aria-hidden="true" />
        {t('leaderboard.footnote')}
      </p>
    </div>
  );
}

function metricOf(
  row: {
    reputation: number;
    badgeCount: number;
    postsCount: number;
    commentsCount: number;
    followersCount: number;
  },
  sort: LeaderboardSort,
): number {
  switch (sort) {
    case 'badges':
      return row.badgeCount;
    case 'posts':
      return row.postsCount;
    case 'comments':
      return row.commentsCount;
    case 'followers':
      return row.followersCount;
    default:
      return row.reputation;
  }
}
