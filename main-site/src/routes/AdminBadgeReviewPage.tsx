import {
  ArrowLeft,
  BadgeCheck,
  Banknote,
  FileImage,
  IdCard,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Seo } from '@/components/seo/Seo';
import { MediaImage } from '@/components/media/MediaImage';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  EmptyState,
  LinkButton,
  PageSkeleton,
  SectionHeading,
  TextareaField,
} from '@/design-system';
import { formatAbsoluteDate } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import {
  isCoverActive,
  parseInstant,
  reviewNoteIsAcceptable,
  BADGE_REVIEW_NOTE_MAX,
  type BadgeQueueItem,
} from '@/lib/badge/badge-types';
import { badgeErrorKey } from '@/lib/badge/badge-repository';
import { useBadgeDecision, useBadgeQueue, useBadgeReviewer } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';

/** How many rows to search when looking for the one request being reviewed. */
const LOOKUP_LIMIT = 200;

/** A labelled fact, so the identity panel reads the same way in both languages. */
function Fact({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd
        className={
          mono ? 'mt-0.5 font-mono text-sm text-text' : 'mt-0.5 break-words text-sm text-text'
        }
      >
        {value === '' ? <span aria-hidden="true">—</span> : value}
      </dd>
    </div>
  );
}

/**
 * Reviewing one badge payment (`/admin/badge/review/:id`).
 *
 * This is the only screen in the product that shows a member's NID number and
 * identity documents, and it can only be reached by a caller holding
 * `badge.review`: the function refuses everybody else, so the panel below is a
 * convenience and never the security boundary.
 *
 * There is no "get one application" function, so the request is found by
 * searching the staff list. Both the pending list and the whole list are
 * searched, because a link may be opened for a request that has already been
 * decided. Each returns the *oldest* rows up to a cap of 200, which is exactly
 * right for a first-in-first-out queue and is the reason a request can still be
 * reported missing once the backlog is deeper than that cap — in which case the
 * queue itself is only showing its oldest 50 anyway, so a reviewer working the
 * queue in order will always find what they clicked.
 *
 * The document pictures are fetched directly from the media host with the edge
 * proxy switched off. `MediaImage` proxies by default, which is right for a
 * product photo and wrong here: routing an identity document through a shared
 * CDN would put it in edge caches that nobody asked for and nobody can clear.
 */
