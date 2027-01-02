import { useQuery } from '@tanstack/react-query';
import { Hash, Search, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Seo } from '@/components/seo/Seo';
import { Alert, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { ROUTES } from '@/lib/site';
import type { TipDifficulty } from '@/lib/tips/tips-repository';

const PAGE_SIZE = 24;
const DIFFICULTY_FILTERS: readonly ('all' | TipDifficulty)[] = [
  'all',
  'beginner',
  'intermediate',
  'advanced',
];

/**
 * The AI tips directory (`/tips`).
 *
 * Filters live in the query string (`?tag=react&difficulty=beginner&q=wss`)
 * so a filtered view is a link a member can share — and the same address
 * the tag chips on a tip page point back to. The directory reads published
 * tips only; ordering and counts come from `list_ai_tips` (0233).
 */
export default function TipsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tag = params.get('tag') ?? '';
  const difficulty = params.get('difficulty') ?? 'all';
  const search = params.get('q') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['ai-tips', tag, difficulty, search, page],
    queryFn: async () => {
      const module = await import('@/lib/tips/tips-repository');
      const [result, tags] = await Promise.all([
        module.fetchTipsPage({
          ...(tag ? { tag } : {}),
          ...(difficulty !== 'all' ? { difficulty } : {}),
          ...(search ? { search } : {}),
          page,
          pageSize: PAGE_SIZE,
        }),
        module.fetchTipTags(),
      ]);
      return { ...result, tags };
    },
    enabled: isConfigured.supabase,
    staleTime: 60_000,
    retry: 1,
  });

  const totalPages = Math.max(1, Math.ceil((data?.totalCount ?? 0) / PAGE_SIZE));

  const update = (next: Record<string, string>) => {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === '' || value === 'all' || value === '1') merged.delete(key);
      else merged.set(key, value);
    }
    if (!('page' in next)) merged.delete('page');
    setParams(merged, { preventScrollReset: true });
  };

  return (
    <>
      <Seo title={t('tips.metaTitle')} description={t('tips.metaDescription')} path={ROUTES.tips} />
      <div className="fab-container py-10">
        <SectionHeading
          title={t('tips.directoryTitle')}
          description={t('tips.directoryDescription')}
        />

        <form
          className="mt-6 flex flex-wrap items-center gap-3"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get('q');
            update({ q: typeof value === 'string' ? value.trim() : '' });
          }}
        >
          <label className="flex min-w-56 flex-1 items-center gap-2 rounded-full border border-border bg-surface px-4 py-2">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">{t('tips.searchLabel')}</span>
            <input
              key={search}
              name="q"
              type="search"
              defaultValue={search}
              placeholder={t('tips.searchPlaceholder')}
              className="w-full bg-transparent text-sm outline-none"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-muted">
            {t('tips.difficultyLabel')}
            <select
              value={difficulty}
              onChange={(event) => update({ difficulty: event.target.value })}
              className="rounded-full border border-border bg-surface px-3 py-2 text-sm text-text"
            >
              {DIFFICULTY_FILTERS.map((level) => (
                <option key={level} value={level}>
                  {t(`tips.difficulty.${level}`)}
                </option>
              ))}
            </select>
          </label>
        </form>

        {data !== undefined && data.tags.length > 0 ? (
          <nav aria-label={t('tips.difficultyLabel')} className="mt-4 flex flex-wrap gap-2">
            {data.tags.map((entry) => (
              <button
                key={entry.tag}
                type="button"
                onClick={() => update({ tag: tag === entry.tag ? '' : entry.tag })}
                aria-pressed={tag === entry.tag}
                className={
                  tag === entry.tag
                    ? 'inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-on-primary'
                    : 'inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted'
                }
              >
                <Hash aria-hidden className="size-3" />
                {entry.tag} · {entry.tips_count}
              </button>
            ))}
          </nav>
        ) : null}

        {!isConfigured.supabase ? (
          <Alert tone="danger" title={t('data.errors.notConfigured')} />
        ) : isPending ? (
          <PageSkeleton label={t('common.loading')} />
        ) : isError ? (
          <Alert tone="danger" title={t('tips.loadError')}>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-on-primary"
            >
              {t('tips.retry')}
            </button>
          </Alert>
        ) : (data?.tips.length ?? 0) === 0 ? (
          <EmptyState
            icon={<Sparkles aria-hidden className="size-6" />}
            title={t('tips.emptyTitle')}
            description={t('tips.emptyBody')}
          />
        ) : (
          <>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data?.tips.map((tip) => (
                <li key={tip.id}>
                  <article className="flex h-full flex-col rounded-3xl border border-border bg-surface p-5">
                    <p className="text-xs font-semibold tracking-wide text-muted uppercase">
                      {t(`tips.difficulty.${tip.difficulty}`)}
                    </p>
                    <h2 className="mt-2 text-lg font-bold">
                      <Link to={`/tips/${tip.slug}`} className="hover:underline">
                        {tip.title}
                      </Link>
                    </h2>
                    <p className="mt-2 flex-1 text-sm text-muted">{tip.summary}</p>
                    <p className="mt-4 flex flex-wrap gap-1.5">
                      {tip.category_tags.map((entry) => (
                        <button
                          key={entry}
                          type="button"
                          onClick={() => update({ tag: entry })}
                          className="inline-flex items-center gap-0.5 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
                        >
                          <Hash aria-hidden className="size-3" />
                          {entry}
                        </button>
                      ))}
                    </p>
                  </article>
                </li>
              ))}
            </ul>
            {totalPages > 1 ? (
              <nav className="mt-8 flex items-center justify-center gap-4" aria-label="pagination">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => update({ page: String(page - 1) })}
                  className="rounded-full border border-border bg-surface px-4 py-1.5 text-sm disabled:opacity-40"
                >
                  {t('tips.prevPage')}
                </button>
                <span className="text-sm text-muted">
                  {t('tips.pageOf', { page, total: totalPages })}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => update({ page: String(page + 1) })}
                  className="rounded-full border border-border bg-surface px-4 py-1.5 text-sm disabled:opacity-40"
                >
                  {t('tips.nextPage')}
                </button>
              </nav>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
