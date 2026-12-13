/**
 * Menu writes.
 *
 * A menu item belongs to a store, and a store belongs to an account. Every
 * function here therefore takes the *caller's* uid and looks the store up rather
 * than trusting a `storeId` from the request body — the RLS policy on
 * `undal_menu_items` says the same thing, but a route that forgets to check
 * would leak a cross-tenant write on the service role, where RLS does not run.
 *
 * Two behaviours worth calling out:
 *
 *   * Archiving, not deleting. `DELETE /menu/:id` sets `available = false`.
 *     Order history references items; deleting one would either break a past
 *     invoice or cascade it, and neither is acceptable for a business record.
 *   * The item's categories are replaced, not merged, on update. "Replace" is
 *     the only semantics a client can implement without a round-trip read, and
 *     it is what the edit screen shows.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';
import {
  MenuItemDraftSchema,
  MenuVariantGroupsDraftSchema,
  type MenuItem,
  type MenuItemDraft,
  type MenuVariant,
  type MenuVariantGroup,
  type MenuVariantGroupsDraft,
} from '@undal/shared-types';
import { listMenu } from './catalog.js';
import { withVariants } from './menu-variants.js';

/**
 * The two row shapes the variant reads use.
 *
 * Declared here rather than in `catalog.ts` because `menu.ts` is the writer and needs them
 * for its replace path; `catalog.ts` owns the display read and declares its own copies of
 * the columns it selects. Two declarations of a PostgREST row is normal and cheap; one
 * shared *domain* type is what matters, and that is `MenuVariantGroup`.
 */
interface VariantGroupRow {
  id: string;
  item_id: string;
  name: string;
  required: boolean;
  position: number;
}

interface VariantRow {
  id: string;
  group_id: string;
  name: string;
  price_delta_poisha: number;
  available: boolean;
  position: number;
}
import { getStoreRow, type StoreRow } from './store.js';

/** A store the caller may edit: theirs, or any store if they are an admin. */
export async function requireEditableStore(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  options: { isAdmin?: boolean } = {},
): Promise<StoreRow> {
  const store = await getStoreRow(db, storeId);
  if (!options.isAdmin && store.owner_uid !== uid) {
    throw forbidden('this store belongs to another account');
  }
  if (store.status === 'suspended') {
    throw forbidden('a suspended store cannot be edited; contact support');
  }
  return store;
}

interface MenuRow {
  id: string;
  store_id: string;
  name: string;
  description: string;
  price_poisha: number;
  image_url: string;
  available: boolean;
  updated_at: string;
}

const MENU_COLUMNS = 'id,store_id,name,description,price_poisha,image_url,available,updated_at';

function toMenuItem(row: MenuRow, categoryIds: string[]): MenuItem {
  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    description: row.description,
    pricePoisha: row.price_poisha,
    imageUrl: row.image_url,
    available: row.available,
    categoryIds,
    // Filled by `withVariants` on the paths that read a menu for display. Empty here means
    // "no options", which is true for most items and safe for the write paths that return
    // an item immediately after a change.
    variantGroups: [],
    updatedAt: row.updated_at,
  };
}

/** Every item of a store, available or not: what the vendor's own screen needs. */
export async function listOwnMenu(db: SupabaseClient, storeId: string): Promise<MenuItem[]> {
  const { data } = await db.select<MenuRow[]>('undal_menu_items', {
    columns: MENU_COLUMNS,
    filter: { store_id: `eq.${storeId}` },
    order: 'name.asc',
    limit: 200,
  });
  return withVariants(db, await withCategories(db, data));
}

async function withCategories(db: SupabaseClient, rows: MenuRow[]): Promise<MenuItem[]> {
  if (rows.length === 0) return [];

  const { data: links } = await db.select<Array<{ item_id: string; category_id: string }>>(
    'undal_menu_item_categories',
    {
      columns: 'item_id,category_id',
      filter: { item_id: `in.(${rows.map((row) => row.id).join(',')})` },
      limit: 500,
    },
  );

  const byItem = new Map<string, string[]>();
  for (const link of links) {
    const list = byItem.get(link.item_id) ?? [];
    list.push(link.category_id);
    byItem.set(link.item_id, list);
  }

  return rows.map((row) => toMenuItem(row, byItem.get(row.id) ?? []));
}

/** Categories are a closed set: an id that does not exist is a client bug. */
async function assertCategoriesExist(db: SupabaseClient, categoryIds: string[]): Promise<void> {
  if (categoryIds.length === 0) return;

  const { data } = await db.select<Array<{ id: string }>>('undal_categories', {
    columns: 'id',
    filter: { id: `in.(${categoryIds.join(',')})`, active: 'eq.true' },
    limit: categoryIds.length,
  });

  const found = new Set(data.map((row) => row.id));
  const missing = categoryIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw badRequest('unknown category', missing.map((id) => ({ path: 'categoryIds', message: id })));
  }
}

