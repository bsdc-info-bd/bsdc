import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPOSITORY_ROOT, validateResponse03Tlr } from './verify-response-03-tlr.mjs';

const tlrPath = join(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/14-response-03-tlr.json');
const backlogPath = join(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/10-execution-backlog.json');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test('maps active Response 03 features to existing source, test, and acceptance references', () => {
  const report = validateResponse03Tlr();
  assert.deepEqual(report.errors, []);
  assert.equal(report.featureCount, 3);
  assert.equal(report.lifecycleCount, 2);
  assert.equal(report.releasePendingCount, 3);
  assert.equal(report.releaseComplete, false);
});

test('fails when an active Response 03 feature loses its TLR entry', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability = manifest.traceability.filter((entry) => !entry.ids?.includes('AND-0105'));
  const report = validateResponse03Tlr({ manifest });
  assert.ok(report.errors.includes('Missing TLR mapping for active Response 03 feature AND-0105'));
});

test('fails when an acceptance criterion has no traceability or pending-gate link', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability = manifest.traceability.filter((entry) => !entry.acceptance_ids?.includes('R03-AC-01'));
  manifest.release_gates.forEach((gate) => {
    gate.acceptance_ids = gate.acceptance_ids.filter((id) => id !== 'R03-AC-01');
  });
  const report = validateResponse03Tlr({ manifest });
  assert.ok(report.errors.includes('Acceptance R03-AC-01 has no TLR source/test or pending-gate mapping'));
});

test('rejects a release-complete TLR while device and CI gates remain open', () => {
  const manifest = readJson(tlrPath);
  manifest.release_complete = true;
  const backlogManifest = readJson(backlogPath);
  backlogManifest.responses.find((response) => response.id === 'RESP-03').status = 'done';
  const report = validateResponse03Tlr({ manifest, backlogManifest });
  assert.ok(report.errors.includes('Response 03 cannot be release-complete while a release gate is open'));
  assert.ok(report.errors.includes('RESP-03 cannot be done while its TLR release record is incomplete'));
});

test('rejects a missing or incorrect source/test reference', () => {
  const manifest = readJson(tlrPath);
  manifest.traceability[0].test_refs[0].case = 'nonexistent contrast test';
  const report = validateResponse03Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('test case is not present')));
});
