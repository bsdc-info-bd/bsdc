import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { REPOSITORY_ROOT, validateResponse01Tlr } from './verify-tlr-traceability.mjs';

const manifestPath = resolve(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/11-response-01-tlr.json');
const readManifest = () => JSON.parse(readFileSync(manifestPath, 'utf8'));

test('covers every active Response 01 feature and screen row', () => {
  const report = validateResponse01Tlr();
  assert.deepEqual(report.errors, []);
  assert.equal(report.screenCount, 3);
  assert.equal(report.featureCount, 22);
  assert.ok(report.routeCount >= 10);
  assert.equal(report.rpcCount, 2);
  assert.equal(report.lifecycleCount, 7);
  assert.equal(report.releasePendingCount, 4);
  assert.equal(report.releaseComplete, false);
});

test('fails when an active feature ID loses its traceability row', () => {
  const manifest = readManifest();
  manifest.traceability = manifest.traceability.filter((entry) => !entry.ids?.includes('AND-0018'));
  const report = validateResponse01Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('Missing TLR mapping for active Response 01 feature AND-0018')));
});

test('fails when a required lifecycle transition loses its traceability row', () => {
  const manifest = readManifest();
  manifest.lifecycle = manifest.lifecycle.filter((entry) => entry.id !== 'R01-LIFE-BACKGROUND-FOREGROUND');
  const report = validateResponse01Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('Missing required TLR lifecycle scenario R01-LIFE-BACKGROUND-FOREGROUND')));
});

test('fails when an active acceptance criterion is omitted from the TLR index', () => {
  const manifest = readManifest();
  manifest.acceptance_ids = manifest.acceptance_ids.filter((id) => id !== 'R01-AC-08');
  const report = validateResponse01Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('Acceptance criterion R01-AC-08 is missing from TLR acceptance_ids')));
});

test('fails when a referenced test case or acceptance ID is missing', () => {
  const manifest = readManifest();
  const row = manifest.traceability.find((entry) => entry.ids?.includes('AND-0018'));
  row.test_refs[0].case = 'no-such-contract-test';
  row.acceptance_ids[0] = 'R01-AC-999';
  const report = validateResponse01Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('test case is not present')));
  assert.ok(report.errors.some((error) => error.includes('unknown acceptance ID R01-AC-999')));
});

test('fails closed if a response is marked release-complete before all gates pass', () => {
  const manifest = readManifest();
  manifest.release_complete = true;
  const report = validateResponse01Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('release_complete cannot be true')));
});

test('requires the execution backlog to close RESP-01 before release completion', () => {
  const manifest = readManifest();
  manifest.release_complete = true;
  manifest.release_gates = manifest.release_gates.map((gate) => ({ ...gate, status: 'passed' }));
  const report = validateResponse01Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('requires RESP-01 to be marked done')));
});

test('rejects a done backlog item while any release gate is still open', () => {
  const backlogPath = resolve(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/10-execution-backlog.json');
  const backlogManifest = JSON.parse(readFileSync(backlogPath, 'utf8'));
  backlogManifest.responses.find((item) => item.id === 'RESP-01').status = 'done';
  const report = validateResponse01Tlr({ backlogManifest });
  assert.ok(report.errors.some((error) => error.includes('cannot be marked done while the TLR release record is incomplete')));
});
