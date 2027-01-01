import { CalendarDays, Home, Info, MessageSquare, PlusCircle, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PrefetchNavLink } from '@/components/nav/PrefetchLink';
import { useUnreadMessageCount } from '@/hooks/use-unread-message-count';
import { ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

const GUEST_ITEMS = [
  { to: ROUTES.home, labelKey: 'nav.home', Icon: Home },
  { to: ROUTES.about, labelKey: 'nav.about', Icon: Info },
  { to: ROUTES.groups, labelKey: 'nav.groups', Icon: Users },
  { to: ROUTES.events, labelKey: 'nav.events', Icon: CalendarDays },
] as const;

/**
 * Signed-in mobile tab bar mirrors the 5-tab Android capsule (`Home`, `Groups`,
 * `Create`, `Messages` with live unread badge, `Events`), keeping touch targets
 * ≥44px and readable 12px labels with ellipsis down to 250px screens.
 */
const MEMBER_ITEMS = [
  { to: ROUTES.home, labelKey: 'nav.home', Icon: Home },
  { to: ROUTES.groups, labelKey: 'nav.groups', Icon: Users },
  { to: ROUTES.create, labelKey: 'nav.create', Icon: PlusCircle },
  { to: ROUTES.messages, labelKey: 'messages.open', Icon: MessageSquare },
  { to: ROUTES.events, labelKey: 'nav.events', Icon: CalendarDays },
] as const;

/** Mobile Spatial Emerald 2.0 floating glass tab bar below 768px. */
export function BottomNav() {
  const { t } = useTranslation();
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const unreadMessages = useUnreadMessageCount();
  const items = signedIn ? MEMBER_ITEMS : GUEST_ITEMS;

  return (
    <nav
      aria-label={t('a11y.mobileNavigation')}
      className="bsdc-bottom-nav bsdc-floating-bottom-nav bsdc-glass-elevated fab-safe-bottom md:hidden"
    >
      <ul className="flex h-bottom-nav items-stretch">
        {items.map(({ to, labelKey, Icon }) => {
          const showBadge = signedIn && to === ROUTES.messages && unreadMessages > 0;
          return (
            <li key={to} className="flex min-w-0 flex-1">
              <PrefetchNavLink to={to} end={to === ROUTES.home} className="bsdc-nav-item fab-tap">
                <span className="relative inline-flex items-center justify-center">
                  <Icon size={20} aria-hidden="true" />
                  {showBadge ? (
                    <span className="bsdc-badge-pop absolute -end-2.5 -top-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-bold leading-4 text-on-primary shadow-sm">
                      {unreadMessages > 99 ? '99+' : unreadMessages}
                    </span>
                  ) : null}
                </span>
                <span>{t(labelKey)}</span>
              </PrefetchNavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
