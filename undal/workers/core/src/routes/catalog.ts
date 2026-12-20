/**
 * Catalog routes. Thin on purpose: validate, delegate, respond.
 *
 * Read endpoints are public so a visitor can browse before creating an account,
 * which matters in a market where the first interaction is often a shared link.
 */
import { badRequest, json, param, type RouteContext } from '@undal/shared-edge';
import { StoreTypeSchema } from '@undal/shared-types';
import { z } from 'zod';
import {
  categoryCounts,
  getStore,
  getStorePage,
  listCategories,
  listMenu,
  listStores,
} from '@undal/shared-ops/catalog';
import type { Deps } from '../deps.js';

const StoresQuery = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  /*
   * A category is named by uuid **or** slug. The browse pages are prerendered
   * per slug and each one's only live query is this route, so demanding a uuid
   * here meant twenty-four category pages that all answered 400 — green build,
   * green tests, and a customer who reached them from a search result saw the
   * retry state. `undal.category_id_from()` (0176) resolves either spelling.
   */
  categoryId: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[0-9a-fA-F-]{36}$|^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'expected a category id or slug')
    .optional(),
  type: StoreTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(10_000).optional(),
}).refine((q) => (q.lat === undefined) === (q.lng === undefined), 'provide both coordinates');

export function catalogRoutes(deps: Deps) {
  return {
    /**
     * The category rail.
     *
     * `?counts=1` adds the live approved-store count per category, which the home
     * screen shows beside each rail entry ("Biryani · 12"). It is one extra
     * grouped query, not one per category.
     */
    categories: async ({ url }: RouteContext) => {
      const categories = await listCategories(deps.service);
      if (url.searchParams.get('counts') !== '1') {
        return json({ data: categories }, { cacheSeconds: 60 });
      }
      const counts = await categoryCounts(deps.service);
      return json(
        { data: categories.map((category) => ({ ...category, itemCount: counts.get(category.id) ?? 0 })) },
        { cacheSeconds: 60 },
      );
    },

    stores: async ({ url, auth }: RouteContext) => {
      for (const key of ['lat', 'lng']) {
        if (url.searchParams.getAll(key).length > 1 || url.searchParams.get(key) === '') throw badRequest('invalid store coordinates');
      }
      const parsed = StoresQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) {
        throw badRequest(
          'invalid store query',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      /*
       * The caller's uid goes into the query for stage 7 only, and the response
       * is `private` when there is one: two customers see different rankings, so
       * a shared cache serving one of them to the other would leak an ordering
       * that is already personal. Signed out, the list is identical for everyone
       * and stays cacheable.
       */
      const page = await listStores(deps.service, {
        ...parsed.data,
        ...(auth?.uid ? { uid: auth.uid } : {}),
      });
      return json(page, auth?.uid || parsed.data.lat !== undefined || parsed.data.lng !== undefined ? { private: true } : { cacheSeconds: 30 });
    },

    store: async (context: RouteContext) =>
      json(await getStore(deps.service, param(context, 'id'))),

    /** The store page: detail + menu grouped into sections, in one request. */
    storePage: async (context: RouteContext) =>
      json(await getStorePage(deps.service, param(context, 'id')), { cacheSeconds: 30 }),

    menu: async (context: RouteContext) => {
      const categoryId = context.url.searchParams.get('categoryId');
      const includeUnavailable = context.url.searchParams.get('all') === '1';
      return json({
        data: await listMenu(deps.service, param(context, 'id'), {
          ...(categoryId ? { categoryId } : {}),
          includeUnavailable,
        }),
      });
    },
  };
}
