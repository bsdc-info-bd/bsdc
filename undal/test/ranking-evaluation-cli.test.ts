import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let work = '';
beforeEach(() => { work = mkdtempSync(join(tmpdir(), 'undal-rank-test-')); });
afterEach(() => { rmSync(work, { recursive: true, force: true }); });
const signals = { storeId: 'synthetic-a', distanceKm: 1, rating: 4, reviewCount: 20, onTimePreps: 8, totalPreps: 10,
  avgPrepMinutes: 20, categoryMedianPrepMinutes: 20, openNow: true, opensInMinutes: null, avgItemPricePoisha: 10000,
  categoryMedianPricePoisha: 10000, pastOrders: 0, interactionScore: 0, activeOrdersInZone: 2, activeRidersInZone: 3,
  menuUpdatedDaysAgo: 1, cancelledOrders: 0, disputedOrders: 0, totalOrders: 20 };
function files(threshold: number, wrongHash = false) {
  const input = JSON.stringify({ version: 1, k: 1, cases: [{ candidates: [{ signals, relevance: 1 }] }] });
  const path = join(work, 'input.json'); const baseline = join(work, 'baseline.json');
  writeFileSync(path, input);
  writeFileSync(baseline, JSON.stringify({ version: 1, datasetSha256: wrongHash ? '0'.repeat(64) : createHash('sha256').update(input).digest('hex'),
    k: 1, minCases: 1, minNdcg: threshold, minMrr: threshold, minHitRate: threshold }));
  return [path, baseline];
}
function run(args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', resolve('scripts/evaluate-ranking.ts'), ...args], { encoding: 'utf8' });
}
describe('ranking evaluation CLI', () => {
  it('reports aggregate metrics for a matching synthetic dataset and baseline', () => {
    const result = run(files(0.9));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ cases: 1, k: 1, ndcg: 1, mrr: 1, hitRate: 1 });
    expect(result.stdout).not.toContain('synthetic-a');
  });
  it('fails when the dataset fingerprint differs from the approved baseline', () => {
    const result = run(files(0.9, true));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('fingerprint');
  });
  it('fails rather than reporting success for missing inputs', () => {
    const result = run([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('usage:');
  });
  it('fails on a metric regression rather than rounding it into a pass', () => {
    const [path, baseline] = files(1);
    const worse = { ...signals, storeId: 'synthetic-b', distanceKm: 9 };
    const raw = JSON.stringify({ version: 1, k: 1, cases: [{ candidates: [{ signals, relevance: 0 }, { signals: worse, relevance: 1 }] }] });
    writeFileSync(path!, raw);
    writeFileSync(baseline!, JSON.stringify({ version: 1, datasetSha256: createHash('sha256').update(raw).digest('hex'), k: 1, minCases: 1, minNdcg: 1, minMrr: 1, minHitRate: 1 }));
    const result = run([path!, baseline!]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('below baseline');
  });
});
