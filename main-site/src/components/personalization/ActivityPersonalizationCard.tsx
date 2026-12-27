import { ArrowRight, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button, Card, Skeleton } from '@/design-system';
import { cn } from '@/lib/cn';
import { ROUTES } from '@/lib/site';
import { tagLabel, tagPath } from '@/lib/tags/trending';
import type { ActivityPersonalization } from '@/lib/personalization/activity';

interface ActivityPersonalizationCardProps {
  personalization: ActivityPersonalization;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

/** A visible, explainable activity summary rather than an opaque ranking claim. */
export function ActivityPersonalizationCard({
  personalization,
  isLoading = false,
  isError = false,
  onRetry,
}: ActivityPersonalizationCardProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const { layout, recommendedTags } = personalization;

  return (
    <Card className="mb-5" data-personalization-layout={layout}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-green-700">
            <Sparkles size={14} aria-hidden="true" />
            {t('personalization.eyebrow')}
          </p>
          <h2 className="mt-1 text-lg font-semibold">{t('personalization.title')}</h2>
          <p className="mt-1 text-sm text-muted">{t('personalization.description')}</p>
        </div>
        <span className="rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium text-muted">
          {t(`personalization.layout.${layout}`)}
        </span>
      </div>

      {isLoading ? (
        <div className="mt-4 grid gap-2" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : isError ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted">
          <span>{t('personalization.error')}</span>
          {onRetry ? (
            <Button variant="ghost" size="sm" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : null}
        </div>
      ) : recommendedTags.length > 0 ? (
        <ul
          className={cn(
            'mt-4 grid gap-2',
            layout === 'focused'
              ? 'grid-cols-1'
              : layout === 'balanced'
                ? 'grid-cols-1 sm:grid-cols-2'
                : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
          )}
        >
          {recommendedTags.map((tag) => (
            <li key={tag.slug}>
              <Link
                to={tagPath(tag.slug)}
                className="fab-tap flex h-full flex-col rounded-xl border border-border bg-bg p-3 hover:border-green-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="font-semibold text-green-700">#{tagLabel(tag, language)}</span>
                <span className="mt-1 line-clamp-2 text-xs text-muted">{tag.description}</span>
                <span className="mt-2 text-2xs text-muted">
                  {t(`personalization.reason.${tag.reason}`)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted">{t('personalization.empty')}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Link to={ROUTES.tags}>
          <Button variant="secondary" size="sm" iconEnd={<ArrowRight size={14} />}>
            {t('personalization.exploreTags')}
          </Button>
        </Link>
        <Link to={ROUTES.badges}>
          <Button variant="ghost" size="sm">
            {t('badges.title')}
          </Button>
        </Link>
        <Link to={ROUTES.leaderboard}>
          <Button variant="ghost" size="sm">
            {t('leaderboard.title')}
          </Button>
        </Link>
      </div>
    </Card>
  );
}