async function linkCategories(
  db: SupabaseClient,
  itemId: string,
  categoryIds: string[],
): Promise<void> {
  await db.delete('undal_menu_item_categories', { item_id: `eq.${itemId}` });
  if (categoryIds.length === 0) return;
  await db.insert('undal_menu_item_categories', categoryIds.map((categoryId) => ({
    item_id: itemId,
    category_id: categoryId,
  })));
}

/**
 * Add an item.
 *
 * A vendor may build their menu while the store is still `pending` — that is
 * when they have the time to do it — so status is not checked here.
 */
export async function createMenuItem(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  input: MenuItemDraft,
  options: { isAdmin?: boolean } = {},
): Promise<MenuItem> {
  await requireEditableStore(db, uid, storeId, options);

  const parsed = MenuItemDraftSchema.safeParse(input);
  if (!parsed.success) {
    throw badRequest(
      'the menu item is incomplete',
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  await assertCategoriesExist(db, parsed.data.categoryIds);

  const rows = await db.insert<MenuRow[]>('undal_menu_items', {
    store_id: storeId,
    name: parsed.data.name,
    description: parsed.data.description,
    price_poisha: parsed.data.pricePoisha,
    image_url: parsed.data.imageUrl,
    available: parsed.data.available,
  });

  const row = rows[0];
  if (!row) throw conflict('the item could not be created');

  await linkCategories(db, row.id, parsed.data.categoryIds);
  return toMenuItem(row, parsed.data.categoryIds);
}

async function getItemRow(db: SupabaseClient, itemId: string): Promise<MenuRow> {
  const { data } = await db.select<MenuRow[]>('undal_menu_items', {
    columns: MENU_COLUMNS,
    filter: { id: `eq.${itemId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such menu item');
  return row;
}

export async function updateMenuItem(
  db: SupabaseClient,
  uid: string,
  itemId: string,
  input: Partial<MenuItemDraft>,
  options: { isAdmin?: boolean } = {},
): Promise<MenuItem> {
  const existing = await getItemRow(db, itemId);
  await requireEditableStore(db, uid, existing.store_id, options);

  // Merge with what is stored, then validate once: a partial update that omits
  // `description` must not be rejected for an empty description.
  const { data: currentLinks } = await db.select<Array<{ category_id: string }>>(
    'undal_menu_item_categories',
    { columns: 'category_id', filter: { item_id: `eq.${itemId}` }, limit: 10 },
  );

  const merged = MenuItemDraftSchema.safeParse({
    name: input.name ?? existing.name,
    description: input.description ?? existing.description,
    pricePoisha: input.pricePoisha ?? existing.price_poisha,
    imageUrl: input.imageUrl ?? existing.image_url,
    available: input.available ?? existing.available,
    categoryIds: input.categoryIds ?? currentLinks.map((link) => link.category_id),
  });

  if (!merged.success) {
    throw badRequest(
      'the menu item is incomplete',
      merged.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  await assertCategoriesExist(db, merged.data.categoryIds);

  const rows = await db.update<MenuRow[]>(
    'undal_menu_items',
    {
      name: merged.data.name,
      description: merged.data.description,
      price_poisha: merged.data.pricePoisha,
      image_url: merged.data.imageUrl,
      available: merged.data.available,
    },
    { id: `eq.${itemId}` },
  );

  const row = rows[0] ?? existing;
  await linkCategories(db, itemId, merged.data.categoryIds);
  return toMenuItem(row, merged.data.categoryIds);
}

/**
 * Take an item off the menu.
 *
 * Not a delete: past orders point at it, and an invoice that cannot name what
 * was bought is not an invoice.
 */
export async function archiveMenuItem(
  db: SupabaseClient,
  uid: string,
  itemId: string,
  options: { isAdmin?: boolean } = {},
): Promise<MenuItem> {
  const existing = await getItemRow(db, itemId);
  await requireEditableStore(db, uid, existing.store_id, options);

  const rows = await db.update<MenuRow[]>(
    'undal_menu_items',
    { available: false },
    { id: `eq.${itemId}` },
  );

  const { data: links } = await db.select<Array<{ category_id: string }>>(
    'undal_menu_item_categories',
    { columns: 'category_id', filter: { item_id: `eq.${itemId}` }, limit: 10 },
  );

  return toMenuItem(rows[0] ?? existing, links.map((link) => link.category_id));
}

/** The public menu, for a vendor previewing what a customer sees. */
export async function previewMenu(db: SupabaseClient, storeId: string): Promise<MenuItem[]> {
  await getStoreRow(db, storeId);
  return listMenu(db, storeId, { limit: 200 });
}

/* ------------------------------------------------------------------------- */
/* R34 — variants: reading them with the menu, and replacing one item's set   */
/* ------------------------------------------------------------------------- */

/**
 * Replace an item's groups.
 *
 * A replace, not a merge, for the same reason the categories are: it is the only semantics
 * a client can implement without a round-trip read, and it is what the edit screen shows.
 *
 * Ordering matters and is the subtle part. Options the draft still names are **updated**;
 * options it no longer names are **deleted** — unless an open cart holds one, in which case
 * the delete fails with the guard's message and the whole replace rolls back. That is the
 * correct outcome: a shopkeeper who removes "Full" while three customers are holding one
 * must be told, not silently have those carts re-priced to "Half".
 */
export async function replaceVariants(
  db: SupabaseClient,
  uid: string,
  itemId: string,
  draft: MenuVariantGroupsDraft,
  options: { isAdmin?: boolean } = {},
): Promise<MenuItem> {
  const existing = await getItemRow(db, itemId);
  await requireEditableStore(db, uid, existing.store_id, options);

  const parsed = MenuVariantGroupsDraftSchema.safeParse(draft);
  if (!parsed.success) {
    throw badRequest(
      'the options are incomplete',
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const { data: currentGroups } = await db.select<VariantGroupRow[]>(
    'undal_menu_variant_groups',
    { columns: 'id,item_id,name,required,position', filter: { item_id: `eq.${itemId}` }, limit: 20 },
  );
  const keptGroupIds = new Set(
    parsed.data.groups.map((group) => group.id).filter((id): id is string => id !== undefined),
  );
  // A group id from another item would let a caller move another store's options onto this
  // one; the delete below is filtered by item_id, so it would silently do nothing and then
  // duplicate the group. Refuse instead.
  for (const group of currentGroups) {
    if (!keptGroupIds.has(group.id)) {
      await db.delete('undal_menu_variant_groups', { id: `eq.${group.id}` });
    }
  }

  for (const [index, group] of parsed.data.groups.entries()) {
    const position = group.position ?? index;
    let groupId = group.id;

    if (groupId === undefined) {
      const rows = await db.insert<VariantGroupRow[]>('undal_menu_variant_groups', {
        item_id: itemId,
        name: group.name,
        required: group.required,
        position,
      });
      const created = rows[0];
      if (!created) throw conflict('the option group could not be created');
      groupId = created.id;
    } else {
      const belongs = currentGroups.some((row) => row.id === groupId);
      if (!belongs) {
        throw badRequest('that option group belongs to another item', [
          { path: 'groups', message: groupId },
        ]);
      }
      await db.update(
        'undal_menu_variant_groups',
        { name: group.name, required: group.required, position },
        { id: `eq.${groupId}` },
      );
    }

    const { data: currentVariants } = await db.select<VariantRow[]>('undal_menu_variants', {
      columns: 'id,group_id,name,price_delta_poisha,available,position',
      filter: { group_id: `eq.${groupId}` },
      limit: 40,
    });
    const keptVariantIds = new Set(
      group.variants.map((variant) => variant.id).filter((id): id is string => id !== undefined),
    );
    for (const variant of currentVariants) {
      if (!keptVariantIds.has(variant.id)) {
        await db.delete('undal_menu_variants', { id: `eq.${variant.id}` });
      }
    }

    for (const [variantIndex, variant] of group.variants.entries()) {
      const payload = {
        name: variant.name,
        price_delta_poisha: variant.priceDeltaPoisha,
        available: variant.available,
        position: variant.position ?? variantIndex,
      };
      if (variant.id === undefined) {
        await db.insert('undal_menu_variants', { group_id: groupId, ...payload });
      } else {
        await db.update('undal_menu_variants', payload, { id: `eq.${variant.id}` });
      }
    }
  }

  const [item] = await withVariants(db, [toMenuItem(existing, [])]);
  return item ?? toMenuItem(existing, []);
}

/** The item's groups as the vendor's editor loads them. */
export async function listVariants(
  db: SupabaseClient,
  uid: string,
  itemId: string,
  options: { isAdmin?: boolean } = {},
): Promise<MenuVariantGroup[]> {
  const existing = await getItemRow(db, itemId);
  await requireEditableStore(db, uid, existing.store_id, options);
  const [item] = await withVariants(db, [toMenuItem(existing, [])]);
  return item?.variantGroups ?? [];
}
