/** Offline gate: dataset + baseline must be reviewed separately and contain no raw PII. */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { evaluateRanking } from '@undal/shared-math';

function run(): void {
  const [datasetPath, baselinePath, ...extra] = process.argv.slice(2);
  if (!datasetPath || !baselinePath || extra.length) throw new Error('usage: evaluate-ranking <dataset.json> <baseline.json>');
  if (statSync(datasetPath).size > 10_000_000 || statSync(baselinePath).size > 10_000) throw new Error('input exceeds size limit');
  const raw = readFileSync(datasetPath);
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Record<string, unknown>;
  const expected = ['version', 'datasetSha256', 'k', 'minCases', 'minNdcg', 'minMrr', 'minHitRate'];
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline) || Object.keys(baseline).length !== expected.length || expected.some((key) => !(key in baseline)) ||
      baseline.version !== 1 || typeof baseline.datasetSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(baseline.datasetSha256) ||
      !Number.isInteger(baseline.k) || !Number.isInteger(baseline.minCases) || (baseline.minCases as number) < 1 ||
      ['minNdcg', 'minMrr', 'minHitRate'].some((key) => typeof baseline[key] !== 'number' || !Number.isFinite(baseline[key]) || (baseline[key] as number) < 0 || (baseline[key] as number) > 1)) throw new Error('invalid baseline');
  if (createHash('sha256').update(raw).digest('hex') !== baseline.datasetSha256) throw new Error('dataset fingerprint does not match baseline');
  const metrics = evaluateRanking(JSON.parse(raw.toString('utf8')));
  if (metrics.k !== baseline.k || metrics.cases < (baseline.minCases as number)) throw new Error('dataset does not meet baseline shape');
  console.log(JSON.stringify(metrics));
  if (metrics.ndcg < (baseline.minNdcg as number) || metrics.mrr < (baseline.minMrr as number) || metrics.hitRate < (baseline.minHitRate as number)) {
    throw new Error('ranking metrics below baseline');
  }
}
try { run(); } catch (error) {
  // Never echo dataset contents, candidate IDs or an exception that might contain PII.
  console.error(error instanceof SyntaxError ? 'invalid JSON input' : error instanceof Error && /^(usage:|input exceeds|invalid baseline|dataset fingerprint|dataset does not|ranking metrics)/.test(error.message) ? error.message : 'evaluation failed');
  process.exitCode = 1;
}
