import {
  BarChart3,
  History,
  LifeBuoy,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { ROUTES } from '@/lib/site';

/** Which of the two consoles the member is standing in. */
export type BadgeNavScope = 'member' | 'admin';

interface NavEntry {
  to: string;
  id: string;
  key: string;
  icon: ReactNode;
  /** True for routes that only make sense once the member is signed in. */
  end?: boolean;
}

const MEMBER_ENTRIES: readonly NavEntry[] = [
  {
    to: ROUTES.badge,
    id: 'plans',
    key: 'badge.nav.plans',
    icon: <Sparkles size={16} />,
    end: true,
  },
  { to: ROUTES.badgeApply, id: 'apply', key: 'badge.nav.apply', icon: <ShieldCheck size={16} /> },
  { to: ROUTES.badgeStatus, id: 'status', key: 'badge.nav.status', icon: <Wallet size={16} /> },
  { to: ROUTES.badgeRenew, id: 'renew', key: 'badge.nav.renew', icon: <RefreshCw size={16} /> },
  {
    to: ROUTES.badgeHistory,
    id: 'history',
    key: 'badge.nav.history',
    icon: <History size={16} />,
  },
  {
    to: ROUTES.badgeAnalytics,
    id: 'analytics',
    key: 'badge.nav.analytics',
    icon: <BarChart3 size={16} />,
  },
  { to: ROUTES.badgeHelp, id: 'help', key: 'badge.nav.help', icon: <LifeBuoy size={16} /> },
];

const ADMIN_ENTRIES: readonly NavEntry[] = [
  {
    to: ROUTES.adminBadge,
    id: 'queue',
    key: 'badge.nav.admin',
    icon: <ShieldCheck size={16} />,
    end: true,
  },
  {
    to: ROUTES.adminBadgeStats,
    id: 'stats',
    key: 'badge.nav.adminStats',
    icon: <BarChart3 size={16} />,
  },
];

/**
 * The badge's own sub-navigation.
 *
 * Real links to real routes rather than a `useState` inside one page: each of
 * these destinations is bookmarkable, shareable, and — the part a tab strip
 * quietly breaks — the back button leaves the feature instead of stepping back
 * through states the member never chose. It scrolls sideways on a narrow phone
 * instead of wrapping into nine rows.
 *
 * The active pill is a CSS transition, not a framer-motion layout animation:
 * `prefers-reduced-motion` is honoured for CSS by base.css, whereas a JS
 * animation would need its own reduced-motion check on every screen.
 */
export function BadgeSubNav({
  active,
  scope = 'member',
  className,
}: {
  active: string;
  scope?: BadgeNavScope;
  className?: string;
}) {
  const { t } = useTranslation();
  const entries = scope === 'admin' ? ADMIN_ENTRIES : MEMBER_ENTRIES;

  return (
    <nav
      aria-label={t('badge.nav.title')}
      className={cn('-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none]', className)}
    >
      <ul className="flex min-w-max items-center gap-1.5">
        {entries.map((entry) => {
          const isActive = entry.id === active;
          return (
            <li key={entry.id}>
              <NavLink
                to={entry.to}
                // exactOptionalPropertyTypes: an optional prop cannot be handed
                // an explicit undefined, so the ones that do not apply are
                // omitted rather than passed as undefined.
                {...(entry.end ? { end: true } : {})}
                {...(isActive ? { 'aria-current': 'page' as const } : {})}
                className={cn(
                  'relative flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                  isActive
                    ? 'border-primary/40 bg-primary/10 text-text'
                    : 'border-border bg-surface text-muted hover:bg-surface-2 hover:text-text',
                )}
              >
                <span aria-hidden="true">{entry.icon}</span>
                {t(entry.key)}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
