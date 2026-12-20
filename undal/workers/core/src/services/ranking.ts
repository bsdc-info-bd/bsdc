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
import { HttpError, SupabaseClient, badRequest, notFound } from '@undal/shared-edge';
import { minutesUntilOpen, scoreStore, type RankStage } from '@undal/shared-math';
import { buildStoreSignals, resolveRankingCategory } from '@undal/shared-ops/catalog-ranking';
import { loadCategoryMedians, loadSignalsResult, type StoreSignalsRow } from '@undal/shared-ops/catalog';
import { dhakaWeekday, haversineKm, isOpenAt, parseSchedule } from '@undal/shared-ops/catalog';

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
  readonly now?: Date;
}

export interface ScoredStore {
  readonly score: number;
  readonly stages: Readonly<Record<RankStage, number>>;
  readonly distanceKm: number;
  readonly signalStatus: 'available' | 'partial' | 'unavailable';
  readonly positiveAffinity: boolean;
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
  if ((options.lat === undefined) !== (options.lng === undefined)) throw badRequest('provide both coordinates');
  const category = await resolveRankingCategory(db, options.categoryId);
  if (category === null) throw new HttpError('UPSTREAM_DOWN', 'category ranking is unavailable');
  const [signalResult, medians] = await Promise.all([
    loadSignalsResult(db, {
      ...(options.uid ? { uid: options.uid } : {}),
      ...(category ? { categoryId: category } : {}),
      ...(options.lat !== undefined ? { lat: options.lat } : {}),
      ...(options.lng !== undefined ? { lng: options.lng } : {}),
    }),
    loadCategoryMedians(db, category),
  ]);

  const signal: StoreSignalsRow | undefined = signalResult.rows.get(store.id);
  if (category && !signal) {
    if (!signalResult.available) throw new HttpError('UPSTREAM_DOWN', 'category ranking is unavailable');
    throw notFound('store is not in this category or its ranking evidence is unavailable');
  }
  const distanceKm =
    options.lat !== undefined && options.lng !== undefined
      ? haversineKm(options.lat, options.lng, Number(store.lat), Number(store.lng))
      : 1;

  const now = options.now ?? new Date();
  const openNow = isOpenAt(store.schedule, dhakaWeekday(now), now);
  const opensInMinutes = openNow ? 0 : minutesUntilOpen(parseSchedule(store.schedule), now);
  const ranked = scoreStore(buildStoreSignals({
    row: store, signal, medians, distanceKm, isOpenNow: openNow, opensInMinutes,
  }));

  return { score: ranked.score, stages: ranked.stages, distanceKm, signalStatus: !signalResult.available ? 'unavailable' : signal ? 'available' : 'partial',
    positiveAffinity: Number(signal?.past_orders ?? 0) > 0 || Number(signal?.interaction_score ?? 0) > 0 };
}
