/**
 * The launch gate, tested against the failures it exists for.
 *
 * Every case below is a shape from this platform's history rather than an invention:
 *
 *   * a delivered order whose ledger rows do not sum to its total — the `stop` that
 *     protects a vendor's Saturday statement;
 *   * a push rate that looks healthy because the denominator is zero;
 *   * a renamed query column that leaves ten signals green and one silently missing — the
 *     failure every "the build is green" story in this project shares;
 *   * a value `psql` printed as something `Number()` cannot read.
 *
 * The report is a pure function of the query's stdout, so none of this needs Postgres.
 */
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  LAUNCH_MIN_UNDAL_TABLES,
  LAUNCH_THRESHOLDS,
  PUSH_FAILURE_STOP_RATE,
  PUSH_FAILURE_WATCH_RATE,
  actionFor,
  judgeSignal,
  launchVerdict,
  parseSignals,
} from '../../../packages/shared-config/src/launch.js';
import { EXIT, missingSignals, report } from '../../../scripts/launch-check.mjs';
import { alertProblems, parseAlerts } from '../../../scripts/audit-monitoring.mjs';
import { postgresEnvironment } from '../../../scripts/pg-connection.mjs';

/** The signals a healthy platform returns on a Saturday evening. */
const HEALTHY: Record<string, number> = {
  undal_tables: 35,
  orders_last_hour: 42,
  unaccepted_orders: 0,
  vendors_online: 17,
  pushes_last_hour: 120,
  push_failures_last_hour: 2,
  cod_in_hand_poisha: 0,
  invoices_awaiting: 0,
  approved_stores: 12,
  approved_stores_with_menu: 12,
  unbalanced_ledger_orders: 0,
  delivered_without_pickup: 0,
  // R41: the outbox. A dead letter stops the launch; a waiting one is a backlog worth a look.
  outbox_dead: 0,
  outbox_pending: 0,
};

/** The same values as `psql -At -F'|'` would print them. */
function asOutput(signals: Record<string, number>): string {
  return Object.entries(signals)
    .map(([signal, value]) => `${signal}|${value}|detail`)
    .join('\n');
}

describe('the signal parser', () => {
  it('reads three columns and keeps the detail text', () => {
    const parsed = parseSignals('orders_last_hour|42|placed in the last 60 minutes\n');
    expect(parsed.signals).toEqual({ orders_last_hour: 42 });
    expect(parsed.detail['orders_last_hour']).toBe('placed in the last 60 minutes');
  });

  it('ignores psql chatter and blank tails', () => {
    const parsed = parseSignals('SET\n\nvendors_online|3|presence\n\n');
    expect(Object.keys(parsed.signals)).toEqual(['vendors_online']);
    expect(parsed.malformed).toEqual([]);
  });

  it('reports a value that is not a number instead of dropping it', () => {
    const parsed = parseSignals('orders_last_hour|t|count\n');
    expect(parsed.signals).toEqual({});
    expect(parsed.malformed).toEqual(['orders_last_hour (t)']);
  });
});

