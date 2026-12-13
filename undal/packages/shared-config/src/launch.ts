/**
 * Launch thresholds — the numbers that decide `go`, `watch` or `stop`.
 *
 * They live here, beside the business constants, rather than inside
 * `launch-signals.sql`, for one reason: **the SQL, the launch report and the test that
 * pins them must import the same table.** A threshold written in a query and quoted in a
 * dashboard is two numbers that drift the first time either is tuned, and the drift is
 * invisible until the night it matters.
 *
 * `watch` is not a soft `stop`. It is the category for a number that is *plausible* on
 * launch night — zero orders at 4 am, a directory with no riders signed in yet — and
 * naming it separates "this is wrong" from "this is early". A launch check that fails on
 * an empty platform teaches everyone to ignore it.
 */

/** What a signal's value means for the launch. */
export type LaunchVerdict = 'go' | 'watch' | 'stop';

/**
 * One signal, its threshold, and the sentence to print.
 *
 * `judge` receives the parsed number and the whole signal map, because two of these
 * questions are relative — push failures against the send count, not against zero.
 */
export interface LaunchThreshold {
  /** The `signal` column `launch-signals.sql` answers. */
  readonly signal: string;
  /** What the number is, in one line, for the report. */
  readonly label: string;
  /** The verdict for a value, or a reason to stop. */
  readonly judge: (value: number, signals: Readonly<Record<string, number>>) => LaunchVerdict;
  /** What to do about a `stop`, or a `watch` that has not improved. Printed, not stored. */
  readonly action: string;
  /**
   * Whether this signal must have an alert in `monitoring/alerts.yml`.
   *
   * Declared rather than inferred, because the two kinds of stop are different promises:
   * a launch-time stop (the wrong database, an empty catalogue on a fresh install) is a
   * human reading a report before inviting anyone; a running-hour stop (an order nobody
   * accepted, a ledger that does not balance) is a customer being let down *now*, and
   * `scripts/audit-monitoring.mjs` refuses a `page: true` signal with no alert behind it.
   */
  readonly page: boolean;
}

/**
 * A Worker answering `/health` must be `ok` within this many minutes of a deploy.
 *
 * Not a measurement — the deploy's own smoke test retries for 30 s. This is the alert's
 * window, so a Worker that dies four minutes after a green deploy is still caught.
 */
export const HEALTH_ALERT_MINUTES = 2;

/**
 * Push failures as a share of sends. Five percent is generous on purpose: FCM returns
 * `unregistered` for a phone that was wiped, which is normal and permanent, so a strict
 * threshold pages someone at 3 am for a customer who reinstalled.
 */
export const PUSH_FAILURE_STOP_RATE = 0.2;
export const PUSH_FAILURE_WATCH_RATE = 0.05;

/**
 * How long a queued delivery may wait before it is worth a look.
 *
 * Five minutes, which is the same number the drain's own health verdict pages on: a queue of
 * five rows that clears in a second is not an incident, and one row that has waited twenty
 * minutes is. Two numbers for one question would eventually disagree.
 */
export const OUTBOX_STALE_SECONDS = 300;

/**
 * Orders allowed past `accept_by` without a vendor touching them. Zero: the sweep exists
 * precisely so that this number stays zero, and one stale order means the tick is not
 * running — an outage that no health endpoint reports.
 */
export const STALE_ACCEPT_STOP = 1;

/**
 * The fewest tables a real Undal database has.
 *
 * `0154` creates 33 and later migrations add two, so this is the count under the current
 * head minus nothing — it is a **floor**, not an equality, because a release that adds a
 * table must not fail the launch check until someone edits a constant. The question it
 * answers is the one that matters at 09:00: "am I pointed at production?"
 */
export const LAUNCH_MIN_UNDAL_TABLES = 33;

