#!/usr/bin/env node
/**
 * Transaction control belongs to the caller.
 *
 * Every proof is run as `psql --single-transaction -f prove-*.sql`, and the promise that
 * buys is the one that makes proofs safe on a real database: **the proof either passes
 * and leaves nothing behind, or it fails and leaves nothing behind.** Fixtures are
 * inserted inside that transaction and never survive it.
 *
 * Fifteen migrations contain a bare `begin;` … `commit;`. The commit inside a file being
 * run under `--single-transaction` ends *psql's* transaction at that point, which was
 * verified on PostgreSQL 16: a statement after the `commit;` is durable even when psql
 * exits 3. That is a real hazard in three places —
 *
 *   1. a proof that wraps a migration replay would commit the replay early and then
 *      leave its fixtures behind;
 *   2. a migration that fails after its own `commit;` leaves a half-applied schema that
 *      no `--single-transaction` can take back;
 *   3. the warning is a `WARNING:` on stderr, and psql still exits 0, so a pipeline that
 *      checks exit codes sees nothing.
 *
 * **`rollback;` is not the same hazard, and the distinction is the point.** A proof that
 * opens `begin;` and ends `rollback;` takes over the transaction in order to *refuse* to
 * commit — `prove.sql` and `prove-rls.sql` say so in a comment, and their fixtures cannot
 * survive whichever path they take. A `rollback;` can only ever discard. So the rule is
 * narrow: what is refused is a **`commit;`**, which is the only statement that makes work
 * durable behind psql's back.
 *
 * The historical files are left alone — rewriting an applied migration is worse than the
 * hazard, because the deployed schema was built by these exact files. What this gate
 * enforces is that **new** work does not repeat it. The allowlist is the fifteen files
 * that shipped before the rule existed, with the count that was there on the day it was
 * written — so the next one is caught even if it is added to a file on the list.
 *
 *   node scripts/lint-txn.mjs            # exit 1 on a new one
 *   node scripts/lint-txn.mjs --json
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(HERE, '..', '..', 'supabase', 'migrations');
const CHECKS = resolve(HERE, '..', 'supabase', 'checks');

/**
 * Files that already had transaction control when the rule was written, and how many
 * statements each had. PostgreSQL applies an existing migration's text as it stands;
 * editing one to satisfy a new lint would change what a fresh database gets, which is a
 * far worse trade than a warning.
 *
 * `0129` and `0130` carry a `commit;` and no `begin;` at all — they commit the caller's
 * transaction and then keep going. They are on the list for the same reason: the file is
 * already applied and the fix belongs in whoever calls it, not in the file.
 *
 * @type {Readonly<Record<string, number>>}
 */
export const GRANDFATHERED = {
  '0126_job_applications_rich_profiles_and_review.sql': 2,
  '0128_a_listing_learns_to_be_edited.sql': 2,
  '0129_a_post_finds_its_channel.sql': 1,
  '0130_a_channel_can_be_built.sql': 1,
  '0162_undal_vendor_ops.sql': 2,
  '0163_undal_brain_signals.sql': 2,
  '0164_undal_realtime.sql': 2,
  '0165_undal_dispatch.sql': 2,
  '0166_undal_notifications.sql': 2,
  '0167_undal_tracking.sql': 2,
  '0168_undal_order_number.sql': 2,
  '0169_undal_reviews.sql': 2,
  '0170_undal_admin.sql': 2,
  '0171_undal_command_map.sql': 2,
  '0172_undal_admin_ops.sql': 2,
};

/**
 * Bare `commit;` statements.
 *
 * A dollar-quoted body is a real complication: `begin` inside `create function … $$
 * begin … end $$` is PL/pgSQL, and `commit` cannot appear there at all — but `stripBodies`
 * removes dollar-quoted spans first anyway, because a function body containing the word at
 * the start of a line *can* occur in a comment inside the file and the two are
 * indistinguishable without a parser.
 *
 * @param {string} sql
 * @returns {string}
 */
export function stripBodies(sql) {
  // `$tag$ … $tag$` and `$$ … $$`, non-greedy, across lines.
  return sql.replace(/\$[a-z_]*\$[\s\S]*?\$[a-z_]*\$/gi, '');
}

/**
 * Count the transaction-control statements in a file's content.
 * @param {string} sql
 * @returns {Array<{line: number, statement: string}>}
 */
export function transactionControl(sql) {
  const stripped = stripBodies(sql).split('\n');
  const found = [];
  for (const [index, line] of stripped.entries()) {
    // Only `commit` is audited; see the header. A matching `begin`/`rollback` pair is a
    // file that has decided to be its own transaction and then declined to keep anything.
    const match = /^\s*(commit)\s*;/i.exec(line);
    if (match !== null) found.push({ line: index + 1, statement: String(match[1]).toLowerCase() });
  }
  return found;
}

/**
 * Audit both directories.
 * @returns {Array<{file: string, line: number, problem: string}>}
 */
export function audit() {
  const problems = [];
  for (const [dir, allowlist] of [
    [MIGRATIONS, GRANDFATHERED],
    [CHECKS, {}],
  ]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.sql')).sort()) {
      const found = transactionControl(readFileSync(join(dir, name), 'utf8'));
      if (found.length === 0) continue;
      const allowed = allowlist[name];
      if (allowed === undefined) {
        problems.push({
          file: name,
          line: found[0].line,
          problem: `${found.length} bare commit(s) at line(s) ${found
            .map((item) => item.line)
            .join(', ')}, none allowed in a new file`,
        });
      } else if (found.length > allowed) {
        problems.push({
          file: name,
          line: found[0].line,
          problem: `${found.length} bare commit(s), ${allowed} grandfathered`,
        });
      }
    }
  }
  return problems;
}

if (process.argv[1]?.endsWith('lint-txn.mjs')) {
  const problems = audit();
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ problems, grandfathered: GRANDFATHERED }, null, 2)}\n`);
  } else if (problems.length === 0) {
    const count = Object.keys(GRANDFATHERED).length;
    console.log(`✓ no new migration or proof commits behind the caller's back (${count} grandfathered)`);
  } else {
    for (const problem of problems) console.error(`✗ ${problem.file}:${problem.line} — ${problem.problem}`);
    console.error(`\n✗ ${problems.length} file(s) that commit the caller's transaction`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}
