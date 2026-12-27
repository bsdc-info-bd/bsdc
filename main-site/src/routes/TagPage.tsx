import { useQuery } from '@tanstack/react-query';
import { Hash } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, NavLink, useParams } from 'react-router-dom';
import { PostCard } from '@/components/content/PostCard';
import { Seo } from '@/components/seo/Seo';
import { Alert, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { TagSearch } from '@/components/feed/TagSearch';
import { TrendingTags } from '@/components/feed/FeedRail';
import { TagFollowButton } from '@/components/tags/TagFollowButton';
import { useTopComments } from '@/hooks/use-top-comments';
import { cn } from '@/lib/cn';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { ROUTES, SITE } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

/**
 * A tag, as a page.
 *
 * Two addresses, both indexable: `/tag/react` is the chronological page and
 * `/tag/react/top` is what the community engaged with most — a sort buried in
 * a query parameter would be a URL a crawler treats as a duplicate, so the
 * sort lives in the path and each variant carries its own canonical. The
 * sidebar is how a reader moves sideways: search for a tag, take one of the
 * recommended ones, or follow what the community is on right now.
 */
export default function TagPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const params = useParams();
  const slug = (params['slug'] ?? '').toLowerCase();
  const rawSort = params['sort'];
  const sort = rawSort === 'top' ? 'top' : 'latest';
  const basePath = `/tag/${slug}`;

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['tag', uid ?? 'anon', slug, sort],
    queryFn: async () => {
      const module = await import('@/lib/content/post-repository');
      const [tag, posts] = await Promise.all([
        module.fetchTag(slug),
        module.fetchPostsByTag(slug, { sort }),
      ]);
      return { tag, posts };
    },
    enabled: slug.length > 0 && isConfigured.supabase,
    staleTime: 60_000,
    // A failed tag query used to fall through to the empty state — the page
    // told the reader (and every crawler) that the tag had no posts, and
    // noindexed itself on top of that. Retrying is the reader's answer, so
    // the error is kept and rendered instead of swallowed.
    retry: 1,
  });

  const topComments = useTopComments((data?.posts ?? []).map((post) => post.id));

  // A sort segment that is not `top` is a typo, not a page: send it to the
  // canonical address rather than rendering a second copy of the latest list.
  if (rawSort !== undefined && sort !== rawSort) {
    return <Navigate to={basePath} replace />;
  }

  if (!isConfigured.supabase) {
    return (
      <>
        <Seo
          title={t('tag.metaTitle', { tag: slug })}
          description={t('tag.metaDescription', { tag: slug })}
          path={basePath}
          noindex
        />
        <div className="fab-container py-10">
          <Alert tone="danger" title={t('data.errors.notConfigured')} />
        </div>
      </>
    );
  }

  if (isPending) return <PageSkeleton label={t('common.loading')} />;

  const label =
    data?.tag === null || data?.tag === undefined
      ? slug
      : language === 'bn' && data.tag.label_bn.length > 0
        ? data.tag.label_bn
        : data.tag.label_en;
  const hasPosts = (data?.tag?.posts_count ?? 0) > 0 || (data?.posts.length ?? 0) > 0;
  const pagePath = sort === 'top' ? `${basePath}/top` : basePath;
  // Only a *successful* answer may deindex the page. An empty tag deserves
  // `noindex` — there is nothing to read — but a network failure says nothing
  // about the tag, and noindexing on a transient error would drop a good page
  // out of the index for weeks over one bad request.
  const withhold = !isError && !hasPosts;

  return (
    <>
      <Seo
        title={
          sort === 'top'
            ? t('tag.metaTitleTop', { tag: label })
            : t('tag.metaTitle', { tag: label })
        }
        description={
          data?.tag?.description && data.tag.description.length > 0
            ? data.tag.description
            : t('tag.metaDescription', { tag: label })
        }
        path={pagePath}
        noindex={withhold}
        feedPath={`/rss.xml?tag=${encodeURIComponent(slug)}`}
        keywords={[label, 'tags', 'programming']}
        breadcrumbs={[
          { name: t('nav.home', { defaultValue: 'Home' }), path: '/' },
          { name: t('tag.directoryTitle'), path: ROUTES.tags },
          { name: `#${label}`, path: pagePath },
        ]}
        jsonLd={
          hasPosts
            ? [
                {
                  '@type': 'CollectionPage',
                  name: sort === 'top' ? `${label} — ${t('tag.sortTop')}` : label,
                  url: `${SITE.url}${pagePath}`,
                },
              ]
            : []
        }
      />
      <div className="fab-container py-6 sm:py-10">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,44rem)_13rem] lg:justify-center">
          <div className="min-w-0">
            <SectionHeading
              title={`#${label}`}
              description={
                data?.tag
                  ? t('tag.postCount', { total: formatNumber(data.tag.posts_count, language) })
                  : t('tag.metaDescription', { tag: label })
              }
            />
            {data?.tag?.description ? (
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                {data.tag.description}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <TagFollowButton slug={slug} />
              <a
                href={`/rss.xml?tag=${encodeURIComponent(slug)}`}
                className="fab-tap text-sm font-medium text-green-700 underline"
              >
                {t('tag.rss')}
              </a>
              <Link to={ROUTES.tags} className="fab-tap text-sm text-muted hover:text-text">
                {t('tag.directoryTitle')}
              </Link>
            </div>
            {/* Latest and top are links, not state: a reader can copy the
                address, and a crawler can follow it. */}
            <nav
              aria-label={t('tag.sortLabel', { defaultValue: 'Sort posts' })}
              className="mt-3 flex gap-1.5"
            >
              <NavLink
                to={basePath}
                end
                className={({ isActive }) =>
                  cn(
                    'fab-tap rounded-full border px-3 py-1 text-sm transition-colors duration-150 ease-app',
                    isActive
                      ? 'border-primary bg-success-soft font-semibold text-success'
                      : 'border-border text-muted hover:bg-surface-2',
                  )
                }
              >
                {t('tag.sortLatest', { defaultValue: 'Latest' })}
              </NavLink>
              <NavLink
                to={`${basePath}/top`}
                className={({ isActive }) =>
                  cn(
                    'fab-tap rounded-full border px-3 py-1 text-sm transition-colors duration-150 ease-app',
                    isActive
                      ? 'border-primary bg-success-soft font-semibold text-success'
                      : 'border-border text-muted hover:bg-surface-2',
                  )
                }
              >
                {t('tag.sortTop', { defaultValue: 'Top' })}
              </NavLink>
            </nav>
            {isError ? (
              // A query that failed is not a tag with no posts. The reader gets
              // the real sentence and a retry, and the page keeps its index
              // eligibility (see `withhold` above).
              <Alert tone="danger" title={t('errors.generic')} className="mt-4">
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="fab-tap font-semibold underline"
                >
                  {t('common.retry', { defaultValue: 'Try again' })}
                </button>
              </Alert>
            ) : data && data.posts.length > 0 ? (
              <ul className="mt-4 grid gap-3">
                {data.posts.map((post) => (
                  <li key={post.id}>
                    <PostCard post={post} topComment={topComments.get(post.id) ?? null} />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                className="mt-4"
                icon={<Hash size={28} />}
                title={t('tag.emptyTitle')}
                description={t('tag.emptyBody')}
              />
            )}
          </div>
          {/* The rail on a tag page is how a reader moves sideways: search for
              a tag, take a recommended one, or follow what is trending now. */}
          <aside className="flex flex-col gap-6 lg:sticky lg:top-20 lg:self-start">
            <TagSearch excludeSlug={slug} />
            <TrendingTags />
            <nav className="flex flex-col gap-2 text-sm" aria-label={t('tag.directoryTitle')}>
              <Link to={ROUTES.tags} className="hover:underline">
                {t('tag.directoryTitle')}
              </Link>
              <Link to={ROUTES.badges} className="hover:underline">
                {t('badges.title')}
              </Link>
              <Link to={ROUTES.leaderboard} className="hover:underline">
                {t('leaderboard.title')}
              </Link>
            </nav>
          </aside>
        </div>
      </div>
    </>
  );
}
