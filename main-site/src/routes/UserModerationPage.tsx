import {
  ArrowLeft,
  BadgeCheck,
  Clock3,
  FileClock,
  FileText,
  Search,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { Seo } from '@/components/seo/Seo';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageSkeleton,
  SectionHeading,
  SelectField,
  StatCard,
  TextField,
} from '@/design-system';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import {
  moderationCasePath,
  summarizeMyModeration,
  type MyModerationCase,
} from '@/lib/moderation/my-moderation';
import { ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

const EMPTY_CASES: MyModerationCase[] = [];

/** A member's private, database-authorized record of reports and decisions about them. */
export default function UserModerationPage() {
  const { t, i18n } = useTranslation();
  const { date, id } = useParams<{ date: string; id: string }>();
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const isDetail = date !== undefined || id !== undefined;
  const history = useQuery({
    queryKey: ['my-moderation-history', uid],
    queryFn: async () =>
      (await import('@/lib/moderation/my-moderation-repository')).fetchMyModerationHistory(),
    enabled: uid !== null && !isDetail,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const detail = useQuery({
    queryKey: ['my-moderation-case', uid, date, id],
    queryFn: async () =>
      (await import('@/lib/moderation/my-moderation-repository')).fetchMyModerationCase(
        date ?? '',
        id ?? '',
      ),
    enabled: uid !== null && isDetail,
    staleTime: 30_000,
  });

  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('all');
  const cases = history.data ?? EMPTY_CASES;
  const summary = useMemo(() => summarizeMyModeration(cases), [cases]);
  const visibleCases = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return cases.filter((item) => {
      if (scope !== 'all' && item.eventType !== scope) return false;
      if (query.length === 0) return true;
      return [
        item.subjectType,
        item.subjectId,
        item.reason,
        item.details,
        item.action,
        item.resolution,
      ]
        .filter((part): part is string => part !== null)
        .some((part) => part.toLocaleLowerCase().includes(query));
    });
  }, [cases, search, scope]);

  const dateLabel = (value: string | null): string => {
    if (value === null) return t('userModeration.notRecorded');
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? t('userModeration.notRecorded')
      : formatAbsoluteDate(parsed, language);
  };

  if (isDetail) {
    const item = detail.data;
    return (
      <>
        <Seo
          title={t('userModeration.caseMetaTitle')}
          description={t('userModeration.metaDescription')}
          path={`${ROUTES.userModeration}/${date ?? ''}/${id ?? ''}`}
          noindex
        />
        <div className="fab-container max-w-4xl space-y-4 py-6 sm:space-y-6 sm:py-10">
          <Link
            to={ROUTES.userModeration}
            className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
          >
            <ArrowLeft aria-hidden size={16} /> {t('userModeration.backToHistory')}
          </Link>
          {detail.isLoading ? <PageSkeleton label={t('common.loading')} /> : null}
          {detail.isError ? (
            <Alert tone="danger" title={t('userModeration.loadFailed')}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void detail.refetch()}
              >
                {t('userModeration.retry')}
              </Button>
            </Alert>
          ) : null}
          {!detail.isLoading && !detail.isError && !item ? (
            <EmptyState
              icon={<ShieldCheck size={22} />}
              title={t('userModeration.caseUnavailableTitle')}
              description={t('userModeration.caseUnavailableBody')}
            />
          ) : null}
          {!detail.isLoading && !detail.isError && item ? (
            <CaseDetail item={item} language={language} dateLabel={dateLabel} />
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
      <Seo
        title={t('userModeration.metaTitle')}
        description={t('userModeration.metaDescription')}
        path={ROUTES.userModeration}
        noindex
      />
      <div className="fab-container max-w-6xl space-y-4 py-6 sm:space-y-6 sm:py-10">
        <SectionHeading
          title={t('userModeration.title')}
          description={t('userModeration.description')}
        />
        <Alert tone="info" title={t('userModeration.privacyTitle')}>
          {t('userModeration.privacyBody')}
        </Alert>

        {history.isLoading ? <PageSkeleton label={t('common.loading')} /> : null}
        {history.isError ? (
          <Alert tone="danger" title={t('userModeration.loadFailed')}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void history.refetch()}
            >
              {t('userModeration.retry')}
            </Button>
          </Alert>
        ) : null}

        {!history.isLoading && !history.isError ? (
          <>
            <section
              aria-label={t('userModeration.summary')}
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <StatCard
                icon={<FileClock size={16} />}
                label={t('userModeration.stats.total')}
                value={formatNumber(summary.total, language)}
              />
              <StatCard
                icon={<Clock3 size={16} />}
                label={t('userModeration.stats.pending')}
                value={formatNumber(summary.pending, language)}
              />
              <StatCard
                icon={<BadgeCheck size={16} />}
                label={t('userModeration.stats.decided')}
                value={formatNumber(summary.decided, language)}
              />
              <StatCard
                icon={<UserRound size={16} />}
                label={t('userModeration.stats.aboutMe')}
                value={formatNumber(summary.aboutMe, language)}
              />
            </section>

            {cases.length > 0 ? (
              <Card>
                <div className="grid gap-3 sm:grid-cols-[minmax(14rem,1fr)_minmax(12rem,0.6fr)] sm:items-end">
                  <TextField
                    label={t('userModeration.search')}
                    value={search}
                    placeholder={t('userModeration.searchHint')}
                    iconStart={<Search aria-hidden size={16} />}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  <SelectField
                    label={t('userModeration.scope')}
                    value={scope}
                    options={[
                      { value: 'all', label: t('userModeration.scopes.all') },
                      { value: 'reporter', label: t('userModeration.scopes.reporter') },
                      { value: 'subject', label: t('userModeration.scopes.subject') },
                    ]}
                    onChange={(event) => setScope(event.target.value)}
                  />
                </div>
                <p
                  className="mt-3 border-t border-border pt-3 text-xs text-muted"
                  aria-live="polite"
                >
                  {t('userModeration.resultCount', {
                    shown: formatNumber(visibleCases.length, language),
                    total: formatNumber(cases.length, language),
                  })}
                </p>
              </Card>
            ) : null}

            {visibleCases.length === 0 ? (
              <EmptyState
                icon={<ShieldCheck size={22} />}
                title={t(
                  cases.length > 0 ? 'userModeration.noMatchesTitle' : 'userModeration.emptyTitle',
                )}
                description={t(
                  cases.length > 0 ? 'userModeration.noMatchesBody' : 'userModeration.emptyBody',
                )}
              />
            ) : (
              <ol className="grid gap-3" aria-label={t('userModeration.historyLabel')}>
                {visibleCases.map((item) => (
                  <li key={item.id}>
                    <CaseCard item={item} dateLabel={dateLabel(item.createdAt)} />
                  </li>
                ))}
              </ol>
            )}
            <p className="text-xs text-muted">{t('userModeration.fullRecordHint')}</p>
          </>
        ) : null}
      </div>
    </>
  );
}

function CaseCard({ item, dateLabel }: { item: MyModerationCase; dateLabel: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to={moderationCasePath(item)}
      className="block rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <Card as="article" interactive className="h-full">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-text">
                {t(`userModeration.subjects.${item.subjectType}`, {
                  defaultValue: item.subjectType,
                })}
              </h2>
              <Badge
                tone={
                  item.status === 'open' || item.status === 'reviewing'
                    ? 'warn'
                    : item.status === 'actioned'
                      ? 'green'
                      : 'neutral'
                }
              >
                {t(`userModeration.statuses.${item.status}`, { defaultValue: item.status })}
              </Badge>
              <Badge tone="blue">{t(`userModeration.eventTypes.${item.eventType}`)}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted">
              {item.action
                ? t(`userModeration.actions.${item.action}`, { defaultValue: item.action })
                : t('userModeration.awaitingReview')}
              {item.reason ? ` · ${item.reason}` : ''}
            </p>
          </div>
          <span className="shrink-0 text-xs text-muted">{dateLabel}</span>
        </div>
        {item.resolution ? (
          <p className="mt-3 line-clamp-3 whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-3 text-sm text-text">
            {item.resolution}
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted">{t('userModeration.noDecisionYet')}</p>
        )}
        <p className="mt-3 text-xs font-semibold text-primary">{t('userModeration.openCase')}</p>
      </Card>
    </Link>
  );
}

function CaseDetail({
  item,
  language,
  dateLabel,
}: {
  item: MyModerationCase;
  language: 'en' | 'bn';
  dateLabel: (value: string | null) => string;
}) {
  const { t } = useTranslation();
  const countedCharacters = item.resolution.replace(/\s/g, '').length;
  return (
    <>
      <SectionHeading
        title={t('userModeration.caseTitle', { id: item.id.slice(0, 8).toUpperCase() })}
        description={t('userModeration.caseDescription')}
      />
      <Card>
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('userModeration.caseType')}
            </dt>
            <dd className="mt-1 font-medium">{t(`userModeration.eventTypes.${item.eventType}`)}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('userModeration.status')}
            </dt>
            <dd className="mt-1">
              <Badge
                tone={
                  item.status === 'open' || item.status === 'reviewing'
                    ? 'warn'
                    : item.status === 'actioned'
                      ? 'green'
                      : 'neutral'
                }
              >
                {t(`userModeration.statuses.${item.status}`, { defaultValue: item.status })}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('userModeration.subject')}
            </dt>
            <dd className="mt-1">
              {t(`userModeration.subjects.${item.subjectType}`, { defaultValue: item.subjectType })}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('userModeration.caseId')}
            </dt>
            <dd className="mt-1 break-all font-mono text-sm">{item.id}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('userModeration.submittedAt')}
            </dt>
            <dd className="mt-1">{dateLabel(item.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('userModeration.decidedAt')}
            </dt>
            <dd className="mt-1">{dateLabel(item.handledAt)}</dd>
          </div>
          {item.action ? (
            <div className="sm:col-span-2">
              <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                {t('userModeration.action')}
              </dt>
              <dd className="mt-1 font-medium">
                {t(`userModeration.actions.${item.action}`, { defaultValue: item.action })}
              </dd>
            </div>
          ) : null}
        </dl>
      </Card>

      {item.eventType === 'reporter' ? (
        <Card>
          <h2 className="flex items-center gap-2 font-semibold">
            <FileText aria-hidden size={17} />
            {t('userModeration.yourReport')}
          </h2>
          <p className="mt-3 text-sm">
            <span className="font-semibold">{t('userModeration.reportedCategory')}:</span>{' '}
            {item.reason || t('userModeration.notRecorded')}
          </p>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm text-text">
            {item.details || t('userModeration.noExtraDetails')}
          </p>
        </Card>
      ) : null}

      <Card>
        <h2 className="flex items-center gap-2 font-semibold">
          <ShieldCheck aria-hidden size={17} />
          {t('userModeration.decisionExplanation')}
        </h2>
        {item.resolution ? (
          <>
            <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-text">
              {item.resolution}
            </p>
            <p className="mt-4 border-t border-border pt-3 text-xs text-muted">
              {t('userModeration.explanationLength', {
                total: formatNumber(countedCharacters, language),
              })}
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">{t('userModeration.noDecisionYet')}</p>
        )}
      </Card>
      <Card>
        <h2 className="flex items-center gap-2 font-semibold">
          <Clock3 aria-hidden size={17} />
          {t('userModeration.timeline')}
        </h2>
        <ol className="mt-4 space-y-4 border-l-2 border-border pl-4">
          <li className="relative">
            <span className="absolute -left-[1.36rem] top-1.5 size-2.5 rounded-full bg-primary" />
            <p className="text-sm font-medium">{t('userModeration.received')}</p>
            <p className="mt-1 text-xs text-muted">{dateLabel(item.createdAt)}</p>
          </li>
          <li className="relative">
            <span
              className={`absolute -left-[1.36rem] top-1.5 size-2.5 rounded-full ${item.handledAt ? 'bg-green-600' : 'bg-muted'}`}
            />
            <p className="text-sm font-medium">
              {item.handledAt
                ? t('userModeration.decisionRecorded')
                : t('userModeration.awaitingReview')}
            </p>
            <p className="mt-1 text-xs text-muted">{dateLabel(item.handledAt)}</p>
          </li>
        </ol>
      </Card>
    </>
  );
}
