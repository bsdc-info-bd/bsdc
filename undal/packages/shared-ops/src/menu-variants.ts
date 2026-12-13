/**
 * Menu variants: reading an item's groups and options in two queries.
 *
 * Split out of `catalog.ts` in R34 because the catalog file crossed the line budget, and
 * the split is by concern rather than by length: the catalog answers "what does this shop
 * sell", and this answers "in what sizes". The two reads are here because they are the
 * only place the `groups → options` relationship is joined in memory, and both the store
 * page and the vendor's menu list need them.
 */
import type { SupabaseClient } from '@undal/shared-edge';
import type { MenuItem, MenuVariant, MenuVariantGroup } from '@undal/shared-types';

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

/**
 * Every group and option for a set of items, in two reads.
 *
 * Two reads, not one per item: a menu of 40 items would otherwise be 41 round trips, and
 * the store page has a p95 budget of one. The grouping happens in memory, which is what the
 * `Map` is for.
 */
export async function withVariants(
  db: SupabaseClient,
  items: MenuItem[],
): Promise<MenuItem[]> {
  if (items.length === 0) return [];

  const ids = items.map((item) => item.id);
  const { data: groups } = await db.select<VariantGroupRow[]>('undal_menu_variant_groups', {
    columns: 'id,item_id,name,required,position',
    filter: { item_id: `in.(${ids.join(',')})` },
    order: 'position.asc',
    limit: 400,
  });
  if (groups.length === 0) return items;

  const { data: variants } = await db.select<VariantRow[]>('undal_menu_variants', {
    columns: 'id,group_id,name,price_delta_poisha,available,position',
    filter: { group_id: `in.(${groups.map((group) => group.id).join(',')})` },
    order: 'position.asc',
    limit: 1200,
  });

  const variantsByGroup = new Map<string, MenuVariant[]>();
  for (const row of variants) {
    const list = variantsByGroup.get(row.group_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      priceDeltaPoisha: row.price_delta_poisha,
      available: row.available,
      position: row.position,
    });
    variantsByGroup.set(row.group_id, list);
  }

  const groupsByItem = new Map<string, MenuVariantGroup[]>();
  for (const row of groups) {
    const list = groupsByItem.get(row.item_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      required: row.required,
      position: row.position,
      variants: variantsByGroup.get(row.id) ?? [],
    });
    groupsByItem.set(row.item_id, list);
  }

  return items.map((item) => ({ ...item, variantGroups: groupsByItem.get(item.id) ?? [] }));
}
