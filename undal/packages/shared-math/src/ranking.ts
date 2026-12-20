/**
 * Undal AI Engine v1 — the 10-stage ranking — docs/undal/04-ai-math-statemachines.md §1.
 *
 * There is no paid placement anywhere in this file, and no field that could
 * express one: no `boost`, no `bid`, no `sponsored`. A store's position is a
 * function of distance, quality, reliability, availability, price, the
 * customer's own history, zone load, menu freshness and cancellation record —
 * all of which a vendor can influence only by running a better shop.
 *
 * Every stage returns 0..1; each has a documented neutral value for the case
 * where evidence is missing, so a brand-new store is not buried for being new.
 */
import { MoneyError } from './money.js';

export type RankStage =
  | 'geo'
  | 'quality'
  | 'prep_reliability'
  | 'prep_speed'
  | 'availability'
  | 'price'
  | 'affinity'
  | 'demand'
  | 'freshness'
  | 'reliability';

export const STAGE_WEIGHTS: Readonly<Record<RankStage, number>> = {
  geo: 0.25,
  quality: 0.15,
  prep_reliability: 0.15,
  prep_speed: 0.1,
  availability: 0.1,
  price: 0.05,
  affinity: 0.1,
  demand: 0.05,
  freshness: 0.02,
  reliability: 0.03,
};

export interface StoreSignals {
  readonly storeId: string;
  readonly distanceKm: number;
  readonly rating: number; // 0..5
  readonly reviewCount: number;
  readonly onTimePreps: number;
  readonly totalPreps: number;
  readonly avgPrepMinutes: number;
  readonly categoryMedianPrepMinutes: number;
  readonly openNow: boolean;
  readonly opensInMinutes: number | null; // null when closed today
  readonly avgItemPricePoisha: number;
  readonly categoryMedianPricePoisha: number;
  readonly pastOrders: number; // this customer, this store
  readonly interactionScore: number; // 0..1, from the interaction analyzer
  readonly activeOrdersInZone: number;
  readonly activeRidersInZone: number;
  readonly menuUpdatedDaysAgo: number;
  readonly cancelledOrders: number;
  readonly disputedOrders: number;
  readonly totalOrders: number;
}

export interface RankedStore {
  readonly storeId: string;
  readonly score: number; // 0..100
  readonly stages: Readonly<Record<RankStage, number>>;
}

/** Neutral values used when there is not enough evidence for a stage. */
export const NEUTRAL = {
  prepReliability: 0.5,
  affinity: 0,
  reliability: 0.9,
} as const;

/** Below this many completed preps, prep reliability is not yet evidence. */
const MIN_PREPS_FOR_RELIABILITY = 5;
/** Distance at which the geo stage reaches zero. */
const GEO_DECAY_KM = 10;
/** Minutes within which an opening store is still considered reachable. */
const OPENING_SOON_MINUTES = 30;

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/** Stage 1 — proximity. Linear decay to zero at 10 km. */
export function geoStage(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new MoneyError(`invalid distance: ${distanceKm}`);
  }
  return clamp01(1 - Math.min(1, distanceKm / GEO_DECAY_KM));
}

/** Stage 2 — rating weighted by how much of it there is. */
export function qualityStage(rating: number, reviewCount: number): number {
  if (!Number.isFinite(rating) || rating < 0 || rating > 5) throw new MoneyError(`invalid rating: ${rating}`);
  if (!Number.isInteger(reviewCount) || reviewCount < 0) {
    throw new MoneyError(`invalid review count: ${reviewCount}`);
  }
  const confidence = Math.min(1, Math.log10(1 + reviewCount) / 2);
  return clamp01((rating / 5) * confidence);
}

/** Stage 3 — did they hand the food over when they said they would. */
export function prepReliabilityStage(onTimePreps: number, totalPreps: number): number {
  if (!Number.isFinite(onTimePreps) || !Number.isFinite(totalPreps) || onTimePreps < 0 || totalPreps < 0 || onTimePreps > totalPreps) {
    throw new MoneyError('invalid prep counts');
  }
  if (totalPreps < MIN_PREPS_FOR_RELIABILITY) return NEUTRAL.prepReliability;
  return clamp01(onTimePreps / totalPreps);
}

/** Stage 4 — how fast, relative to the category rather than in absolute minutes. */
export function prepSpeedStage(avgPrepMinutes: number, categoryMedianMinutes: number): number {
  if (!Number.isFinite(avgPrepMinutes) || !Number.isFinite(categoryMedianMinutes) || avgPrepMinutes < 0) throw new MoneyError('invalid prep minutes');
  if (categoryMedianMinutes <= 0) return 0.5; // no category baseline yet
  return clamp01(1 - Math.min(1, avgPrepMinutes / (2 * categoryMedianMinutes)));
}

/** Stage 5 — open now, opening soon, or shut. */
export function availabilityStage(openNow: boolean, opensInMinutes: number | null): number {
  if (typeof openNow !== 'boolean' || (opensInMinutes !== null && (!Number.isFinite(opensInMinutes) || opensInMinutes < 0))) throw new MoneyError('invalid availability');
  if (openNow) return 1;
  if (opensInMinutes !== null && opensInMinutes >= 0 && opensInMinutes <= OPENING_SOON_MINUTES) {
    return 0.3;
  }
  return 0;
}

/** Stage 6 — cheaper than the category median scores higher, gently. */
export function priceStage(avgPricePoisha: number, categoryMedianPoisha: number): number {
  if (!Number.isFinite(avgPricePoisha) || !Number.isFinite(categoryMedianPoisha) || avgPricePoisha < 0) throw new MoneyError('invalid price');
  if (categoryMedianPoisha <= 0) return 0.5;
  return clamp01(1 - Math.min(1, avgPricePoisha / (2 * categoryMedianPoisha)));
}

