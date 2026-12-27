import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPOSITORY_ROOT, validateResponse05Tlr } from './verify-response-05-tlr.mjs';

const tlrPath = join(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/16-response-05-tlr.json');
const backlogPath = join(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/10-execution-backlog.json');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

test('maps all active Response 05 features to source tests and acceptance criteria', () => {
  const report = validateResponse05Tlr();
  assert.deepEqual(report.errors, []);
  assert.equal(report.featureCount, 8);
  assert.equal(report.lifecycleCount, 4);
  assert.equal(report.releasePendingCount, 4);
  assert.equal(report.releaseComplete, false);
});

test('fails when an active Response 05 feature loses its traceability entry', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability = manifest.traceability.filter((entry) => !entry.ids?.includes('AND-0268'));
  const report = validateResponse05Tlr({ manifest });
  assert.ok(report.errors.includes('Missing TLR mapping for active Response 05 feature AND-0268'));
});

test('fails when a Response 05 acceptance criterion has no evidence mapping', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability.forEach((entry) => {
    entry.acceptance_ids = entry.acceptance_ids.filter((id) => id !== 'R05-AC-02');
  });
  manifest.lifecycle.forEach((entry) => {
    entry.acceptance_ids = entry.acceptance_ids.filter((id) => id !== 'R05-AC-02');
  });
  manifest.release_gates.forEach((gate) => {
    gate.acceptance_ids = gate.acceptance_ids.filter((id) => id !== 'R05-AC-02');
  });
  const report = validateResponse05Tlr({ manifest });
  assert.ok(report.errors.includes('Acceptance R05-AC-02 has no TLR source/test or pending-gate mapping'));
});

test('rejects release completion while CI, backend, or device gates are open', () => {
  const manifest = readJson(tlrPath);
  manifest.release_complete = true;
  const backlogManifest = readJson(backlogPath);
  backlogManifest.responses.find((response) => response.id === 'RESP-05').status = 'done';
  const report = validateResponse05Tlr({ manifest, backlogManifest });
  assert.ok(report.errors.includes('Response 05 cannot be release-complete while a release gate is open'));
  assert.ok(report.errors.includes('RESP-05 cannot be done while its TLR release record is incomplete'));
});

test('rejects a missing or incorrect test case reference', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability[0].test_refs[0].case = 'nonexistent offline feed test';
  const report = validateResponse05Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('test case is not present')));
});
