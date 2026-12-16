import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPOSITORY_ROOT, validateResponse04Tlr } from './verify-response-04-tlr.mjs';

const tlrPath = join(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/15-response-04-tlr.json');
const backlogPath = join(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/10-execution-backlog.json');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test('maps all active Response 04 features to source tests and acceptance criteria', () => {
  const report = validateResponse04Tlr();
  assert.deepEqual(report.errors, []);
  assert.equal(report.featureCount, 9);
  assert.equal(report.lifecycleCount, 3);
  assert.equal(report.releasePendingCount, 5);
  assert.equal(report.releaseComplete, false);
});

test('fails when an active Response 04 feature loses its traceability entry', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability = manifest.traceability.filter((entry) => !entry.ids?.includes('AND-0198'));
  const report = validateResponse04Tlr({ manifest });
  assert.ok(report.errors.includes('Missing TLR mapping for active Response 04 feature AND-0198'));
});

test('fails when a Response 04 acceptance criterion has no evidence mapping', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability.forEach((entry) => {
    entry.acceptance_ids = entry.acceptance_ids.filter((id) => id !== 'R04-AC-02');
  });
  manifest.lifecycle.forEach((entry) => {
    entry.acceptance_ids = entry.acceptance_ids.filter((id) => id !== 'R04-AC-02');
  });
  manifest.release_gates.forEach((gate) => {
    gate.acceptance_ids = gate.acceptance_ids.filter((id) => id !== 'R04-AC-02');
  });
  const report = validateResponse04Tlr({ manifest });
  assert.ok(report.errors.includes('Acceptance R04-AC-02 has no TLR source/test or pending-gate mapping'));
});

test('rejects release completion while CI, backend, or device gates are open', () => {
  const manifest = readJson(tlrPath);
  manifest.release_complete = true;
  const backlogManifest = readJson(backlogPath);
  backlogManifest.responses.find((response) => response.id === 'RESP-04').status = 'done';
  const report = validateResponse04Tlr({ manifest, backlogManifest });
  assert.ok(report.errors.includes('Response 04 cannot be release-complete while a release gate is open'));
  assert.ok(report.errors.includes('RESP-04 cannot be done while its TLR release record is incomplete'));
});

test('rejects a missing or incorrect test case reference', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability[0].test_refs[0].case = 'nonexistent offline feed test';
  const report = validateResponse04Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('test case is not present')));
});
