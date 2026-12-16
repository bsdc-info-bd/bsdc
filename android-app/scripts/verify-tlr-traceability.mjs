#!/usr/bin/env node
/**
 * Enforces the Response 01 Traceability · Lifecycle · Release (TLR) record.
 *
 * This is a bookkeeping gate, not proof that Android tests ran or that a release
 * is safe. It verifies that current inventory items are linked to existing source,
 * test cases, backlog entries, acceptance IDs, and explicit release-gate states.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(scriptDir, '../..');
const TRACEABILITY_PATH = 'docs/android-enterprise-upgrade/11-response-01-tlr.json';
const SCREEN_INVENTORY_PATH = 'docs/android-enterprise-upgrade/06-screen-inventory.csv';
const FEATURE_MATRIX_PATH = 'docs/android-enterprise-upgrade/07-feature-parity-matrix.csv';
const BACKLOG_PATH = 'docs/android-enterprise-upgrade/10-execution-backlog.json';
const RESPONSE_PATH = 'docs/android-enterprise-upgrade/08-response-01.md';
const REQUIRED_LIFECYCLE_IDS = new Set([
  'R01-LIFE-AUTH',
  'R01-LIFE-SAVED-STATE',
  'R01-LIFE-WARM-INTENT',
  'R01-LIFE-ACCOUNT-SWITCH',
  'R01-LIFE-SIGNOUT-ACCOUNT-DATA',
  'R01-LIFE-OFFLINE-ONLINE',
  'R01-LIFE-BACKGROUND-FOREGROUND',
]);

function acceptanceIdsFromMarkdown(markdown) {
  return new Set(
    [...markdown.matchAll(/^\s*-\s*\[[ xX]\]\s*\*\*(R01-AC-\d+):\*\*/gm)]
      .map((match) => match[1]),
  );
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error('CSV contains an unterminated quoted field');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const headers = rows.shift() ?? [];
  if (headers.length === 0 || new Set(headers).size !== headers.length) {
    throw new Error('CSV must have a unique, non-empty header row');
  }
  return rows
    .filter((values) => values.some((value) => value.length > 0))
    .map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

function withinRoot(root, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || isAbsolute(relativePath)) return null;
  const absolutePath = resolve(root, relativePath);
  const fromRoot = relative(root, absolutePath);
  if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) return null;
  return absolutePath;
}

