import {
  Clock3,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserRoundCheck,
  UsersRound,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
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
  TextareaField,
} from '@/design-system';
import { useModerationQueue, usePermissions } from '@/hooks/use-admin';
import {
  canClaim,
  canResolve,
  RESOLUTIONS,
  type ModerationActionKind,
  type QueuedReport,
} from '@/lib/admin/admin-types';
import {
  moderationDecisionProblem,
  moderationReasonCounts,
  searchModerationReports,
  summarizeModerationQueue,
  type ModerationScope,
} from '@/lib/admin/moderation-view';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import { ROUTES } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import { useAuthStore } from '@/store/auth-store';

/** Staff triage surface. The database remains authoritative for claims and decisions. */
export default function AdminModerationPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const uid = useAuthStore((state) => state.user?.uid ?? '');
  const { permissions, isLoading: permissionsLoading } = usePermissions();
  const canRead = permissions.includes('moderation.read');
  const canTakeAction = canResolve(permissions, 'dismiss');
  const queue = useModerationQueue(canRead);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ModerationScope>('all');
  const [actions, setActions] = useState<Record<string, ModerationActionKind | null>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const reports = useMemo(
    () => searchModerationReports(queue.reports, search, uid, scope),
    [queue.reports, search, scope, uid],
  );
  const summary = useMemo(() => summarizeModerationQueue(queue.reports, uid), [queue.reports, uid]);

  async function claim(reportId: string): Promise<void> {
    try {
      await queue.claim(reportId);
      toast.success(t('admin.moderation.claimed'));
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    }
  }

  async function resolve(reportId: string): Promise<void> {
    const action = actions[reportId] ?? null;
    const reason = reasons[reportId] ?? '';
    const problem = moderationDecisionProblem(action, reason);
    if (problem !== null || action === null) return;

    try {
      await queue.resolve(reportId, action, reason.trim());
      toast.success(t('admin.moderation.resolved'));
      setActions((current) => ({ ...current, [reportId]: null }));
      setReasons((current) => ({ ...current, [reportId]: '' }));
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    }
  }

  const dateLabel = (raw: string): string => {
    const date = new Date(raw);
    return Number.isNaN(date.getTime())
      ? t('admin.moderation.unknownDate')
      : formatAbsoluteDate(date, language);
  };

  return (
    <>
      <Seo
        title={t('admin.moderation.metaTitle')}
        description={t('admin.moderation.metaDescription')}
        path={ROUTES.moderation}
        noindex
      />

      <div className="fab-container max-w-6xl space-y-4 py-6 sm:space-y-6 sm:py-10">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={t('admin.moderation.title')}
            description={t('admin.moderation.description')}
          />
          <Badge tone="blue">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck aria-hidden size={14} />
              {t('admin.moderation.staffOnly')}
            </span>
          </Badge>
        </header>

        {permissionsLoading ? <PageSkeleton label={t('common.loading')} /> : null}
        {!permissionsLoading && !canRead ? (
          <Alert tone="warning" title={t('admin.denied')}>
            {t('admin.moderation.accessHint')}
          </Alert>
        ) : null}

        {canRead ? (
          <>
            <section
              aria-label={t('admin.moderation.summary')}
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <StatCard
                icon={<ShieldAlert size={16} />}
                label={t('admin.moderation.openInResults')}
                value={formatNumber(summary.open, language)}
              />
              <StatCard
                icon={<UserRoundCheck size={16} />}
                label={t('admin.moderation.claimedByMe')}
                value={formatNumber(summary.mine, language)}
                hint={t('admin.moderation.claimedOverall', {
                  total: formatNumber(summary.claimed, language),
                })}
              />
              <StatCard
                icon={<UsersRound size={16} />}
                label={t('admin.moderation.repeatedSubjects')}
                value={formatNumber(summary.repeated, language)}
              />
              <StatCard
                icon={<Clock3 size={16} />}
                label={t('admin.moderation.oldestOpen')}
                value={t('admin.moderation.minutes', {
                  total: formatNumber(summary.oldestMinutes, language),
                })}
              />
            </section>

            <Card>
              <div className="grid gap-3 lg:grid-cols-[minmax(15rem,1fr)_minmax(13rem,0.7fr)_auto] lg:items-end">
                <TextField
                  label={t('admin.moderation.search')}
                  value={search}
                  placeholder={t('admin.moderation.searchHint')}
                  onChange={(event) => setSearch(event.target.value)}
                  iconStart={<Search aria-hidden size={16} />}
                />
                <SelectField
                  label={t('admin.moderation.filter')}
                  value={queue.filter}
                  options={[
                    { value: 'open', label: t('admin.moderation.statuses.open') },
                    { value: 'reviewing', label: t('admin.moderation.statuses.reviewing') },
                    { value: 'actioned', label: t('admin.moderation.statuses.actioned') },
                    { value: 'dismissed', label: t('admin.moderation.statuses.dismissed') },
                    { value: 'all', label: t('admin.moderation.statuses.all') },
                  ]}
                  onChange={(event) => queue.setFilter(event.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={queue.isFetching}
                  onClick={queue.refresh}
                >
                  <RefreshCw
                    aria-hidden
                    className={queue.isFetching ? 'size-4 animate-spin' : 'size-4'}
                  />
                  {queue.isFetching
                    ? t('admin.moderation.refreshing')
                    : t('admin.moderation.refresh')}
                </Button>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label={t('admin.moderation.scope')}
                >
                  {(['all', 'mine'] as const).map((value) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={scope === value ? 'primary' : 'ghost'}
                      aria-pressed={scope === value}
                      onClick={() => setScope(value)}
                    >
                      {t(`admin.moderation.scopes.${value}`)}
                    </Button>
                  ))}
                </div>
                <p className="text-xs text-muted" aria-live="polite">
                  {t('admin.moderation.resultCount', {
                    shown: formatNumber(reports.length, language),
                    total: formatNumber(queue.reports.length, language),
                  })}
                </p>
              </div>
            </Card>

            {queue.isLoading ? <PageSkeleton label={t('common.loading')} /> : null}
            {queue.isError ? (
              <Alert tone="danger" title={t('admin.moderation.loadFailed')}>
                <Button type="button" variant="secondary" size="sm" onClick={queue.refresh}>
                  {t('admin.moderation.retry')}
                </Button>
              </Alert>
            ) : null}

            {!queue.isLoading && !queue.isError && reports.length === 0 ? (
              <EmptyState
                icon={<ShieldCheck size={22} />}
                title={t(
                  search || scope === 'mine'
                    ? 'admin.moderation.noMatchesTitle'
                    : 'admin.moderation.emptyTitle',
                )}
                description={t(
                  search || scope === 'mine'
                    ? 'admin.moderation.noMatchesBody'
                    : 'admin.moderation.emptyBody',
                )}
              />
            ) : null}

            {!queue.isLoading && !queue.isError && reports.length > 0 ? (
              <ul className="grid gap-3" aria-label={t('admin.moderation.queueLabel')}>
                {reports.map((report) => (
                  <ReportCard
                    key={report.id}
                    report={report}
                    uid={uid}
                    permissions={permissions}
                    language={language}
                    action={actions[report.id] ?? null}
                    reason={reasons[report.id] ?? ''}
                    isSaving={queue.isSaving}
                    dateLabel={dateLabel(report.createdAt)}
                    setAction={(action) =>
                      setActions((current) => ({ ...current, [report.id]: action }))
                    }
                    setReason={(reason) =>
                      setReasons((current) => ({ ...current, [report.id]: reason }))
                    }
                    onClaim={() => void claim(report.id)}
                    onResolve={() => void resolve(report.id)}
                  />
                ))}
              </ul>
            ) : null}

            <p className="text-xs text-muted">{t('admin.moderation.serverAuthority')}</p>
            {!canTakeAction ? (
              <p className="text-xs text-muted">{t('admin.moderation.readOnly')}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}

function ReportCard({
  report,
  uid,
  permissions,
  language,
  action,
  reason,
  isSaving,
  dateLabel,
  setAction,
  setReason,
  onClaim,
  onResolve,
}: {
  report: QueuedReport;
  uid: string;
  permissions: readonly string[];
  language: 'en' | 'bn';
  action: ModerationActionKind | null;
  reason: string;
  isSaving: boolean;
  dateLabel: string;
  setAction: (action: ModerationActionKind | null) => void;
  setReason: (reason: string) => void;
  onClaim: () => void;
  onResolve: () => void;
}) {
  const { t } = useTranslation();
  const mayHandle = report.status === 'open' && canClaim(report, uid);
  const heldByOther =
    report.status === 'open' && report.assignedTo !== null && report.assignedTo !== uid;
  const problem = moderationDecisionProblem(action, reason);
  const reasonInformationCount = moderationReasonCounts(reason).information;
  const allowedActions = RESOLUTIONS.filter((candidate) => canResolve(permissions, candidate));

  return (
    <Card as="li" className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-text">
              {t(`admin.moderation.subjects.${report.subjectType}`, {
                defaultValue: report.subjectType,
              })}
              <span aria-hidden> · </span>
              {report.reason}
            </h2>
            <Badge
              tone={
                report.status === 'open'
                  ? 'warn'
                  : report.status === 'actioned'
                    ? 'green'
                    : 'neutral'
              }
            >
              {t(`admin.moderation.statuses.${report.status}`, { defaultValue: report.status })}
            </Badge>
            {report.reportCount > 1 ? (
              <Badge tone="blue">
                {t('admin.moderation.reportCount', {
                  total: formatNumber(report.reportCount, language),
                })}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 break-all font-mono text-2xs text-muted">
            {t('admin.moderation.subjectId')}: {report.subjectId}
          </p>
          {report.details.length > 0 ? (
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-text">
              {report.details}
            </p>
          ) : (
            <p className="mt-2 text-sm text-muted">{t('admin.moderation.noDetails')}</p>
          )}
          <p className="mt-2 text-xs text-muted">
            {dateLabel} · {t('admin.moderation.reporter')}:{' '}
            <span className="font-mono">{report.reporterUid}</span>
          </p>
          {report.assignedTo !== null ? (
            <p className="mt-1 text-xs text-muted">
              {t('admin.moderation.assignedTo')}:{' '}
              {report.assignedTo === uid ? (
                t('admin.moderation.assignedToMe')
              ) : (
                <span className="font-mono">{report.assignedTo}</span>
              )}
            </p>
          ) : null}
          {report.resolution.length > 0 ? (
            <p className="mt-2 rounded-lg bg-surface-2 p-2 text-sm text-muted">
              <span className="font-semibold">{t('admin.moderation.resolution')}:</span>{' '}
              {report.resolution}
            </p>
          ) : null}
        </div>
      </div>

      {report.status === 'open' ? (
        <div className="mt-4 border-t border-border pt-3">
          {mayHandle && canResolve(permissions, 'dismiss') ? (
            report.assignedTo === null ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isSaving}
                onClick={onClaim}
              >
                {t('admin.moderation.claim')}
              </Button>
            ) : (
              <div className="grid gap-3 lg:grid-cols-[minmax(11rem,0.65fr)_minmax(16rem,1fr)_auto] lg:items-end">
                <SelectField
                  label={t('admin.moderation.action')}
                  value={action ?? ''}
                  options={[
                    { value: '', label: t('admin.moderation.chooseAction') },
                    ...allowedActions.map((candidate) => ({
                      value: candidate,
                      label: t(`admin.moderation.actions.${candidate}`),
                    })),
                  ]}
                  onChange={(event) => {
                    const next =
                      RESOLUTIONS.find((candidate) => candidate === event.target.value) ?? null;
                    setAction(next);
                  }}
                />
                <TextareaField
                  label={t('admin.moderation.reason')}
                  value={reason}
                  hint={t('admin.moderation.reasonHint', {
                    completed: formatNumber(reasonInformationCount, language),
                  })}
                  maxLength={500}
                  minLength={300}
                  counterMax={500}
                  rows={2}
                  error={problem ? t(`admin.moderation.validation.${problem}`) : undefined}
                  onChange={(event) => setReason(event.target.value)}
                />
                <Button
                  type="button"
                  disabled={isSaving || problem !== null}
                  loading={isSaving}
                  onClick={onResolve}
                >
                  {t('admin.moderation.recordDecision')}
                </Button>
              </div>
            )
          ) : heldByOther ? (
            <p className="text-sm text-muted">{t('admin.moderation.heldByOther')}</p>
          ) : !canTakeActionFor(permissions) ? (
            <p className="text-sm text-muted">{t('admin.moderation.readOnly')}</p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function canTakeActionFor(permissions: readonly string[]): boolean {
  return canResolve(permissions, 'dismiss');
}
