import { BadgeCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, HolographicBadge3D } from '@/design-system';
import { formatAbsoluteDate } from '@/lib/format';
import { type Language } from '@/lib/mk/mk-logic';
import { isCoverActive } from '@/lib/badge/badge-types';

/**
 * The verified badge as it appears beside a name.
 *
 * `inline` is the cheap one, for feed rows and comment headers where a page can
 * hold a hundred of them; `showcase` is the animated holographic badge, for the
 * one place a member is looking at their own verification.
 *
 * The decision to render at all is taken from the timestamp rather than from a
 * boolean somebody set earlier: the database says a badge is active exactly
 * while `verified_until` is in the future, and a list that cached "verified"
 * would keep showing it after the cover ended.
 */
export function VerifiedBadgePill({
  verifiedUntil,
  language,
  variant = 'inline',
  className,
}: {
  verifiedUntil: string | null;
  language: Language;
  variant?: 'inline' | 'showcase';
  className?: string;
}) {
  const { t } = useTranslation();

  if (!isCoverActive(verifiedUntil)) return null;

  const until = Date.parse(verifiedUntil ?? '');
  const dateLabel = Number.isFinite(until) ? formatAbsoluteDate(new Date(until), language) : '';

  // exactOptionalPropertyTypes: an optional prop cannot be handed an explicit
  // undefined, so anything that does not apply is omitted rather than passed
  // empty. The same trick applies to `className` below.
  if (variant === 'showcase') {
    return (
      <HolographicBadge3D
        label={t('badge.pill.verified')}
        tone="emerald"
        size="lg"
        {...(dateLabel === '' ? {} : { subtitle: dateLabel })}
        {...(className === undefined ? {} : { className })}
      />
    );
  }

  return (
    <Badge
      tone="green"
      icon={<BadgeCheck size={13} aria-hidden="true" />}
      title={
        dateLabel === ''
          ? t('badge.pill.verified')
          : t('badge.pill.verifiedTooltip', { date: dateLabel })
      }
      aria-label={
        dateLabel === ''
          ? t('badge.pill.verified')
          : t('badge.pill.verifiedAria', { date: dateLabel })
      }
      {...(className === undefined ? {} : { className })}
    >
      {t('badge.pill.verified')}
    </Badge>
  );
}
