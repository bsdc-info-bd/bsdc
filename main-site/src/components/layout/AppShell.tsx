import { lazy, Suspense, useEffect, useState } from 'react';
import { Outlet, ScrollRestoration, useLocation } from 'react-router-dom';
import { VerifyEmailBanner } from '@/components/auth/VerifyEmailBanner';
import { useAlertIslandStore } from '@/lib/alerts/smart-alerts';
import { cn } from '@/lib/cn';
import { chromeFor } from '@/lib/layout/chrome';
import { useOrderAlarmStore } from '@/lib/mk/order-alarm';
import { ActivitySheet } from '@/components/personalization/ActivitySheet';
import { useCommandPaletteHotkey } from '@/hooks/use-command-palette-hotkey';
import { useNotificationRealtime } from '@/hooks/use-notification-realtime';
import { usePublishPresence } from '@/hooks/use-presence';
import { useStaleBuildRecovery } from '@/hooks/use-stale-build-recovery';
import { prefetchPrimaryRoutes } from '@/lib/perf/route-prefetch';
import { useDeviceTimezoneSync } from '@/hooks/use-member-insights';
import { useUiStore } from '@/store/ui-store';
import { AppBar } from './AppBar';
import { BottomNav } from './BottomNav';
import { Footer } from './Footer';
import { RouteProgress } from './RouteProgress';
import { SkipLink } from './SkipLink';

/**
 * The application shell: skip link, app bar, route progress, main region,
 * footer, mobile tab bar, command palette and toasts.
 * Bottom padding reserves space for the mobile tab bar so content never hides.
 *
 * Not every route gets all of it. `chromeFor` decides, and a conversation
 * thread is the route that asks for none: it is a room with its own header,
 * its own scrolling and its own composer, and the site's furniture around it
 * is what makes a chat on a phone feel like a web page that happens to have a
 * chat in it.
 */
const CommandPalette = lazy(() =>
  import('./CommandPalette').then((module) => ({ default: module.CommandPalette })),
);

/**
 * The toast host is not part of the first screen.
 *
 * It pulls in the toast library — ~28 kB that nothing on the page uses until
 * something has gone right or wrong — so it is a chunk of its own, rendered
 * as soon as the browser has finished with the page it is showing.
 */
const Toaster = lazy(() =>
  import('@/design-system/Toaster').then((module) => ({ default: module.Toaster })),
);

const SmartAlertIsland = lazy(() =>
  import('@/components/alerts/SmartAlertIsland').then((module) => ({
    default: module.SmartAlertIsland,
  })),
);

const VendorOrderAlarmOverlay = lazy(() =>
  import('@/components/mk/vendor/VendorOrderAlarmOverlay').then((module) => ({
    default: module.VendorOrderAlarmOverlay,
  })),
);

export function AppShell() {
  useCommandPaletteHotkey();
  useNotificationRealtime();
  usePublishPresence();
  useDeviceTimezoneSync();
  // A tab left open across a deploy asks for chunks that build no longer has.
  // Recover there, before the router can turn a click into an error screen.
  useStaleBuildRecovery();
  // Warm the tab-bar destinations during idle time (once, Save-Data aware)
  // so the likeliest next navigation never waits on a chunk round trip.
  useEffect(() => {
    return prefetchPrimaryRoutes(window.location.pathname);
  }, []);
  const chrome = chromeFor(useLocation().pathname);
  // Gate heavy overlay chunks (CommandPalette ~50 kB, SmartAlertIsland + framer-motion
  // ~114 kB, VendorOrderAlarmOverlay) until first activation so public pages never pay
  // unused-JS parse/hydration cost on initial load.
  const commandPaletteOpen = useUiStore((state) => state.commandPaletteOpen);
  const hasAlerts = useAlertIslandStore((state) => state.queue.length > 0);
  const alarmRinging = useOrderAlarmStore((state) => state.ringing);
  const [commandPaletteMounted, setCommandPaletteMounted] = useState(commandPaletteOpen);
  const [alertsMounted, setAlertsMounted] = useState(hasAlerts);

  useEffect(() => {
    if (commandPaletteOpen) setCommandPaletteMounted(true);
  }, [commandPaletteOpen]);

  useEffect(() => {
    if (hasAlerts) setAlertsMounted(true);
  }, [hasAlerts]);

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <SkipLink />
      <RouteProgress />
      {chrome.appBar ? <AppBar /> : null}
      <VerifyEmailBanner />
      <main
        id="main"
        tabIndex={-1}
        className={cn(
          'flex-1',
          // The footer starts below the fold on every page that has one. Without
          // this it began wherever the first paint of the content ended — right
          // under the hero while the feed was still loading — and then moved by
          // the height of everything that arrived, which is the single largest
          // layout shift the site had (0.43, measured at the footer).
          chrome.footer ? 'min-h-[100dvh]' : 'min-h-0',
          chrome.tabBarPadding ? 'pb-[calc(var(--bsdc-bottom-nav-h)+1rem)] md:pb-6' : 'pb-0',
        )}
      >
        <Outlet />
      </main>
      {chrome.footer ? <Footer /> : null}
      {chrome.bottomNav ? <BottomNav /> : null}
      <ActivitySheet />
      {commandPaletteMounted || commandPaletteOpen ? (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <Toaster />
      </Suspense>
      {alertsMounted || hasAlerts ? (
        <Suspense fallback={null}>
          <SmartAlertIsland />
        </Suspense>
      ) : null}
      {alarmRinging ? (
        <Suspense fallback={null}>
          <VendorOrderAlarmOverlay />
        </Suspense>
      ) : null}
      <ScrollRestoration />
    </div>
  );
}