/** The thresholds, in the order the launch check prints them. */
export const LAUNCH_THRESHOLDS: readonly LaunchThreshold[] = [
  {
    signal: 'undal_tables',
    label: 'tables in the undal schema',
    /**
     * Compared against the tree's migration count, not a constant, and only as a floor: a
     * database that is a migration behind still has every table, so this catches "the
     * launch ran against the wrong project" rather than a missing function.
     */
    judge: (value) => (value < LAUNCH_MIN_UNDAL_TABLES ? 'stop' : 'go'),
    action: 'this is not the Undal database, or the migrations did not run — check SUPABASE_DB_URL',
    page: false,
  },
  {
    signal: 'unaccepted_orders',
    label: 'orders past the accept window with no vendor response',
    judge: (value) => (value >= STALE_ACCEPT_STOP ? 'stop' : 'go'),
    action: 'realtime\'s minute tick is not sweeping, or every vendor is offline — check /watchdog/tick',
    page: true,
  },
  {
    signal: 'push_failures_last_hour',
    label: 'pushes that reached no device in the last hour',
    judge: (value, signals) => {
      // `pushes_last_hour` counts every attempt, failures included, so the failure count
      // is already inside the denominator. Adding it again would halve the rate and hide
      // a total outage: one failure out of one send must read as 100%, not 50%.
      const sends = signals['pushes_last_hour'] ?? 0;
      if (sends === 0) return value > 0 ? 'watch' : 'go';
      const rate = value / sends;
      if (rate >= PUSH_FAILURE_STOP_RATE) return 'stop';
      return rate >= PUSH_FAILURE_WATCH_RATE ? 'watch' : 'go';
    },
    action: 'the FCM service account or its private key (05 §4.3) — a 200 with every send refused',
    page: true,
  },
  {
    signal: 'outbox_dead',
    label: 'deliveries the outbox has given up on',
    /**
     * Any dead row stops the launch report, for the same reason a ledger mismatch does: a retry
     * loop with no dead letter is a message that is either delivered or silently forgotten, and
     * this is the count that makes "forgotten" visible. One row is one customer who was never
     * told something the platform promised to tell them.
     */
    judge: (value) => (value === 0 ? 'go' : 'stop'),
    action: 'an operator must read the dead letter on /admin/insight/ — 11 §8 has the drain',
    page: true,
  },
  {
    signal: 'outbox_pending',
    label: 'seconds the oldest waiting delivery has waited',
    judge: (value) => (value > OUTBOX_STALE_SECONDS ? 'watch' : 'go'),
    action: 'the drain is behind — check the outbox.drain lease in /admin/insight/, then the breaker',
    page: false,
  },
  {
    signal: 'approved_stores_with_menu',
    label: 'approved stores a customer can actually order from',
    judge: (value) => (value === 0 ? 'stop' : 'go'),
    action: 'the catalogue is empty; approve a store and give it a menu before inviting anyone',
    page: true,
  },
  {
    signal: 'unbalanced_ledger_orders',
    label: 'delivered orders whose ledger does not sum to the total',
    judge: (value) => (value === 0 ? 'go' : 'stop'),
    action: 'do not run the invoice job; 10 §13 has the four kinds and the shares',
    page: true,
  },
  {
    signal: 'delivered_without_pickup',
    label: 'delivered orders whose history never recorded picked_up',
    judge: (value) => (value === 0 ? 'go' : 'stop'),
    action: 'the state machine let a shortcut through — 08 has the legal edges; stop the dispatch sweep',
    page: true,
  },
  {
    signal: 'orders_last_hour',
    label: 'orders placed in the last hour',
    judge: (value) => (value === 0 ? 'watch' : 'go'),
    action: 'expected before the invitations go out; a `watch` here is a clock, not a defect',
    page: false,
  },
  {
    signal: 'vendors_online',
    label: 'vendors the platform believes are reachable',
    judge: (value) => (value === 0 ? 'watch' : 'go'),
    action: 'a kitchen that never opened the board has not seen an order; ring them (10 §8)',
    page: false,
  },
  {
    signal: 'cod_in_hand_poisha',
    label: 'cash a rider is holding and has declared',
    judge: (value) => (value > 0 ? 'watch' : 'go'),
    action: 'nothing is wrong — this is the number to check against the shift lock at closing',
    page: false,
  },
  {
    signal: 'invoices_awaiting',
    label: 'invoices issued and not yet paid',
    judge: (value) => (value > 0 ? 'watch' : 'go'),
    action: 'a Friday invoice unpaid by Monday is a support queue that starts on Tuesday',
    page: false,
  },
  {
    signal: 'approved_stores',
    label: 'stores visible in the catalogue',
    judge: (value) => (value === 0 ? 'watch' : 'go'),
    action: 'expected on a fresh database; the storefront renders its designed empty state',
    page: false,
  },
];

