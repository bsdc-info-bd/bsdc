#!/usr/bin/env node
/** Validates Response 05 outbox, Realtime, deep-link, media, and device-evidence traceability. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './verify-tlr-traceability.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(scriptDir, '../..');
const TLR_PATH = 'docs/android-enterprise-upgrade/16-response-05-tlr.json';
const RESPONSE_PATH = 'docs/android-enterprise-upgrade/08-response-05.md';
const BACKLOG_PATH = 'docs/android-enterprise-upgrade/10-execution-backlog.json';
const FEATURE_MATRIX_PATH = 'docs/android-enterprise-upgrade/07-feature-parity-matrix.csv';
const GATE_STATUSES = new Set([
  'passed',
  'passed_ci',
  'pending_ci',
  'pending_backend',
  'pending_device',
  'pending_release',
  'blocked_environment',
]);

function withinRoot(root, path) {
  if (typeof path !== 'string' || path.length === 0 || isAbsolute(path)) return null;
  const absolutePath = resolve(root, path);
  const fromRoot = relative(root, absolutePath);
  return fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot) ? null : absolutePath;
}

function readJson(root, path, errors) {
  const absolutePath = withinRoot(root, path);
  if (!absolutePath || !existsSync(absolutePath)) {
    errors.push(`Required JSON file is missing or outside repository: ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid JSON at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function readFeatures(root, errors) {
  const absolutePath = withinRoot(root, FEATURE_MATRIX_PATH);
  if (!absolutePath || !existsSync(absolutePath)) {
    errors.push(`Feature matrix is missing or outside repository: ${FEATURE_MATRIX_PATH}`);
    return [];
  }
  try {
    return parseCsv(readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    errors.push(`Feature matrix is invalid: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

function validateReferences({ entry, label, root, errors }) {
  const sourceRefs = Array.isArray(entry.source_refs) ? entry.source_refs : [];
  const testRefs = Array.isArray(entry.test_refs) ? entry.test_refs : [];
  if (sourceRefs.length === 0) errors.push(`${label} has no source references`);
  for (const reference of sourceRefs) {
    const path = withinRoot(root, reference);
    if (!path || !existsSync(path)) errors.push(`${label} source file does not exist: ${reference}`);
  }
  for (const reference of testRefs) {
    const path = withinRoot(root, reference?.path);
    if (!path || !existsSync(path)) {
      errors.push(`${label} test file does not exist: ${reference?.path}`);
      continue;
    }
    if (typeof reference.case !== 'string' || !reference.case.trim()) {
      errors.push(`${label} has a blank test case reference in ${reference.path}`);
      continue;
    }
    if (!readFileSync(path, 'utf8').includes(reference.case)) {
      errors.push(`${label} test case is not present in ${reference.path}: ${reference.case}`);
    }
  }
}

export function validateResponse05Tlr({ manifest, backlogManifest, responseText, root = REPOSITORY_ROOT } = {}) {
  const errors = [];
  const tlr = manifest ?? readJson(root, TLR_PATH, errors);
  const backlog = backlogManifest ?? readJson(root, BACKLOG_PATH, errors);
  const responsePath = withinRoot(root, RESPONSE_PATH);
  const markdown = responseText ?? (responsePath && existsSync(responsePath) ? readFileSync(responsePath, 'utf8') : '');
  if (!markdown) errors.push(`Response specification is missing: ${RESPONSE_PATH}`);
  const features = readFeatures(root, errors);

  if (!tlr || typeof tlr !== 'object' || Array.isArray(tlr)) {
    errors.push('Response 05 TLR must be a JSON object');
    return { errors, featureCount: 0, lifecycleCount: 0, releasePendingCount: 0, releaseComplete: false };
  }
  if (tlr.schema_version !== 1) errors.push('Response 05 TLR schema_version must be 1');
  if (tlr.backlog_item !== 'RESP-05') errors.push('Response 05 TLR backlog_item must be RESP-05');
  if (typeof tlr.scope_note !== 'string' || !tlr.scope_note.trim()) errors.push('Response 05 TLR scope_note must be non-empty');
  if (typeof tlr.release_complete !== 'boolean') errors.push('Response 05 TLR release_complete must be explicit');
  if (!Array.isArray(tlr.acceptance_ids) || tlr.acceptance_ids.length === 0) errors.push('Response 05 acceptance_ids must be non-empty');

  const acceptanceList = Array.isArray(tlr.acceptance_ids) ? tlr.acceptance_ids : [];
  const acceptanceSet = new Set(acceptanceList);
  if (acceptanceSet.size !== acceptanceList.length) errors.push('Response 05 acceptance IDs must be unique');
  const activeAcceptance = new Set(
    [...markdown.matchAll(/^\s*-\s*\[[ xX]\]\s*\*\*(R05-AC-\d+):/gm)].map((match) => match[1]),
  );
  for (const id of activeAcceptance) if (!acceptanceSet.has(id)) errors.push(`Acceptance ${id} is missing from the TLR index`);
  for (const id of acceptanceSet) if (!activeAcceptance.has(id)) errors.push(`TLR acceptance ${id} is not active in ${RESPONSE_PATH}`);

  const backlogResponse = Array.isArray(backlog?.responses)
    ? backlog.responses.find((item) => item?.id === 'RESP-05')
    : null;
  if (!backlogResponse) errors.push(`RESP-05 is missing from ${BACKLOG_PATH}`);

  const traceability = Array.isArray(tlr.traceability) ? tlr.traceability : [];
  const lifecycle = Array.isArray(tlr.lifecycle) ? tlr.lifecycle : [];
  const gates = Array.isArray(tlr.release_gates) ? tlr.release_gates : [];
  if (traceability.length === 0) errors.push('Response 05 traceability must not be empty');
  if (lifecycle.length === 0) errors.push('Response 05 lifecycle must not be empty');
  if (gates.length === 0) errors.push('Response 05 release gates must not be empty');

  const seenIds = new Set();
  const mappedAcceptance = new Set();
  const mappedFeatures = new Set();
  const entries = [
    ...traceability.map((entry) => ({ ...entry, section: 'traceability' })),
    ...lifecycle.map((entry) => ({ ...entry, section: 'lifecycle' })),
    ...gates.map((entry) => ({ ...entry, section: 'release_gates' })),
  ];
  for (const entry of entries) {
    const ids = Array.isArray(entry.ids) ? entry.ids : entry.id ? [entry.id] : [];
    const label = ids.join(',') || '<missing-id>';
    if (ids.length === 0) errors.push(`${entry.section} entry has no ID`);
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) errors.push(`${entry.section} contains a blank ID`);
      else if (seenIds.has(id)) errors.push(`TLR ID ${id} is duplicated`);
      else seenIds.add(id);
    }

    if (entry.section === 'traceability') {
      if (!new Set(['feature', 'tlr']).has(entry.kind)) errors.push(`${label} has unsupported traceability kind ${entry.kind}`);
      if (typeof entry.evidence_status !== 'string' || !entry.evidence_status.trim()) errors.push(`${label} has no evidence_status`);
      if (entry.kind === 'feature') ids.forEach((id) => mappedFeatures.add(id));
    }
    if (entry.section === 'lifecycle') {
      if (typeof entry.scenario !== 'string' || !entry.scenario.trim()) errors.push(`${label} has no lifecycle scenario`);
      if (typeof entry.status !== 'string' || !entry.status.trim()) errors.push(`${label} has no lifecycle status`);
      if (!ids.every((id) => id.startsWith('R05-LIFE-'))) errors.push(`${label} has an invalid lifecycle ID`);
    }
    if (entry.section === 'release_gates') {
      if (typeof entry.gate !== 'string' || !entry.gate.trim()) errors.push(`${label} has no gate description`);
      if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) errors.push(`${label} has no evidence statement`);
      if (!GATE_STATUSES.has(entry.status)) errors.push(`${label} has unknown release status ${entry.status}`);
    }

    validateReferences({ entry, label, root, errors });
    for (const id of Array.isArray(entry.acceptance_ids) ? entry.acceptance_ids : []) {
      mappedAcceptance.add(id);
      if (!acceptanceSet.has(id)) errors.push(`${label} references unknown acceptance ID ${id}`);
    }
  }

  for (const id of activeAcceptance) if (!mappedAcceptance.has(id)) errors.push(`Acceptance ${id} has no TLR source/test or pending-gate mapping`);
  const activeFeatures = new Set(
    features.filter((row) => row.target_response === '05' && row.status === 'in_progress').map((row) => row.id),
  );
  for (const id of activeFeatures) if (!mappedFeatures.has(id)) errors.push(`Missing TLR mapping for active Response 05 feature ${id}`);
  for (const id of mappedFeatures) if (!activeFeatures.has(id)) errors.push(`TLR maps feature ${id} not in progress for Response 05`);

  const allGatesPassed = gates.length > 0 && gates.every((gate) => gate?.status === 'passed');
  const releaseComplete = tlr.release_complete === true && allGatesPassed;
  if (tlr.release_complete === true && !allGatesPassed) errors.push('Response 05 cannot be release-complete while a release gate is open');
  if (backlogResponse?.status === 'done' && !releaseComplete) errors.push('RESP-05 cannot be done while its TLR release record is incomplete');
  if (releaseComplete && backlogResponse?.status !== 'done') errors.push('Response 05 release completion requires RESP-05 backlog status done');

  return {
    errors,
    featureCount: mappedFeatures.size,
    lifecycleCount: lifecycle.length,
    releasePendingCount: gates.filter((gate) => gate?.status !== 'passed').length,
    releaseComplete,
  };
}

function runCli() {
  const report = validateResponse05Tlr();
  if (report.errors.length > 0) {
    process.stderr.write(`Response 05 TLR traceability failed:\n- ${report.errors.join('\n- ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `Response 05 TLR valid: ${report.featureCount} active features, ${report.lifecycleCount} lifecycle scenarios; ` +
      `${report.releasePendingCount} release gates remain open.\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
