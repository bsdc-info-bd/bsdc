import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BadgeCheck } from 'lucide-react';
import { Button } from '@/design-system';
import { ROUTES } from '@/lib/site';

interface BadgeNudgeCardProps {
  language: 'en' | 'bn';
  onDismiss: () => void;
  className?: string;
}

/**
 * The recommendation a member never asked for but might want: one card, two
 * surfaces (the notifications inbox and the member's own profile heading), one
 * eligibility rule behind both, so they can never disagree about whether the
 * nudge applies.
 *
 * It is a recommendation, not a notification: nothing server-side fires, no
 * cron decides, and dismissing it snoozes it locally for fourteen days rather
 * than forever, because a member who declines today may be ready next month.
 * The words are the plainest ones the badge namespace already had - see, plans,
 * apply, not-now - because a nudge written fluently from scratch is a nudge
 * whose Bangla nobody checked.
 */
export function BadgeNudgeCard({ language, onDismiss, className }: BadgeNudgeCardProps) {
  const { t } = useTranslation();
  return (
    <div
      className={`rounded-card border border-border bg-surface p-4 ${className ?? ''}`}
      lang={language}
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <BadgeCheck size={16} aria-hidden="true" className="text-green-700 dark:text-green-300" />
        {t('badge.nudge.title')}
      </p>
      <p className="mt-1 text-sm text-muted">{t('badge.nudge.body')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Link to={ROUTES.badge} className="shrink-0">
          <Button size="sm">{t('badge.nudge.action')}</Button>
        </Link>
        <button
          type="button"
          onClick={onDismiss}
          className="fab-tap text-sm text-muted hover:underline"
        >
          {t('badge.nudge.dismiss')}
        </button>
      </div>
    </div>
  );
}
