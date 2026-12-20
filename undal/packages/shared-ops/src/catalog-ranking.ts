/** Assemble the same ranking input for a catalogue card and a single-store explanation. */
import type { SupabaseClient } from '@undal/shared-edge';
import type { StoreSignals } from '@undal/shared-math';
import type { StoreSignalsRow } from './catalog.js';

export interface RankingRow {
  readonly id: string;
  readonly prep_base_min: number;
  readonly avg_rating: number | string;
  readonly rating_count: number;
}
export interface RankingAssembly {
  readonly row: RankingRow;
  readonly signal?: StoreSignalsRow;
  readonly medians: { readonly prep: number | null; readonly price: number | null };
  readonly distanceKm: number;
  readonly isOpenNow: boolean;
  readonly opensInMinutes: number | null;
}
const number = (value: number | string | null | undefined, fallback = 0): number => {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Same conversions and neutral fallbacks in both entry points. */
export function buildStoreSignals({ row, signal, medians, distanceKm, isOpenNow, opensInMinutes }: RankingAssembly): StoreSignals {
  const medianPrep = medians.prep ?? number(signal?.prep_base_min, row.prep_base_min);
  const medianPrice = medians.price ?? number(signal?.avg_item_price_poisha, 0);
  return {
    storeId: row.id, distanceKm, rating: Number(row.avg_rating), reviewCount: row.rating_count,
    onTimePreps: number(signal?.on_time_preps), totalPreps: number(signal?.total_preps),
    avgPrepMinutes: number(signal?.avg_prep_minutes, row.prep_base_min), categoryMedianPrepMinutes: medianPrep,
    openNow: isOpenNow, opensInMinutes,
    avgItemPricePoisha: number(signal?.avg_item_price_poisha), categoryMedianPricePoisha: medianPrice,
    pastOrders: number(signal?.past_orders), interactionScore: number(signal?.interaction_score),
    activeOrdersInZone: number(signal?.active_orders_in_zone), activeRidersInZone: number(signal?.active_riders_in_zone),
    menuUpdatedDaysAgo: number(signal?.menu_updated_days_ago), cancelledOrders: number(signal?.cancelled_orders),
    disputedOrders: number(signal?.disputed_orders), totalOrders: number(signal?.total_orders),
  };
}

/** Resolve a public slug or UUID before sending it to UUID-only ranking RPCs. */
export async function resolveRankingCategory(db: SupabaseClient, key?: string): Promise<string | null | undefined> {
  if (!key) return undefined;
  try {
    const result = await db.rpc<unknown>('category_id_from', { p_key: key });
    return typeof result === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)
      ? result : null;
  } catch { return null; }
}
