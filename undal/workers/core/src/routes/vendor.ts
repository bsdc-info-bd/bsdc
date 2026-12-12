/**
 * Vendor and admin routes for stores, menus, categories, KYC and uploads.
 *
 * These are the write side of the catalog. The read side (`routes/catalog.ts`)
 * is public and cacheable; everything here is authenticated, mostly
 * role-gated, and never cached.
 *
 * The pattern is uniform and deliberate: validate in the route, delegate to a
 * service that owns the database, return the object the client should render.
 * No route calls PostgREST directly.
 */
import {
  badRequest,
  forbidden,
  json,
  param,
  type RouteContext,
} from '@undal/shared-edge';
import {
  CategoryInputSchema,
  KycSubmissionInputSchema,
  MenuItemDraftSchema,
  MenuVariantGroupsDraftSchema,
  StoreDraftSchema,
  type Role,
} from '@undal/shared-types';
import { z } from 'zod';
import type { Deps } from '../deps.js';
import { categoryTreeWithCounts, createCategory, deleteCategory, listAllCategories, updateCategory } from '@undal/shared-ops/categories';
import { listMenu } from '@undal/shared-ops/catalog';
import { decideKyc, latestSubmission, listSubmissions, submitKyc } from '@undal/shared-ops/kyc';
import {
  archiveMenuItem,
  createMenuItem,
  listOwnMenu,
  requireEditableStore,
  updateMenuItem,
  listVariants,
  replaceVariants,
} from '@undal/shared-ops/menu';
import {
  createStore,
  decideStore,
  getStoreRow,
  getStoreWithCategories,
  listOwnStores,
  updateStore,
} from '@undal/shared-ops/store';
import { mostRecentSaturday, vendorStatement } from '@undal/shared-ops/invoices';
import { buildUploadTarget, planUpload } from '@undal/shared-ops/upload';

/**
 * Parse a JSON body, tolerating an empty one.
 *
 * `PATCH /me`-style endpoints are called with `{}` and some clients send no body
 * at all; `request.json()` on an empty stream throws a parse error that would
 * surface as a 500.
 */
async function body(context: RouteContext): Promise<unknown> {
  const text = await context.request.text();
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

/** Who is calling, and may they act on any store. */
function caller(context: RouteContext): { uid: string; isAdmin: boolean } {
  const uid = context.auth?.uid;
  if (!uid) throw forbidden('sign in first');
  return { uid, isAdmin: (context.auth?.role as Role | null) === 'admin' };
}

const UploadInput = z.object({
  purpose: z.enum(['store_logo', 'store_cover', 'menu_item', 'avatar', 'kyc_document', 'cod_proof']),
  bytes: z.number().int().positive(),
  contentType: z.string().trim().max(80),
});

const StorePatch = StoreDraftSchema.partial();

const StoreDecisionInput = z.object({
  decision: z.enum(['approve', 'suspend']),
  reason: z.string().trim().max(500).default(''),
});

const KycDecisionInput = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).default(''),
});

