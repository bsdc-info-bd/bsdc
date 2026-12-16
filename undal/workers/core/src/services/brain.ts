/**
 * Brain v1, as the Worker sees it.
 *
 * `shared-math` owns every formula; this file owns *plumbing*: it records what a
 * customer did, and it answers the two questions a screen asks that the ranker
 * cannot answer alone.
 *
 *   * **"How long will this take?"** — `etaForStore` combines the store's own
 *     average with a travel estimate from the fare engine, and prefers the
 *     kitchen's confirmed promise the moment one exists.
 *   * **"Why am I seeing this?"** — `explainStore` returns the stages that
 *     actually moved a particular store's position, in words. The brief requires
 *     no paid placement anywhere; the honest companion to that is being able to
 *     show the customer the reason.
 */
import { SupabaseClient, badRequest, notFound } from '@undal/shared-edge';
import { estimateEta, geoStage, quoteFare, type Eta, type Weather } from '@undal/shared-math';
import type { RankStage } from '@undal/shared-math';
import { haversineKm } from '@undal/shared-ops/catalog';

/** The eight events the analyzer accepts — the brief's list, exactly. */
export const INTERACTION_KINDS = [
  'view',
  'cart_add',
  'cart_remove',
  'search',
  'favorite',
  'order_again',
  'try_new',
  'abandon',
] as const;

export type InteractionKind = (typeof INTERACTION_KINDS)[number];

export function isInteractionKind(value: string): value is InteractionKind {
  return (INTERACTION_KINDS as readonly string[]).includes(value);
}

/**
 * Record one signal.
 *
 * The database function refuses an anonymous caller and a `try_new` for a store
 * the customer already uses; both are re-checked there rather than here, because
 * a phone can reach PostgREST directly. This wrapper exists to give the route a
 * typed surface and to keep the Worker's error vocabulary.
 */
export async function recordInteraction(
  db: SupabaseClient,
  storeId: string,
  kind: InteractionKind,
): Promise<void> {
  if (!isInteractionKind(kind)) {
    throw badRequest(`unknown interaction: ${kind}`);
  }
  await db.rpc<void>('record_interaction', { p_store_id: storeId, p_kind: kind });
}

interface StoreForEta {
  id: string;
  lat: number;
  lng: number;
  prep_base_min: number;
}

export interface EtaRequest {
  readonly storeId: string;
  readonly lat: number;
  readonly lng: number;
  readonly itemCount: number;
  readonly weather?: Weather;
  /** The order's confirmed promise, when this is for a placed order. */
  readonly confirmedPrepMinutes?: number | null;
}

/**
 * The ETA a store page or an order screen shows.
 *
 * Travel is the fare engine's own distance — `haversineKm` over the straight line,
 * inflated by `quoteFare`'s road factor — so the minutes on the ETA and the taka
 * on the delivery fee are derived from one distance rather than two that disagree
 * at the edge of the service area.
 */
export async function etaForStore(db: SupabaseClient, input: EtaRequest): Promise<Eta & { distanceKm: number }> {
  const { data } = await db.select<StoreForEta[]>('undal_stores', {
    columns: 'id,lat,lng,prep_base_min',
    filter: { id: `eq.${input.storeId}`, status: 'eq.approved' },
    limit: 1,
  });
  const store = data[0];
  if (!store) throw notFound('no such store');

  const distanceKm = haversineKm(input.lat, input.lng, Number(store.lat), Number(store.lng));

  /*
   * Travel time comes from the same distance the fare is priced on.
   *
   * The fare engine does not return minutes — it is a pricing function, and
   * asking it for a clock would be a second responsibility. What it does expose
   * is `trafficDelayMinutes`, which is the delay it charged for; the riding time
   * is that delay plus the distance at a town speed. One distance, two answers
   * (taka and minutes) that cannot disagree about how far away the kitchen is.
   */
  const TOWN_MINUTES_PER_KM = 3;
  const HANDOVER_MINUTES = 4;

  let trafficBlocks = 0;
  let trafficVariance = Math.min(1, Math.max(0, distanceKm / 12));

  try {
    const fare = quoteFare({
      baseFareBdt: 40,
      travelDistanceKm: distanceKm,
      trafficDelayMinutes: 0,
      activeOrdersInZone: 0,
      activeRidersInZone: 3,
      weather: input.weather ?? 'clear',
      vehicle: 'motorbike',
    });
    // `trafficBlocks` is the engine's own unit: one block per five minutes of
    // delay it charged for. Reusing that number rather than inventing a delay
    // keeps the ETA and the fare consistent about how bad the roads are.
    trafficBlocks = fare.trafficBlocks;
    trafficVariance = Math.min(1, Math.max(trafficVariance, (trafficBlocks * 5) / 20));
  } catch {
    // Outside the quoting horizon the fare engine refuses. The ETA still answers —
    // it is a different question — but the band goes to its widest, because a trip
    // nobody will price is a trip nobody has timed.
    trafficVariance = 1;
  }

  const travelMinutes = Math.max(
    1,
    Math.round(distanceKm * TOWN_MINUTES_PER_KM + HANDOVER_MINUTES + trafficBlocks * 5),
  );

  const eta = estimateEta({
    storeBaseMinutes: Number(store.prep_base_min),
    itemCount: input.itemCount,
    ...(input.weather ? { weather: input.weather } : {}),
    travelMinutes,
    ...(input.confirmedPrepMinutes != null
      ? { confirmedPrepMinutes: input.confirmedPrepMinutes }
      : {}),
    trafficVariance,
  });

  return { ...eta, distanceKm: Math.round(distanceKm * 10) / 10 };
}

