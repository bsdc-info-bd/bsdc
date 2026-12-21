import { useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { isConfigured } from '@/lib/env';
import { getSupabase } from '@/lib/supabase/client';
import { tagTone } from '@/lib/tags/tag-color';
import { rankTags, tagLabel, tagPath } from '@/lib/tags/trending';

/**
 * Find tags, and the tags worth following.
 *
 * One widget, two states: an empty box shows the recommended tags (the same
 * ranking the trending rail uses, minus the page you are already on); a box
 * with a needle in it shows what matches, by slug or by either label, live.
 * Every chip is a real link to a real tag page, so this is navigation rather
 * than a filter over a list the reader cannot share.
 *
 * The request is the trending request's cousin — cached ten minutes, keyed
 * once, and quiet when Supabase is not configured: a widget nobody asked for
 * must never be the reason a page looks broken.
 */
export function TagSearch({
  className,
  excludeSlug,
  limit = 8,
}: {
  className?: string;
  /** The tag whose page this widget sits on — recommended tags skip it. */
  excludeSlug?: string;
  limit?: number;
}): ReactNode {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'bn' ? 'bn' : 'en';
  const inputId = useId();
  const [query, setQuery] = useState('');

  const { data } = useQuery({
    queryKey: ['tags', 'search'],
    enabled: isConfigured.supabase,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data: rows, error } = await getSupabase()
        .from('tags')
        .select('slug,label_en,label_bn,posts_count')
        .gt('posts_count', 0)
        .order('posts_count', { ascending: false })
        .limit(200);
      if (error) throw error;
      return rows ?? [];
    },
  });

  // `data ?? []` would be a fresh array on every render, and the memos below
  // depend on it — a stable reference keeps them from recomputing for nothing.
  const rows = useMemo(() => data ?? [], [data]);
  const needle = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (needle.length === 0) return [];
    const raw = query.trim();
    return rows
      .filter(
        (row) =>
          row.slug.includes(needle) ||
          row.label_en.toLowerCase().includes(needle) ||
          row.label_bn.includes(raw) ||
          row.label_bn.toLowerCase().includes(needle),
      )
      .slice(0, limit);
  }, [rows, needle, query, limit]);

  const recommended = useMemo(
    () =>
      rankTags(rows, language)
        .filter((tag) => tag.slug !== excludeSlug)
        .slice(0, 10),
    [rows, language, excludeSlug],
  );

  const chipClass = cn(
    'fab-tap inline-block rounded-full px-2.5 py-1 text-2xs font-medium leading-none',
    'transition-opacity duration-150 ease-app hover:opacity-80',
  );

  return (
    <section
      aria-label={t('tag.searchLabel', { defaultValue: 'Tag search' })}
      className={cn('flex flex-col gap-2', className)}
    >
      <label htmlFor={inputId} className="text-xs font-semibold uppercase tracking-wide text-muted">
        {t('tag.searchLabel', { defaultValue: 'Find tags' })}
      </label>
      <div className="relative">
        <Search
          size={14}
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted"
        />
        <input
          id={inputId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('tag.searchPlaceholder', { defaultValue: 'Search tags…' })}
          className="w-full rounded-full border border-border bg-surface-2 py-1.5 ps-8 pe-3 text-sm text-text placeholder:text-muted focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
        />
      </div>

      {needle.length > 0 ? (
        matches.length === 0 ? (
          <p className="text-xs text-muted">
            {t('tag.searchEmpty', { defaultValue: 'No tags match that.' })}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {matches.map((row) => (
              <li key={row.slug}>
                <Link
                  to={tagPath(row.slug)}
                  onClick={() => setQuery('')}
                  className={cn(chipClass, tagTone(row.slug))}
                >
                  #{tagLabel(row, language)}
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="flex flex-col gap-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t('tag.recommended', { defaultValue: 'Recommended tags' })}
          </h2>
          {recommended.length === 0 ? (
            <p className="text-xs text-muted">
              {t('rail.trendingEmpty', {
                defaultValue: 'Tags appear here once people start using them.',
              })}
            </p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {recommended.map((tag) => (
                <li key={tag.slug}>
                  <Link to={tagPath(tag.slug)} className={cn(chipClass, tagTone(tag.slug))}>
                    #{tag.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
