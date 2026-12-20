#!/usr/bin/env node
/** Scratch-only PostgreSQL proof: a unique reservation arbitrates concurrent payouts. */
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { postgresEnvironment } from './pg-connection.mjs';

const dsn = process.env.UNDAL_SCRATCH_DB_URL;
if (!dsn) throw new Error('Set UNDAL_SCRATCH_DB_URL to a disposable database, never production');
const base = postgresEnvironment(dsn);
const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate'];
const run = (sql, env = base) => spawnSync('psql', args, {
  env, input: sql, encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024,
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const must = (condition, message) => { if (!condition) throw new Error(message); };
const ledger = randomUUID();
const first = randomUUID();
const second = randomUUID();
const owner = `proof-payout-${randomUUID()}`;
const app = `proof-payout-${randomUUID()}`;
const insert = (id) => `insert into undal.undal_payouts (id, payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
  values ('${id}', 'rider', '${owner}', 123, array['${ledger}'::uuid], 'proof-operator');`;
let writer;
let writerFinished;
let failed = false;
try {
  must(run(`insert into undal.undal_ledger(id, owner_uid, kind, amount_poisha)
    values ('${ledger}', '${owner}', 'delivery', 123);`).status === 0, 'fixture setup failed');
  writer = spawn('psql', args, { env: { ...base, PGAPPNAME: app }, stdio: ['pipe', 'pipe', 'pipe'] });
  writerFinished = new Promise((resolve) => {
    writer.on('error', () => resolve(null));
    writer.on('close', (status) => resolve(status));
  });
  writer.stdin.on('error', () => {});
  writer.stdout.resume();
  writer.stderr.resume();
  writer.stdin.end(`begin; ${insert(first)} select pg_sleep(3); commit;`);
  let waiting = false;
  for (let i = 0; i < 80 && !waiting; i += 1) {
    const probe = run(`select count(*) from pg_stat_activity where application_name = '${app}' and wait_event = 'PgSleep';`);
    must(probe.status === 0, 'writer synchronization failed');
    waiting = probe.stdout.trim() === '1';
    if (!waiting) await pause(40);
  }
  must(waiting, 'writer did not acquire a reservation');
  // The snapshot is taken before the first transaction commits. A SELECT-based
  // duplicate check alone would miss it under REPEATABLE READ.
  const contender = run(`begin isolation level repeatable read;
    select count(*) from undal.undal_payout_ledger_claims;
    ${insert(second)} commit;`);
  must(contender.status !== 0 && /23505/.test(contender.stderr), 'overlapping payout was not refused by the unique key');
  must(await writerFinished === 0, 'first payout failed');
  writer = undefined;
  const check = run(`select count(*) from undal.undal_payout_ledger_claims
    where ledger_id = '${ledger}' and payout_id = '${first}';`);
  must(check.status === 0 && check.stdout.trim() === '1', 'the surviving reservation is wrong');
  console.log('payout concurrency proof passed (repeatable-read overlap refused)');
} catch (error) {
  failed = true;
  console.error(`payout concurrency proof failed: ${error instanceof Error ? error.message : 'unexpected error'}`);
} finally {
  if (writer) {
    if (writer.exitCode === null && writer.signalCode === null) writer.kill('SIGTERM');
    await writerFinished;
  }
  // This proof commits its fixtures so two connections can see them; cleanup is
  // best effort on interruption, which is why it must never target production.
  const cleanup = run(`delete from undal.undal_payouts where id in ('${first}', '${second}');
    delete from undal.undal_ledger where id = '${ledger}' and owner_uid = '${owner}';`);
  if (cleanup.status !== 0) {
    failed = true;
    console.error('payout concurrency proof cleanup failed; inspect the disposable database');
  }
}
if (failed) process.exitCode = 1;
