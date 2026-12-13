#!/usr/bin/env node
/**
 * Is this database ready for customers? One command, read-only.
 *
 * The launch checklist (`docs/undal/12-launch.md` §3) is thirteen lines a human is meant
 * to work through on the night. Half of them are SQL questions, and a checklist whose
 * answers are typed into `psql` one at a time is a checklist that gets skimmed at 21:00.
 * This runs `supabase/checks/launch-signals.sql` — selects only, safe against the
 * production database — and judges each number against
 * `packages/shared-config/src/launch.ts`.
 *
 *   node scripts/launch-check.mjs                    # against $SUPABASE_DB_URL
 *   node scripts/launch-check.mjs --json             # the launch report
 *   node scripts/launch-check.mjs --explain          # the query behind each signal
 *   node scripts/launch-check.mjs --dsn postgresql://…
 *
 * Exit codes are the launch decision, so a script can gate on it:
 *
 *   0  go — every signal is where a healthy launch expects it
 *   1  watch — nothing is wrong; somebody should look again in an hour
 *   2  stop — a defect a customer will meet
 *
 * A signal the query did not answer is a `stop`. A check that passes because its query
 * was renamed is the failure mode every green build in this project's history shares.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postgresEnvironment } from './pg-connection.mjs';
import {
  LAUNCH_THRESHOLDS,
  REQUIRED_LAUNCH_SIGNALS,
  actionFor,
  launchVerdict,
  parseSignals,
} from '../packages/shared-config/src/launch.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SIGNALS_SQL = join(ROOT, 'supabase', 'checks', 'launch-signals.sql');

/** Exit codes, named so the reason a launch gate failed is not mysterious. */
export const EXIT = { go: 0, watch: 1, stop: 2 };

/**
 * Run the signal query.
 *
 * `psql -At -F'|'` is the whole output contract: alias-tuples-only, one row per line,
 * three pipe-separated columns. `--single-transaction` even for reads, because a report
 * built from two different snapshots can show a ledger that never balanced.
 *
 * @param {string} dsn
 * @returns {string}
 */
export function runSignals(dsn) {
  if (!existsSync(SIGNALS_SQL)) throw new Error(`${SIGNALS_SQL} is missing`);
  return execFileSync(
    'psql',
    ['-X', '-At', '-F|', '--single-transaction', '-v', 'ON_ERROR_STOP=1',
      '-c', 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY', '-f', SIGNALS_SQL],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000, env: postgresEnvironment(dsn) },
  );
}

/**
 * The whole report, from a query's stdout. Pure, so the test does not need Postgres.
 *
 * @param {string} stdout
 * @returns {{ rows: Array<{ signal: string, label: string, value: number, detail: string, verdict: string, action: string }>, verdict: string, stopping: string[], watching: string[], malformed: string[], missing: string[] }}
 */
export function report(stdout) {
  const { signals, detail, malformed } = parseSignals(stdout);
  const summary = launchVerdict(signals);

  const rows = LAUNCH_THRESHOLDS.filter((threshold) => threshold.signal in signals).map((threshold) => {
    const value = signals[threshold.signal] ?? 0;
    const verdict = threshold.judge(value, signals);
    return {
      signal: threshold.signal,
      label: threshold.label,
      value,
      detail: detail[threshold.signal] ?? '',
      verdict,
      action: verdict === 'go' ? '' : threshold.action,
    };
  });

  const missing = REQUIRED_LAUNCH_SIGNALS.filter((signal) => !Object.hasOwn(signals, signal));
  return { rows, ...summary, verdict: malformed.length ? 'stop' : summary.verdict, malformed, missing };
}

/**
 * The signals the SQL is meant to answer, and the ones it actually did.
 *
 * A missing signal is never a `go`: the whole point of listing them in TypeScript is that
 * a renamed query column becomes a red launch check instead of a report with a gap.
 *
 * @param {string} stdout
 * @returns {string[]}
 */
export function missingSignals(stdout) {
  const { signals } = parseSignals(stdout);
  return REQUIRED_LAUNCH_SIGNALS.filter((signal) => !Object.hasOwn(signals, signal));
}

if (process.argv[1]?.endsWith('launch-check.mjs')) {
  const dsnIndex = process.argv.indexOf('--dsn');
  const dsn =
    dsnIndex !== -1
      ? process.argv[dsnIndex + 1]
      : (process.env['SUPABASE_DB_URL'] ?? process.env['DATABASE_URL'] ?? '');

  if (process.argv.includes('--explain')) {
    console.log(`The query behind every signal: ${SIGNALS_SQL}\n`);
    for (const threshold of LAUNCH_THRESHOLDS) {
      console.log(`${threshold.signal.padEnd(28)} ${threshold.label}`);
      console.log(`${''.padEnd(28)} → if ${threshold.action}`);
    }
    process.exit(EXIT.go);
  }

  if (!dsn) {
    console.error(
      '✗ no database. Set SUPABASE_DB_URL, or pass --dsn postgresql://…\n' +
        '  The launch check is read-only; it is safe against production (12-launch.md §3).',
    );
    process.exit(EXIT.stop);
  }

  let stdout;
  try {
    stdout = runSignals(dsn);
  } catch {
    // libpq/psql error text may contain a connection string; never echo it.
    console.error('✗ the signal query did not run; check database access securely.');
    console.error('  Nothing below this line was checked. This is a stop, not a watch.');
    process.exit(EXIT.stop);
  }

  const result = report(stdout);
  const missing = result.missing;

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const mark = (verdict) => (verdict === 'go' ? '✓' : verdict === 'watch' ? '!' : '✗');
    for (const row of result.rows) {
      console.log(`${mark(row.verdict)} ${row.signal}: ${row.value} — ${row.label}`);
      if (row.action !== '') console.log(`    → ${row.action}`);
    }
    for (const signal of missing) {
      console.log(`✗ ${signal}: not answered by launch-signals.sql`);
      console.log(`    → ${actionFor(signal)}`);
    }
    for (const line of result.malformed) {
      console.log(`✗ ${line}: the value did not parse as a number`);
    }
  }

  // An unanswered or unparsed signal stops the launch, exactly as a failing threshold does.
  const fatal = result.stopping.length > 0 || missing.length > 0 || result.malformed.length > 0;
  const verdict = fatal ? 'stop' : result.verdict;

  if (!process.argv.includes('--json')) {
    const counts = { stop: new Set([...result.stopping, ...missing]).size + result.malformed.length, watch: result.watching.length };
    console.log(
      `\n${verdict === 'go' ? '✓' : verdict === 'watch' ? '!' : '✗'} ${verdict.toUpperCase()} — ` +
        `${counts.stop} stopping, ${counts.watch} watching, ${result.rows.length} checked`,
    );
    if (verdict === 'stop') {
      console.log('Do not invite a customer until every line above is a go. 12-launch.md §2.');
    }
  }

  process.exit(EXIT[verdict]);
}
