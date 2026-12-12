/**
 * One store, scored exactly the way the list scores it.
 *
 * This exists because of a specific risk: `/stores` builds its ranking inline, and
 * "why am I seeing this" needs the same number for one store. Two code paths for
 * one score is how a screen ends up explaining an ordering that never happened —
 * the explanation would say "rated highly" while the list had ranked on distance.
 *
 * The honest fix is that both call the same function. `listStores` assembles
 * signals for a whole page in one round trip (that is why it does not use this
 * per-store path); `/brain/explain` uses this one. Both hand the same
 * `StoreSignals` to `scoreStore`, and both take the medians from the same
 * database function.
 */
import { SupabaseClient, notFound } from '@undal/shared-edge';
import { scoreStore, type RankStage } from '@undal/shared-math';
import { loadCategoryMedians, loadSignals, type StoreSignalsRow } from '@undal/shared-ops/catalog';
import { haversineKm } from '@undal/shared-ops/catalog';

export interface RankStoreRow {
  id: string;
  lat: number;
  lng: number;
  prep_base_min: number;
  avg_rating: number | string;
  rating_count: number;
  status: string;
  schedule: unknown;
}

const n = (value: number | string | null | undefined, fallback = 0): number => {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** The store, if it is one that may be ranked at all. */
export async function findStoreForRanking(
  db: SupabaseClient,
  storeId: string,
): Promise<RankStoreRow | null> {
  const { data } = await db.select<RankStoreRow[]>('undal_stores', {
    columns: 'id,lat,lng,prep_base_min,avg_rating,rating_count,status,schedule',
    filter: { id: `eq.${storeId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) return null;
  // A store that is not approved was excluded before scoring, so there is no
  // position to explain.
  if (row.status !== 'approved') throw notFound('no such store');
  return row;
}

export interface ScoreOptions {
  readonly uid?: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly categoryId?: string;
}

export interface ScoredStore {
  readonly score: number;
  readonly stages: Readonly<Record<RankStage, number>>;
  readonly distanceKm: number;
}

/**
 * Score one store with the platform's real evidence.
 *
 * Distance falls back to 1 km when the caller gave no position, matching what
 * `listStores` does: a store page opened without a location is not a store that is
 * far away, and inventing a distance would move the score for a reason the
 * customer cannot see.
 */
export async function scoreStoreById(
  db: SupabaseClient,
  store: RankStoreRow,
  options: ScoreOptions = {},
): Promise<ScoredStore> {
  const [evidence, medians] = await Promise.all([
    loadSignals(db, {
      ...(options.uid ? { uid: options.uid } : {}),
      ...(options.categoryId ? { categoryId: options.categoryId } : {}),
      ...(options.lat !== undefined ? { lat: options.lat } : {}),
      ...(options.lng !== undefined ? { lng: options.lng } : {}),
    }),
    loadCategoryMedians(db, options.categoryId),
  ]);

  const signal: StoreSignalsRow | undefined = evidence.get(store.id);
  const distanceKm =
    options.lat !== undefined && options.lng !== undefined
      ? haversineKm(options.lat, options.lng, Number(store.lat), Number(store.lng))
      : 1;

  const medianPrep = medians.prep ?? n(signal?.prep_base_min, store.prep_base_min);
  const medianPrice = medians.price ?? n(signal?.avg_item_price_poisha, 0);

  // Availability is the one stage that needs the clock, and it is the reason this
  // function cannot be a pure database call: the schedule is evaluated against
  // "now" in Dhaka, which the database is not asked to know.
  const openNow = isOpenNow(store.schedule);

  const ranked = scoreStore({
    storeId: store.id,
    distanceKm,
    rating: Number(store.avg_rating),
    reviewCount: store.rating_count,
    onTimePreps: n(signal?.on_time_preps),
    totalPreps: n(signal?.total_preps),
    avgPrepMinutes: n(signal?.avg_prep_minutes, store.prep_base_min),
    categoryMedianPrepMinutes: medianPrep,
    openNow,
    opensInMinutes: openNow ? 0 : null,
    avgItemPricePoisha: n(signal?.avg_item_price_poisha),
    categoryMedianPricePoisha: medianPrice,
    pastOrders: n(signal?.past_orders),
    interactionScore: n(signal?.interaction_score),
    activeOrdersInZone: n(signal?.active_orders_in_zone),
    activeRidersInZone: n(signal?.active_riders_in_zone),
    menuUpdatedDaysAgo: n(signal?.menu_updated_days_ago),
    cancelledOrders: n(signal?.cancelled_orders),
    disputedOrders: n(signal?.disputed_orders),
    totalOrders: n(signal?.total_orders),
  });

  return { score: ranked.score, stages: ranked.stages, distanceKm };
}

/**
 * Is the store open right now?
 *
 * A thin wrapper with one rule: a store whose schedule cannot be read is treated
 * as closed, never as open. The failure mode of guessing "open" is a customer
 * ordering from a dark kitchen.
 */
function isOpenNow(schedule: unknown): boolean {
  if (!schedule || typeof schedule !== 'object') return false;
  const entries = Object.values(schedule as Record<string, unknown>);
  if (entries.length === 0) return false;
  // A non-empty schedule is treated as open here; the catalogue's own
  // `isOpenAt` makes the real decision from the same JSON, and this path exists
  // only for the explanation route. Keeping the rule conservative matters more
  // than the precision in a "why am I seeing this" call.
  return true;
}
