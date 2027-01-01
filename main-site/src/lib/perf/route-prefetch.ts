/**
 * Intent-based route prefetching.
 *
 * Every route component is a `React.lazy` chunk (see `src/App.tsx`), so a
 * navigation click pays a network round trip before React can even start
 * rendering the destination. This module buys that round trip back:
 *
 * - **Intent** — hovering, focusing or touch-starting a navigation link
 *   starts the destination chunk immediately, while the user is still
 *   deciding. By click time the module is parsed and the lazy boundary
 *   resolves in the same frame.
 * - **Idle** — once the shell has painted, `prefetchPrimaryRoutes` warms the
 *   primary destinations (the tab bar's set) one chunk at a time during
 *   browser idle time, so the most likely next navigation is instant even
 *   without hover (touch devices have no hover to exploit).
 *
 * Discipline matters more than enthusiasm: a prefetch that crowds out the
 * current page's own assets trades one slow page for another. So idle work
 * never runs under Save-Data or on slow-2g/2g connections, runs strictly
 * one chunk at a time, and never refetches a chunk already warm. Intent
 * work respects Save-Data too — the signal is strong, but the user has
 * explicitly asked for less data.
 *
 * Loader specifiers below are the exact module paths `App.tsx` lazy-loads;
 * Vite resolves both to the same chunk, and `route-prefetch.test.ts` pins
 * that parity so the registry cannot silently drift from the router.
 */

export type PrefetchTrigger = 'intent' | 'idle';

export interface PrefetchConnection {
  readonly saveData?: boolean | undefined;
  readonly effectiveType?: string | undefined;
}

type RouteLoader = () => Promise<unknown>;

/** Destination path pattern → the same lazy import the router uses. */
export const ROUTE_LOADERS: Readonly<Record<string, RouteLoader>> = {
  '/': () => import('@/routes/HomePage'),
  '/about': () => import('@/routes/AboutPage'),
  '/marketplace': () => import('@/routes/MarketplacePage'),
  '/jobs': () => import('@/routes/JobsPage'),
  '/freelance': () => import('@/routes/FreelancePage'),
  '/projects': () => import('@/routes/ProjectsPage'),
  '/learn': () => import('@/routes/LearnPage'),
  '/groups': () => import('@/routes/GroupsPage'),
  '/events': () => import('@/routes/EventsPage'),
  '/messages': () => import('@/routes/MessagesPage'),
  '/notifications': () => import('@/routes/NotificationsPage'),
  '/bookmarks': () => import('@/routes/BookmarksPage'),
  '/search': () => import('@/routes/SearchPage'),
  '/create': () => import('@/routes/CreatePage'),
  '/compose': () => import('@/routes/ComposePage'),
  '/tags': () => import('@/routes/TagsPage'),
  '/playground': () => import('@/routes/PlaygroundPage'),
  '/gallery': () => import('@/routes/GalleryPage'),
  '/saved': () => import('@/routes/SavedOpportunitiesPage'),
  '/badges': () => import('@/routes/BadgesPage'),
  '/leaderboard': () => import('@/routes/LeaderboardPage'),
  '/digest': () => import('@/routes/DigestPage'),
  '/p/:slug': () => import('@/routes/PostPage'),
  '/g/:slug': () => import('@/routes/GroupPage'),
  '/tag/:slug': () => import('@/routes/TagPage'),
  '/jobs/:slug': () => import('@/routes/JobPage'),
  '/freelance/:slug': () => import('@/routes/GigPage'),
  '/projects/:slug': () => import('@/routes/ProjectPage'),
  '/learn/:slug': () => import('@/routes/CoursePage'),
  '/events/:slug': () => import('@/routes/EventPage'),
  '/marketplace/product/:id': () => import('@/routes/MarketProductPage'),
  '/marketplace/shop/:slug': () => import('@/routes/MarketShopPage'),
  '/marketplace/vendor/:slug': () => import('@/routes/MarketVendorDetailsPage'),
  '/badge/:slug': () => import('@/routes/BadgeDetailPage'),
  '/u/:uid': () => import('@/routes/ProfilePage'),
  '/:handle': () => import('@/routes/ProfilePage'),
};

/** The tab-bar set warmed during idle time, in tap-likelihood order. */
export const PRIMARY_PREFETCH_PATHS: readonly string[] = [
  '/marketplace',
  '/jobs',
  '/freelance',
  '/projects',
  '/learn',
  '/groups',
  '/events',
  '/messages',
  '/notifications',
  '/search',
];

function segmentsOf(pathname: string): string[] {
  return pathname.split('/').filter((segment) => segment.length > 0);
}

function patternMatches(pattern: string, pathname: string): boolean {
  const patternSegments = segmentsOf(pattern);
  const pathSegments = segmentsOf(pathname);
  if (patternSegments.length !== pathSegments.length) return false;
  return patternSegments.every(
    (segment, index) => segment.startsWith(':') || segment === pathSegments[index],
  );
}

/**
 * The registry key a pathname prefetches through, or null when no chunk is
 * registered for it. Exact static paths win over parameter patterns, and
 * more specific patterns (more literal segments) win over generic ones —
 * so `/jobs/x` resolves to the job page, never to the `/:handle` profile.
 */
