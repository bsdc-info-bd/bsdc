/**
 * Catalog routes. Thin on purpose: validate, delegate, respond.
 *
 * Read endpoints are public so a visitor can browse before creating an account,
 * which matters in a market where the first interaction is often a shared link.
 */
import { badRequest, json, param, type RouteContext } from '@undal/shared-edge';
import { z } from 'zod';
import { getStore, listCategories, listMenu, listStores } from '../services/catalog.js';
import type { Deps } from '../deps.js';

const StoresQuery = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  categoryId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export function catalogRoutes(deps: Deps) {
  return {
    categories: async ({ }: RouteContext) =>
      json({ data: await listCategories(deps.service) }, { cacheSeconds: 60 }),

    stores: async ({ url }: RouteContext) => {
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
      return json({ data: await listStores(deps.service, parsed.data) }, { cacheSeconds: 30 });
    },

    store: async (context: RouteContext) =>
      json(await getStore(deps.service, param(context, 'id'))),

    menu: async (context: RouteContext) =>
      json({
        data: await listMenu(deps.service, param(context, 'id'), {
          ...(context.url.searchParams.get('categoryId')
            ? { categoryId: context.url.searchParams.get('categoryId') as string }
            : {}),
        }),
      }),
  };
}
