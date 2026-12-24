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
  emerald: 'from-green-500/25 via-green-500/10 to-transparent text-green-700 ring-green-500/30',
  sky: 'from-blue/25 via-blue/10 to-transparent text-blue-text ring-blue/30',
  violet:
    'from-tag-violet-bg via-tag-violet-bg/50 to-transparent text-tag-violet-ink ring-tag-violet-ink/30',
  amber: 'from-warn/25 via-warn/10 to-transparent text-warn-text ring-warn/30',
  rose: 'from-danger/25 via-danger/10 to-transparent text-danger-text ring-danger/30',
  indigo: 'from-blue/25 via-blue/10 to-transparent text-blue-text ring-blue/30',
  teal: 'from-tag-teal-bg via-tag-teal-bg/50 to-transparent text-tag-teal-ink ring-tag-teal-ink/30',
  fuchsia:
    'from-tag-violet-bg via-tag-violet-bg/50 to-transparent text-tag-violet-ink ring-tag-violet-ink/30',
  cyan: 'from-blue/25 via-blue/10 to-transparent text-blue-text ring-blue/30',
  orange: 'from-warn/25 via-warn/10 to-transparent text-warn-text ring-warn/30',
  lime: 'from-green-500/25 via-green-500/10 to-transparent text-green-700 ring-green-500/30',
  slate: 'from-surface-2 via-surface-2/50 to-transparent text-muted ring-border',
};

const TIER_CHIP: Record<BadgeTier, string> = {
  common: 'bg-surface-2 text-muted border-border',
  rare: 'bg-blue-soft text-blue-text border-blue/20',
  epic: 'bg-tag-violet-bg text-tag-violet-ink border-tag-violet-ink/20',
  legendary: 'bg-warn-soft text-warn-text border-warn/20',
  mythic: 'bg-danger-soft text-danger-text border-danger/20',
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
        'group flex flex-col gap-3 rounded-card border border-border bg-surface p-4 transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        earned && 'border-green-300/40',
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
          <span className="ml-auto font-medium text-green-700">✓ {t('badges.earned')}</span>
        ) : null}
      </div>
    </Link>
  );
}
