import { BadgeCheck, Copy, ShieldCheck, Wallet } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Seo } from '@/components/seo/Seo';
import { BadgeSubNav } from '@/components/badge/BadgeSubNav';
import { NidUploadField } from '@/components/badge/NidUploadField';
import {
  Alert,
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
  Stepper,
  TextField,
  TextareaField,
} from '@/design-system';
import { cn } from '@/lib/cn';
import { formatAbsoluteDate } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import {
  badgeApplicationIsValid,
  mobileWillBeStoredAs,
  nidDigitCount,
  planLabel,
  planPerk,
  sortBadgePlans,
  validateBadgeApplication,
  BADGE_ADDRESS_MAX,
  BADGE_NOTE_MAX,
  BADGE_OCCUPATION_MAX,
  EMPTY_BADGE_APPLICATION,
  type BadgeApplicationInput,
  type BadgeField,
  type BadgeSubmission,
} from '@/lib/badge/badge-types';
import { badgeErrorKey } from '@/lib/badge/badge-repository';
import { useBadgeInstructions, useBadgePlans, useSubmitBadgeApplication } from '@/hooks/use-badge';
import { ROUTES } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

/**
 * Page order, which is also the order a member is walked through and the order
 * the first mistake is focused in.
 */
const FIELD_ORDER: readonly BadgeField[] = [
  'planId',
  'fullName',
  'nidNumber',
  'dateOfBirth',
  'phoneNumber',
  'address',
  'occupation',
  'senderNumber',
  'accountHolder',
  'txnId',
  'noteToReviewer',
  'nidFrontUrl',
  'nidBackUrl',
];

/** A stable DOM id per field, so an invalid submit can focus the first problem. */
const fieldId = (field: BadgeField): string => `badge-${field}`;

/**
 * The badge application (`/verified/apply`).
 *
 * Three sections in the only order that works: the term comes first because it
 * decides the amount the member has to send, then who they are, then the payment
 * they made. Validation is the same code the tests cover and the same rules the
 * database enforces, so a member is told before sending rather than being
 * refused by a function they cannot see.
 *
 * Nothing here sends a price. `badge_submit_application` looks the plan up and
 * decides the amount itself, so editing this form cannot buy a year for one
 * poisha — which t118 proves against real Postgres.
 */
