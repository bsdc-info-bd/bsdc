import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { REPOSITORY_ROOT, validateLargeFileSplitPlan } from './verify-large-file-split-plan.mjs';

const planPath = resolve(REPOSITORY_ROOT, 'docs/android-enterprise-upgrade/12-large-file-split-plan.csv');
const readPlan = () => readFileSync(planPath, 'utf8');

test('every Android production source over 1,000 lines has a documented split task', () => {
  const report = validateLargeFileSplitPlan();
  assert.deepEqual(report.errors, []);
  assert.equal(report.trackedCount, report.oversizedCount);
  assert.ok(report.trackedCount >= 10);
});

test('fails when an oversized file loses its split task', () => {
  const lines = readPlan().split(/\r?\n/);
  const firstTask = lines.findIndex((line) => line.startsWith('R02-SPLIT-001,'));
  lines.splice(firstTask, 1);
  const report = validateLargeFileSplitPlan({ planText: lines.join('\n') });
  assert.ok(report.errors.some((error) => error.includes('Oversized Android source has no split task')));
});

test('fails on incomplete or duplicate split tasks', () => {
  const planText = `${readPlan()}R02-SPLIT-001,android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt,1,1000,02,,,planned\n`;
  const report = validateLargeFileSplitPlan({ planText });
  assert.ok(report.errors.some((error) => error.includes('Duplicate large-file split task R02-SPLIT-001')));
  assert.ok(report.errors.some((error) => error.includes('must document both strategy and tests')));
});
