import { BadgeCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/design-system';
import { formatAbsoluteDate } from '@/lib/format';
import { type Language } from '@/lib/mk/mk-logic';
import { isCoverActive } from '@/lib/badge/badge-types';

/**
 * The paid verified badge as it appears beside a name.
 *
 * One shape, deliberately: a small badge, cheap enough to render wherever a
 * profile is at hand. The member's own verification is shown on the badge status
 * page by a larger holographic badge that also has to render expired and
 * renewal-due states, which this component refuses to render at all.
 *
 * Do not confuse it with the `verified` boolean the social and queue RPCs return:
 * that one is derived from `role` and means "holds a staff role", and those
 * surfaces draw it as a shield. This one means "paid, and the term has not run
 * out yet".
 *
 * The decision to render at all is taken from the timestamp rather than from a
 * boolean somebody set earlier: the database says a badge is active exactly
 * while `verified_until` is in the future, and a list that cached "verified"
 * would keep showing it after the cover ended.
 */
export function VerifiedBadgePill({
  verifiedUntil,
  language,
  className,
}: {
  verifiedUntil: string | null;
  language: Language;
  className?: string;
}) {
  const { t } = useTranslation();

  if (!isCoverActive(verifiedUntil)) return null;

  const until = Date.parse(verifiedUntil ?? '');
  const dateLabel = Number.isFinite(until) ? formatAbsoluteDate(new Date(until), language) : '';

  // exactOptionalPropertyTypes: an optional prop cannot be handed an explicit
  // undefined, so anything that does not apply is omitted rather than passed
  // empty.
  return (
    <Badge
      tone="green"
      icon={<BadgeCheck size={13} aria-hidden="true" />}
      // `title` is the only thing a pointer user gets, so it carries the date.
      {...(dateLabel === '' ? {} : { title: t('badge.pill.verifiedTooltip', { date: dateLabel }) })}
      {...(className === undefined ? {} : { className })}
    >
      {t('badge.pill.verified')}
      {/*
        The date is spoken as a continuation of the visible word, not as an
        aria-label: `Badge` is a span with no role, and an aria-label on one is
        not reliably exposed, so it would have read "Verified" and dropped the
        one part that tells a listener whether the badge still means anything.
        The house pattern for this is a screen-reader-only span.
      */}
      {dateLabel === '' ? null : (
        <span className="fab-sr-only">{t('badge.pill.verifiedUntilSr', { date: dateLabel })}</span>
      )}
    </Badge>
  );
}
