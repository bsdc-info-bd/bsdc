#!/usr/bin/env node
/** Validates Response 02 traceability, state lifecycle, dependency gates, and release evidence. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './verify-tlr-traceability.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(scriptDir, '../..');
const TLR_PATH = 'docs/android-enterprise-upgrade/12-response-02-tlr.json';
const RESPONSE_PATH = 'docs/android-enterprise-upgrade/08-response-02.md';
const BACKLOG_PATH = 'docs/android-enterprise-upgrade/10-execution-backlog.json';
const SCREEN_INVENTORY_PATH = 'docs/android-enterprise-upgrade/06-screen-inventory.csv';
const FEATURE_MATRIX_PATH = 'docs/android-enterprise-upgrade/07-feature-parity-matrix.csv';
const ALLOWED_GATE_STATUSES = new Set(['passed', 'passed_local', 'passed_ci', 'blocked_environment', 'pending_device', 'pending_release']);
const EXTERNAL_GATE_STATUSES = new Set(['blocked_environment', 'pending_device', 'pending_release']);

function withinRoot(root, path) {
  if (typeof path !== 'string' || path.length === 0 || isAbsolute(path)) return null;
  const absolutePath = resolve(root, path);
  const fromRoot = relative(root, absolutePath);
  return fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot) ? null : absolutePath;
}

function acceptanceIds(markdown) {
  return new Set([...markdown.matchAll(/^\s*-\s*\[[ xX]\]\s*\*\*(R02-AC-\d+):\*\*/gm)].map((match) => match[1]));
}

