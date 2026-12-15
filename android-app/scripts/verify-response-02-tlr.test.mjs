import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { REPOSITORY_ROOT, validateResponse02Tlr } from './verify-response-02-tlr.mjs';

const manifestPath = resolve(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/12-response-02-tlr.json');
const backlogPath = resolve(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/10-execution-backlog.json');
const readManifest = () => JSON.parse(readFileSync(manifestPath, 'utf8'));

test('maps every active Response 02 screen and feature to source, tests, and acceptance', () => {
  const report = validateResponse02Tlr();
  assert.deepEqual(report.errors, []);
  assert.equal(report.screenCount, 1);
  assert.equal(report.featureCount, 6);
  assert.equal(report.routeCount, 1);
  assert.equal(report.lifecycleCount, 3);
  assert.ok(report.releasePendingCount >= 3);
  assert.equal(report.releaseComplete, false);
});

test('fails when an active Response 02 feature loses its TLR entry', () => {
  const manifest = readManifest();
  manifest.traceability = manifest.traceability.filter((entry) => !entry.ids?.includes('AND-0465'));
  const report = validateResponse02Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('Missing TLR mapping for active Response 02 feature AND-0465')));
});

test('fails when a criterion is missing or a cited test does not exist', () => {
  const manifest = readManifest();
  manifest.acceptance_ids = manifest.acceptance_ids.filter((id) => id !== 'R02-AC-05');
  manifest.traceability.find((entry) => entry.ids?.includes('AND-0471')).test_refs[0].case = 'missing diagnostics test case';
  const report = validateResponse02Tlr({ manifest });
  assert.ok(report.errors.some((error) => error.includes('Acceptance R02-AC-05 is missing from the TLR index')));
  assert.ok(report.errors.some((error) => error.includes('test case is not present')));
});

test('fails closed if an open implementation or external gate is marked done', () => {
  const manifest = readManifest();
  manifest.release_complete = true;
  const backlogManifest = JSON.parse(readFileSync(backlogPath, 'utf8'));
  backlogManifest.responses.find((item) => item.id === 'RESP-02').status = 'done';
  const report = validateResponse02Tlr({ manifest, backlogManifest });
  assert.ok(report.errors.some((error) => error.includes('cannot be release-complete while a gate is open')));
  assert.ok(report.errors.some((error) => error.includes('cannot be done while its release record is incomplete')));
});
