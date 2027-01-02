/**
 * Every address the single-page application answers, written the way the
 * route table in App.tsx writes it. A `:name` segment matches exactly one path
 * segment. `:handle` is the bare member permalink and is matched last.
 *
 * The middleware uses this to tell a real page from an address that is not one,
 * so the second kind can be answered with a 404 instead of the site's home page
 * description. `app-routes.test.ts` reads App.tsx and fails if this list and the
 * router disagree, so the two cannot drift apart silently.
 */
export const APP_ROUTES: readonly string[] = [
  '/',
  '/about',
  '/guidelines',
  '/privacy',
  '/terms',
  '/account-deletion',
  '/access-restricted',
  '/contact',
  '/system-check',
  '/auth/login',
  '/auth/signup',
  '/auth/reset',
  '/auth/verify',
  '/onboarding',
  '/settings',
  '/settings/:panel',
  '/compose',
  '/create',
  '/projects/:slug/edit',
  '/compose/:postId',
  '/notifications',
  '/mini-ai',
  '/streak',
  '/bookmarks',
  '/saved',
  '/gallery',
  '/trash',
  '/messages',
  '/messages/:id',
  '/notices',
  '/news',
  '/ads',
  '/admin',
  '/admin/plugins',
  '/admin/analytics',
  '/admin/reports',
  '/admin/moderation',
  '/moderation',
  '/u/moderation',
  '/u/moderation/:date/:id',
  '/admin/people',
  '/vendor',
  '/vendor/products',
  '/vendor/orders',
  '/vendor/payouts',
  '/vendor/apply',
  '/vendor/console',
  '/admin/marketplace',
  '/admin/ads',
  // The paid verified badge. The ladder and its questions and answers are public
  // and worth indexing — a visitor who cannot see the price cannot decide to pay
  // it — while everything under it that belongs to one member is private.
  '/verified',
  '/verified/help',
  '/verified/apply',
  '/verified/status',
  '/verified/history',
  '/verified/renew',
  '/verified/analytics',
  '/admin/badge',
  '/admin/badge/review/:id',
  '/admin/badge/stats',
  '/marketplace',
  '/marketplace/shop/:slug',
  '/marketplace/vendor/:slug',
  '/marketplace/product/:id',
  '/marketplace/cart',
  '/marketplace/checkout/:slug',
  '/marketplace/orders',
  '/groups',
  '/g/:slug',
  '/g/:slug/c/:channelSlug',
  '/events',
  '/events/:slug',
  '/jobs',
  '/jobs/:slug',
  '/jobs/:slug/applications',
  '/jobs/my-applications',
  '/freelance',
  '/freelance/:slug',
  '/freelance/:slug/proposals',
  '/projects',
  '/projects/:slug',
  '/playground',
  '/search',
  '/shop',
  '/shop/:slug',
  '/cart',
  '/checkout',
  '/orders',
  '/learn',
  '/learn/:slug',
  '/tips',
  '/tips/:slug',
  '/verify',
  '/verify/:code',
  '/p/:slug/comments/:commentId',
  '/p/:slug',
  '/tags',
  '/tag/:slug',
  '/tag/:slug/:sort',
  // The automatic achievement system: catalog, one document per badge,
  // the ranking board and the weekly digest — all public and indexed.
  '/badges',
  '/badge/:slug',
  '/leaderboard',
  '/digest',
  '/u/:uid',
];

/** The bare member permalink: /username, which the app also accepts as /@username. */
export const HANDLE_ROUTE = '/:handle';

export type RouteMatch =
  | { kind: 'static'; path: string }
  | { kind: 'param'; pattern: string }
  | { kind: 'handle'; handle: string };

function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

function isParam(segment: string): boolean {
  return segment.startsWith(':');
}

function matchesPattern(pattern: string, pathname: string): boolean {
  const want = segmentsOf(pattern);
  const have = segmentsOf(pathname);
  if (want.length !== have.length) return false;
  return want.every(
    (segment, index) =>
      isParam(segment) || segment.toLowerCase() === (have[index] ?? '').toLowerCase(),
  );
}

/**
 * What the application would render for this pathname, or null when no route
 * in the application answers it. Static pages win over parameterised ones, and a
 * single segment that no other route claims is treated as a member handle.
 */
export function matchAppRoute(pathname: string): RouteMatch | null {
  const normalised = pathname.length > 1 ? pathname.replace(/\/+$/, '') : '/';
  for (const route of APP_ROUTES) {
    if (
      !route.split('/').some((segment) => isParam(segment)) &&
      matchesPattern(route, normalised)
    ) {
      return { kind: 'static', path: route };
    }
  }
  for (const route of APP_ROUTES) {
    if (route.split('/').some((segment) => isParam(segment)) && matchesPattern(route, normalised)) {
      return { kind: 'param', pattern: route };
    }
  }
  const segments = segmentsOf(normalised);
  if (segments.length === 1) {
    const handle = (segments[0] ?? '').replace(/^@/, '');
    if (handle.length > 0) return { kind: 'handle', handle };
  }
  return null;
}

const NOINDEX_PREFIXES: readonly string[] = [
  '/messages',
  '/settings',
  '/notifications',
  '/mini-ai',
  '/streak',
  '/bookmarks',
  '/saved',
  '/gallery',
  '/trash',
  '/history',
  '/ads',
  '/vendor',
  '/checkout',
  '/cart',
  '/orders',
  '/compose',
  '/create',
  '/onboarding',
  '/admin',
  '/offline',
  '/access-restricted',
  '/api',
  '/auth',
  '/search',
  '/system-check',
  '/moderation',
  '/u',
  // Each private badge page on its own, and deliberately not '/verified': that
  // prefix would noindex the price list and the questions and answers too, which
  // are the two pages somebody deciding whether to pay needs to be able to find.
  '/verified/apply',
  '/verified/status',
  '/verified/history',
  '/verified/renew',
  '/verified/analytics',
];

/**
 * True when an edge request hits a private, utility, or parameterised noindex
 * route that has no prerendered HTML file and would otherwise inherit the home
 * shell's `index,follow` metadata.
 */
export function isEdgeNoindexPath(pathname: string): boolean {
  const normalised = pathname.length > 1 ? pathname.toLowerCase().replace(/\/+$/, '') : '/';
  if (
    NOINDEX_PREFIXES.some((prefix) => normalised === prefix || normalised.startsWith(`${prefix}/`))
  ) {
    return true;
  }
  if (/^\/[^/]+\/[^/]+\/edit$/.test(normalised)) return true;
  if (/^\/verify\/[^/]+$/.test(normalised)) return true;
  return false;
}