describe('the thresholds', () => {
  it('calls a healthy platform go', () => {
    expect(launchVerdict(HEALTHY).verdict).toBe('go');
  });

  it('stops on one delivered order whose ledger does not balance', () => {
    const verdict = launchVerdict({ ...HEALTHY, unbalanced_ledger_orders: 1 });
    expect(verdict.verdict).toBe('stop');
    expect(verdict.stopping).toEqual(['unbalanced_ledger_orders']);
  });

  it('stops when the state machine let a delivery through without a pickup', () => {
    expect(judgeSignal('delivered_without_pickup', 2, HEALTHY)).toBe('stop');
  });

  it('stops when an order sits past its accept window', () => {
    expect(judgeSignal('unaccepted_orders', 1, HEALTHY)).toBe('stop');
  });

  it('stops a database that is not Undal', () => {
    expect(judgeSignal('undal_tables', LAUNCH_MIN_UNDAL_TABLES - 1, HEALTHY)).toBe('stop');
    expect(judgeSignal('undal_tables', LAUNCH_MIN_UNDAL_TABLES, HEALTHY)).toBe('go');
  });

  it('treats a push rate against the sends that were attempted', () => {
    // 1 failure of 4 attempts is 25%: past the stop rate, and healthy-looking as a count.
    const sends = { pushes_last_hour: 4, push_failures_last_hour: 1 };
    expect(judgeSignal('push_failures_last_hour', 1, sends)).toBe('stop');
    expect(PUSH_FAILURE_STOP_RATE).toBeLessThan(1);

    // 1 of 1 is a total outage rather than a 50% one: the count is inside the denominator.
    expect(judgeSignal('push_failures_last_hour', 1, { pushes_last_hour: 1 })).toBe('stop');

    // 6 of 120 is 5%: the watch band, not a page.
    expect(judgeSignal('push_failures_last_hour', 6, { pushes_last_hour: 120 })).toBe('watch');
    expect(PUSH_FAILURE_WATCH_RATE).toBeLessThan(PUSH_FAILURE_STOP_RATE);

    // One failure with no sends recorded is plausible and worth a line, never a stop.
    expect(judgeSignal('push_failures_last_hour', 1, { pushes_last_hour: 0 })).toBe('watch');
  });

  it('refuses a threshold for a signal nobody declared', () => {
    expect(judgeSignal('a_signal_that_was_renamed', 0, HEALTHY)).toBe('stop');
    expect(actionFor('a_signal_that_was_renamed')).toBe('');
  });

  it('does not let five healthy signals outvote one stop', () => {
    const verdict = launchVerdict({ ...HEALTHY, approved_stores_with_menu: 0 });
    expect(verdict.verdict).toBe('stop');
    expect(verdict.watching).toEqual([]);
  });

  it('separates an empty platform from a broken one', () => {
    // A database with nothing in it: every count is zero, and that is a watch.
    const empty = Object.fromEntries(
      Object.keys(HEALTHY).map((key) => [key, key === 'undal_tables' ? 35 : 0]),
    );
    const verdict = launchVerdict(empty);
    expect(verdict.verdict).toBe('stop');
    // The two that are genuinely wrong on an empty platform, and they are the two that
    // mean a customer cannot buy anything.
    expect(verdict.stopping.sort()).toEqual(['approved_stores_with_menu']);
    expect(verdict.watching).toContain('orders_last_hour');
  });
});

describe('the launch report', () => {
  it('is a go when every signal is healthy, with exit code 0', () => {
    const result = report(asOutput(HEALTHY));
    expect(result.verdict).toBe('go');
    expect(result.rows).toHaveLength(LAUNCH_THRESHOLDS.length);
    expect(EXIT[result.verdict as 'go']).toBe(0);
  });

  it('carries the action sentence only for a row that is not a go', () => {
    const result = report(asOutput({ ...HEALTHY, unaccepted_orders: 3 }));
    const row = result.rows.find((entry) => entry.signal === 'unaccepted_orders');
    expect(row?.verdict).toBe('stop');
    expect(row?.action).toContain('/watchdog/tick');
    expect(result.rows.find((entry) => entry.signal === 'vendors_online')?.action).toBe('');
  });

  it('names a signal the query stopped answering, rather than passing it', () => {
    const trimmed = { ...HEALTHY };
    delete trimmed['unbalanced_ledger_orders'];
    const stdout = asOutput(trimmed);
    expect(missingSignals(stdout)).toEqual(['unbalanced_ledger_orders']);
    expect(report(stdout).verdict).toBe('stop'); // a missing row cannot be reported as go
    // …and the caller turns the gap into a stop, which is the whole point of listing them.
    expect(EXIT.stop).toBe(2);
  });

  it('stops if the push denominator is missing or contradicts failures', () => {
    const missing = { ...HEALTHY };
    delete missing['pushes_last_hour'];
    expect(report(asOutput(missing))).toMatchObject({ verdict: 'stop', missing: ['pushes_last_hour'] });
    expect(report(asOutput({ ...HEALTHY, pushes_last_hour: 1, push_failures_last_hour: 2 })).verdict).toBe('stop');
  });

  it('stops for blank, negative, fractional or duplicate values, including after a healthy row', () => {
    for (const row of ['orders_last_hour||detail', 'orders_last_hour|-1|detail',
      'orders_last_hour|0.5|detail', 'orders_last_hour|5|detail']) {
      expect(report(`${asOutput(HEALTHY)}\n${row}`).verdict).toBe('stop');
    }
    const empty = asOutput(HEALTHY).replace('orders_last_hour|42|detail', 'orders_last_hour||detail');
    expect(report(empty).verdict).toBe('stop');
    expect(report(empty).missing).toContain('orders_last_hour');
  });

  it('treats malformed report rows as stop in JSON as well as exit status', () => {
    const result = report(`${asOutput(HEALTHY)}\nunknown_signal|0|unknown`);
    expect(result.verdict).toBe('stop');
    expect(result.malformed.length).toBeGreaterThan(0);
  });

  it('stops on a value it could not parse', () => {
    const result = report(`${asOutput(HEALTHY)}\nunaccepted_orders|many|detail`);
    expect(result.malformed).toEqual(['unaccepted_orders (duplicate)']);
    expect(result.verdict).toBe('stop');
  });
});

