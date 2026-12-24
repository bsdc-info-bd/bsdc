import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';
import type { AchievementBadge, BadgeTier } from '@/lib/achievements/achievement-types';
import { BADGE_TIER_LABEL_KEYS } from '@/lib/achievements/achievement-types';

/**
 * Gradient skins, written as literal class strings so the Tailwind JIT sees
 * every one of them — a computed `from-${key}-500` produces no CSS at all.
 */
const GRADIENT_SKINS: Record<string, string> = {
  emerald:
    'from-emerald-500/25 via-emerald-500/10 to-transparent text-emerald-600 dark:text-emerald-400 ring-emerald-500/30',
  sky: 'from-sky-500/25 via-sky-500/10 to-transparent text-sky-600 dark:text-sky-400 ring-sky-500/30',
  violet:
    'from-violet-500/25 via-violet-500/10 to-transparent text-violet-600 dark:text-violet-400 ring-violet-500/30',
  amber:
    'from-amber-500/25 via-amber-500/10 to-transparent text-amber-600 dark:text-amber-400 ring-amber-500/30',
  rose: 'from-rose-500/25 via-rose-500/10 to-transparent text-rose-600 dark:text-rose-400 ring-rose-500/30',
  indigo:
    'from-indigo-500/25 via-indigo-500/10 to-transparent text-indigo-600 dark:text-indigo-400 ring-indigo-500/30',
  teal: 'from-teal-500/25 via-teal-500/10 to-transparent text-teal-600 dark:text-teal-400 ring-teal-500/30',
  fuchsia:
    'from-fuchsia-500/25 via-fuchsia-500/10 to-transparent text-fuchsia-600 dark:text-fuchsia-400 ring-fuchsia-500/30',
  cyan: 'from-cyan-500/25 via-cyan-500/10 to-transparent text-cyan-600 dark:text-cyan-400 ring-cyan-500/30',
  orange:
    'from-orange-500/25 via-orange-500/10 to-transparent text-orange-600 dark:text-orange-400 ring-orange-500/30',
  lime: 'from-lime-500/25 via-lime-500/10 to-transparent text-lime-600 dark:text-lime-400 ring-lime-500/30',
  slate:
    'from-slate-500/25 via-slate-500/10 to-transparent text-slate-600 dark:text-slate-400 ring-slate-500/30',
};

const TIER_CHIP: Record<BadgeTier, string> = {
  common: 'bg-surface-2 text-muted border-border',
  rare: 'bg-blue-soft text-blue-text border-blue/20',
  epic: 'bg-violet-soft text-violet-text border-violet/20',
  legendary: 'bg-amber-soft text-amber-text border-amber/20',
  mythic: 'bg-rose-soft text-rose-text border-rose/20',
};

export interface BadgeCardProps {
  /** Only the fields a tile renders — catalog rows and profile walls both fit. */
  badge: Pick<
    AchievementBadge,
    'slug' | 'name' | 'tagline' | 'tier' | 'glyph' | 'gradient' | 'holdersCount'
  >;
  earned?: boolean;
  className?: string;
}

/**
 * One badge as a tile: gradient medallion, tier chip, holders. The whole
 * card is a link to the badge's own page — every badge is a document with
 * an address, not a row in a list.
 */
export function BadgeCard({ badge, earned = false, className }: BadgeCardProps) {
  const { t } = useTranslation();
  const skin = GRADIENT_SKINS[badge.gradient] ?? GRADIENT_SKINS.emerald;
  const tierKey = BADGE_TIER_LABEL_KEYS[badge.tier];

  return (
    <Link
      to={`/badge/${badge.slug}`}
      className={cn(
        'group flex flex-col gap-3 rounded-card border border-border bg-surface p-4 transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        earned && 'border-emerald-500/40',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            'flex size-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-2xl ring-1',
            skin,
          )}
        >
          {badge.glyph}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold leading-tight">{badge.name}</p>
          <p className="mt-0.5 line-clamp-2 text-sm text-muted">{badge.tagline}</p>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-2 text-xs">
        <span className={cn('rounded-full border px-2 py-0.5 font-medium', TIER_CHIP[badge.tier])}>
          {t(tierKey)}
        </span>
        <span className="text-muted">
          {t('badges.holdersCount', { count: badge.holdersCount })}
        </span>
        {earned ? (
          <span className="ml-auto font-medium text-emerald-600 dark:text-emerald-400">
            ✓ {t('badges.earned')}
          </span>
        ) : null}
      </div>
    </Link>
  );
}