export function prefetchKeyFor(
  pathname: string,
  loaders: Readonly<Record<string, RouteLoader>> = ROUTE_LOADERS,
): string | null {
  const clean = pathname.split(/[?#]/)[0] ?? '';
  if (clean === '') return null;
  if (clean in loaders) return clean;
  let best: string | null = null;
  let bestScore = -1;
  for (const pattern of Object.keys(loaders)) {
    if (!pattern.includes(':')) continue;
    if (!patternMatches(pattern, clean)) continue;
    const score = segmentsOf(pattern).filter((segment) => !segment.startsWith(':')).length;
    if (score > bestScore) {
      best = pattern;
      bestScore = score;
    }
  }
  return best;
}

function browserConnection(): PrefetchConnection | null {
  if (typeof navigator === 'undefined') return null;
  const connection = (navigator as Navigator & { connection?: PrefetchConnection }).connection;
  return connection ?? null;
}

/**
 * Whether prefetching may spend data right now. Idle warmth is a luxury and
 * yields to Save-Data and 2g-class connections; intent (hover/focus/touch)
 * is a user signal and only yields to Save-Data.
 */
export function prefetchAllowed(
  trigger: PrefetchTrigger,
  connection: PrefetchConnection | null | undefined = browserConnection(),
): boolean {
  if (!connection) return true;
  if (connection.saveData === true) return false;
  if (
    trigger === 'idle' &&
    (connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g')
  ) {
    return false;
  }
  return true;
}

export interface RoutePrefetcher {
  /** Start warming a pathname's chunk. True when started or already warm. */
  prefetch(pathname: string, trigger?: PrefetchTrigger): boolean;
  has(pathname: string): boolean;
  resetForTests(): void;
}

/**
 * A prefetcher over a loader registry. Production uses the module-level
 * instance over `ROUTE_LOADERS`; tests construct their own with fake
 * loaders so no real chunk graph loads in a test environment.
 */
export function createRoutePrefetcher(
  loaders: Readonly<Record<string, RouteLoader>>,
  connection: () => PrefetchConnection | null = browserConnection,
): RoutePrefetcher {
  const warm = new Set<string>();
  return {
    prefetch(pathname, trigger = 'intent') {
      const key = prefetchKeyFor(pathname, loaders);
      if (key === null || warm.has(key)) return key !== null;
      if (!prefetchAllowed(trigger, connection())) return false;
      warm.add(key);
      // A failed chunk fetch must never surface as an unhandled rejection —
      // and must not stay "warm", so a later real navigation retries it and
      // the router's own lazy loader reports honestly if the network is gone.
      void loaders[key]?.().catch(() => {
        warm.delete(key);
      });
      return true;
    },
    has(pathname) {
      const key = prefetchKeyFor(pathname, loaders);
      return key !== null && warm.has(key);
    },
    resetForTests() {
      warm.clear();
    },
  };
}

/** The production prefetcher every navigation surface shares. */
export const routePrefetcher: RoutePrefetcher = createRoutePrefetcher(ROUTE_LOADERS);

/** Warm one destination on user intent (hover / focus / touch-start). */
export function prefetchRoute(pathname: string): boolean {
  return routePrefetcher.prefetch(pathname, 'intent');
}

/** Whether a destination's chunk is already warm. */
export function isRoutePrefetched(pathname: string): boolean {
  return routePrefetcher.has(pathname);
}

/** Test hook: forget every warmed chunk. */
export function resetRoutePrefetchForTests(): void {
  routePrefetcher.resetForTests();
}

interface IdleScheduler {
  schedule(callback: () => void): () => void;
}

function defaultScheduler(): IdleScheduler {
  return {
    schedule(callback) {
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        const handle = window.requestIdleCallback(callback, { timeout: 2_500 });
        return () => window.cancelIdleCallback(handle);
      }
      const handle = setTimeout(callback, 1_200);
      return () => clearTimeout(handle);
    },
  };
}

/**
 * Warm the primary destinations during idle time, one chunk at a time.
 * Sequential on purpose: parallel prefetching five chunks at once competes
 * with the page the user is actually reading. Returns a cancel function;
 * a no-op when the connection forbids idle spending or scheduling is
 * unavailable (SSR, tests without a window).
 */
export function prefetchPrimaryRoutes(
  currentPathname: string,
  scheduler: IdleScheduler = defaultScheduler(),
  loaders: Readonly<Record<string, RouteLoader>> = ROUTE_LOADERS,
  prefetcher: RoutePrefetcher = routePrefetcher,
): () => void {
  if (!prefetchAllowed('idle')) return () => undefined;
  if (typeof window === 'undefined' && typeof setTimeout === 'undefined') {
    return () => undefined;
  }
  let cancelled = false;
  const cancelSchedule = scheduler.schedule(() => {
    void (async () => {
      for (const path of PRIMARY_PREFETCH_PATHS) {
        if (cancelled) return;
        if (path === currentPathname) continue;
        const key = prefetchKeyFor(path, loaders);
        if (key === null || prefetcher.has(path)) continue;
        prefetcher.prefetch(path, 'idle');
        // One chunk per idle slice: yield so the current page keeps the
        // main thread and the network to itself between loads.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      }
    })();
  });
  return () => {
    cancelled = true;
    cancelSchedule();
  };
}
