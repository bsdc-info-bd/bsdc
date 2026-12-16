#!/usr/bin/env node
/** Ensures every current >1,000-line Android production source has an explicit split task. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './verify-tlr-traceability.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(scriptDir, '../..');
const PLAN_PATH = 'docs/android-enterprise-upgrade/12-large-file-split-plan.csv';
const ANDROID_SOURCE_ROOT = 'android-app';
const EXTENSIONS = new Set(['.kt', '.java']);

function productionSourceFiles(root, directory = ANDROID_SOURCE_ROOT, result = []) {
  const absoluteDirectory = resolve(root, directory);
  if (!existsSync(absoluteDirectory)) return result;
  for (const entry of readdirSync(absoluteDirectory, { withFileTypes: true })) {
    if (entry.name === 'build' || entry.name === '.gradle') continue;
    const relativePath = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      productionSourceFiles(root, relativePath, result);
    } else if (entry.isFile() && relativePath.includes('/src/main/') && EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) {
      result.push(relativePath);
    }
  }
  return result;
}

function countLines(text) {
  if (text.length === 0) return 0;
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines.length;
}

export function validateLargeFileSplitPlan({ planText, root = REPOSITORY_ROOT, threshold = 1000 } = {}) {
  const errors = [];
  if (typeof planText !== 'string') {
    const filePath = resolve(root, PLAN_PATH);
    if (!existsSync(filePath)) return { errors: [`Required split plan is missing: ${PLAN_PATH}`], trackedCount: 0, oversizedCount: 0 };
    planText = readFileSync(filePath, 'utf8');
  }

  let rows;
  try {
    rows = parseCsv(planText);
  } catch (error) {
    return { errors: [`Invalid large-file split plan CSV: ${error instanceof Error ? error.message : String(error)}`], trackedCount: 0, oversizedCount: 0 };
  }

  const requiredHeaders = ['task_id', 'file', 'lines_at_plan', 'threshold', 'target_response', 'split_strategy', 'required_tests', 'status'];
  const headerLine = planText.split(/\r?\n/, 1)[0] ?? '';
  for (const header of requiredHeaders) {
    if (!headerLine.split(',').includes(header)) errors.push(`Large-file split plan is missing column ${header}`);
  }
  const rowByPath = new Map();
  const taskIds = new Set();
  for (const row of rows) {
    const file = row.file;
    if (!row.task_id?.trim()) errors.push('Large-file split task has no task_id');
    if (taskIds.has(row.task_id)) errors.push(`Duplicate large-file split task ${row.task_id}`);
    taskIds.add(row.task_id);
    if (!file?.startsWith(`${ANDROID_SOURCE_ROOT}/`) || file.includes('..')) {
      errors.push(`Split task ${row.task_id} has an unsafe Android source path: ${file}`);
      continue;
    }
    const absolutePath = resolve(root, file);
    if (!existsSync(absolutePath)) errors.push(`Split task ${row.task_id} references a missing file: ${file}`);
    if (rowByPath.has(file)) errors.push(`Multiple split tasks map the same source: ${file}`);
    rowByPath.set(file, row);
    const linesAtPlan = Number(row.lines_at_plan);
    const rowThreshold = Number(row.threshold);
    if (!Number.isInteger(linesAtPlan) || linesAtPlan <= 0) errors.push(`Split task ${row.task_id} has an invalid lines_at_plan`);
    if (!Number.isInteger(rowThreshold) || rowThreshold !== threshold) errors.push(`Split task ${row.task_id} must use threshold ${threshold}`);
    if (!/^0[2-9]$/.test(row.target_response ?? '')) errors.push(`Split task ${row.task_id} must target a future response 02–09`);
    if (!row.split_strategy?.trim() || !row.required_tests?.trim()) errors.push(`Split task ${row.task_id} must document both strategy and tests`);
    if (!['planned', 'in_progress', 'done'].includes(row.status)) errors.push(`Split task ${row.task_id} has invalid status ${row.status}`);
  }

  const oversizedFiles = productionSourceFiles(root).filter((file) => {
    const absolutePath = resolve(root, file);
    return countLines(readFileSync(absolutePath, 'utf8')) > threshold;
  });
  for (const file of oversizedFiles) {
    if (!rowByPath.has(file)) errors.push(`Oversized Android source has no split task: ${file}`);
  }
  for (const file of rowByPath.keys()) {
    if (!oversizedFiles.includes(file)) errors.push(`Split plan tracks a file that is no longer over ${threshold} lines: ${file}`);
  }

  return { errors, trackedCount: rowByPath.size, oversizedCount: oversizedFiles.length };
}

function runCli() {
  const report = validateLargeFileSplitPlan();
  if (report.errors.length > 0) {
    process.stderr.write(`Large-file split-plan check failed:\n- ${report.errors.join('\n- ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Large-file split plan valid: ${report.trackedCount} tasks cover all ${report.oversizedCount} Android production files over 1,000 lines.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
