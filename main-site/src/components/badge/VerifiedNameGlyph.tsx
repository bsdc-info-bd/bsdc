import { BadgeCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isCoverActive } from '@/lib/badge/badge-types';

interface VerifiedNameGlyphProps {
  /** Expiry of the paid badge, null when the member has none. */
  verifiedUntil: string | null;
  language: 'en' | 'bn';
  className?: string;
}

/**
 * The check beside a name, in feed, comments, search and post headers.
 *
 * The pill on the profile heading answers "is this member verified, and until
 * when"; this glyph answers the smaller question a reader asks mid-scroll:
 * "does the name I am looking at carry the mark". It renders nothing at all
 * when the cover has ended, and decides that from the timestamp the approval
 * wrote - the same `isCoverActive` the pill and the Android policy use - so the
 * three surfaces cannot disagree about one member.
 *
 * The icon is aria-hidden and the word beside it is screen-reader-only, exactly
 * as on the pill: a listener hears "verified" once, in the language of the
 * screen, instead of hearing a filename.
 */
export function VerifiedNameGlyph({ verifiedUntil, language, className }: VerifiedNameGlyphProps) {
  const { t } = useTranslation();
  if (!isCoverActive(verifiedUntil)) return null;
  return (
    <span className={className} lang={language}>
      <BadgeCheck
        size={14}
        aria-hidden="true"
        className="inline-block text-green-700 dark:text-green-300"
      />
      <span className="fab-sr-only">{t('badge.pill.verified')}</span>
    </span>
  );
}
