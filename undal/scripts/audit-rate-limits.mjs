#!/usr/bin/env node
/**
 * Every write is metered, and every unmetered write has an inventory entry.
 *
 * `createWorker` charges every request — reads and writes — to one of two limiters, and
 * that is deliberate and code-level. What this gate checks is the part a refactor can
 * quietly break: that a route which *writes* is not reachable without a session unless
 * it is on the inventory below, with the guard that compensates for it.
 *
 * The inventory is the point. A rule that says "no unauthenticated writes" would need
 * exceptions for the nine service-to-service calls this platform makes; a rule that
 * waves them through would not notice a tenth. So each exception is written down with
 * the mechanism that protects it, and the gate asserts that mechanism still exists in
 * that file. Delete the secret check and the route fails here, in CI, rather than in
 * an incident.
 *
 * It reads the route tables as text. That is a compromise, and the right one: the
 * router is built from fluent calls whose options are object literals, so the assertion
 * is about the shape of the source, and a static read cannot pass because a test double
 * has no limiter in it.
 *
 *   node scripts/audit-rate-limits.mjs
 *
 * Fails on:
 *   * an unauthenticated write that is not in `UNMETERED`, or whose guard is gone;
 *   * an inventory entry naming a route that no longer exists;
 *   * a write budget that is not smaller than the read budget;
 *   * a limiter whose window is not the documented sixty seconds.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** The two constants §4 of 03-api-contracts documents; they must keep this ratio. */
const READ_LIMIT = 120;
const WRITE_LIMIT = 30;
const WINDOW_MS = 60_000;

/**
 * Writes a caller can reach without a session, and what stands in front of each.
 *
 * `guard` must appear in the same file as the route, so removing the check fails the
 * gate. Every one of these is a caller that is not a person: a service holding the
 * internal secret, a cron trigger, or a diagnostics endpoint that describes a route
 * without forwarding anything.
 */
export const UNMETERED = [
  { path: '/assign', guard: 'X-Internal-Secret', reason: 'core calls it on `ready`; the secret is the identity' },
  { path: '/batch/plan', guard: 'X-Internal-Secret', reason: 'the dispatcher plans a batch for a zone, operator-triggered' },
  // R36: the plan becomes an offer. Same caller, same secret, and the rider answers on
  // routes that *are* metered and sessioned.
  { path: '/batch/offer', guard: 'X-Internal-Secret', reason: 'the dispatcher offers a planned batch to one rider' },
  { path: '/offers/sweep', guard: 'X-Internal-Secret', reason: 'the cron expires unaccepted offers' },
  { path: '/send', guard: 'X-Internal-Secret', reason: 'a push is sent by another Worker, never by a client' },
  { path: '/sync/order', guard: 'X-Internal-Secret', reason: 'the D1 mirror is written by core, not by a phone' },
  { path: '/sync/presence', guard: 'X-Internal-Secret', reason: 'same mirror, presence rows' },
  { path: '/sync/purge', guard: 'X-Internal-Secret', reason: 'same mirror, retention' },
  { path: '/sync/tick', guard: 'X-Internal-Secret', reason: 'the D1 writer cron' },
  { path: '/watchdog/tick', guard: 'X-Internal-Secret', reason: 'the cron that closes a dead shift' },
  { path: '/tracking/sweep', guard: 'X-Internal-Secret', reason: 'the cron that clears stale positions' },
  { path: '/tracking/purge', guard: 'X-Internal-Secret', reason: 'the cron that applies the retention window' },
  // R44: silence expires into a partial cancel, so the sweep changes order lines and
  // writes thread messages. It is a cron's job and the secret is its identity.
  { path: '/substitutions/expire', guard: 'X-Internal-Secret', reason: 'the cron that closes unanswered substitution offers' },
  // R44h: the fraud sweep is a cron's job every fifteen minutes; the secret is its identity.
  { path: '/admin/fraud/sweep', guard: 'X-Internal-Secret', reason: 'the cron that runs every fraud detector' },
  // R45: closing a week touches every partner at once, and rendering the files is a second,
  // resumable act. Both are the scheduler's, and both compare the secret in constant time.
  { path: '/admin/invoices/close-week', guard: 'X-Internal-Secret', reason: 'the scheduler that closes Friday and Saturday' },
  { path: '/admin/invoices/render-pending', guard: 'X-Internal-Secret', reason: 'the scheduler that renders the statements it closed' },
  // R44e: an abandoned quote keeps a voucher reserved for an hour. The sweep gives it back,
  // and only the scheduler knows the secret.
  { path: '/vouchers/sweep', guard: 'X-Internal-Secret', reason: 'the cron that releases abandoned voucher reservations' },
  // R44: a batch nobody took is re-offered by dispatch itself, and given back to the board
  // when the offer cap is reached. Both are the platform's acts; the secret is the identity and
  // the handler compares it in constant time.
  { path: '/batch/:id/redispatch', guard: 'X-Internal-Secret', reason: 'dispatch passes the same bags to the next rider' },
  { path: '/batch/:id/rewind', guard: 'X-Internal-Secret', reason: 'dispatch gives an untaken batch back to the board' },
  // R47: core calls this when an order is cancelled while a rider is carrying it, so the door
  // leaves the sheet and the legs after it are re-measured. A rider must not be able to reach
  // it: skipping your own stops is how a batch gets closed without being driven.
  { path: '/batch/:id/sheet/cancellations', guard: 'X-Internal-Secret', reason: 'core removes a cancelled door from a batch the rider is driving' },
  // R44: the sweep pauses a shop over its limit and resumes one whose window lapsed. It is a
  // cron's job; the secret is its identity and the handler compares it in constant time.
  { path: '/capacity/sweep', guard: 'X-Internal-Secret', reason: 'the cron that pauses and resumes a busy shop' },
  { path: '/brain/record-weather', guard: "role !== 'admin'", reason: 'an operator records a reading; the handler re-checks the role' },
  { path: '/compat/verify', guard: 'UNDAL_PUBLIC_DIAGNOSTICS', reason: 'describes a route, forwards nothing, off unless enabled' },
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.wrangler') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.ts') && !full.includes('/test/')) out.push(full);
  }
  return out;
}

