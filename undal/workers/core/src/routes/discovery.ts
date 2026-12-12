/**
 * Discovery over HTTP — R44g, `0199`.
 *
 *   GET  /discover            the search a customer types, filters included   (public)
 *   GET  /discover/suggest     prefix suggestions for the typing field          (public)
 *   GET  /admin/search-gaps    what people typed and did not find              (admin)
 *
 * ### Four decisions
 *
 *   * **`/discover` is public.** Discovery is what brings a person to the app before they have
 *     an account, and a search wall behind sign-in is a search nobody runs. It reads only
 *     approved stores and available dishes, and it writes nothing but an anonymous log row.
 *   * **The log is written by the route, not by the search.** `?log=0` exists for the app's
 *     suggestion preview and for tests; a client cannot otherwise turn it off, and that matters
 *     because the log is the catalogue team's only demand signal.
 *   * **The gap report is admin-only.** "What customers wanted and we did not have" is
 *     commercially sensitive: a competitor with that list knows exactly what to open next.
 *   * **A short prefix is answered with an empty list and no round trip**, because a suggestion
 *     field fires on every keystroke and the first one is always a single character.
 */
import { badRequest, json, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import {
  GAPS_DAYS_MAX,
  SEARCH_LIMIT_MAX,
  SUGGEST_LIMIT_MAX,
  discover,
  gaps,
  suggest,
} from '@undal/shared-ops/discovery';

const DiscoverQuery = z.object({
  q: z.string().trim().max(120).default(''),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(SEARCH_LIMIT_MAX).default(20),
  /** `0` disables the anonymous log. The app sends it only for its own preview requests. */
  log: z.enum(['0', '1']).default('1'),
});

const SuggestQuery = z.object({
  q: z.string().trim().max(60).default(''),
  limit: z.coerce.number().int().min(1).max(SUGGEST_LIMIT_MAX).default(8),
});

const GapQuery = z.object({
  days: z.coerce.number().int().min(1).max(GAPS_DAYS_MAX).default(7),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

function params(context: RouteContext): Record<string, string> {
  return Object.fromEntries(new URL(context.request.url).searchParams);
}

export function discoveryRoutes(deps: Deps) {
  // Read per handler: the registry builds this router against a sentinel deps to enumerate
  // routes, and touching a client here would make listing them need a database.
  const db = () => deps.service;

  return {
    /**
     * The search.
     *
     * `private, max-age=30` rather than `no-store`: the same query from the same person within
     * half a minute is the retry case, and the ranking changes when a kitchen 86s a dish — a
     * minute-old page is a page that can offer a dish that just ran out.
     */
    search: async (context: RouteContext): Promise<Response> => {
      const parsed = DiscoverQuery.safeParse(params(context));
      if (!parsed.success) {
        throw badRequest(
          'that search is not valid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const result = await discover(db(), {
        query: parsed.data.q,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        limit: parsed.data.limit,
        log: parsed.data.log === '1',
      });
      return json(result, { headers: { 'cache-control': 'private, max-age=30' } });
    },

    /** Suggestions while typing. Never cached by a proxy: it is keyed on the auth-less URL. */
    suggest: async (context: RouteContext): Promise<Response> => {
      const parsed = SuggestQuery.safeParse(params(context));
      if (!parsed.success) throw badRequest('that suggestion request is not valid');
      const result = await suggest(db(), parsed.data.q, parsed.data.limit);
      return json(result, { headers: { 'cache-control': 'private, max-age=30' } });
    },

    /** The demand report. Admin only; commercial, so never cached by anything shared. */
    gaps: async (context: RouteContext): Promise<Response> => {
      const parsed = GapQuery.safeParse(params(context));
      if (!parsed.success) throw badRequest('days must be 1 to 90 and limit 1 to 100');
      const result = await gaps(db(), { days: parsed.data.days, limit: parsed.data.limit });
      return json(result, { headers: { 'cache-control': 'no-store' } });
    },
  };
}