/** Stage 7 — the customer's own history, blended with recent interaction. */
export function affinityStage(pastOrders: number, interactionScore: number): number {
  if (!Number.isFinite(pastOrders) || !Number.isFinite(interactionScore) || pastOrders < 0) throw new MoneyError('invalid past order count');
  const history = Math.min(1, pastOrders / 10) * 0.6;
  return clamp01(history + clamp01(interactionScore) * 0.4);
}

/**
 * Stage 8 — zone load. A store drowning in orders scores lower so the customer
 * is steered somewhere that can actually cook, which protects the ETA.
 */
export function demandStage(activeOrdersInZone: number, activeRidersInZone: number): number {
  if (!Number.isFinite(activeOrdersInZone) || !Number.isFinite(activeRidersInZone) || activeOrdersInZone < 0 || activeRidersInZone < 0) {
    throw new MoneyError('invalid zone counts');
  }
  const capacity = Math.max(1, activeRidersInZone * 3);
  return clamp01(1 - Math.min(1, activeOrdersInZone / capacity));
}

/** Stage 9 — a menu nobody has touched in months is probably stale. */
export function freshnessStage(menuUpdatedDaysAgo: number): number {
  if (!Number.isFinite(menuUpdatedDaysAgo) || menuUpdatedDaysAgo < 0) {
    throw new MoneyError(`invalid menu age: ${menuUpdatedDaysAgo}`);
  }
  if (menuUpdatedDaysAgo <= 7) return 1;
  return clamp01(1 - 0.1 * (menuUpdatedDaysAgo - 7)) < 0.3
    ? 0.3
    : clamp01(1 - 0.1 * (menuUpdatedDaysAgo - 7));
}

/** Stage 10 — cancellations and disputes per completed order. */
export function reliabilityStage(
  cancelledOrders: number,
  disputedOrders: number,
  totalOrders: number,
): number {
  if (!Number.isFinite(cancelledOrders) || !Number.isFinite(disputedOrders) || !Number.isFinite(totalOrders) || cancelledOrders < 0 || disputedOrders < 0 || totalOrders < 0) {
    throw new MoneyError('invalid order counts');
  }
  if (totalOrders === 0) return NEUTRAL.reliability;
  return clamp01(1 - (cancelledOrders + disputedOrders) / Math.max(1, totalOrders));
}

/** All ten stages for one store, before weighting. */
export function computeStages(signals: StoreSignals): Record<RankStage, number> {
  return {
    geo: geoStage(signals.distanceKm),
    quality: qualityStage(signals.rating, signals.reviewCount),
    prep_reliability: prepReliabilityStage(signals.onTimePreps, signals.totalPreps),
    prep_speed: prepSpeedStage(signals.avgPrepMinutes, signals.categoryMedianPrepMinutes),
    availability: availabilityStage(signals.openNow, signals.opensInMinutes),
    price: priceStage(signals.avgItemPricePoisha, signals.categoryMedianPricePoisha),
    affinity: affinityStage(signals.pastOrders, signals.interactionScore),
    demand: demandStage(signals.activeOrdersInZone, signals.activeRidersInZone),
    freshness: freshnessStage(signals.menuUpdatedDaysAgo),
    reliability: reliabilityStage(
      signals.cancelledOrders,
      signals.disputedOrders,
      signals.totalOrders,
    ),
  };
}

/** Weighted 0..100 score. */
export function scoreStore(signals: StoreSignals): RankedStore {
  const stages = computeStages(signals);
  let score = 0;
  for (const stage of Object.keys(STAGE_WEIGHTS) as RankStage[]) {
    score += STAGE_WEIGHTS[stage] * stages[stage];
  }
  return {
    storeId: signals.storeId,
    score: Math.round(score * 10000) / 100,
    stages,
  };
}

/**
 * Rank a page of stores.
 *
 * Ties break on quality, then distance, then a stable opaque store id. The last
 * tie-break avoids input-order drift and does not encode a paid placement.
 * A store that is closed *and* not opening soon is dropped rather than ranked
 * last: showing a shop nobody can order from is worse than showing nothing.
 */
export function rankStores(
  stores: readonly StoreSignals[],
  options: { readonly limit?: number } = {},
): RankedStore[] {
  const ranked = stores
    .filter((store) => availabilityStage(store.openNow, store.opensInMinutes) > 0)
    .map((store) => ({ store, result: scoreStore(store) }))
    .sort((a, b) => {
      if (b.result.score !== a.result.score) return b.result.score - a.result.score;
      if (b.result.stages.quality !== a.result.stages.quality) {
        return b.result.stages.quality - a.result.stages.quality;
      }
      const distance = a.store.distanceKm - b.store.distanceKm;
      if (distance !== 0) return distance;
      return a.store.storeId < b.store.storeId ? -1 : a.store.storeId > b.store.storeId ? 1 : 0;
    })
    .map((entry) => entry.result);

  return options.limit === undefined ? ranked : ranked.slice(0, options.limit);
}

/** Auditable weighted contribution for each stage, in score points, without raw customer data. */
export function stageContributions(stages: Readonly<Record<RankStage, number>>): Array<{ stage: RankStage; value: number; weight: number; points: number }> {
  return (Object.keys(STAGE_WEIGHTS) as RankStage[]).map((stage) => {
    const value = stages[stage];
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new MoneyError(`invalid ${stage} stage`);
    const weight = STAGE_WEIGHTS[stage];
    return { stage, value, weight, points: value * weight * 100 };
  });
}

/** The weight table must sum to 1.0, or every score is silently wrong. */
export function weightsSum(): number {
  return Object.values(STAGE_WEIGHTS).reduce((total, weight) => total + weight, 0);
}