function readJson(root, relativePath, errors) {
  const filePath = withinRoot(root, relativePath);
  if (!filePath || !existsSync(filePath)) {
    errors.push(`Required JSON file is missing or outside repository: ${relativePath}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid JSON at ${relativePath}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function readCsv(root, relativePath, errors) {
  const filePath = withinRoot(root, relativePath);
  if (!filePath || !existsSync(filePath)) {
    errors.push(`Required CSV file is missing or outside repository: ${relativePath}`);
    return [];
  }
  try {
    return parseCsv(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`Invalid CSV at ${relativePath}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

function refIds(entries, kind) {
  return (entries ?? [])
    .filter((entry) => entry && entry.kind === kind)
    .flatMap((entry) => Array.isArray(entry.ids) ? entry.ids : []);
}

export function validateResponse01Tlr({ manifest, backlogManifest, root = REPOSITORY_ROOT } = {}) {
  const errors = [];
  const tlr = manifest ?? readJson(root, TRACEABILITY_PATH, errors);
  const screens = readCsv(root, SCREEN_INVENTORY_PATH, errors);
  const features = readCsv(root, FEATURE_MATRIX_PATH, errors);
  const backlog = backlogManifest ?? readJson(root, BACKLOG_PATH, errors);
  const responsePath = withinRoot(root, RESPONSE_PATH);
  const responseText = responsePath && existsSync(responsePath) ? readFileSync(responsePath, 'utf8') : '';

  if (!tlr || typeof tlr !== 'object' || Array.isArray(tlr)) {
    errors.push('TLR record must be a JSON object');
    return {
      errors,
      featureCount: 0,
      screenCount: 0,
      routeCount: 0,
      rpcCount: 0,
      lifecycleCount: 0,
      releasePendingCount: 0,
      releaseComplete: false,
    };
  }
  if (tlr.schema_version !== 1) errors.push('TLR schema_version must be 1');
  if (tlr.backlog_item !== 'RESP-01') errors.push('TLR backlog_item must be RESP-01');
  if (typeof tlr.scope_note !== 'string' || !tlr.scope_note.trim()) errors.push('TLR scope_note must be a non-empty string');
  if (typeof tlr.release_complete !== 'boolean') errors.push('TLR release_complete must be an explicit boolean');
  if (!Array.isArray(tlr.acceptance_ids) || tlr.acceptance_ids.length === 0) {
    errors.push('TLR acceptance_ids must be a non-empty array');
  }
  if (!responseText) errors.push(`Response specification is missing: ${RESPONSE_PATH}`);

  const acceptanceIds = new Set(Array.isArray(tlr.acceptance_ids) ? tlr.acceptance_ids : []);
  if (acceptanceIds.size !== (Array.isArray(tlr.acceptance_ids) ? tlr.acceptance_ids.length : 0)) {
    errors.push('TLR acceptance IDs must be unique');
  }
  const responseAcceptanceIds = acceptanceIdsFromMarkdown(responseText);
  for (const acceptanceId of responseAcceptanceIds) {
    if (!acceptanceIds.has(acceptanceId)) errors.push(`Acceptance criterion ${acceptanceId} is missing from TLR acceptance_ids`);
  }
  for (const acceptanceId of acceptanceIds) {
    if (!responseAcceptanceIds.has(acceptanceId)) errors.push(`Acceptance ID ${acceptanceId} is not an active criterion in ${RESPONSE_PATH}`);
  }

  const responseBacklog = Array.isArray(backlog?.responses)
    ? backlog.responses.find((item) => item?.id === tlr.backlog_item)
    : null;
  if (!responseBacklog) errors.push(`Backlog item ${tlr.backlog_item} does not exist in ${BACKLOG_PATH}`);

  const traceability = Array.isArray(tlr.traceability) ? tlr.traceability : [];
  const lifecycle = Array.isArray(tlr.lifecycle) ? tlr.lifecycle : [];
  const releaseGates = Array.isArray(tlr.release_gates) ? tlr.release_gates : [];
  if (traceability.length === 0) errors.push('TLR traceability must not be empty');
  if (lifecycle.length === 0) errors.push('TLR lifecycle scenarios must not be empty');
  if (releaseGates.length === 0) errors.push('TLR release_gates must not be empty');

  const allEntries = [
    ...traceability.map((entry) => ({ ...entry, _section: 'traceability' })),
    ...lifecycle.map((entry) => ({ ...entry, _section: 'lifecycle' })),
    ...releaseGates.map((entry) => ({ ...entry, _section: 'release_gates' })),
  ];
  const seenIds = new Map();
  const mappedAcceptanceIds = new Set();
  const allowedTraceKinds = new Set(['screen', 'feature', 'route', 'rpc', 'tlr']);
  const externalGateStatuses = new Set(['blocked_environment', 'pending_device', 'pending_release']);

  for (const entry of allEntries) {
    const ids = Array.isArray(entry.ids) ? entry.ids : entry.id ? [entry.id] : [];
    const entryLabel = ids.length > 0 ? ids.join(',') : '<missing-id>';
    const key = `${entry._section}:${entry.kind ?? 'record'}:${entryLabel}`;
    if (ids.length === 0) errors.push(`${key} has no IDs`);
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) {
        errors.push(`${key} contains a blank or invalid ID`);
      } else if (seenIds.has(id)) {
        errors.push(`TLR ID ${id} is duplicated in ${key} and ${seenIds.get(id)}`);
      } else {
        seenIds.set(id, key);
      }
    }
    if (entry._section === 'traceability' && !allowedTraceKinds.has(entry.kind)) {
      errors.push(`${key} has unsupported traceability kind ${entry.kind}`);
    }
    if (entry._section === 'traceability' && (typeof entry.evidence_status !== 'string' || !entry.evidence_status.trim())) {
      errors.push(`${key} has no evidence_status`);
    }
    if (entry._section === 'lifecycle' && (typeof entry.scenario !== 'string' || !entry.scenario.trim())) {
      errors.push(`${key} has no lifecycle scenario description`);
    }
    if (entry._section === 'lifecycle' && (typeof entry.status !== 'string' || !entry.status.trim())) {
      errors.push(`${key} has no lifecycle evidence status`);
    }
    if (entry._section === 'release_gates') {
      if (typeof entry.gate !== 'string' || !entry.gate.trim()) errors.push(`${key} has no release-gate description`);
      if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) errors.push(`${key} has no release evidence statement`);
    }

    const sourceRefs = Array.isArray(entry.source_refs) ? entry.source_refs : [];
    const testRefs = Array.isArray(entry.test_refs) ? entry.test_refs : [];
    const acceptanceRefs = Array.isArray(entry.acceptance_ids) ? entry.acceptance_ids : [];
    if (!Array.isArray(entry.source_refs) || sourceRefs.length === 0) errors.push(`${key} has no source_refs`);
    if (!Array.isArray(entry.test_refs)) errors.push(`${key} test_refs must be an array`);
    if (entry._section !== 'release_gates' && testRefs.length === 0) errors.push(`${key} has no test_refs`);
    if (entry._section === 'release_gates' && testRefs.length === 0 && !externalGateStatuses.has(entry.status)) {
      errors.push(`${key} has no test_refs and is not marked as an external/pending gate`);
    }
    if (!Array.isArray(entry.acceptance_ids) || acceptanceRefs.length === 0) errors.push(`${key} has no acceptance_ids`);

    for (const ref of sourceRefs) {
      const filePath = withinRoot(root, ref);
      if (!filePath || !existsSync(filePath)) errors.push(`${key} source does not exist: ${ref}`);
    }
    for (const testRef of testRefs) {
      if (!testRef || typeof testRef.path !== 'string' || typeof testRef.case !== 'string' || !testRef.case.trim()) {
        errors.push(`${key} has an invalid test reference`);
        continue;
      }
      const filePath = withinRoot(root, testRef.path);
      if (!filePath || !existsSync(filePath)) {
        errors.push(`${key} test file does not exist: ${testRef.path}`);
        continue;
      }
      const contents = readFileSync(filePath, 'utf8');
      if (!contents.includes(testRef.case)) errors.push(`${key} test case is not present in ${testRef.path}: ${testRef.case}`);
    }
    for (const acceptanceId of acceptanceRefs) {
      mappedAcceptanceIds.add(acceptanceId);
      if (!acceptanceIds.has(acceptanceId)) errors.push(`${key} references unknown acceptance ID ${acceptanceId}`);
    }
  }

  const lifecycleIds = new Set(lifecycle.map((entry) => entry?.id).filter((id) => typeof id === 'string'));
  for (const lifecycleId of REQUIRED_LIFECYCLE_IDS) {
    if (!lifecycleIds.has(lifecycleId)) errors.push(`Missing required TLR lifecycle scenario ${lifecycleId}`);
  }
  for (const acceptanceId of responseAcceptanceIds) {
    if (!mappedAcceptanceIds.has(acceptanceId)) errors.push(`Acceptance criterion ${acceptanceId} has no TLR source/test mapping`);
  }

  const screenIds = new Set(screens.filter((row) => row.response === '01').map((row) => row.id));
  const activeFeatureIds = new Set(
    features
      .filter((row) => row.target_response === '01' && row.status === 'in_progress')
      .map((row) => row.id),
  );
  const mappedScreenIds = new Set(refIds(traceability, 'screen'));
  const mappedFeatureIds = new Set(refIds(traceability, 'feature'));
  for (const screenId of screenIds) {
    if (!mappedScreenIds.has(screenId)) errors.push(`Missing TLR mapping for Response 01 screen ${screenId}`);
  }
  for (const screenId of mappedScreenIds) {
    if (!screenIds.has(screenId)) errors.push(`TLR maps screen ${screenId} not assigned to Response 01 in ${SCREEN_INVENTORY_PATH}`);
  }
  for (const featureId of activeFeatureIds) {
    if (!mappedFeatureIds.has(featureId)) errors.push(`Missing TLR mapping for active Response 01 feature ${featureId}`);
  }
  for (const featureId of mappedFeatureIds) {
    if (!activeFeatureIds.has(featureId)) errors.push(`TLR maps feature ${featureId} that is not in-progress for Response 01`);
  }

  const routeIds = refIds(traceability, 'route');
  const rpcIds = refIds(traceability, 'rpc');
  for (const routeId of routeIds) {
    if (typeof routeId !== 'string' || !routeId.startsWith('R01-ROUTE-')) errors.push(`Invalid route trace ID ${routeId}`);
  }
  for (const rpcId of rpcIds) {
    if (typeof rpcId !== 'string' || !rpcId.startsWith('RPC-R01-')) errors.push(`Invalid RPC trace ID ${rpcId}`);
  }
  if (routeIds.length === 0) errors.push('Response 01 TLR record must map at least one route');
  if (rpcIds.length === 0) errors.push('Response 01 TLR record must map its route-authority RPCs');

  const allowedGateStatuses = new Set(['passed', 'passed_local', 'passed_ci', 'blocked_environment', 'pending_device', 'pending_release']);
  for (const gate of releaseGates) {
    if (!allowedGateStatuses.has(gate?.status)) {
      errors.push(`Unknown release status for ${gate?.id}: ${gate?.status}`);
    }
  }
  const allReleaseGatesPassed = releaseGates.length > 0 && releaseGates.every((gate) => gate?.status === 'passed');
  const releaseComplete = tlr.release_complete === true && allReleaseGatesPassed;
  if (tlr.release_complete === true && !allReleaseGatesPassed) {
    errors.push('TLR release_complete cannot be true while any required release gate is not passed');
  }
  if (responseBacklog?.status === 'done' && !releaseComplete) {
    errors.push('RESP-01 cannot be marked done while the TLR release record is incomplete');
  }
  if (releaseComplete && responseBacklog?.status !== 'done') {
    errors.push('TLR release_complete requires RESP-01 to be marked done in the execution backlog');
  }

  return {
    errors,
    featureCount: mappedFeatureIds.size,
    screenCount: mappedScreenIds.size,
    routeCount: new Set(routeIds).size,
    rpcCount: new Set(rpcIds).size,
    lifecycleCount: lifecycle.length,
    releasePendingCount: releaseGates.filter((gate) => gate?.status !== 'passed').length,
    releaseComplete,
  };
}

function runCli() {
  const report = validateResponse01Tlr();
  if (report.errors.length > 0) {
    process.stderr.write(`TLR traceability failed:\n- ${report.errors.join('\n- ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `TLR traceability valid: ${report.screenCount} screens, ${report.featureCount} active features, ` +
      `${report.routeCount} routes, ${report.rpcCount} RPCs, ${report.lifecycleCount} lifecycle scenarios; ` +
      `${report.releasePendingCount} release gates are not fully verified.\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