function getJson(root, path, errors) {
  const filePath = withinRoot(root, path);
  if (!filePath || !existsSync(filePath)) {
    errors.push(`Required file is missing or outside repository: ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid JSON at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function getCsv(root, path, errors) {
  const filePath = withinRoot(root, path);
  if (!filePath || !existsSync(filePath)) {
    errors.push(`Required inventory is missing or outside repository: ${path}`);
    return [];
  }
  try {
    return parseCsv(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid CSV at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

function idsOf(entries, kind) {
  return (entries ?? []).filter((entry) => entry?.kind === kind).flatMap((entry) => Array.isArray(entry.ids) ? entry.ids : []);
}

function validateReferences({ entry, label, root, errors, isReleaseGate = false }) {
  const sources = Array.isArray(entry.source_refs) ? entry.source_refs : [];
  const tests = Array.isArray(entry.test_refs) ? entry.test_refs : [];
  const acceptance = Array.isArray(entry.acceptance_ids) ? entry.acceptance_ids : [];
  if (sources.length === 0) errors.push(`${label} has no source_refs`);
  if (!Array.isArray(entry.test_refs)) errors.push(`${label} test_refs must be an array`);
  if (!Array.isArray(entry.acceptance_ids) || acceptance.length === 0) errors.push(`${label} has no acceptance_ids`);
  if (!isReleaseGate && tests.length === 0) errors.push(`${label} has no test_refs`);
  if (isReleaseGate && tests.length === 0 && !EXTERNAL_GATE_STATUSES.has(entry.status)) {
    errors.push(`${label} has no tests and is not an external/pending gate`);
  }

  for (const source of sources) {
    const filePath = withinRoot(root, source);
    if (!filePath || !existsSync(filePath)) errors.push(`${label} source does not exist: ${source}`);
  }
  for (const reference of tests) {
    if (!reference || typeof reference.path !== 'string' || typeof reference.case !== 'string' || !reference.case.trim()) {
      errors.push(`${label} has an invalid test reference`);
      continue;
    }
    const filePath = withinRoot(root, reference.path);
    if (!filePath || !existsSync(filePath)) {
      errors.push(`${label} test file does not exist: ${reference.path}`);
      continue;
    }
    if (!readFileSync(filePath, 'utf8').includes(reference.case)) {
      errors.push(`${label} test case is not present in ${reference.path}: ${reference.case}`);
    }
  }
  return acceptance;
}

export function validateResponse02Tlr({ manifest, backlogManifest, responseText, root = REPOSITORY_ROOT } = {}) {
  const errors = [];
  const tlr = manifest ?? getJson(root, TLR_PATH, errors);
  const backlog = backlogManifest ?? getJson(root, BACKLOG_PATH, errors);
  const responsePath = withinRoot(root, RESPONSE_PATH);
  const markdown = responseText ?? (responsePath && existsSync(responsePath) ? readFileSync(responsePath, 'utf8') : '');
  if (!markdown) errors.push(`Response specification is missing: ${RESPONSE_PATH}`);
  const screens = getCsv(root, SCREEN_INVENTORY_PATH, errors);
  const features = getCsv(root, FEATURE_MATRIX_PATH, errors);

  if (!tlr || typeof tlr !== 'object' || Array.isArray(tlr)) {
    errors.push('Response 02 TLR record must be a JSON object');
    return { errors, screenCount: 0, featureCount: 0, routeCount: 0, lifecycleCount: 0, releasePendingCount: 0, releaseComplete: false };
  }
  if (tlr.schema_version !== 1) errors.push('Response 02 TLR schema_version must be 1');
  if (tlr.backlog_item !== 'RESP-02') errors.push('Response 02 TLR backlog_item must be RESP-02');
  if (typeof tlr.scope_note !== 'string' || !tlr.scope_note.trim()) errors.push('Response 02 TLR scope_note must be non-empty');
  if (typeof tlr.release_complete !== 'boolean') errors.push('Response 02 TLR release_complete must be explicit');
  if (!Array.isArray(tlr.acceptance_ids) || tlr.acceptance_ids.length === 0) errors.push('Response 02 TLR acceptance_ids must be non-empty');

  const acceptanceList = Array.isArray(tlr.acceptance_ids) ? tlr.acceptance_ids : [];
  const acceptanceSet = new Set(acceptanceList);
  if (acceptanceSet.size !== acceptanceList.length) errors.push('Response 02 acceptance IDs must be unique');
  const activeAcceptance = acceptanceIds(markdown);
  for (const id of activeAcceptance) if (!acceptanceSet.has(id)) errors.push(`Acceptance ${id} is missing from the TLR index`);
  for (const id of acceptanceSet) if (!activeAcceptance.has(id)) errors.push(`TLR acceptance ${id} is not an active criterion in ${RESPONSE_PATH}`);

  const backlogResponse = Array.isArray(backlog?.responses) ? backlog.responses.find((item) => item?.id === 'RESP-02') : null;
  const response01 = Array.isArray(backlog?.responses) ? backlog.responses.find((item) => item?.id === 'RESP-01') : null;
  if (!backlogResponse) errors.push(`RESP-02 is missing from ${BACKLOG_PATH}`);

  const traceability = Array.isArray(tlr.traceability) ? tlr.traceability : [];
  const lifecycle = Array.isArray(tlr.lifecycle) ? tlr.lifecycle : [];
  const gates = Array.isArray(tlr.release_gates) ? tlr.release_gates : [];
  if (traceability.length === 0) errors.push('Response 02 traceability must not be empty');
  if (lifecycle.length === 0) errors.push('Response 02 lifecycle scenarios must not be empty');
  if (gates.length === 0) errors.push('Response 02 release_gates must not be empty');

  const mappedAcceptance = new Set();
  const seenIds = new Map();
  const allowedKinds = new Set(['screen', 'feature', 'route', 'module', 'plan', 'tlr']);
  const allEntries = [
    ...traceability.map((entry) => ({ ...entry, section: 'traceability' })),
    ...lifecycle.map((entry) => ({ ...entry, section: 'lifecycle' })),
    ...gates.map((entry) => ({ ...entry, section: 'release_gates' })),
  ];
  for (const entry of allEntries) {
    const entryIds = Array.isArray(entry.ids) ? entry.ids : entry.id ? [entry.id] : [];
    const label = entryIds.join(',') || '<missing-id>';
    if (entryIds.length === 0) errors.push(`${entry.section} ${label} has no ID`);
    for (const id of entryIds) {
      if (typeof id !== 'string' || !id.trim()) errors.push(`${entry.section} has a blank ID`);
      else if (seenIds.has(id)) errors.push(`TLR ID ${id} is duplicated in ${entry.section} and ${seenIds.get(id)}`);
      else seenIds.set(id, entry.section);
    }
    if (entry.section === 'traceability' && !allowedKinds.has(entry.kind)) errors.push(`${label} has unsupported kind ${entry.kind}`);
    if (entry.section === 'traceability' && (typeof entry.evidence_status !== 'string' || !entry.evidence_status.trim())) errors.push(`${label} has no evidence_status`);
    if (entry.section === 'lifecycle' && (typeof entry.scenario !== 'string' || !entry.scenario.trim())) errors.push(`${label} has no lifecycle scenario`);
    if (entry.section === 'lifecycle' && (typeof entry.status !== 'string' || !entry.status.trim())) errors.push(`${label} has no lifecycle status`);
    if (entry.section === 'release_gates') {
      if (typeof entry.gate !== 'string' || !entry.gate.trim()) errors.push(`${label} has no gate description`);
      if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) errors.push(`${label} has no evidence statement`);
      if (!ALLOWED_GATE_STATUSES.has(entry.status)) errors.push(`${label} has unknown gate status ${entry.status}`);
    }
    for (const id of validateReferences({ entry, label, root, errors, isReleaseGate: entry.section === 'release_gates' })) {
      mappedAcceptance.add(id);
      if (!acceptanceSet.has(id)) errors.push(`${label} references unknown acceptance ID ${id}`);
    }
  }

  for (const id of activeAcceptance) if (!mappedAcceptance.has(id)) errors.push(`Acceptance ${id} has no source/test TLR mapping`);
  const screenIds = new Set(screens.filter((row) => row.response === '02').map((row) => row.id));
  const activeFeatureIds = new Set(features.filter((row) => row.target_response === '02' && row.status === 'in_progress').map((row) => row.id));
  const mappedScreens = new Set(idsOf(traceability, 'screen'));
  const mappedFeatures = new Set(idsOf(traceability, 'feature'));
  for (const id of screenIds) if (!mappedScreens.has(id)) errors.push(`Missing TLR mapping for Response 02 screen ${id}`);
  for (const id of mappedScreens) if (!screenIds.has(id)) errors.push(`TLR maps screen ${id} not assigned to Response 02`);
  for (const id of activeFeatureIds) if (!mappedFeatures.has(id)) errors.push(`Missing TLR mapping for active Response 02 feature ${id}`);
  for (const id of mappedFeatures) if (!activeFeatureIds.has(id)) errors.push(`TLR maps feature ${id} not in-progress for Response 02`);

  const routes = idsOf(traceability, 'route');
  for (const id of routes) if (typeof id !== 'string' || !id.startsWith('R02-ROUTE-')) errors.push(`Invalid Response 02 route ID ${id}`);
  if (routes.length === 0) errors.push('Response 02 TLR must map its diagnostics route');

  const lifecycleIds = new Set(lifecycle.map((entry) => entry?.id).filter((id) => typeof id === 'string'));
  for (const id of lifecycleIds) if (!id.startsWith('R02-LIFE-')) errors.push(`Invalid Response 02 lifecycle ID ${id}`);
  const allGatesPassed = gates.length > 0 && gates.every((gate) => gate?.status === 'passed');
  const releaseComplete = tlr.release_complete === true && allGatesPassed;
  if (tlr.release_complete === true && !allGatesPassed) errors.push('Response 02 cannot be release-complete while a gate is open');
  if (backlogResponse?.status === 'done' && !releaseComplete) errors.push('RESP-02 cannot be done while its release record is incomplete');
  if (releaseComplete && backlogResponse?.status !== 'done') errors.push('Response 02 release completion requires RESP-02 backlog status done');
  if (releaseComplete && response01?.status !== 'done') errors.push('Response 02 release completion requires its RESP-01 dependency to be done');

  return {
    errors,
    screenCount: mappedScreens.size,
    featureCount: mappedFeatures.size,
    routeCount: new Set(routes).size,
    lifecycleCount: lifecycle.length,
    releasePendingCount: gates.filter((gate) => gate?.status !== 'passed').length,
    releaseComplete,
  };
}

function runCli() {
  const report = validateResponse02Tlr();
  if (report.errors.length > 0) {
    process.stderr.write(`Response 02 TLR traceability failed:\n- ${report.errors.join('\n- ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `Response 02 TLR valid: ${report.screenCount} screens, ${report.featureCount} active features, ` +
      `${report.routeCount} route, ${report.lifecycleCount} lifecycle scenarios; ` +
      `${report.releasePendingCount} release gates remain open.\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