export default function AdminBadgeReviewPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();

  const { canReview, isLoading: checkingPermission } = useBadgeReviewer();
  const pending = useBadgeQueue('pending', LOOKUP_LIMIT);
  const everything = useBadgeQueue('all', LOOKUP_LIMIT);
  const { decide, isDeciding } = useBadgeDecision();

  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const item: BadgeQueueItem | null = useMemo(() => {
    if (id === undefined || id === '') return null;
    return (
      pending.items.find((row) => row.id === id) ??
      everything.items.find((row) => row.id === id) ??
      null
    );
  }, [everything.items, id, pending.items]);

  const isLoading = pending.isLoading || everything.isLoading;
  const isError = pending.isError || everything.isError;

  const decided = item !== null && item.status !== 'pending';
  const created = parseInstant(item?.createdAt ?? null);
  const currentlyUntil = parseInstant(item?.currentlyVerifiedUntil ?? null);
  const isRenewal = isCoverActive(item?.currentlyVerifiedUntil ?? null);

  const reasonAcceptable = reviewNoteIsAcceptable(reason);

  async function onDecide(approve: boolean) {
    if (item === null) return;
    // A refusal without a reason is a dead end for the member, and the function
    // refuses it anyway — so say so here, before the round trip.
    if (!approve && !reasonAcceptable) {
      setFailure('badge.admin.reasonTooShort');
      return;
    }
    setFailure(null);
    try {
      const decision = await decide(item.id, approve, reason.trim());
      toast.success(approve ? t('badge.admin.approvedToast') : t('badge.admin.rejectedToast'));
      if (decision.status === 'approved' && decision.activeUntil !== null) {
        const endsOn = parseInstant(decision.activeUntil);
        if (endsOn !== null) {
          toast.info(formatAbsoluteDate(endsOn, language));
        }
      }
      await navigate(ROUTES.adminBadge);
    } catch (error) {
      // Two reviewers can open the same request; the second one has to be told
      // the first one won, rather than seeing a generic failure.
      const key = badgeErrorKey(error);
      setFailure(key);
      toast.error(t(key));
    }
  }

  if (checkingPermission) return <PageSkeleton label={t('common.loading')} />;

  if (!canReview) {
    return (
      <>
        <Seo
          title={t('badge.admin.reviewSeoTitle')}
          description={t('badge.admin.queueSeoDescription')}
          path={ROUTES.adminBadge}
          noindex
        />
        <div className="fab-container max-w-3xl py-6 sm:py-10">
          <EmptyState
            icon={<ShieldCheck size={28} />}
            title={t('badge.admin.deniedTitle')}
            description={t('badge.admin.deniedBody')}
            action={
              <LinkButton to={ROUTES.adminBadge} variant="secondary">
                {t('badge.admin.backToQueue')}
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
        title={t('badge.admin.reviewSeoTitle')}
        description={t('badge.admin.queueSeoDescription')}
        path={ROUTES.adminBadge}
        noindex
      />

      <div className="fab-container max-w-4xl space-y-5 py-6 sm:py-10">
        <Link
          to={ROUTES.adminBadge}
          className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-text"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t('badge.admin.backToQueue')}
        </Link>

        <SectionHeading title={t('badge.admin.reviewTitle')} />

        {isLoading && <PageSkeleton label={t('badge.common.loading')} />}

        {!isLoading && isError && (
          <Alert tone="danger" title={t('badge.common.errorTitle')}>
            {t('badge.common.errorBody')}
          </Alert>
        )}

        {!isLoading && item === null && (
          <EmptyState
            icon={<FileImage size={28} />}
            title={t('badge.admin.notFoundTitle')}
            description={t('badge.admin.notFoundBody')}
            action={
              <LinkButton to={ROUTES.adminBadge} variant="secondary">
                {t('badge.admin.backToQueue')}
              </LinkButton>
            }
          />
        )}

        {!isLoading && item !== null && (
          <>
            {/* Who applied */}
            <Card padded>
              <CardBody className="flex flex-wrap items-center gap-3">
                <Avatar src={item.avatarUrl} name={item.displayName || item.username} size="lg" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-text">
                    {item.displayName || item.username}
                  </p>
                  <p className="truncate text-sm text-muted">@{item.username}</p>
                </div>
                <Badge tone={isRenewal ? 'blue' : 'neutral'}>
                  {isRenewal && currentlyUntil !== null
                    ? t('badge.admin.currentlyVerified', {
                        date: formatAbsoluteDate(currentlyUntil, language),
                      })
                    : t('badge.admin.firstPurchase')}
                </Badge>
              </CardBody>
            </Card>

            {isRenewal && (
              <Alert tone="info" title={t('badge.admin.renewalOf')}>
                {t('badge.renew.whyBody1')}
              </Alert>
            )}

            {/* Identity, exactly as they typed it */}
            <Card padded>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <IdCard size={16} className="text-green-700" aria-hidden="true" />
                  {t('badge.admin.identitySection')}
                </CardTitle>
              </CardHeader>
              <CardBody>
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Fact label={t('badge.apply.fullName')} value={item.fullName} />
                  <Fact label={t('badge.apply.nid')} value={item.nidNumber} mono />
                  <Fact label={t('badge.apply.dob')} value={item.dateOfBirth} mono />
                  <Fact label={t('badge.apply.phone')} value={item.phoneNumber} mono />
                  <Fact label={t('badge.apply.address')} value={item.address} />
                  <Fact label={t('badge.apply.occupation')} value={item.occupation} />
                </dl>
              </CardBody>
            </Card>

            {/* The payment they claim, which is what has to be checked */}
            <Card padded>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Banknote size={16} className="text-green-700" aria-hidden="true" />
                  {t('badge.admin.paymentSection')}
                </CardTitle>
              </CardHeader>
              <CardBody>
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Fact
                    label={t('badge.history.amountColumn')}
                    value={formatTaka(item.amountPoisha, language)}
                    mono
                  />
                  <Fact
                    label={t('badge.apply.planTerm')}
                    value={t('badge.common.monthsOfCover', { count: item.months })}
                  />
                  <Fact label={t('badge.apply.txn')} value={item.txnId} mono />
                  <Fact label={t('badge.apply.sender')} value={item.senderNumber} mono />
                  <Fact label={t('badge.apply.accountHolder')} value={item.accountHolder} />
                  <Fact
                    label={t('badge.history.submittedColumn')}
                    value={created === null ? '' : formatAbsoluteDate(created, language)}
                  />
                </dl>
                {item.noteToReviewer.trim() !== '' && (
                  <div className="mt-4 rounded-card border border-border bg-surface-2 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      {t('badge.admin.memberNote')}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text">
                      {item.noteToReviewer}
                    </p>
                  </div>
                )}
              </CardBody>
            </Card>

            {/* Documents, fetched direct from the host rather than through the edge. */}
            <Card padded>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileImage size={16} className="text-green-700" aria-hidden="true" />
                  {t('badge.admin.documentsSection')}
                </CardTitle>
              </CardHeader>
              <CardBody>
                {item.nidFrontUrl === '' && item.nidBackUrl === '' ? (
                  <p className="text-sm text-muted">{t('badge.admin.noDocuments')}</p>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {item.nidFrontUrl !== '' && (
                      <figure>
                        <figcaption className="mb-1 text-xs uppercase tracking-wide text-muted">
                          {t('badge.apply.nidFront')}
                        </figcaption>
                        <MediaImage
                          src={item.nidFrontUrl}
                          alt={t('badge.apply.nidFront')}
                          allowProxy={false}
                          className="w-full rounded-card border border-border object-contain"
                          slotWidth={480}
                        />
                      </figure>
                    )}
                    {item.nidBackUrl !== '' && (
                      <figure>
                        <figcaption className="mb-1 text-xs uppercase tracking-wide text-muted">
                          {t('badge.apply.nidBack')}
                        </figcaption>
                        <MediaImage
                          src={item.nidBackUrl}
                          alt={t('badge.apply.nidBack')}
                          allowProxy={false}
                          className="w-full rounded-card border border-border object-contain"
                          slotWidth={480}
                        />
                      </figure>
                    )}
                  </div>
                )}
              </CardBody>
            </Card>

            {/* The decision */}
            {decided ? (
              <Alert
                tone={item.status === 'approved' ? 'success' : 'danger'}
                title={
                  item.status === 'approved'
                    ? t('badge.history.statusApproved')
                    : t('badge.history.statusRejected')
                }
              >
                {item.reviewNote.trim() !== '' && <span className="block">{item.reviewNote}</span>}
              </Alert>
            ) : (
              <Card padded className="border-primary/30">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BadgeCheck size={16} className="text-green-700" aria-hidden="true" />
                    {t('badge.admin.grantTitle')}
                  </CardTitle>
                </CardHeader>
                <CardBody className="space-y-4">
                  <p className="text-sm text-muted">{t('badge.admin.grantBody')}</p>

                  <TextareaField
                    label={t('badge.admin.reasonLabel')}
                    hint={t('badge.admin.reasonHint')}
                    value={reason}
                    counterMax={BADGE_REVIEW_NOTE_MAX}
                    error={
                      reason.trim() !== '' && !reasonAcceptable
                        ? t('badge.admin.reasonTooShort')
                        : undefined
                    }
                    onChange={(event) => {
                      setReason(event.target.value);
                      setFailure(null);
                    }}
                  />

                  {failure !== null && (
                    <Alert tone="danger" title={t('badge.admin.decisionError')}>
                      {t(failure)}
                    </Alert>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      disabled={isDeciding}
                      iconStart={<ThumbsUp size={15} aria-hidden="true" />}
                      onClick={() => {
                        void onDecide(true);
                      }}
                    >
                      {isDeciding ? t('badge.admin.approving') : t('badge.admin.approveButton')}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      disabled={isDeciding || !reasonAcceptable}
                      iconStart={<ThumbsDown size={15} aria-hidden="true" />}
                      onClick={() => {
                        void onDecide(false);
                      }}
                    >
                      {isDeciding ? t('badge.admin.rejecting') : t('badge.admin.rejectButton')}
                    </Button>
                  </div>
                </CardBody>
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}
