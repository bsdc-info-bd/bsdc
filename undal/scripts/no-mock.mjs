#!/usr/bin/env node
/**
 * Zero mock / demo / seed / placeholder gate.
 *
 * The blueprint forbids fabricated data outright (docs/undal/README.md §2.4).
 * A rule like that survives only if it is mechanical: this script looks for the
 * shapes that fake data actually takes in a codebase — mock arrays, seeded
 * fixtures, placeholder rows, hardcoded demo vendors — and fails the build.
 *
 *   node undal/scripts/no-mock.mjs
 *
 * It is deliberately narrow. Documentation is allowed to *talk about* mocks
 * (this file does), so the scan covers source and SQL only, and it ignores
 * lines that are clearly comments or that carry an explicit allow marker:
 *
 *   // undal:allow-empty-state  — reviewed, this is a real empty state
 *
 * Escapes have to be justified in the diff, which is the point.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Anchored to this file, not to `process.cwd()`: running `npm run lint` from
// `undal/` used to scan zero files and print a cheerful "0 inspected" line,
// which is the worst kind of green build.
const ROOT = fileURLToPath(new URL('../', import.meta.url));
// See file-size.mjs: the script must scan the same tree whether it is invoked
// from the repo root or from `undal/`.
const SCAN_ROOTS = ['undal', 'packages', 'workers', 'apps'];
// `checks` holds the SQL proofs: they insert fixtures inside a transaction
// that is rolled back, on a throwaway database, purely to assert policies and
// the state machine. That is verification, not seed data.
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', '.gradle', 'out', 'test', 'checks']);
const SOURCE_EXT = /\.(ts|tsx|js|mjs|cjs|kt|kts|sql)$/;

/** Patterns that mean fabricated data, with the sentence to show on failure. */
const RULES = [
  {
    id: 'mock-identifier',
    test: /\b(mock|dummy|fake|stub|placeholder)(Data|List|Items|Vendors|Stores|Orders|Riders|Users)\b/i,
    message: 'mock/dummy/placeholder dataset identifier',
  },
  {
    id: 'seed-insert',
    test: /insert\s+into\s+undal\.[a-z_]+\s*\([^)]*\)\s*values\s*\(/i,
    message: 'seed INSERT into an undal table (migrations define schema, never rows)',
  },
  {
    id: 'faker',
    test: /\b(faker|chance\.|casual\.|mockjs)\b/i,
    message: 'faker/generator dependency',
  },
  {
    id: 'hardcoded-vendor',
    test: /name\s*:\s*['"](Burger King|Pizza Hut|KFC|Demo Restaurant|Test Store)['"]/i,
    message: 'hardcoded demo store',
  },
  {
    id: 'todo-fake',
    test: /\bTODO\b.*\b(implement|fake|mock|hardcode)\b/i,
    message: 'deferred real logic behind a TODO',
  },
];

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
    } else if (entry.isFile() && SOURCE_EXT.test(entry.name)) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

// This file names every forbidden pattern on purpose; scanning it is noise.
const SELF = relative(ROOT, join(ROOT, 'undal', 'scripts', 'no-mock.mjs'));

const files = SCAN_ROOTS.flatMap((dir) => walk(join(ROOT, dir)))
  .filter((file) => relative(ROOT, file) !== SELF);
const problems = [];
let scanned = 0;

for (const file of files) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  scanned += 1;
  const lines = content.split('\n');
  lines.forEach((line, index) => {
    if (/undal:allow-empty-state/.test(line)) return;
    const trimmed = line.trim();
    const isComment = /^(\/\/|\*|\/\*|--|#)/.test(trimmed);
    for (const rule of RULES) {
      if (!rule.test.test(line)) continue;
      // A schema comment may name the forbidden thing while explaining why it
      // is absent; an actual statement may not. Line comments are exempt only
      // for the identifier-style rules, never for the SQL seed rule.
      if (isComment && rule.id !== 'seed-insert') continue;
      problems.push(`${relative(ROOT, file)}:${index + 1}  [${rule.id}] ${rule.message}`);
    }
  });
}

if (problems.length > 0) {
  console.error(`✗ ${problems.length} zero-mock violation(s):\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('\nUndal ships real data or an explicit empty state. See docs/undal/README.md §2.4.');
  process.exit(1);
}

console.log(`✓ no mock/demo/seed/placeholder patterns in ${scanned} source file(s).`);