/** One stage, in a sentence. Used by the "why am I seeing this" sheet. */
export interface StageExplanation {
  readonly stage: RankStage;
  readonly label: string;
  readonly detail: string;
}

export interface StoreExplanation {
  readonly storeId: string;
  readonly score: number;
  readonly distanceKm: number | null;
  readonly reasons: readonly StageExplanation[];
}

const LABELS: Record<RankStage, string> = {
  geo: 'Close to you',
  quality: 'Rated by customers',
  prep_reliability: 'Cooked on time',
  prep_speed: 'Fast kitchen',
  availability: 'Open now',
  price: 'Prices',
  affinity: 'You order here',
  demand: 'Busy area',
  freshness: 'Menu kept current',
  reliability: 'Few cancellations',
};

/**
 * The reasons behind a position, in plain words.
 *
 * Only stages that are *doing something* are returned — a stage at its neutral
 * value is not a reason for anything, and listing ten stages would bury the two
 * that matter. This is the anti-black-box: if the platform cannot say why a
 * kitchen is first, the ordering is not defensible.
 */
export function explain(
  storeId: string,
  score: number,
  distanceKm: number | null,
  stages: Readonly<Record<RankStage, number>>,
  evidenceAvailable = true,
): StoreExplanation {
  const reasons: StageExplanation[] = [];

  if (distanceKm !== null && stages.geo >= 0.6) {
    reasons.push({
      stage: 'geo',
      label: LABELS.geo,
      detail: `${distanceKm.toFixed(1)} km away, which is short for this area`,
    });
  }
  if (stages.quality >= 0.6) {
    reasons.push({ stage: 'quality', label: LABELS.quality, detail: 'well rated by enough people to count' });
  }
  if (evidenceAvailable && stages.prep_reliability >= 0.7) {
    reasons.push({ stage: 'prep_reliability', label: LABELS.prep_reliability, detail: 'most orders are ready when promised' });
  }
  if (evidenceAvailable && stages.prep_speed >= 0.6) {
    reasons.push({ stage: 'prep_speed', label: LABELS.prep_speed, detail: 'faster than similar kitchens' });
  }
  if (evidenceAvailable && stages.affinity >= 0.4) {
    reasons.push({ stage: 'affinity', label: LABELS.affinity, detail: 'your past orders or interactions here' });
  }
  if (evidenceAvailable && stages.price >= 0.6) {
    reasons.push({ stage: 'price', label: LABELS.price, detail: 'cheaper than similar kitchens' });
  }
  if (stages.availability >= 1) {
    reasons.push({ stage: 'availability', label: LABELS.availability, detail: 'open right now' });
  }
  if (evidenceAvailable && stages.reliability < 0.7) {
    // A negative reason is still a reason, and hiding it would be the only thing
    // in this file that is not an explanation.
    reasons.push({
      stage: 'reliability',
      label: LABELS.reliability,
      detail: 'some orders were cancelled or disputed, which lowers its position',
    });
  }

  return { storeId, score, distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10, reasons };
}

/** `geoStage` re-exported so a route can explain distance without importing math. */
export { geoStage };
