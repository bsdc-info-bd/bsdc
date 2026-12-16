#!/usr/bin/env node
/**
 * Does the monitoring config still describe the launch gate?
 *
 * `monitoring/alerts.yml` and `packages/shared-config/src/launch.ts` answer the same
 * question from two places — which numbers matter, and what is bad. Two files that must
 * agree are two files that drift, and the drift is silent in the worst direction: an
 * alert naming a signal the query stopped returning fires never, and everybody reads the
 * quiet as health.
 *
 * So this parses the YAML (a deliberately narrow reader, below: no dependency, because
 * the file's shape is fixed and a YAML library for five alerts is a package to licence,
 * patch and audit) and checks it against the threshold table:
 *
 *   1. every alert's `signal` is a threshold the launch check judges, or `health`, which
 *      is not a query — it is the deploy's own smoke test;
 *   2. every signal that can `stop` the launch has an alert, because a stop nobody is
 *      paged about is a stop found by a customer;
 *   3. every page-severity alert names a `runbook` section and an `action`, since an alert
 *      with no sentence is a phone call at 3 am that starts with "what is this".
 *
 *   node scripts/audit-monitoring.mjs
 *   node scripts/audit-monitoring.mjs --json
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const ALERTS = join(ROOT, 'monitoring', 'alerts.yml');

/**
 * The six signals a page is allowed to fire on, plus `health`.
 *
 * Deliberately a list, not "everything with severity page": the point of six alerts is
 * that the sixth is a decision somebody has to make here, in a diff, rather than a line
 * added to a YAML file at midnight.
 */
export const PAGEABLE = [
  'health',
  'unaccepted_orders',
  'push_failures_last_hour',
  'outbox_dead',
  'approved_stores_with_menu',
  'unbalanced_ledger_orders',
];

/**
 * Read the alerts out of the YAML without a parser.
 *
 * The file's shape is a top-level map with one `alerts:` list of flat maps. That is the
 * whole grammar this needs: a `- id:` opens an entry, `key: value` fills it, and
 * anything else is a comment or a blank. A nested structure would need a real parser,
 * and needing one is the signal to stop nesting.
 *
 * @param {string} text
 * @returns {Array<Record<string, string>>}
 */
export function parseAlerts(text) {
  /** @type {Array<Record<string, string>>} */
  const alerts = [];
  /** @type {Record<string, string> | null} */
  let current = null;
  let inAlerts = false;

  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trimEnd();
    if (line.trim() === '') continue;
    if (/^alerts:\s*$/.test(line)) {
      inAlerts = true;
      continue;
    }
    if (!inAlerts) continue;

    const entry = /^\s*-\s+(\w+):\s*(.*)$/.exec(line);
    if (entry && entry[1] !== undefined) {
      current = { [entry[1]]: unquote(entry[2] ?? '') };
      alerts.push(current);
      continue;
    }
    const field = /^\s+(\w+):\s*(.*)$/.exec(line);
    if (field && field[1] !== undefined && current !== null) {
      current[field[1]] = unquote(field[2] ?? '');
    }
  }

  return alerts;
}

/** `"a"` and `'a'` both mean a; a bare number or word is itself. */
function unquote(value) {
  const trimmed = value.trim();
  if (/^".*"$/.test(trimmed) || /^'.*'$/.test(trimmed)) return trimmed.slice(1, -1);
  return trimmed;
}

/**
 * @param {Array<Record<string, string>>} alerts
 * @param {string[]} judged every signal the launch thresholds judge
 * @param {string[]} pageable the subset that must have an alert, because a customer meets it
 * @returns {string[]} one sentence per problem, empty when the file agrees with the gate
 */
export function alertProblems(alerts, judged, pageable = PAGEABLE) {
  const problems = [];
  const seen = new Set();
  const seenSignals = new Set();

  if (alerts.length === 0) problems.push('no alerts were parsed — the file is empty or the shape changed');

  for (const alert of alerts) {
    const id = alert['id'] ?? '(no id)';
    const signal = alert['signal'] ?? '';
    if (seen.has(id)) problems.push(`${id}: appears twice`);
    seen.add(id);
    if (seenSignals.has(signal)) problems.push(`${id}: duplicate signal "${signal}"`);
    seenSignals.add(signal);
    if (pageable.includes(signal) && alert['severity'] !== 'page') {
      problems.push(`${id}: pageable signal "${signal}" must have page severity`);
    }

    if (!PAGEABLE.includes(signal) && !judged.includes(signal)) {
      problems.push(`${id}: names signal "${signal}", which neither the launch check judges nor the health probe answers`);
    }
    if (!(alert['severity'] ?? '').match(/^(page|ticket)$/)) {
      problems.push(`${id}: severity must be page or ticket, not "${alert['severity'] ?? ''}"`);
    }
    if ((alert['action'] ?? '').length < 20) problems.push(`${id}: needs an action sentence, not "${alert['action'] ?? ''}"`);
    if (!(alert['runbook'] ?? '').includes('§')) problems.push(`${id}: names no runbook section`);
  }

  // A signal a customer meets with no page behind it is found by that customer first.
  // A launch-only signal (the wrong database, an empty catalogue on a fresh install) is a
  // human reading the report before inviting anyone, and needs no alert to fire at 3 am.
  const alarmed = new Set(alerts.map((alert) => alert['signal']));
  for (const signal of pageable) {
    if (!alarmed.has(signal)) {
      problems.push(`"${signal}" can stop a live platform and no alert fires on it`);
    }
  }

  return problems;
}

if (process.argv[1]?.endsWith('audit-monitoring.mjs')) {
  const text = readFileSync(ALERTS, 'utf8');
  const alerts = parseAlerts(text);

  // The threshold table is TypeScript, and this script runs under bare `node`. Node 22.6+
  // strips types on import (`--experimental-strip-types`), but CI runs the same Node as
  // the rest of the workspace, so the table is read by a subprocess `node -e` that prints
  // just the signal names — the only part this check needs.
  const table = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import('./packages/shared-config/src/launch.ts').then((m) => console.log(JSON.stringify(m.LAUNCH_THRESHOLDS.map((t) => ({ signal: t.signal, page: t.page })))))",
      ],
      { cwd: ROOT, encoding: 'utf8' },
    ).trim(),
  );

  const judged = table.map((entry) => entry.signal);
  const pageable = table.filter((entry) => entry.page).map((entry) => entry.signal);
  const problems = alertProblems(alerts, judged, pageable);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ alerts: alerts.length, judged: judged.length, problems }, null, 2));
  } else {
    for (const alert of alerts) {
      console.log(`✓ ${alert['id']}: ${alert['signal']} (${alert['severity']})`);
    }
    console.log(
      `\n${alerts.length} alert(s), ${judged.length} judged signal(s), ` +
        `${pageable.length} that must page`,
    );
  }

  if (problems.length > 0) {
    console.error(`\n✗ ${problems.length} monitoring problem(s):`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error('\nAn alert that names nothing fires never. See docs/undal/12-launch.md §4.');
    process.exit(1);
  }

  if (!process.argv.includes('--json')) console.log('✓ every alert names a signal the launch check judges');
}