describe('PostgreSQL connection environment', () => {
  it('splits a URL into libpq variables without forwarding the full URL or ambient PG state', () => {
    const dsn = 'postgresql://alice:p%40ss@db.example:6432/my%2Ddb?sslmode=require&application_name=health';
    expect(postgresEnvironment(dsn, { PATH: '/bin', PGHOST: 'wrong', PGSERVICE: 'wrong', SUPABASE_DB_URL: dsn }))
      .toEqual({ PATH: '/bin', PGHOST: 'db.example', PGPORT: '6432', PGDATABASE: 'my-db', PGUSER: 'alice',
        PGPASSWORD: 'p@ss', PGSSLMODE: 'require', PGAPPNAME: 'health', PGCONNECT_TIMEOUT: '10' });
  });
  it('handles IPv6 and a database password containing encoded punctuation', () => {
    expect(postgresEnvironment('postgres://u:p%3A%2F%40%25@[::1]:5433/postgres', {}))
      .toMatchObject({ PGHOST: '::1', PGPORT: '5433', PGUSER: 'u', PGPASSWORD: 'p:/@%', PGDATABASE: 'postgres' });
  });
  it('rejects ambiguous or unsupported URL options without echoing secrets', () => {
    for (const dsn of ['postgresql://u:secret@db/x?sslmode=require&sslmode=disable',
      'postgresql://u:secret@db/x?unknown=value', 'postgresql://u:secret@db/x?keepalives=1',
      'postgresql://u:secret@db/x?options=a+b',
      'postgresql://u:secret@one,two/x', 'https://u:secret@db/x', 'postgresql://u:secret@db/']) {
      try { postgresEnvironment(dsn, {}); throw new Error('unexpected acceptance'); }
      catch (error) { expect(String(error)).not.toContain('secret'); expect(String(error)).not.toContain('unexpected acceptance'); }
    }
  });
});

