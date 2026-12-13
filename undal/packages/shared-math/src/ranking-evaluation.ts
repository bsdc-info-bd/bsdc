/** Offline ranking evaluation over explicitly supplied, labelled impression snapshots.
 * This never reads production data or identifies a customer. */
import { availabilityStage, rankStores, scoreStore, type StoreSignals } from './ranking.js';

export interface EvaluatedCandidate { readonly signals: StoreSignals; readonly relevance: number; }
export interface EvaluationCase { readonly candidates: readonly EvaluatedCandidate[]; }
export interface RankingDataset { readonly version: 1; readonly k: number; readonly cases: readonly EvaluationCase[]; }
export interface RankingMetrics { readonly cases: number; readonly k: number; readonly ndcg: number; readonly mrr: number; readonly hitRate: number; }

const signalKeys = ['storeId', 'distanceKm', 'rating', 'reviewCount', 'onTimePreps', 'totalPreps', 'avgPrepMinutes',
  'categoryMedianPrepMinutes', 'openNow', 'opensInMinutes', 'avgItemPricePoisha', 'categoryMedianPricePoisha',
  'pastOrders', 'interactionScore', 'activeOrdersInZone', 'activeRidersInZone', 'menuUpdatedDaysAgo',
  'cancelledOrders', 'disputedOrders', 'totalOrders'] as const;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid evaluation object');
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: readonly string[]): void {
  if (Object.keys(value).length !== expected.length || expected.some((key) => !Object.hasOwn(value, key))) {
    throw new Error('invalid evaluation fields');
  }
}
/** Strictly validates the offline dataset. No empty or unlabelled set can report success. */
export function parseRankingDataset(value: unknown): RankingDataset {
  const root = object(value);
  keys(root, ['version', 'k', 'cases']);
  if (root.version !== 1 || !Number.isInteger(root.k) || (root.k as number) < 1 || (root.k as number) > 100 ||
      !Array.isArray(root.cases) || root.cases.length < 1 || root.cases.length > 5000) throw new Error('invalid evaluation dataset');
  const cases: EvaluationCase[] = root.cases.map((item: unknown) => {
    const entry = object(item); keys(entry, ['candidates']);
    if (!Array.isArray(entry.candidates) || entry.candidates.length < 1 || entry.candidates.length > 500) throw new Error('invalid candidates');
    const seen = new Set<string>();
    let relevant = false;
    const candidates = entry.candidates.map((candidate: unknown) => {
      const row = object(candidate); keys(row, ['signals', 'relevance']);
      const signals = object(row.signals); keys(signals, signalKeys);
      if (typeof signals.storeId !== 'string' || signals.storeId.length < 1 || signals.storeId.length > 128 ||
          typeof signals.openNow !== 'boolean' || seen.has(signals.storeId)) throw new Error('invalid candidate identity');
      for (const key of signalKeys) {
        if (key === 'storeId' || key === 'openNow') continue;
        if (key === 'opensInMinutes' && signals[key] === null) continue;
        if (typeof signals[key] !== 'number' || !Number.isFinite(signals[key])) throw new Error('invalid signal');
      }
      if (!Number.isInteger(row.relevance) || (row.relevance as number) < 0 || (row.relevance as number) > 3) throw new Error('invalid relevance');
      const input = signals as unknown as StoreSignals;
      // Validate even excluded candidates, so malformed data cannot be hidden by filtering.
      scoreStore(input);
      const eligible = availabilityStage(input.openNow, input.opensInMinutes) > 0;
      if ((row.relevance as number) > 0 && !eligible) throw new Error('outcome on ineligible candidate');
      if ((row.relevance as number) > 0) relevant = true;
      seen.add(input.storeId);
      return { signals: input, relevance: row.relevance as number };
    });
    if (!relevant) throw new Error('case has no positive outcome');
    return { candidates };
  });
  return { version: 1, k: root.k as number, cases };
}

/** NDCG@k, reciprocal rank@k and hit rate@k. Higher is better; no metric proves causality. */
export function evaluateRanking(value: unknown): RankingMetrics {
  const dataset = parseRankingDataset(value);
  let ndcg = 0; let mrr = 0; let hits = 0;
  const gain = (relevance: number, index: number) => (2 ** relevance - 1) / Math.log2(index + 2);
  for (const item of dataset.cases) {
    const relevance = new Map(item.candidates.map((candidate) => [candidate.signals.storeId, candidate.relevance]));
    const ranked = rankStores(item.candidates.map((candidate) => candidate.signals), { limit: dataset.k });
    const values = ranked.map((candidate) => relevance.get(candidate.storeId) ?? 0);
    const ideal = item.candidates.filter((candidate) => availabilityStage(candidate.signals.openNow, candidate.signals.opensInMinutes) > 0)
      .map((candidate) => candidate.relevance).sort((a, b) => b - a).slice(0, dataset.k);
    const actualDcg = values.reduce((sum, value, index) => sum + gain(value, index), 0);
    const idealDcg = ideal.reduce((sum, value, index) => sum + gain(value, index), 0);
    if (idealDcg <= 0) throw new Error('case has no eligible outcome');
    ndcg += actualDcg / idealDcg;
    const first = values.findIndex((value) => value > 0);
    if (first >= 0) { hits += 1; mrr += 1 / (first + 1); }
  }
  const count = dataset.cases.length;
  return { cases: count, k: dataset.k, ndcg: ndcg / count, mrr: mrr / count, hitRate: hits / count };
}