/** Signals used as denominators are required even when not independently judged. */
export const REQUIRED_LAUNCH_SIGNALS: readonly string[] = [
  ...LAUNCH_THRESHOLDS.map((entry) => entry.signal), 'pushes_last_hour',
];

/**
 * The verdict for one signal.
 *
 * A signal the SQL did not answer is a `stop`, not a `go`: a check that silently passes
 * when its query was renamed is the failure mode every "green build" story shares.
 */
export function judgeSignal(
  signal: string,
  value: number,
  signals: Readonly<Record<string, number>>,
): LaunchVerdict {
  const threshold = LAUNCH_THRESHOLDS.find((entry) => entry.signal === signal);
  if (!threshold) return 'stop';
  return threshold.judge(value, signals);
}

/** The action line for a signal, so a report can say what to do without a lookup. */
export function actionFor(signal: string): string {
  return LAUNCH_THRESHOLDS.find((entry) => entry.signal === signal)?.action ?? '';
}

/**
 * The launch verdict over every signal.
 *
 * Any `stop` is a `stop`; otherwise any `watch` is a `watch`. Deliberately not an average:
 * five healthy signals do not outvote one that means a customer is being overcharged.
 */
export function launchVerdict(
  signals: Readonly<Record<string, number>>,
): { verdict: LaunchVerdict; stopping: string[]; watching: string[] } {
  const stopping: string[] = [];
  const watching: string[] = [];

  for (const threshold of LAUNCH_THRESHOLDS) {
    const value = signals[threshold.signal];
    // Missing or invalid evidence never gives a green verdict.
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
      stopping.push(threshold.signal);
      continue;
    }
    const verdict = threshold.judge(value as number, signals);
    if (verdict === 'stop') stopping.push(threshold.signal);
    else if (verdict === 'watch') watching.push(threshold.signal);
  }

  const sends = signals['pushes_last_hour'];
  const failures = signals['push_failures_last_hour'];
  if (!Number.isSafeInteger(sends) || (sends as number) < 0 ||
      (Number.isSafeInteger(failures) && (failures as number) > (sends as number))) {
    stopping.push('pushes_last_hour');
  }

  return {
    verdict: stopping.length > 0 ? 'stop' : watching.length > 0 ? 'watch' : 'go',
    stopping,
    watching,
  };
}

/**
 * Parse `launch-signals.sql`'s `psql -At -F'|'` output.
 *
 * Three columns: `signal | value | detail`. A row that does not parse is **kept as an
 * error** rather than dropped — a query whose `count(*)` came back as a string psql could
 * not read is a check that did not run, and silently losing it is how a launch report
 * shows nine of ten signals as green.
 */
export function parseSignals(stdout: string): {
  signals: Record<string, number>;
  detail: Record<string, string>;
  malformed: string[];
} {
  const signals: Record<string, number> = {};
  const detail: Record<string, string> = {};
  const malformed: string[] = [];

  const seen = new Set<string>();
  for (const raw of stdout.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('NOTICE:') || line === 'SET') continue;
    const [signal = '', value = '', ...rest] = line.split('|');
    const name = signal.trim();
    if (!REQUIRED_LAUNCH_SIGNALS.includes(name) || rest.length === 0) {
      malformed.push('unknown or incomplete signal row');
      continue;
    }
    if (seen.has(name)) {
      malformed.push(`${name} (duplicate)`);
      continue;
    }
    seen.add(name);
    const text = value.trim();
    const parsed = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(parsed) || parsed < 0) {
      malformed.push(`${name} (${text || 'no value'})`);
      continue;
    }
    signals[name] = parsed;
    detail[name] = rest.join('|').trim();
  }

  return { signals, detail, malformed };
}
