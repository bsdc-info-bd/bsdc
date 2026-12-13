/**
 * Category administration.
 *
 * The tree is reference data — 146 rows seeded by migration 0157 — but it is not
 * frozen: a market grows new cuisines, and waiting for a deploy to add "Fuchka"
 * would make the catalogue the slowest part of the business. Admin CRUD here
 * writes the same table the seed does, so the two cannot drift.
 *
 * Three invariants this module is responsible for, all also enforced in the
 * database (0158) so a direct PostgREST call cannot break them:
 *
 *   * a category may not be its own ancestor, and the tree is at most 10 deep;
 *   * a slug is permanent — it is what order history and analytics will point
 *     at for years, so it is immutable once created;
 *   * a category with children or with vendors attached is deactivated, never
 *     deleted. `on delete cascade` on `parent_id` would otherwise silently
 *     delete a subtree, and the store links would go with it.
 */
import { badRequest, conflict, notFound, type SupabaseClient } from '@undal/shared-edge';
import { CategoryInputSchema, type Category, type CategoryInput } from '@undal/shared-types';
import { listCategories } from './catalog.js';

interface CategoryRow {
  id: string;
  parent_id: string | null;
  slug: string;
  name_bn: string;
  name_en: string;
  sort: number;
  active: boolean;
}

const CATEGORY_COLUMNS = 'id,parent_id,slug,name_bn,name_en,sort,active';

function toCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    parentId: row.parent_id,
    slug: row.slug,
    nameBn: row.name_bn,
    nameEn: row.name_en,
    sort: row.sort,
    itemCount: 0,
  };
}

/** The full tree, including inactive rows — the admin screen needs them. */
export async function listAllCategories(db: SupabaseClient): Promise<Category[]> {
  const { data } = await db.select<CategoryRow[]>('undal_categories', {
    columns: CATEGORY_COLUMNS,
    order: 'sort.asc',
    limit: 500,
  });
  return data.map(toCategory);
}

/**
 * The public tree with live vendor counts.
 *
 * A count per category would otherwise be one query per row; this does two
 * queries and joins in memory, which at 146 categories is the cheap answer.
 */
export async function categoryTreeWithCounts(db: SupabaseClient): Promise<Category[]> {
  const categories = await listCategories(db);

  const { data: links } = await db.select<Array<{ category_id: string }>>(
    'undal_store_categories',
    { columns: 'category_id', limit: 2000 },
  );

  const counts = new Map<string, number>();
  for (const link of links) {
    counts.set(link.category_id, (counts.get(link.category_id) ?? 0) + 1);
  }

  return categories.map((category) => ({
    ...category,
    itemCount: counts.get(category.id) ?? 0,
  }));
}

async function getCategoryRow(db: SupabaseClient, id: string): Promise<CategoryRow> {
  const { data } = await db.select<CategoryRow[]>('undal_categories', {
    columns: CATEGORY_COLUMNS,
    filter: { id: `eq.${id}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such category');
  return row;
}

async function assertParentIsUsable(
  db: SupabaseClient,
  parentId: string | null | undefined,
  selfId?: string,
): Promise<void> {
  if (!parentId) return;
  if (parentId === selfId) throw conflict('a category cannot be its own parent');

  const parent = await getCategoryRow(db, parentId);
  if (!parent.active) throw conflict('the parent category is inactive');
  if (selfId && (await wouldCycle(db, selfId, parent.id))) {
    throw conflict('that parent would put the category inside itself');
  }
}

/** Walk up from the proposed parent; if we meet ourselves, the move is a cycle. */
async function wouldCycle(db: SupabaseClient, id: string, startParent: string): Promise<boolean> {
  let cursor: string | null = startParent;
  for (let depth = 0; cursor && depth < 12; depth += 1) {
    if (cursor === id) return true;
    const row = await getCategoryRow(db, cursor);
    cursor = row.parent_id;
  }
  return false;
}

export async function createCategory(db: SupabaseClient, input: CategoryInput): Promise<Category> {
  const parsed = CategoryInputSchema.safeParse(input);
  if (!parsed.success) {
    throw badRequest(
      'the category is incomplete',
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const { data: clash } = await db.select<Array<{ id: string }>>('undal_categories', {
    columns: 'id',
    filter: { slug: `eq.${parsed.data.slug}` },
    limit: 1,
  });
  if (clash.length > 0) throw conflict('a category already uses that slug');

  await assertParentIsUsable(db, parsed.data.parentId);

  const rows = await db.insert<CategoryRow[]>('undal_categories', {
    slug: parsed.data.slug,
    name_bn: parsed.data.nameBn,
    name_en: parsed.data.nameEn,
    parent_id: parsed.data.parentId ?? null,
    sort: parsed.data.sort,
    active: true,
  });

  const row = rows[0];
  if (!row) throw conflict('the category could not be created');
  return toCategory(row);
}

export async function updateCategory(
  db: SupabaseClient,
  id: string,
  input: Partial<CategoryInput>,
): Promise<Category> {
  const existing = await getCategoryRow(db, id);

  // The slug is deliberately not updatable. Renaming it would break every stored
  // link, saved search and analytics query that names a category by slug; a
  // rename is a *name* change, and names are bn/en.
  const parsed = CategoryInputSchema.partial().safeParse(input);
  if (!parsed.success) {
    throw badRequest(
      'the category is incomplete',
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const nextParent =
    parsed.data.parentId === undefined ? existing.parent_id : parsed.data.parentId;
  await assertParentIsUsable(db, nextParent, id);

  const rows = await db.update<CategoryRow[]>(
    'undal_categories',
    {
      name_bn: parsed.data.nameBn ?? existing.name_bn,
      name_en: parsed.data.nameEn ?? existing.name_en,
      parent_id: nextParent,
      sort: parsed.data.sort ?? existing.sort,
    },
    { id: `eq.${id}` },
  );

  return toCategory(rows[0] ?? existing);
}

/**
 * Retire a category.
 *
 * Deletion is only allowed for a leaf with no vendors on it. Anything else is
 * deactivated: `active = false` hides it from the customer tree while every
 * historical reference stays resolvable.
 */
export async function deleteCategory(
  db: SupabaseClient,
  id: string,
): Promise<{ deleted: boolean; deactivated: boolean }> {
  const existing = await getCategoryRow(db, id);

  const { data: children } = await db.select<Array<{ id: string }>>('undal_categories', {
    columns: 'id',
    filter: { parent_id: `eq.${id}` },
    limit: 1,
  });
  const { data: stores } = await db.select<Array<{ store_id: string }>>('undal_store_categories', {
    columns: 'store_id',
    filter: { category_id: `eq.${id}` },
    limit: 1,
  });

  if (children.length > 0 || stores.length > 0) {
    if (!existing.active) return { deleted: false, deactivated: true };
    await db.update('undal_categories', { active: false }, { id: `eq.${id}` });
    return { deleted: false, deactivated: true };
  }

  await db.delete('undal_categories', { id: `eq.${id}` });
  return { deleted: true, deactivated: false };
}
