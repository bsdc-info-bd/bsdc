#!/usr/bin/env node
/** Validates active Response 03 feature, accessibility, lifecycle, and release traceability. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './verify-tlr-traceability.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(scriptDir, '../..');
const TLR_PATH = 'docs/android-enterprise-upgrade/14-response-03-tlr.json';
const RESPONSE_PATH = 'docs/android-enterprise-upgrade/08-response-03.md';
const BACKLOG_PATH = 'docs/android-enterprise-upgrade/10-execution-backlog.json';
const FEATURE_MATRIX_PATH = 'docs/android-enterprise-upgrade/07-feature-parity-matrix.csv';
const GATE_STATUSES = new Set([
  'passed',
  'passed_local',
  'passed_ci',
  'pending_ci',
  'blocked_environment',
  'pending_device',
  'pending_release',
]);
const EXTERNAL_GATE_STATUSES = new Set(['pending_ci', 'blocked_environment', 'pending_device', 'pending_release']);

function withinRoot(root, path) {
  if (typeof path !== 'string' || path.length === 0 || isAbsolute(path)) return null;
  const absolutePath = resolve(root, path);
  const fromRoot = relative(root, absolutePath);
  return fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot) ? null : absolutePath;
}

function acceptanceIds(markdown) {
  return new Set(
    [...markdown.matchAll(/^\s*-\s*\[[ xX]\]\s*\*\*(R03-AC-\d+):\*\*/gm)].map((match) => match[1]),
  );
}

