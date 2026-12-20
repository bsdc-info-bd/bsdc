import { describe, expect, it } from 'vitest';
import { evaluateRanking, parseRankingDataset } from '../src/ranking-evaluation.js';
import type { StoreSignals } from '../src/ranking.js';

const base: StoreSignals = { storeId: 'a', distanceKm: 1, rating: 4, reviewCount: 20, onTimePreps: 8, totalPreps: 10,
  avgPrepMinutes: 20, categoryMedianPrepMinutes: 20, openNow: true, opensInMinutes: null, avgItemPricePoisha: 10000,
  categoryMedianPricePoisha: 10000, pastOrders: 0, interactionScore: 0, activeOrdersInZone: 2, activeRidersInZone: 3,
  menuUpdatedDaysAgo: 1, cancelledOrders: 0, disputedOrders: 0, totalOrders: 20 };
const candidate = (id: string, distance: number, relevance: number) => ({ signals: { ...base, storeId: id, distanceKm: distance }, relevance });
const dataset = (candidates = [candidate('a', 1, 0), candidate('b', 8, 3)]) => ({ version: 1, k: 2, cases: [{ candidates }] });

describe('offline ranking evaluation', () => {
  it('computes NDCG, reciprocal rank and hit rate on the actual ranker output', () => {
    const result = evaluateRanking(dataset());
    expect(result).toEqual({ cases: 1, k: 2, ndcg: 1 / Math.log2(3), mrr: 0.5, hitRate: 1 });
  });
  it('gives perfect metrics when the most relevant candidate is first', () => {
    const result = evaluateRanking(dataset([candidate('a', 1, 3), candidate('b', 8, 0)]));
    expect(result).toEqual({ cases: 1, k: 2, ndcg: 1, mrr: 1, hitRate: 1 });
  });
  it('measures misses at the specified cutoff without pretending they are zero-outcome sessions', () => {
    const result = evaluateRanking({ ...dataset(), k: 1 });
    expect(result).toEqual({ cases: 1, k: 1, ndcg: 0, mrr: 0, hitRate: 0 });
  });
  it('averages per-case metrics instead of weighting large candidate sets more heavily', () => {
    const first = dataset().cases[0]!;
    const second = dataset([candidate('a', 1, 3), candidate('b', 8, 0)]).cases[0]!;
    const result = evaluateRanking({ version: 1, k: 2, cases: [first, second] });
    expect(result.mrr).toBe(0.75);
    expect(result.ndcg).toBeCloseTo((1 / Math.log2(3) + 1) / 2);
  });
  it('rejects missing data, unknown fields, empty cases and duplicate candidates', () => {
    expect(() => parseRankingDataset({ version: 1, k: 2, cases: [] })).toThrow();
    expect(() => parseRankingDataset({ ...dataset(), customerUid: 'private' })).toThrow();
    expect(() => parseRankingDataset(dataset([candidate('a', 1, 1), candidate('a', 2, 0)]))).toThrow();
    expect(() => parseRankingDataset(dataset([candidate('a', 1, 0)]))).toThrow();
  });
  it('rejects malformed signals, invalid labels and positive outcomes on excluded stores', () => {
    expect(() => evaluateRanking(dataset([{ ...candidate('a', 1, 1), relevance: 4 }]))).toThrow();
    expect(() => evaluateRanking(dataset([{ ...candidate('a', 1, 1), signals: { ...base, distanceKm: NaN } }]))).toThrow();
    expect(() => evaluateRanking(dataset([{ ...candidate('a', 1, 1), signals: { ...base, openNow: false, opensInMinutes: null } }]))).toThrow();
  });
  it('does not let an invalid closed candidate evade validation', () => {
    const invalid = { ...candidate('b', 5, 0), signals: { ...base, storeId: 'b', openNow: false, opensInMinutes: null, rating: NaN } };
    expect(() => evaluateRanking(dataset([candidate('a', 1, 1), invalid]))).toThrow();
  });
});
