#!/usr/bin/env node
/**
 * A migration must not change the session it is applied in.
 *
 * Every Undal migration starts with `set search_path = public, undal, extensions,
 * pg_temp;` so that it can refer to `undal` unqualified. That `set` is
 * session-scoped, and the Supabase CLI — and `main-site`'s `db:prove` harness,
 * and any `psql -f` run — applies every migration on one connection. Left set,
 * the path outlives the file.
 *
 * This was not theoretical. `main-site`'s t33 harness mentions `citext`, which
 * lives in the `extensions` schema. After the Undal migrations ran, the path was
 * `public, undal, pg_temp`, so the type did not resolve and an unrelated
 * product's database proof failed with `type "citext" does not exist` — a red X
 * on a suite that has nothing to do with Undal, and one that would have been read
 * as "Undal broke the build" rather than "a migration leaked its session".
 *
 * The rule enforced here: if a file sets `search_path` at session level, its
 * last statement must restore `public, extensions, pg_temp`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(HERE, '..', '..', 'supabase', 'migrations');
const RESTORE = 'set search_path = public, extensions, pg_temp';

/** Statements that set the path for the session rather than for one function. */
const SESSION_SET = /^set\s+search_path\s*=/im;

/** Strip `-- comments` and `/* block comments *\/` so prose is not matched. */
function stripComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

const files = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql'))
  .sort();

const problems = [];

for (const name of files) {
  // Undal's own migrations only. BSDC's history is a different product with its
  // own review, and this gate exists to keep Undal from reaching into it.
  if (!name.includes('_undal_')) continue;
  const sql = stripComments(readFileSync(join(MIGRATIONS, name), 'utf8'));
  if (!SESSION_SET.test(sql)) continue;

  // The last non-empty statement has to be the restore.
  const statements = sql
    .split(';')
    .map((statement) => statement.trim().replace(/\s+/g, ' ').toLowerCase())
    .filter(Boolean);
  const last = statements[statements.length - 1];

  if (last !== RESTORE) {
    problems.push(
      `${name}: sets search_path but its last statement is\n` +
        `    ${last.slice(0, 120)}\n` +
        `  expected\n` +
        `    ${RESTORE};`,
    );
  }
}

if (problems.length > 0) {
  console.error('✗ a migration changes the session search_path and does not restore it:\n');
  for (const problem of problems) console.error(`  ${problem}\n`);
  console.error(
    '  Migrations are applied sequentially on one connection. A path left set\n' +
      '  leaks into every later migration and into the proofs that run after them.\n',
  );
  process.exit(1);
}

const checked = files.filter((name) => name.includes('_undal_')).length;
console.log(`search-path-lint: ${checked} undal migrations clean`);
