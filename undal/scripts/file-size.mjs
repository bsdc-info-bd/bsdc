#!/usr/bin/env node
/**
 * Undal file-size gate.
 *
 * The blueprint rule is absolute: no single source file may exceed 700 lines
 * (docs/undal/01-monorepo-layout.md §4). A rule nobody checks is a rule that
 * decays, so CI runs this on every push and fails the build with the exact
 * files and the exact overflow.
 *
 *   node undal/scripts/file-size.mjs
 *
 * Scope: the Undal tree, its docs, and the Undal migrations. BSDC files are
 * governed by BSDC's own gates and are deliberately not scanned here.
 *
 * Generated files are allowed a larger budget, but only when the first line
 * says so — an escape hatch that has to be visible in review.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

// Anchored to this file, not to `process.cwd()`: running `npm run lint` from
// `undal/` used to scan zero files and print a cheerful "0 inspected" line,
// which is the worst kind of green build.
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LIMIT = 700;
const GENERATED_LIMIT = 2000;

// Both resolution modes: run from the repo root (`node undal/scripts/...`, the
// CI invocation) ROOT is the repo; run from `undal/` (`npm run lint`) ROOT *is*
// `undal/`. Keeping both roots listed means either entry point scans the code.
// `android` is here because the Kotlin sources were *not* scanned until Response 16,
// when the vendor flavour added 3,300 lines: a budget that exempts the largest hand-
// written part of the tree is a budget that only describes the TypeScript.
const SCAN_ROOTS = ['undal', 'docs/undal', 'packages', 'workers', 'apps', 'android', '../docs/undal'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', '.gradle', '.next', 'out']);
/**
 * Generated or machine-written files are not hand-maintained source, and a
 * 700-line budget on them would only encourage lying about them. Lockfiles are
 * the obvious case: they are produced by npm and nobody reads them.
 */
const SKIP_FILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock']);

/** Files governed by BSDC's own 700-line gate; Undal adds its migrations. */
function extraFiles() {
  const dir = join(ROOT, 'supabase', 'migrations');
  try {
    return readdirSync(dir)
      .filter((name) => /^01(5[4-9]|[6-9]\d)_undal_.*\.sql$/.test(name))
      .map((name) => join('supabase', 'migrations', name));
  } catch {
    return [];
  }
}

function walk(dir, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(join(dir, entry.name), found);
    } else if (entry.isFile()) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

function isText(file) {
  return /\.(ts|tsx|js|mjs|cjs|json|sql|md|css|scss|html|yml|yaml|kt|kts|toml|gradle|sh|py)$/.test(file);
}

const files = [...SCAN_ROOTS.flatMap((dir) => walk(join(ROOT, dir))), ...extraFiles()];

const problems = [];
let checked = 0;

for (const file of files) {
  if (!isText(file)) continue;
  if (SKIP_FILES.has(file.split('/').pop() ?? '')) continue;
  const full = isAbsolute(file) ? file : join(ROOT, file);
  let content;
  try {
    content = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  if (content.length === 0) continue;
  const lines = content.split('\n').length;
  const generated = /^\/\/\s*@generated|^#\s*@generated|^--\s*@generated/.test(content);
  const limit = generated ? GENERATED_LIMIT : LIMIT;
  checked += 1;
  if (lines > limit) {
    problems.push({ file: relative(ROOT, full), lines, limit });
  }
}

if (problems.length > 0) {
  console.error(`✗ ${problems.length} file(s) exceed the line budget:\n`);
  for (const p of problems) {
    console.error(`  ${p.file}: ${p.lines} lines (limit ${p.limit})`);
  }
  console.error('\nSplit the file by concern before pushing. See docs/undal/01-monorepo-layout.md §4.');
  process.exit(1);
}

console.log(`✓ ${checked} file(s) within the 700-line budget (${files.length} inspected).`);
