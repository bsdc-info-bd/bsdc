import { useCallback, useEffect, useState } from 'react';
import { Bell, Menu, MessageSquare, PenSquare, PlusCircle, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { PrefetchLink, PrefetchNavLink } from '@/components/nav/PrefetchLink';
import { IconButton, LanguageToggle, Logo, Modal } from '@/design-system';
import { useUnreadNotificationCount } from '@/hooks/use-interactions';
import { useUnreadMessageCount } from '@/hooks/use-unread-message-count';
import { useAuthStore } from '@/store/auth-store';
import { cn } from '@/lib/cn';
import { ROUTES } from '@/lib/site';
import { useUiStore } from '@/store/ui-store';
import { AccountMenu } from './AccountMenu';
import { RegionMenu, RegionMenuSection } from './RegionMenu';

const NAV_ITEMS = [
  { to: ROUTES.home, labelKey: 'nav.home' },
  { to: ROUTES.about, labelKey: 'nav.about' },
  { to: ROUTES.groups, labelKey: 'nav.groups' },
  { to: ROUTES.tags, labelKey: 'tag.directoryTitle' },
  { to: ROUTES.events, labelKey: 'nav.events' },
  { to: ROUTES.learn, labelKey: 'nav.learn' },
  { to: ROUTES.jobs, labelKey: 'nav.jobs' },
  { to: ROUTES.badges, labelKey: 'nav.badges' },
  // Marketplace is not here: local commerce lives behind the region menu,
  // so the top level stays global for a reader anywhere in the world.
  { to: ROUTES.projects, labelKey: 'nav.projects' },
  { to: ROUTES.guidelines, labelKey: 'nav.guidelines' },
  { to: ROUTES.contact, labelKey: 'nav.contact' },
] as const;

/** Sticky translucent application bar, 56px on mobile and 64px from 1440px. */
export function AppBar() {
  const { t } = useTranslation();
  const setCommandPaletteOpen = useUiStore((state) => state.setCommandPaletteOpen);
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const [navigationOpen, setNavigationOpen] = useState(false);
  const closeNavigation = useCallback(() => setNavigationOpen(false), []);
  const location = useLocation();
  useEffect(closeNavigation, [location.pathname, closeNavigation]);
  const menuItems = [
    ...NAV_ITEMS,
    { to: ROUTES.freelance, labelKey: 'freelance.title' },
    { to: ROUTES.playground, labelKey: 'playground.title' },
    ...(signedIn
      ? [
          { to: ROUTES.compose, labelKey: 'compose.title' },
          { to: ROUTES.create, labelKey: 'create.title' },
          { to: ROUTES.messages, labelKey: 'messages.open' },
          { to: ROUTES.miniAi, labelKey: 'nav.miniAi' },
          { to: ROUTES.streak, labelKey: 'nav.streak' },
          { to: ROUTES.notifications, labelKey: 'notifications.open' },
          { to: ROUTES.settingsAccount, labelKey: 'settings.title' },
        ]
      : []),
  ];

  return (
    <header className="bsdc-app-bar bsdc-glass-elevated fab-safe-top">
      <div className="fab-container flex h-app-bar items-center gap-1 sm:gap-2">
        <PrefetchLink
          to={ROUTES.home}
          className="fab-tap flex shrink-0 items-center rounded-lg px-1"
        >
          <Logo variant="mark" className="h-8 w-8 sm:hidden" title={t('common.brand')} />
          <Logo variant="full" className="hidden h-9 sm:block" title={t('common.brandFull')} />
        </PrefetchLink>

        <nav
          aria-label={t('a11y.primaryNavigation')}
          className="ms-2 hidden min-w-0 flex-1 xl:block"
        >
          <ul className="flex items-center gap-1">
            {NAV_ITEMS.slice(0, 3).map((item) => (
              <li key={item.to} className="shrink-0">
                <PrefetchNavLink
                  to={item.to}
                  end={item.to === ROUTES.home}
                  className={({ isActive }) =>
                    cn(
                      'fab-tap inline-flex h-10 items-center rounded-full px-3.5 text-sm font-semibold transition-all duration-200',
                      isActive
                        ? 'bg-surface-2 text-green-700 ring-1 ring-green-500/25'
                        : 'text-muted hover:bg-surface/80 hover:text-text',
                    )
                  }
                >
                  {t(item.labelKey)}
                </PrefetchNavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ms-auto flex shrink-0 items-center gap-0.5">
          <IconButton
            label={t('a11y.primaryNavigation')}
            icon={<Menu size={20} />}
            aria-expanded={navigationOpen}
            aria-haspopup="dialog"
            onClick={() => setNavigationOpen(true)}
          />
          {signedIn ? (
            <PrefetchLink
              className="hidden sm:block"
              to={ROUTES.compose}
              aria-label={t('compose.title')}
              title={t('compose.title')}
            >
              <span className="fab-tap inline-flex h-11 w-11 items-center justify-center rounded-full text-text hover:bg-surface-2">
                <PenSquare size={20} aria-hidden="true" />
              </span>
            </PrefetchLink>
          ) : null}
          {/* The directories: an event, a job, a gig, a project, a group. On a
              phone this lives in the bottom bar, so the icon stays off it. */}
          {signedIn ? (
            <PrefetchLink
              to={ROUTES.create}
              aria-label={t('create.title')}
              title={t('create.title')}
              className="hidden sm:block"
            >
              <span className="fab-tap inline-flex h-11 w-11 items-center justify-center rounded-full text-text hover:bg-surface-2">
                <PlusCircle size={20} aria-hidden="true" />
              </span>
            </PrefetchLink>
          ) : null}
          {/* Visible from md: at sm (480px in this config) the trigger crowds
              the header past its width; the hamburger carries the same region
              block below that. */}
          <RegionMenu className="hidden md:block" />
          {signedIn ? (
            <div className="hidden min-[360px]:block">
              <MessagesLink />
            </div>
          ) : null}
          {signedIn ? <NotificationBell /> : null}
          <IconButton
            label={t('a11y.openCommandPalette')}
            icon={<Search size={20} />}
            onClick={() => setCommandPaletteOpen(true)}
          />
          <LanguageToggle className="hidden sm:inline-flex" />
          <AccountMenu />
        </div>
      </div>
      <Modal
        open={navigationOpen}
        onClose={closeNavigation}
        title={t('a11y.primaryNavigation')}
        closeLabel={t('common.close')}
      >
        <div className="mb-2 flex items-center gap-2 sm:hidden">
          <LanguageToggle />
        </div>
        <nav aria-label={t('a11y.primaryNavigation')}>
          <ul className="grid gap-1 sm:grid-cols-2">
            {menuItems.map((item) => (
              <li key={item.to}>
                <PrefetchNavLink
                  to={item.to}
                  end={item.to === ROUTES.home}
                  onClick={closeNavigation}
                  className={({ isActive }) =>
                    cn(
                      'fab-tap flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-semibold',
                      isActive ? 'bg-surface-2 text-green-700' : 'text-text hover:bg-surface-2',
                    )
                  }
                >
                  {t(item.labelKey)}
                </PrefetchNavLink>
              </li>
            ))}
          </ul>
          {/* Local commerce sits in its own labelled block, never in the
              flat list: the top level of this menu stays global. */}
          <RegionMenuSection onNavigate={closeNavigation} />
        </nav>
      </Modal>
    </header>
  );
}

/** Bell with an unread count; the count polls quietly in the background. */
function NotificationBell() {
  const { t } = useTranslation();
  const unread = useUnreadNotificationCount();

  return (
    <PrefetchLink
      to={ROUTES.notifications}
      aria-label={t('notifications.open')}
      title={t('notifications.open')}
      className="relative"
    >
      <span className="fab-tap inline-flex h-11 w-11 items-center justify-center rounded-full text-text hover:bg-surface-2">
        <Bell size={20} aria-hidden="true" />
      </span>
      {unread > 0 ? (
        <span className="bsdc-badge-pop absolute end-1 top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold leading-4 text-on-primary shadow-sm">
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </PrefetchLink>
  );
}

/** Messenger entry point with its own unread badge. */
function MessagesLink() {
  const { t } = useTranslation();
  const unread = useUnreadMessageCount();

  return (
    <PrefetchLink
      to={ROUTES.messages}
      aria-label={t('messages.open')}
      title={t('messages.open')}
      className="relative"
    >
      <span className="fab-tap inline-flex h-11 w-11 items-center justify-center rounded-full text-text hover:bg-surface-2">
        <MessageSquare size={20} aria-hidden="true" />
      </span>
      {unread > 0 ? (
        <span className="bsdc-badge-pop absolute end-1 top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold leading-4 text-on-primary shadow-sm">
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </PrefetchLink>
  );
}