/** Join a fluent chain's continuation lines so one route is one string. */
export function fold(source) {
  return source.replace(/\n\s+(?=[.'`])/g, '');
}

const WRITE_VERB =
  /\.(post|patch|put|delete)\(\s*(['"`])([^'"`]+)\2\s*,\s*[^,)]+(?:,\s*(\{[^}]*\}))?\s*\)/g;

/**
 * The routes a caller can write with that the router would not authenticate.
 *
 * `authenticated: false` is the only opt-out, and it is the one that matters: without
 * it a caller needs a verified Firebase token and the limiter is charged to their uid.
 * With it the limiter is charged to an IP, and an attacker rotates those.
 */
/**
 * The Worker a source file belongs to — `workers/core/src/index.ts` → `workers/core`.
 *
 * The guard is checked across the whole Worker rather than one file: the route table
 * says the route needs no session, and the *handler* — a sibling module — is where the
 * secret is compared. Asserting on `index.ts` alone would fail on every Worker that is
 * organised the way this one is.
 */
export function workerOf(file) {
  const marker = file.indexOf('/src/');
  return marker === -1 ? dirname(file) : file.slice(0, marker);
}

/**
 * The `@undal/*` directories a directory depends on, read from its manifest.
 *
 * Returns `[]` for a directory with no manifest, so a fixture path in a test is not an
 * error. A dependency on another *Worker* is skipped rather than followed: no Worker
 * imports another, and `audit-ops-exports.mjs` is the gate that says so.
 */
export function depsFromManifest(dir) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  } catch {
    return [];
  }
  const root = dirname(dirname(dir));
  const out = [];
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    if (!name.startsWith('@undal/') || name.startsWith('@undal/worker-')) continue;
    out.push(join(root, 'packages', name.slice('@undal/'.length)));
  }
  return out;
}

/**
 * Every directory a guard could be written in, for one Worker.
 *
 * Transitive, because `@undal/shared-ops` depends on `@undal/shared-edge` and a guard may
 * live in either. Cycles are tolerated by the `seen` set rather than assumed away.
 */
export function packageClosure(start, resolveDeps = depsFromManifest) {
  const seen = new Set();
  const stack = [start];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const dep of resolveDeps(dir)) stack.push(dep);
  }
  seen.delete(start);
  return [...seen];
}

export function unauthenticatedWrites(files, inventory = UNMETERED, resolveDeps = depsFromManifest) {
  const problems = [];
  const found = new Set();
  const known = new Set(inventory.map((entry) => entry.path));

  /** One concatenated source per Worker, so a guard anywhere in it counts. */
  const byWorker = new Map();
  for (const file of files) {
    const worker = workerOf(file);
    byWorker.set(worker, `${byWorker.get(worker) ?? ''}\n${readFileSync(file, 'utf8')}`);
  }

  /*
   * R46 extended "anywhere in it" from one directory to a dependency closure.
   *
   * The operations handlers used to be siblings of the Worker's `index.ts`, so searching
   * the Worker's own tree found the `X-Internal-Secret` comparison. They now live in
   * `@undal/shared-ops`, which the Worker depends on, and a guard that runs is a guard that
   * counts wherever its source lives. The closure is searched instead of the directory.
   *
   * This widens where a guard may be written, not whether one is required: if the string
   * left `shared-ops` as well, the route fails exactly as it did before. Packages are not
   * searched for *routes* — only Workers register those — so a package cannot smuggle an
   * uninventoried write past the check below.
   */
  for (const owner of [...byWorker.keys()]) {
    if (!owner.includes('workers/')) continue;
    let shared = '';
    for (const pkg of packageClosure(owner, resolveDeps)) shared += `\n${byWorker.get(pkg) ?? ''}`;
    if (shared.trim() !== '') byWorker.set(owner, `${byWorker.get(owner)}${shared}`);
  }

  for (const file of files) {
    const source = byWorker.get(workerOf(file)) ?? '';
    const folded = fold(readFileSync(file, 'utf8'));
    for (const match of folded.matchAll(WRITE_VERB)) {
      const [, verb, , path, options] = match;
      if (options === undefined || !/authenticated\s*:\s*false/.test(options)) continue;

      const name = relative(ROOT, file);
      found.add(path);

      if (!known.has(path)) {
        problems.push(
          `${name}: ${verb.toUpperCase()} ${path} needs no session and is not in the ` +
            'UNMETERED inventory — move it behind a session, or add it with its guard',
        );
        continue;
      }

      const entry = inventory.find((candidate) => candidate.path === path);
      if (entry !== undefined && !source.includes(entry.guard)) {
        problems.push(
          `${name}: ${verb.toUpperCase()} ${path} is unauthenticated but "${entry.guard}" ` +
            `is gone from this file — ${entry.reason} no longer holds`,
        );
      }
    }
  }

  for (const entry of inventory) {
    if (!found.has(entry.path)) {
      problems.push(
        `the inventory lists ${entry.path}, which no longer exists as an unauthenticated ` +
          'route — remove the entry so the next one is not waved through',
      );
    }
  }

  return problems;
}

/** The budgets as the constants file states them. */
export function budgets(source) {
  const read = /RATE_LIMIT_READS_PER_MINUTE\s*=\s*(\d+)/.exec(source);
  const write = /RATE_LIMIT_WRITES_PER_MINUTE\s*=\s*(\d+)/.exec(source);
  return {
    read: read ? Number(read[1]) : null,
    write: write ? Number(write[1]) : null,
  };
}

export function budgetProblems({ read, write }, expected = { read: READ_LIMIT, write: WRITE_LIMIT }) {
  const problems = [];
  if (read === null || write === null) {
    problems.push('the two rate-limit constants are not both defined');
    return problems;
  }
  if (read !== expected.read || write !== expected.write) {
    problems.push(
      `limits are ${read}/${write} per minute but 03 §4 documents ${expected.read}/${expected.write}; ` +
        'change the doc in the same commit',
    );
  }
  if (write >= read) {
    problems.push(`the write budget (${write}) must be smaller than the read budget (${read})`);
  }
  return problems;
}

/** The window, from the one place that builds a limiter with a literal window. */
export function windowProblem(source) {
  const windows = [...source.matchAll(/windowMs:\s*([\d_]+)/g)].map((match) =>
    Number(match[1].replace(/_/g, '')),
  );
  const odd = windows.filter((value) => value !== WINDOW_MS);
  if (odd.length > 0) {
    return `a limiter uses a ${odd[0]} ms window; every documented limit is per minute`;
  }
  return null;
}

if (process.argv[1]?.endsWith('audit-rate-limits.mjs')) {
  const files = [...walk(join(ROOT, 'workers')), ...walk(join(ROOT, 'packages'))];
  const problems = unauthenticatedWrites(files);

  const constants = readFileSync(join(ROOT, 'packages', 'shared-config', 'src', 'constants.ts'), 'utf8');
  problems.push(...budgetProblems(budgets(constants)));

  const app = readFileSync(join(ROOT, 'packages', 'shared-edge', 'src', 'app.ts'), 'utf8');
  const windowIssue = windowProblem(app);
  if (windowIssue !== null) problems.push(windowIssue);

  if (problems.length > 0) {
    console.error('✗ a route is not metered the way §4 says:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(
    `✓ ${files.length} source file(s); every write needs a session or a listed guard ` +
      `(${UNMETERED.length} inventoried), reads ${READ_LIMIT}/min vs writes ${WRITE_LIMIT}/min`,
  );
}
