import { FileText, RefreshCw, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { BadgeSubNav } from '@/components/badge/BadgeSubNav';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  LinkButton,
  PageSkeleton,
  SectionHeading,
  type BadgeTone,
} from '@/design-system';
import { formatAbsoluteDate } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import {
  applicationLabel,
  type BadgeApplication,
  type BadgeApplicationStatus,
} from '@/lib/badge/badge-types';
import { useMyBadgeApplications } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

/** Parse an ISO timestamp the server sent, or null if it is absent or bad. */
function toDate(value: string | null): Date | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

function statusKey(status: BadgeApplicationStatus): string {
  return status === 'approved'
    ? 'badge.history.statusApproved'
    : status === 'rejected'
      ? 'badge.history.statusRejected'
      : 'badge.history.statusPending';
}

function statusTone(status: BadgeApplicationStatus): BadgeTone {
  return status === 'approved' ? 'green' : status === 'rejected' ? 'danger' : 'warn';
}

/**
 * Every badge request a member has sent (`/verified/history`).
 *
 * This is the receipts page, and it is deliberately narrower than the review
 * screen staff see: `badge_my_applications` does not select the NID number, the
 * date of birth or the document URLs, so there is nothing here to leak into a
 * browser on a shared machine, and no client-side filtering is standing between
 * a member and their own identity data.
 */
export default function BadgeHistoryPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const { applications, isLoading, isError, refetch } = useMyBadgeApplications();

  if (!isSignedIn) {
    return (
      <>
        <Seo
          title={t('badge.history.seoTitle')}
          description={t('badge.history.seoDescription')}
          path={ROUTES.badgeHistory}
          noindex
        />
        <div className="fab-container py-6 sm:py-10">
          <BadgeSubNav active="history" />
          <EmptyState
            className="mt-6"
            icon={<ShieldCheck size={28} />}
            title={t('badge.common.signedOutTitle')}
            description={t('badge.common.signedOutBody')}
            action={
              <LinkButton to={ROUTES.login} variant="primary">
                {t('badge.common.signIn')}
              </LinkButton>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <Seo
        title={t('badge.history.seoTitle')}
        description={t('badge.history.seoDescription')}
        path={ROUTES.badgeHistory}
        noindex
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
          { name: t('badge.nav.history'), path: ROUTES.badgeHistory },
        ]}
      />

      <div className="fab-container max-w-4xl space-y-5 py-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={t('badge.history.title')}
            description={t('badge.history.seoDescription')}
          />
          <BadgeSubNav active="history" className="w-full sm:w-auto" />
        </div>

        {isLoading && <PageSkeleton label={t('badge.common.loading')} />}

        {isError && (
          <Alert tone="danger" title={t('badge.common.errorTitle')}>
            <span className="block">{t('badge.common.errorBody')}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-2"
              iconStart={<RefreshCw size={14} aria-hidden="true" />}
              onClick={refetch}
            >
              {t('badge.common.retry')}
            </Button>
          </Alert>
        )}

        {!isLoading && !isError && applications.length === 0 && (
          <EmptyState
            icon={<FileText size={28} />}
            title={t('badge.history.emptyTitle')}
            description={t('badge.history.emptyBody')}
            action={
              <LinkButton to={ROUTES.badgeApply} variant="primary">
                {t('badge.history.applyFirst')}
              </LinkButton>
            }
          />
        )}

        {!isLoading && !isError && applications.length > 0 && (
          <>
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[40rem] border-collapse text-sm">
                <caption className="sr-only">{t('badge.history.title')}</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className="p-2 text-start text-xs text-muted">
                      {t('badge.history.planColumn')}
                    </th>
                    <th scope="col" className="p-2 text-end text-xs text-muted">
                      {t('badge.history.amountColumn')}
                    </th>
                    <th scope="col" className="p-2 text-start text-xs text-muted">
                      {t('badge.history.statusColumn')}
                    </th>
                    <th scope="col" className="p-2 text-start text-xs text-muted">
                      {t('badge.history.submittedColumn')}
                    </th>
                    <th scope="col" className="p-2 text-start text-xs text-muted">
                      {t('badge.history.decidedColumn')}
                    </th>
                    <th scope="col" className="p-2 text-start text-xs text-muted">
                      {t('badge.history.txnColumn')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((application: BadgeApplication) => {
                    const decided = toDate(application.decidedAt);
                    const from = toDate(application.activeFrom);
                    const until = toDate(application.activeUntil);
                    return (
                      <Row
                        key={application.id}
                        application={application}
                        decided={decided}
                        from={from}
                        until={until}
                        language={language}
                      />
                    );
                  })}
                </tbody>
              </table>
            </Card>

            <p className="flex items-start gap-2 text-xs text-muted">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              {t('badge.history.receiptNote')}
            </p>
          </>
        )}
      </div>
    </>
  );
}

/**
 * One receipt. Two `<tr>`s: the row itself, and — when a reviewer wrote
 * something — the reason beneath it spanning the table, because a refusal
 * without its reason is the one thing on this page a member actually needs.
 */
function Row({
  application,
  decided,
  from,
  until,
  language,
}: {
  application: BadgeApplication;
  decided: Date | null;
  from: Date | null;
  until: Date | null;
  language: Language;
}) {
  const { t } = useTranslation();

  return (
    <>
      <tr className="border-b border-border/60 align-top">
        <th scope="row" className="p-2 text-start font-medium text-text">
          {applicationLabel(application, language)}
          {from !== null && until !== null && (
            <span className="mt-0.5 block text-xs font-normal text-muted">
              {t('badge.history.termActive', {
                from: formatAbsoluteDate(from, language),
                until: formatAbsoluteDate(until, language),
              })}
            </span>
          )}
        </th>
        <td className="p-2 text-end tabular-nums text-text">
          {formatTaka(application.amountPoisha, language)}
        </td>
        <td className="p-2">
          <Badge tone={statusTone(application.status)}>{t(statusKey(application.status))}</Badge>
          {application.status === 'approved' && (
            <LinkButton
              to={{
                pathname: ROUTES.badgeRenew,
                search: `?plan=${encodeURIComponent(application.planId)}`,
              }}
              variant="ghost"
              size="sm"
              className="mt-1"
            >
              {t('badge.history.renewAgain')}
            </LinkButton>
          )}
        </td>
        <td className="p-2 text-muted">
          {formatAbsoluteDate(new Date(application.createdAt), language)}
        </td>
        <td className="p-2 text-muted">
          {decided === null ? (
            <>
              {/* A bare em dash is not an answer, so it is hidden and the reason
                  is given to assistive technology instead. */}
              <span aria-hidden="true">—</span>
              <span className="sr-only">{t('badge.history.statusPending')}</span>
            </>
          ) : (
            formatAbsoluteDate(decided, language)
          )}
        </td>
        <td className="p-2 font-mono text-xs text-muted">{application.txnId}</td>
      </tr>
      {application.reviewNote.trim() !== '' && (
        <tr className="border-b border-border/60">
          <td colSpan={6} className="bg-surface-2 p-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('badge.history.reviewNoteLabel')}
            </span>
            <p className="mt-0.5 text-sm text-text">{application.reviewNote}</p>
          </td>
        </tr>
      )}
    </>
  );
}
