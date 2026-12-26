import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Hash, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { TagFollowButton } from '@/components/tags/TagFollowButton';
import { Seo } from '@/components/seo/Seo';
import {
  Alert,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  PageSkeleton,
  SectionHeading,
  TextField,
} from '@/design-system';
import { isConfigured } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { ROUTES, SITE } from '@/lib/site';
import { tagLabel, tagPath } from '@/lib/tags/trending';
import type { TagFollowRow } from '@/lib/supabase/types';
import { useAuthStore } from '@/store/auth-store';

const PAGE_SIZE = 60;
type DirectoryFilter = 'all' | 'following' | 'builtin' | 'member';
const FILTERS: readonly DirectoryFilter[] = ['all', 'following', 'builtin', 'member'];

export default function TagsPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<DirectoryFilter>('all');

  const follows = useQuery({
    queryKey: ['tag-follows', uid],
    queryFn: async () => {
      const repository = await import('@/lib/tags/tag-repository');
      return repository.fetchFollowedTags(uid ?? '');
    },
    enabled: uid !== null && isConfigured.supabase,
    staleTime: 60_000,
  });
  const followedSlugs = useMemo(
    () => new Set((follows.data ?? []).map((row) => row.tag_slug.toLowerCase())),
    [follows.data],
  );

  const directory = useQuery({
    queryKey: ['tags', 'directory', filter, query.trim().toLowerCase(), page, uid ?? 'anon'],
    queryFn: async () => {
      const repository = await import('@/lib/tags/tag-repository');
      if (filter === 'following') {
        if (!uid) return { tags: [], total: 0 };
        const rows = await repository.fetchFollowedTags(uid);
        const tags = await repository.fetchTagsBySlugs(rows.map((row) => row.tag_slug));
        const needle = query.trim().toLowerCase();
        const filtered = needle
          ? tags.filter((tag) =>
              `${tag.slug} ${tag.label_en} ${tag.label_bn} ${tag.description}`
                .toLowerCase()
                .includes(needle),
            )
          : tags;
        return { tags: filtered, total: filtered.length };
      }
      return repository.fetchTagDirectory({
        query,
        page,
        pageSize: PAGE_SIZE,
        ...(filter === 'builtin'
          ? { isBuiltin: true }
          : filter === 'member'
            ? { isBuiltin: false }
            : {}),
      });
    },
    enabled: isConfigured.supabase && (filter !== 'following' || uid !== null),
    staleTime: 60_000,
    retry: 1,
  });

  const rows = directory.data?.tags ?? [];
  const total = directory.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const title = `${t('tag.directoryTitle')} — ${t('common.brand')}`;
  const description = t('tag.directoryDescription');

  function updateFollow(slug: string, next: boolean): void {
    if (!uid) return;
    queryClient.setQueryData<TagFollowRow[]>(['tag-follows', uid], (current = []) => {
      if (next) {
        return current.some((row) => row.tag_slug.toLowerCase() === slug)
          ? current
          : [...current, { uid, tag_slug: slug, created_at: new Date().toISOString() }];
      }
      return current.filter((row) => row.tag_slug.toLowerCase() !== slug);
    });
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <Seo
        title={title}
        description={description}
        path={ROUTES.tags}
        keywords={['tags', 'programming topics', 'developer community', 'BSDC']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('tag.directoryTitle'), path: ROUTES.tags },
        ]}
        jsonLd={[
          {
            '@type': 'CollectionPage',
            name: t('tag.directoryTitle'),
            description,
            url: `${SITE.url}${ROUTES.tags}`,
          },
          {
            '@type': 'ItemList',
            name: t('tag.directoryTitle'),
            itemListElement: rows.slice(0, 20).map((tag, index) => ({
              '@type': 'ListItem',
              position: index + 1,
              name: tagLabel(tag, language),
              url: `${SITE.url}${tagPath(tag.slug)}`,
            })),
          },
        ]}
      />

      <header className="mb-6">
        <SectionHeading title={t('tag.directoryTitle')} description={description} />
        <p className="mt-2 text-sm text-muted">{t('tag.directoryHint')}</p>
      </header>

      <div className="mb-5 grid gap-3">
        <TextField
          label={t('tag.searchLabel')}
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
          iconStart={<Search size={16} />}
          placeholder={t('tag.searchPlaceholder')}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('tag.directoryFilters')}>
          {FILTERS.map((value) => (
            <Chip
              key={value}
              selected={filter === value}
              onClick={() => {
                setFilter(value);
                setPage(1);
              }}
            >
              {t(`tag.filter.${value}`)}
            </Chip>
          ))}
        </div>
      </div>

      {filter === 'following' && !uid ? (
        <EmptyState
          icon={<Hash size={28} />}
          title={t('tag.followSignIn')}
          description={t('tag.followingSignInBody')}
          action={
            <Link to={ROUTES.login}>
              <Button variant="primary">{t('auth.signIn')}</Button>
            </Link>
          }
        />
      ) : null}

      {directory.isPending && (filter !== 'following' || uid !== null) ? (
        <PageSkeleton label={t('common.loading')} />
      ) : null}
      {directory.isError ? (
        <Alert tone="danger" title={t('tag.directoryError')} className="mb-4">
          <button
            type="button"
            className="fab-tap font-semibold underline"
            onClick={() => {
              void directory.refetch();
            }}
          >
            {t('common.retry')}
          </button>
        </Alert>
      ) : null}
      {follows.isError && uid ? (
        <Alert tone="warning" title={t('tag.followsError')} className="mb-4" />
      ) : null}

      {!directory.isPending &&
      !directory.isError &&
      rows.length === 0 &&
      (filter !== 'following' || uid) ? (
        <EmptyState
          icon={<Hash size={28} />}
          title={query ? t('tag.searchEmpty') : t('tag.emptyTitle')}
          description={query ? t('tag.searchEmptyBody') : t('tag.emptyBody')}
        />
      ) : null}

      {rows.length > 0 ? (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((tag) => {
            const label = tagLabel(tag, language);
            const followed = followedSlugs.has(tag.slug.toLowerCase());
            return (
              <Card as="li" key={tag.slug} className="flex min-w-0 flex-col">
                <div className="flex items-start justify-between gap-2">
                  <Link to={tagPath(tag.slug)} className="min-w-0 font-semibold hover:underline">
                    <span className="break-words">#{label}</span>
                  </Link>
                  <Badge tone={tag.is_builtin ? 'green' : 'neutral'}>
                    {tag.is_builtin ? t('tag.builtin') : t('tag.memberCreated')}
                  </Badge>
                </div>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">
                  {tag.description || t('tag.descriptionFallback', { tag: label })}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted">
                    {t('tag.postCount', { total: formatNumber(tag.posts_count, language) })}
                  </span>
                  <TagFollowButton
                    slug={tag.slug}
                    followed={followed}
                    onChange={(next) => updateFollow(tag.slug, next)}
                  />
                </div>
              </Card>
            );
          })}
        </ul>
      ) : null}

      {filter !== 'following' && totalPages > 1 ? (
        <nav
          className="mt-6 flex flex-wrap items-center justify-center gap-2"
          aria-label={t('tag.pagination')}
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            {t('tag.previous')}
          </Button>
          <span className="text-sm text-muted">
            {t('tag.page', {
              page: formatNumber(page, language),
              total: formatNumber(totalPages, language),
            })}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
          >
            {t('tag.next')}
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