export function vendorRoutes(deps: Deps) {
  return {
    /* ------------------------------- stores ------------------------------- */

    listStores: async (context: RouteContext) => {
      const { uid } = caller(context);
      return json({ data: await listOwnStores(deps.service, uid) });
    },

    createStore: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = StoreDraftSchema.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the store details are incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      const result = await createStore(deps.service, uid, parsed.data);
      // 201 with the verdict attached: a store whose hours are too short is
      // still created, and the client shows the problem inline instead of
      // throwing away everything the vendor typed.
      return json(result, { status: 201 });
    },

    /**
     * One store, with the categories it trades in.
     *
     * The categories are part of this response because a vendor editing their shopfront
     * has to see what is saved before they save again: `PATCH` with `categoryIds`
     * *replaces* the set, so a screen that could not read it would silently wipe it.
     */
    getStore: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      const store = await getStoreWithCategories(deps.service, param(context, 'id'));
      if (!isAdmin && store.owner_uid !== uid) throw forbidden('this store belongs to another account');
      return json(store);
    },

    updateStore: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = StorePatch.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the store details are incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(await updateStore(deps.service, uid, param(context, 'id'), parsed.data));
    },

    /* ------------------------------- the menu ----------------------------- */

    listMenu: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      const storeId = param(context, 'id');
      await requireEditableStore(deps.service, uid, storeId, { isAdmin });
      return json({ data: await listOwnMenu(deps.service, storeId) });
    },

    addMenuItem: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      const parsed = MenuItemDraftSchema.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the menu item is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await createMenuItem(deps.service, uid, param(context, 'id'), parsed.data, { isAdmin }),
        { status: 201 },
      );
    },

    updateMenuItem: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      const parsed = MenuItemDraftSchema.partial().safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the menu item is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await updateMenuItem(deps.service, uid, param(context, 'itemId'), parsed.data, { isAdmin }),
      );
    },

    removeMenuItem: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      return json(await archiveMenuItem(deps.service, uid, param(context, 'itemId'), { isAdmin }));
    },

    /**
     * The options of one item, as the editor loads them.
     *
     * A separate read from the menu list because the editor opens on one dish and the list
     * is paginated: a shop with 200 items should not download 200 sets of options to edit
     * one price.
     */
    listVariants: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      return json({
        data: await listVariants(deps.service, uid, param(context, 'itemId'), { isAdmin }),
      });
    },

    /**
     * Replace an item's options.
     *
     * A `PUT`, not a `PATCH`: the body is the complete set, and an option the body omits is
     * deleted. That is the only semantics a shopkeeper can predict from an edit screen, and
     * a merge would make "remove Full" impossible to express.
     */
    replaceVariants: async (context: RouteContext) => {
      const { uid, isAdmin } = caller(context);
      const parsed = MenuVariantGroupsDraftSchema.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the options are incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await replaceVariants(deps.service, uid, param(context, 'itemId'), parsed.data, { isAdmin }),
      );
    },

    /* --------------------------------- KYC -------------------------------- */

    myKyc: async (context: RouteContext) => {
      const { uid } = caller(context);
      const [latest, history] = await Promise.all([
        latestSubmission(deps.service, uid),
        listSubmissions(deps.service, uid),
      ]);
      return json({ latest, history });
    },

    submitKyc: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = KycSubmissionInputSchema.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the documents are incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(await submitKyc(deps.service, uid, parsed.data), { status: 201 });
    },

    /* ------------------------------ statements ---------------------------- */

    /**
     * The vendor's weekly statement.
     *
     * `?date=` is the Saturday that ends the week. Absent, the most recent Saturday is
     * used — a vendor opening the tab on a Tuesday wants last week's statement, not a
     * lecture about which day it is issued on.
     */
    statement: async (context: RouteContext) => {
      const { uid } = caller(context);
      const asked = context.url.searchParams.get('date');
      const date = asked ?? mostRecentSaturday(new Date());
      return json(await vendorStatement(deps.service, uid, param(context, 'id'), date));
    },

    /* ------------------------------- uploads ------------------------------ */

    /**
     * Hand the client a signed upload target.
     *
     * The bytes never come through the Worker: a 10 MB document would blow the
     * request budget and put a copy of someone's trade licence in a Cloudflare
     * log. The Worker issues credentials for a narrow purpose and the browser
     * posts the file straight to the storage host.
     */
    signUpload: async (context: RouteContext) => {
      caller(context);
      const parsed = UploadInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the upload request is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }

      // `planUpload` rejects a purpose/size/type combination before any
      // credentials are minted, so a 40 MB "KYC document" never gets a signature.
      planUpload(parsed.data);

      return json(
        await buildUploadTarget(parsed.data, {
          ...(deps.env.IMGBB_API_KEY ? { imgbbKey: deps.env.IMGBB_API_KEY } : {}),
          ...(deps.env.CLOUDINARY_CLOUD_NAME ? { cloudinaryCloud: deps.env.CLOUDINARY_CLOUD_NAME } : {}),
          ...(deps.env.CLOUDINARY_UPLOAD_PRESET
            ? { cloudinaryPreset: deps.env.CLOUDINARY_UPLOAD_PRESET }
            : {}),
          ...(deps.env.CLOUDINARY_API_KEY ? { cloudinaryApiKey: deps.env.CLOUDINARY_API_KEY } : {}),
          ...(deps.env.CLOUDINARY_API_SECRET ? { cloudinarySecret: deps.env.CLOUDINARY_API_SECRET } : {}),
        }),
      );
    },
  };
}

/**
 * Admin routes: the approval queues and the category tree.
 *
 * Every one of these is registered with `roles: ['admin']` in `index.ts`; the
 * checks here are the second line, for the service functions that tests and
 * future Workers call directly.
 */
export function adminRoutes(deps: Deps) {
  return {
    /* ------------------------------ categories ---------------------------- */

    /** The public tree, with live vendor counts per node. */
    categoryTree: async () =>
      json({ data: await categoryTreeWithCounts(deps.service) }, { cacheSeconds: 60 }),

    allCategories: async () => json({ data: await listAllCategories(deps.service) }),

    createCategory: async (context: RouteContext) => {
      const parsed = CategoryInputSchema.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the category is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(await createCategory(deps.service, parsed.data), { status: 201 });
    },

    updateCategory: async (context: RouteContext) => {
      const parsed = CategoryInputSchema.partial().safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the category is incomplete',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(await updateCategory(deps.service, param(context, 'id'), parsed.data));
    },

    deleteCategory: async (context: RouteContext) =>
      json(await deleteCategory(deps.service, param(context, 'id'))),

    /* -------------------------------- queues ------------------------------ */

    pendingStores: async () => {
      const { data } = await deps.service.select<Array<Record<string, unknown>>>('undal_stores', {
        columns:
          'id,owner_uid,type,status,name,address,phone,schedule,logo_url,cover_url,created_at',
        filter: { status: 'eq.pending' },
        order: 'created_at.asc',
        limit: 100,
      });
      return json({ data });
    },

    decideStore: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = StoreDecisionInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the decision is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await decideStore(deps.service, {
          actorUid: uid,
          storeId: param(context, 'id'),
          decision: parsed.data.decision,
          reason: parsed.data.reason,
        }),
      );
    },

    pendingKyc: async () => {
      const { data } = await deps.service.select<Array<Record<string, unknown>>>(
        'undal_kyc_submissions',
        {
          columns: 'id,uid,kind,doc_urls,status,reason,submitted_at',
          filter: { status: 'eq.pending' },
          order: 'submitted_at.asc',
          limit: 100,
        },
      );
      return json({ data });
    },

    decideKyc: async (context: RouteContext) => {
      const { uid } = caller(context);
      const parsed = KycDecisionInput.safeParse(await body(context));
      if (!parsed.success) {
        throw badRequest(
          'the decision is invalid',
          parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        );
      }
      return json(
        await decideKyc(deps.service, {
          actorUid: uid,
          submissionId: param(context, 'id'),
          decision: parsed.data.decision,
          reason: parsed.data.reason,
        }),
      );
    },

    /** A vendor's public menu, so support can see what the customer sees. */
    storeMenu: async (context: RouteContext) =>
      json({ data: await listMenu(deps.service, param(context, 'id'), { limit: 200 }) }),
  };
}