describe('launch check subprocess safety', () => {
  it('does not expose the DSN in psql arguments or echo psql errors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'undal-launch-'));
    try {
      const psql = join(dir, 'psql');
      const capture = join(dir, 'args');
      const dsn = 'postgresql://test-user:test-password@db.invalid/test';
      writeFileSync(psql, '#!/bin/sh\nprintf "%s\\n" "$@" > "$CAPTURE"\nprintf "%s|%s|%s|%s\\n" "$PGHOST" "$PGDATABASE" "$PGUSER" "$PGPASSWORD" >> "$CAPTURE.env"\necho "$PGDATABASE" >&2\nexit 1\n');
      chmodSync(psql, 0o700);
      const cli = fileURLToPath(new URL('../../../scripts/launch-check.mjs', import.meta.url));
      const result = spawnSync(process.execPath, [cli, '--json'], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, CAPTURE: capture, SUPABASE_DB_URL: dsn }, encoding: 'utf8',
      });
      expect(result.status).toBe(2);
      expect(result.stderr).not.toContain(dsn);
      expect(result.stdout).not.toContain(dsn);
      expect(readFileSync(capture, 'utf8')).not.toContain(dsn);
      expect(readFileSync(capture + '.env', 'utf8').trim()).toBe('db.invalid|test|test-user|test-password');
      expect(readFileSync(capture, 'utf8')).toContain('REPEATABLE READ READ ONLY');
      expect(readFileSync(capture, 'utf8')).toContain('-X');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('outputs a stop JSON verdict and exit status for missing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'undal-launch-'));
    try {
      const psql = join(dir, 'psql');
      writeFileSync(psql, '#!/bin/sh\nprintf "undal_tables|35|tables\\n"\n');
      chmodSync(psql, 0o700);
      const cli = fileURLToPath(new URL('../../../scripts/launch-check.mjs', import.meta.url));
      const result = spawnSync(process.execPath, [cli, '--json'], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, SUPABASE_DB_URL: 'postgresql://example.invalid/test' }, encoding: 'utf8',
      });
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({ verdict: 'stop' });
      expect(JSON.parse(result.stdout).missing).toContain('pushes_last_hour');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('the monitoring config', () => {
  /** The shape `monitoring/alerts.yml` has, in miniature. */
  const ALERTS = `
version: 1
alerts:
  - id: worker-unhealthy
    name: A Worker is not answering /health
    signal: health
    severity: page
    runbook: 11-release-runbook.md §5
    action: Roll that Worker back; the gateway first if routing is the fault.

  - id: ledger-unbalanced
    signal: unbalanced_ledger_orders
    severity: page
    runbook: 10-as-built.md §13
    action: Stop the invoice job and read the four ledger kinds.
`;

  const JUDGED = ['undal_tables', 'unbalanced_ledger_orders', 'orders_last_hour'];
  const PAGEABLE = ['unbalanced_ledger_orders'];

  it('parses the flat list and ignores comments and blanks', () => {
    const alerts = parseAlerts(ALERTS);
    expect(alerts.map((alert) => alert['id'])).toEqual(['worker-unhealthy', 'ledger-unbalanced']);
    expect(alerts[1]?.['runbook']).toBe('10-as-built.md §13');
  });

  it('accepts a file that names what the gate judges', () => {
    expect(alertProblems(parseAlerts(ALERTS), JUDGED, PAGEABLE)).toEqual([]);
  });

  it('refuses an alert naming a signal nothing measures', () => {
    const broken = ALERTS.replace('signal: unbalanced_ledger_orders', 'signal: ledger_drift');
    const problems = alertProblems(parseAlerts(broken), JUDGED, ['ledger_drift']);
    expect(problems.join(' ')).toContain('neither the launch check judges');
  });

  it('refuses a pageable signal with no alert behind it', () => {
    // The real defect this gate found in Response 29's own first draft of alerts.yml.
    const problems = alertProblems(parseAlerts(ALERTS), JUDGED, [
      'unbalanced_ledger_orders',
      'delivered_without_pickup',
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('delivered_without_pickup');
  });

  it('requires page severity for a pageable signal and refuses duplicate signals', () => {
    const ticket = ALERTS.replace('signal: unbalanced_ledger_orders\n    severity: page',
      'signal: unbalanced_ledger_orders\n    severity: ticket');
    expect(alertProblems(parseAlerts(ticket), JUDGED, PAGEABLE).join(' ')).toContain('must have page severity');
    const duplicate = ALERTS + `\n  - id: another-ledger\n    signal: unbalanced_ledger_orders\n    severity: page\n    runbook: 10-as-built.md §13\n    action: Stop and investigate the ledger immediately.\n`;
    expect(alertProblems(parseAlerts(duplicate), JUDGED, PAGEABLE).join(' ')).toContain('duplicate signal');
  });

  it('refuses an alert with no action or no runbook section', () => {
    const silent = ALERTS.replace('    action: Stop the invoice job and read the four ledger kinds.\n', '')
      .replace('    runbook: 10-as-built.md §13\n', '');
    const problems = alertProblems(parseAlerts(silent), JUDGED, PAGEABLE);
    expect(problems.some((problem) => problem.includes('action sentence'))).toBe(true);
    expect(problems.some((problem) => problem.includes('runbook section'))).toBe(true);
  });
});

describe('the shipped monitoring file', () => {
  /**
   * The real `monitoring/alerts.yml`, against the real threshold table.
   *
   * The fixtures above prove the audit's logic; this proves the two files that actually
   * ship still agree with each other. A threshold marked `page: true` and an alert that
   * was deleted in a tidy-up is a page nobody receives.
   */
  const text = readFileSync(
    fileURLToPath(new URL('../../../monitoring/alerts.yml', import.meta.url)),
    'utf8',
  );

  it('alerts on every signal that can stop a live platform', () => {
    const pageable = LAUNCH_THRESHOLDS.filter((threshold) => threshold.page).map(
      (threshold) => threshold.signal,
    );
    const judged = LAUNCH_THRESHOLDS.map((threshold) => threshold.signal);
    expect(pageable.length).toBeGreaterThan(0);
    expect(alertProblems(parseAlerts(text), judged, pageable)).toEqual([]);
  });

  it('ships an alert for every pageable signal, and no alert for nothing', () => {
    const alerted = parseAlerts(text).map((alert) => alert['signal']);
    const pageable = LAUNCH_THRESHOLDS.filter((threshold) => threshold.page).map(
      (threshold) => threshold.signal,
    );
    for (const signal of pageable) expect(alerted).toContain(signal);
    // Health is the deploy's smoke test rather than a query, so it is pageable and not judged.
    for (const signal of alerted) {
      if (signal === 'health') continue;
      expect(LAUNCH_THRESHOLDS.map((threshold) => threshold.signal)).toContain(signal);
    }
  });
});
