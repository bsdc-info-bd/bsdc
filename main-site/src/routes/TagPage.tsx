import { useQuery } from '@tanstack/react-query';
import { Hash } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import { PostCard } from '@/components/content/PostCard';
import { Seo } from '@/components/seo/Seo';
import { Alert, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import { TagSearch } from '@/components/feed/TagSearch';
import { TrendingTags } from '@/components/feed/FeedRail';
import { useTopComments } from '@/hooks/use-top-comments';
import { cn } from '@/lib/cn';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { SITE } from '@/lib/site';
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

  const { data, isPending } = useQuery({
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
        noindex={!hasPosts}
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
            {data && data.posts.length > 0 ? (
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
          </aside>
        </div>
      </div>
    </>
  );
}