export default function BadgeApplyPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const [params] = useSearchParams();

  const { plans, isLoading: plansLoading } = useBadgePlans();
  const { instructions, isLoading: instructionsLoading } = useBadgeInstructions();
  const { submit, isSubmitting } = useSubmitBadgeApplication();

  const [input, setInput] = useState<BadgeApplicationInput>(EMPTY_BADGE_APPLICATION);
  const [touched, setTouched] = useState<ReadonlySet<BadgeField>>(() => new Set());
  const [attempted, setAttempted] = useState(false);
  const [done, setDone] = useState<BadgeSubmission | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const ladder = useMemo(() => sortBadgePlans(plans), [plans]);
  const errors = useMemo(() => validateBadgeApplication(input, ladder), [input, ladder]);

  const selected = useMemo(
    () => ladder.find((plan) => plan.id === input.planId) ?? null,
    [ladder, input.planId],
  );

  /** A term chosen on the offer page arrives in the query string. */
  const wantedPlan = params.get('plan');
  useEffect(() => {
    if (wantedPlan === null || ladder.length === 0) return;
    setInput((prev) =>
      prev.planId === '' && ladder.some((plan) => plan.id === wantedPlan)
        ? { ...prev, planId: wantedPlan }
        : prev,
    );
  }, [wantedPlan, ladder]);

  const setValue = useCallback((field: BadgeField, value: string) => {
    setInput((prev) => ({ ...prev, [field]: value }));
    setFailure(null);
  }, []);

  const markTouched = useCallback((field: BadgeField) => {
    setTouched((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  }, []);

  /** An error is shown once the member has left the field, or after a submit. */
  const errorFor = useCallback(
    (field: BadgeField): string | undefined => {
      const key = errors[field];
      if (key === undefined) return undefined;
      return attempted || touched.has(field) ? t(key) : undefined;
    },
    [attempted, errors, t, touched],
  );

  const bikashNumber = instructions?.bikashNumber ?? null;
  const hasPending = instructions?.hasPendingRequest === true;

  const copyNumber = useCallback(async () => {
    if (bikashNumber === null) return;
    try {
      await navigator.clipboard.writeText(bikashNumber);
      toast.success(t('badge.common.copied'));
    } catch {
      // A clipboard refusal is not worth blocking a payment over: the number is
      // on screen in monospace, so the fallback is to read it and type it.
      toast.error(t('badge.common.copyFailed'));
    }
  }, [bikashNumber, t]);

  /** Which of the three sections the member is currently working in. */
  const stepIndex = useMemo(() => {
    if (input.planId === '') return 0;
    const identityComplete =
      input.fullName.trim() !== '' &&
      input.nidNumber.trim() !== '' &&
      input.phoneNumber.trim() !== '' &&
      errors.fullName === undefined &&
      errors.nidNumber === undefined &&
      errors.phoneNumber === undefined;
    return identityComplete ? 2 : 1;
  }, [errors.fullName, errors.nidNumber, errors.phoneNumber, input]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);

    if (!badgeApplicationIsValid(input, ladder)) {
      const firstBad = FIELD_ORDER.find((field) => errors[field] !== undefined);
      if (firstBad !== undefined) {
        // The plan is a radio group, so its first control is found by name
        // rather than by the per-option id.
        if (firstBad === 'planId') {
          document.querySelector<HTMLInputElement>('input[name="badge-plan"]')?.focus();
        } else {
          document.getElementById(fieldId(firstBad))?.focus();
        }
      }
      return;
    }

    try {
      const submission = await submit(input);
      setDone(submission);
      setFailure(null);
      toast.success(t('badge.apply.submittedTitle'));
    } catch (error) {
      // badgeErrorKey turns the six different refusals the submit function makes
      // into the six different sentences a member can act on.
      const key = badgeErrorKey(error);
      setFailure(key);
      toast.error(t(key));
    }
  }

  const verifiedUntilDate = useMemo(() => {
    const raw = instructions?.verifiedUntil ?? null;
    if (raw === null) return null;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? new Date(parsed) : null;
  }, [instructions]);

  if (!isSignedIn) {
    return (
      <>
        <Seo
          title={t('badge.apply.seoTitle')}
          description={t('badge.apply.seoDescription')}
          path={ROUTES.badgeApply}
          noindex
        />
        <div className="fab-container py-6 sm:py-10">
          <BadgeSubNav active="apply" />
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

  if (done !== null) {
    return (
      <>
        <Seo
          title={t('badge.apply.submittedTitle')}
          description={t('badge.apply.seoDescription')}
          path={ROUTES.badgeApply}
          noindex
        />
        <div className="fab-container max-w-2xl space-y-5 py-6 sm:py-10">
          <BadgeSubNav active="apply" />
          <Card padded className="border-green-300/50">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BadgeCheck size={18} className="text-green-700" aria-hidden="true" />
                {t('badge.apply.submittedTitle')}
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              <p className="text-sm text-muted">{t('badge.apply.submittedBody')}</p>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted">{t('badge.apply.planAmount')}</dt>
                  <dd className="font-semibold tabular-nums text-text">
                    {formatTaka(done.amountPoisha, language)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{t('badge.apply.planTerm')}</dt>
                  <dd className="font-semibold text-text">
                    {t('badge.common.monthsOfCover', { count: done.months })}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2 pt-1">
                <LinkButton to={ROUTES.badgeHistory} variant="primary">
                  {t('badge.apply.viewHistory')}
                </LinkButton>
                <LinkButton to={ROUTES.badgeStatus} variant="secondary">
                  {t('badge.status.title')}
                </LinkButton>
              </div>
            </CardBody>
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      <Seo
        title={t('badge.apply.seoTitle')}
        description={t('badge.apply.seoDescription')}
        path={ROUTES.badgeApply}
        noindex
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
          { name: t('badge.nav.apply'), path: ROUTES.badgeApply },
        ]}
      />

      <div className="fab-container max-w-3xl space-y-6 py-6 sm:py-10">
        <BadgeSubNav active="apply" />

        <div className="space-y-3">
          <SectionHeading title={t('badge.apply.title')} description={t('badge.apply.intro')} />
          <Stepper
            label={t('badge.apply.title')}
            current={stepIndex}
            steps={[
              t('badge.apply.planTitle'),
              t('badge.apply.identityTitle'),
              t('badge.apply.paymentTitle'),
            ]}
          />
        </div>

        {(plansLoading || instructionsLoading) && (
          <PageSkeleton label={t('badge.common.loading')} />
        )}

        {/* One request at a time. The function refuses a second one anyway, so
            showing the form would only invite a payment nobody can match. */}
        {hasPending && (
          <Alert tone="warning" title={t('badge.apply.pendingTitle')}>
            <span className="block">{t('badge.apply.pendingBody')}</span>
            <LinkButton to={ROUTES.badgeHistory} variant="secondary" size="sm" className="mt-2">
              {t('badge.apply.viewHistory')}
            </LinkButton>
          </Alert>
        )}

        {!hasPending && verifiedUntilDate !== null && (
          <Alert tone="info" title={t('badge.status.activeTitle')}>
            <span className="block">
              {t('badge.plans.alreadyVerified', {
                date: formatAbsoluteDate(verifiedUntilDate, language),
              })}
            </span>
            {/* Buying more cover while verified is legitimate: the renewal
                semantics start the new term after the cover that is left, so
                nothing already paid for is thrown away. */}
            <Link
              to={ROUTES.badgeRenew}
              className="mt-1 inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {t('badge.status.renewNow')}
            </Link>
          </Alert>
        )}

        {!hasPending && !plansLoading && (
          <form onSubmit={onSubmit} noValidate className="space-y-6">
            {/* 1. The term, because it decides the amount to send. */}
            <Card padded>
              <CardHeader>
                <CardTitle>{t('badge.apply.planTitle')}</CardTitle>
              </CardHeader>
              <CardBody className="space-y-3">
                <fieldset>
                  <legend className="sr-only">{t('badge.apply.planTitle')}</legend>
                  {ladder.length === 0 ? (
                    <p className="text-sm text-muted">{t('badge.plans.emptyBody')}</p>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {ladder.map((plan) => {
                        const isChosen = input.planId === plan.id;
                        return (
                          <label
                            key={plan.id}
                            className={cn(
                              'flex cursor-pointer flex-wrap items-start gap-x-3 rounded-card border p-3 transition-colors',
                              isChosen
                                ? 'border-primary/50 bg-primary/5'
                                : 'border-border hover:bg-surface-2',
                            )}
                          >
                            <input
                              id={`${fieldId('planId')}-${plan.id}`}
                              type="radio"
                              name="badge-plan"
                              value={plan.id}
                              checked={isChosen}
                              onChange={() => {
                                setValue('planId', plan.id);
                                markTouched('planId');
                              }}
                              className="mt-1 h-4 w-4 shrink-0 accent-primary"
                            />
                            {/*
                              The plan name is this label's accessible text, and
                              it has to sit within two levels of the label for
                              jsx-a11y to find it — which is also what a screen
                              reader announces when the radio takes focus. The
                              price lines below are decoration next to that name,
                              so they hang off the label directly and are pushed
                              clear of the radio rather than nested deeper.
                            */}
                            <span className="min-w-0 flex-1 text-sm font-semibold text-text">
                              {planLabel(plan, language)}
                            </span>
                            <span className="w-full pl-7 text-base font-bold tabular-nums text-text">
                              {formatTaka(plan.pricePoisha, language)}
                              {plan.listPricePoisha > plan.pricePoisha && (
                                <span className="ml-2 text-xs font-normal text-muted line-through tabular-nums">
                                  {formatTaka(plan.listPricePoisha, language)}
                                </span>
                              )}
                            </span>
                            <span className="w-full pl-7 text-xs text-muted">
                              {t('badge.apply.planPerMonth', {
                                amount: formatTaka(plan.perMonthPoisha, language),
                              })}
                            </span>
                            <span className="w-full pl-7 text-xs text-muted">
                              {planPerk(plan, language)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </fieldset>

                {errorFor('planId') !== undefined && (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {errorFor('planId')}
                  </p>
                )}

                {selected !== null && (
                  <div className="flex items-center justify-between gap-3 rounded-card border border-primary/30 bg-primary/5 p-3">
                    <span className="text-sm text-muted">{t('badge.apply.planAmount')}</span>
                    <span className="text-lg font-bold tabular-nums text-text">
                      {formatTaka(selected.pricePoisha, language)}
                    </span>
                  </div>
                )}
              </CardBody>
            </Card>

            {/* 2. Who they are, as staff will compare it with the payment. */}
            <Card padded>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck size={16} className="text-green-700" aria-hidden="true" />
                  {t('badge.apply.identityTitle')}
                </CardTitle>
              </CardHeader>
              <CardBody className="space-y-4">
                <p className="text-sm text-muted">{t('badge.apply.identityNote')}</p>

                <TextField
                  id={fieldId('fullName')}
                  label={t('badge.apply.fullName')}
                  hint={t('badge.apply.fullNameHint')}
                  error={errorFor('fullName')}
                  value={input.fullName}
                  autoComplete="name"
                  maxLength={120}
                  onChange={(event) => setValue('fullName', event.target.value)}
                  onBlur={() => markTouched('fullName')}
                />

                <TextField
                  id={fieldId('nidNumber')}
                  label={t('badge.apply.nid')}
                  hint={t('badge.apply.nidHint')}
                  error={errorFor('nidNumber')}
                  value={input.nidNumber}
                  inputMode="numeric"
                  autoComplete="off"
                  onChange={(event) => setValue('nidNumber', event.target.value)}
                  onBlur={() => markTouched('nidNumber')}
                  addonEnd={
                    input.nidNumber.trim() === '' ? undefined : (
                      <Badge tone="neutral">
                        {t('badge.apply.nidDigits', { count: nidDigitCount(input.nidNumber) })}
                      </Badge>
                    )
                  }
                />

                <TextField
                  id={fieldId('dateOfBirth')}
                  type="date"
                  label={`${t('badge.apply.dob')} (${t('badge.common.optional')})`}
                  hint={t('badge.apply.dobHint')}
                  error={errorFor('dateOfBirth')}
                  value={input.dateOfBirth}
                  autoComplete="bday"
                  max={new Date().toISOString().slice(0, 10)}
                  onChange={(event) => setValue('dateOfBirth', event.target.value)}
                  onBlur={() => markTouched('dateOfBirth')}
                />

                <TextField
                  id={fieldId('phoneNumber')}
                  type="tel"
                  label={t('badge.apply.phone')}
                  hint={t('badge.apply.phoneHint')}
                  error={errorFor('phoneNumber')}
                  value={input.phoneNumber}
                  inputMode="tel"
                  autoComplete="tel"
                  onChange={(event) => setValue('phoneNumber', event.target.value)}
                  onBlur={() => markTouched('phoneNumber')}
                />

                <TextareaField
                  id={fieldId('address')}
                  label={`${t('badge.apply.address')} (${t('badge.common.optional')})`}
                  value={input.address}
                  counterMax={BADGE_ADDRESS_MAX}
                  error={errorFor('address')}
                  autoComplete="street-address"
                  onChange={(event) => setValue('address', event.target.value)}
                  onBlur={() => markTouched('address')}
                />

                <TextField
                  id={fieldId('occupation')}
                  label={`${t('badge.apply.occupation')} (${t('badge.common.optional')})`}
                  error={errorFor('occupation')}
                  value={input.occupation}
                  maxLength={BADGE_OCCUPATION_MAX + 40}
                  autoComplete="organization-title"
                  onChange={(event) => setValue('occupation', event.target.value)}
                  onBlur={() => markTouched('occupation')}
                />
              </CardBody>
            </Card>

            {/* 3. The payment they already made. */}
            <Card padded>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Wallet size={16} className="text-green-700" aria-hidden="true" />
                  {t('badge.apply.paymentTitle')}
                </CardTitle>
              </CardHeader>
              <CardBody className="space-y-4">
                <p className="text-sm text-muted">{t('badge.apply.paymentNote')}</p>

                {bikashNumber === null ? (
                  <Alert tone="warning" title={t('badge.apply.bikashNumber')}>
                    {t('badge.apply.bikashNumberMissing')}
                  </Alert>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface-2 p-3">
                    <div className="min-w-0">
                      <span className="block text-xs text-muted">
                        {t('badge.apply.bikashNumber')}
                      </span>
                      <span className="block font-mono text-lg font-semibold text-text">
                        {bikashNumber}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      iconStart={<Copy size={14} aria-hidden="true" />}
                      onClick={() => {
                        void copyNumber();
                      }}
                    >
                      {t('common.copy')}
                    </Button>
                  </div>
                )}

                <TextField
                  id={fieldId('senderNumber')}
                  type="tel"
                  label={t('badge.apply.sender')}
                  hint={
                    input.senderNumber.trim() === ''
                      ? t('badge.apply.senderHint')
                      : `${t('badge.apply.senderHint')} · ${mobileWillBeStoredAs(input.senderNumber)}`
                  }
                  error={errorFor('senderNumber')}
                  value={input.senderNumber}
                  inputMode="tel"
                  autoComplete="tel"
                  onChange={(event) => setValue('senderNumber', event.target.value)}
                  onBlur={() => markTouched('senderNumber')}
                />

                <TextField
                  id={fieldId('accountHolder')}
                  label={t('badge.apply.accountHolder')}
                  error={errorFor('accountHolder')}
                  value={input.accountHolder}
                  autoComplete="name"
                  maxLength={120}
                  onChange={(event) => setValue('accountHolder', event.target.value)}
                  onBlur={() => markTouched('accountHolder')}
                />

                <TextField
                  id={fieldId('txnId')}
                  label={t('badge.apply.txn')}
                  hint={t('badge.apply.txnHint')}
                  error={errorFor('txnId')}
                  value={input.txnId}
                  autoComplete="off"
                  className="font-mono"
                  onChange={(event) => setValue('txnId', event.target.value)}
                  onBlur={() => markTouched('txnId')}
                />

                <TextareaField
                  id={fieldId('noteToReviewer')}
                  label={`${t('badge.apply.noteToReviewer')} (${t('badge.common.optional')})`}
                  hint={t('badge.apply.noteHint')}
                  value={input.noteToReviewer}
                  counterMax={BADGE_NOTE_MAX}
                  error={errorFor('noteToReviewer')}
                  onChange={(event) => setValue('noteToReviewer', event.target.value)}
                  onBlur={() => markTouched('noteToReviewer')}
                />
              </CardBody>
            </Card>

            {/* 4. Optional documents. */}
            <Card padded>
              <CardHeader>
                <CardTitle>{t('badge.apply.documentsTitle')}</CardTitle>
              </CardHeader>
              <CardBody className="space-y-4">
                <p className="text-sm text-muted">{t('badge.apply.documentsNote')}</p>
                <NidUploadField
                  label={t('badge.apply.nidFront')}
                  value={input.nidFrontUrl}
                  disabled={isSubmitting}
                  onUploaded={(url) => {
                    setValue('nidFrontUrl', url);
                    markTouched('nidFrontUrl');
                  }}
                />
                <NidUploadField
                  label={t('badge.apply.nidBack')}
                  value={input.nidBackUrl}
                  disabled={isSubmitting}
                  onUploaded={(url) => {
                    setValue('nidBackUrl', url);
                    markTouched('nidBackUrl');
                  }}
                />
              </CardBody>
            </Card>

            {failure !== null && (
              <Alert tone="danger" title={t('badge.common.errorTitle')}>
                {t(failure)}
              </Alert>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" disabled={isSubmitting}>
                {isSubmitting ? t('badge.apply.submitting') : t('badge.apply.submit')}
              </Button>
              <Link to={ROUTES.badgeHelp} className="text-sm text-muted hover:text-text">
                {t('badge.plans.faqMore')}
              </Link>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