function readJson(root, path, errors) {
  const filePath = withinRoot(root, path);
  if (!filePath || !existsSync(filePath)) {
    errors.push(`Required JSON file is missing or outside repository: ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid JSON at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function readFeatures(root, errors) {
  const filePath = withinRoot(root, FEATURE_MATRIX_PATH);
  if (!filePath || !existsSync(filePath)) {
    errors.push(`Required feature matrix is missing or outside repository: ${FEATURE_MATRIX_PATH}`);
    return [];
  }
  try {
    return parseCsv(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid feature matrix at ${FEATURE_MATRIX_PATH}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

function validateReferences({ entry, label, root, errors, isGate = false }) {
  const sources = Array.isArray(entry.source_refs) ? entry.source_refs : [];
  const tests = Array.isArray(entry.test_refs) ? entry.test_refs : [];
  const acceptance = Array.isArray(entry.acceptance_ids) ? entry.acceptance_ids : [];
  if (!Array.isArray(entry.source_refs) || sources.length === 0) errors.push(`${label} has no source_refs`);
  if (!Array.isArray(entry.test_refs)) errors.push(`${label} test_refs must be an array`);
  if (!Array.isArray(entry.acceptance_ids) || acceptance.length === 0) errors.push(`${label} has no acceptance_ids`);
  if (!isGate && tests.length === 0) errors.push(`${label} has no test_refs`);
  if (isGate && tests.length === 0 && !EXTERNAL_GATE_STATUSES.has(entry.status)) {
    errors.push(`${label} has no test_refs and is not an open external gate`);
  }

  for (const source of sources) {
    const path = withinRoot(root, source);
    if (!path || !existsSync(path)) errors.push(`${label} source does not exist: ${source}`);
  }
  for (const reference of tests) {
    if (!reference || typeof reference.path !== 'string' || typeof reference.case !== 'string' || !reference.case.trim()) {
      errors.push(`${label} has an invalid test reference`);
      continue;
    }
    const path = withinRoot(root, reference.path);
    if (!path || !existsSync(path)) {
      errors.push(`${label} test file does not exist: ${reference.path}`);
      continue;
    }
    if (!readFileSync(path, 'utf8').includes(reference.case)) {
      errors.push(`${label} test case is not present in ${reference.path}: ${reference.case}`);
    }
  }
  return acceptance;
}

export function validateResponse03Tlr({ manifest, backlogManifest, responseText, root = REPOSITORY_ROOT } = {}) {
  const errors = [];
  const tlr = manifest ?? readJson(root, TLR_PATH, errors);
  const backlog = backlogManifest ?? readJson(root, BACKLOG_PATH, errors);
  const responsePath = withinRoot(root, RESPONSE_PATH);
  const markdown = responseText ?? (responsePath && existsSync(responsePath) ? readFileSync(responsePath, 'utf8') : '');
  if (!markdown) errors.push(`Response specification is missing: ${RESPONSE_PATH}`);
  const features = readFeatures(root, errors);

  if (!tlr || typeof tlr !== 'object' || Array.isArray(tlr)) {
    errors.push('Response 03 TLR must be a JSON object');
    return { errors, featureCount: 0, lifecycleCount: 0, releasePendingCount: 0, releaseComplete: false };
  }
  if (tlr.schema_version !== 1) errors.push('Response 03 TLR schema_version must be 1');
  if (tlr.backlog_item !== 'RESP-03') errors.push('Response 03 TLR backlog_item must be RESP-03');
  if (typeof tlr.scope_note !== 'string' || !tlr.scope_note.trim()) errors.push('Response 03 TLR scope_note must be non-empty');
  if (typeof tlr.release_complete !== 'boolean') errors.push('Response 03 TLR release_complete must be explicit');
  if (!Array.isArray(tlr.acceptance_ids) || tlr.acceptance_ids.length === 0) errors.push('Response 03 TLR acceptance_ids must be non-empty');

  const acceptanceList = Array.isArray(tlr.acceptance_ids) ? tlr.acceptance_ids : [];
  const acceptanceSet = new Set(acceptanceList);
  if (acceptanceSet.size !== acceptanceList.length) errors.push('Response 03 acceptance IDs must be unique');
  const activeAcceptance = acceptanceIds(markdown);
  for (const id of activeAcceptance) if (!acceptanceSet.has(id)) errors.push(`Acceptance ${id} is missing from the TLR index`);
  for (const id of acceptanceSet) if (!activeAcceptance.has(id)) errors.push(`TLR acceptance ${id} is not active in ${RESPONSE_PATH}`);

  const backlogResponse = Array.isArray(backlog?.responses)
    ? backlog.responses.find((item) => item?.id === 'RESP-03')
    : null;
  if (!backlogResponse) errors.push(`RESP-03 is missing from ${BACKLOG_PATH}`);

  const traceability = Array.isArray(tlr.traceability) ? tlr.traceability : [];
  const lifecycle = Array.isArray(tlr.lifecycle) ? tlr.lifecycle : [];
  const gates = Array.isArray(tlr.release_gates) ? tlr.release_gates : [];
  if (traceability.length === 0) errors.push('Response 03 traceability must not be empty');
  if (lifecycle.length === 0) errors.push('Response 03 lifecycle must not be empty');
  if (gates.length === 0) errors.push('Response 03 release gates must not be empty');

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
    if (ids.length === 0) errors.push(`${entry.section} ${label} has no ID`);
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
      if (!ids.every((id) => id.startsWith('R03-LIFE-'))) errors.push(`${label} has an invalid lifecycle ID`);
    }
    if (entry.section === 'release_gates') {
      if (typeof entry.gate !== 'string' || !entry.gate.trim()) errors.push(`${label} has no gate description`);
      if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) errors.push(`${label} has no evidence statement`);
      if (!GATE_STATUSES.has(entry.status)) errors.push(`${label} has unknown release status ${entry.status}`);
    }

    const references = validateReferences({ entry, label, root, errors, isGate: entry.section === 'release_gates' });
    references.forEach((id) => {
      mappedAcceptance.add(id);
      if (!acceptanceSet.has(id)) errors.push(`${label} references unknown acceptance ID ${id}`);
    });
  }

  for (const id of activeAcceptance) if (!mappedAcceptance.has(id)) errors.push(`Acceptance ${id} has no TLR source/test or pending-gate mapping`);

  const activeFeatures = new Set(
    features.filter((row) => row.target_response === '03' && row.status === 'in_progress').map((row) => row.id),
  );
  for (const id of activeFeatures) if (!mappedFeatures.has(id)) errors.push(`Missing TLR mapping for active Response 03 feature ${id}`);
  for (const id of mappedFeatures) if (!activeFeatures.has(id)) errors.push(`TLR maps feature ${id} not in progress for Response 03`);

  const allGatesPassed = gates.length > 0 && gates.every((gate) => gate?.status === 'passed');
  const releaseComplete = tlr.release_complete === true && allGatesPassed;
  if (tlr.release_complete === true && !allGatesPassed) errors.push('Response 03 cannot be release-complete while a release gate is open');
  if (backlogResponse?.status === 'done' && !releaseComplete) errors.push('RESP-03 cannot be done while its TLR release record is incomplete');
  if (releaseComplete && backlogResponse?.status !== 'done') errors.push('Response 03 release completion requires RESP-03 backlog status done');

  return {
    errors,
    featureCount: mappedFeatures.size,
    lifecycleCount: lifecycle.length,
    releasePendingCount: gates.filter((gate) => gate?.status !== 'passed').length,
    releaseComplete,
  };
}

function runCli() {
  const report = validateResponse03Tlr();
  if (report.errors.length > 0) {
    process.stderr.write(`Response 03 TLR traceability failed:\n- ${report.errors.join('\n- ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `Response 03 TLR valid: ${report.featureCount} active features, ${report.lifecycleCount} lifecycle scenarios; ` +
      `${report.releasePendingCount} release gates remain open.\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
