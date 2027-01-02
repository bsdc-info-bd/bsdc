import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ghost, Hash, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { MarkdownView } from '@/components/content/MarkdownView';
import { Seo } from '@/components/seo/Seo';
import { Alert, EmptyState, PageSkeleton } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { ROUTES } from '@/lib/site';

/**
 * One AI tip (`/tips/:slug`).
 *
 * The crawler-visible copy of this page is written by the edge middleware
 * (dynamic OG/Twitter meta + `TechArticle` JSON-LD from the same `get_ai_tip`
 * read); this component is the hydrated reader's view of the same record,
 * so both tell the same story about the same URL.
 */
export default function TipPage() {
  const { t, i18n } = useTranslation();
  const params = useParams();
  const slug = (params['slug'] ?? '').toLowerCase();
  const locale = i18n.language === 'en' ? 'en' : 'bn';

  const {
    data: tip,
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['ai-tip', slug],
    queryFn: async () => {
      const module = await import('@/lib/tips/tips-repository');
      return module.fetchTip(slug);
    },
    enabled: slug.length > 0 && isConfigured.supabase,
    staleTime: 300_000,
    retry: 1,
  });

  if (!isConfigured.supabase) {
    return (
      <div className="fab-container py-10">
        <Seo
          title={t('tips.metaTitle')}
          description={t('tips.metaDescription')}
          path={ROUTES.tips}
          noindex
        />
        <Alert tone="danger" title={t('data.errors.notConfigured')} />
      </div>
    );
  }

  if (isPending) return <PageSkeleton label={t('common.loading')} />;

  if (isError) {
    return (
      <div className="fab-container py-10">
        <Seo
          title={t('tips.metaTitle')}
          description={t('tips.metaDescription')}
          path={`${ROUTES.tips}/${slug}`}
          noindex
        />
        <Alert tone="danger" title={t('tips.loadError')}>
          <button
            type="button"
            onClick={() => void refetch()}
            className="rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-on-primary"
          >
            {t('tips.retry')}
          </button>
        </Alert>
      </div>
    );
  }

  if (tip === null || tip === undefined) {
    return (
      <div className="fab-container py-10">
        <Seo
          title={t('tips.notFoundTitle')}
          description={t('tips.notFoundBody')}
          path={`${ROUTES.tips}/${slug}`}
          noindex
        />
        <EmptyState
          icon={<Ghost aria-hidden className="size-6" />}
          title={t('tips.notFoundTitle')}
          description={t('tips.notFoundBody')}
          action={
            <Link
              to={ROUTES.tips}
              className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
            >
              <ArrowLeft aria-hidden className="size-4" />
              {t('tips.backToTips')}
            </Link>
          }
        />
      </div>
    );
  }

  const path = `${ROUTES.tips}/${tip.slug}`;
  const published = tip.published_at ?? tip.created_at;
  return (
    <>
      <Seo
        title={tip.title}
        description={tip.summary}
        path={path}
        type="article"
        section={t('tips.directoryTitle')}
        tags={tip.category_tags}
        publishedTime={published}
        modifiedTime={tip.updated_at}
        breadcrumbs={[
          { name: t('tips.directoryTitle'), path: ROUTES.tips },
          { name: tip.title, path },
        ]}
        jsonLd={[
          {
            '@type': 'TechArticle',
            '@id': path,
            headline: tip.title,
            description: tip.summary,
            datePublished: published,
            dateModified: tip.updated_at,
            inLanguage: locale === 'en' ? 'en' : 'bn-BD',
            proficiencyLevel: tip.difficulty,
            articleSection: tip.category_tags,
            author: { '@type': 'Organization', name: 'BSDC' },
            publisher: { '@type': 'Organization', name: 'BSDC' },
          },
        ]}
      />
      <article className="fab-container max-w-3xl py-10">
        <Link
          to={ROUTES.tips}
          className="inline-flex items-center gap-2 text-sm font-semibold text-muted hover:text-text"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('tips.backToTips')}
        </Link>
        <p className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-muted">
          <Sparkles aria-hidden className="size-3.5" />
          {t(`tips.difficulty.${tip.difficulty}`)}
          <time dateTime={published}>
            {' — '}
            {new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'bn', { dateStyle: 'medium' }).format(
              new Date(published),
            )}
          </time>
        </p>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight">{tip.title}</h1>
        <p className="mt-3 text-lg text-muted">{tip.summary}</p>
        <MarkdownView markdown={tip.markdown_body} className="mt-8" />
        {tip.category_tags.length > 0 ? (
          <p className="mt-10 flex flex-wrap gap-2">
            {tip.category_tags.map((tag) => (
              <Link
                key={tag}
                to={`${ROUTES.tips}?tag=${encodeURIComponent(tag)}`}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-muted"
              >
                <Hash aria-hidden className="size-3" />
                {tag}
              </Link>
            ))}
          </p>
        ) : null}
        <p className="mt-8 border-t border-border pt-4 text-xs text-muted">
          {t('tips.generatedNote')}
        </p>
      </article>
    </>
  );
}
