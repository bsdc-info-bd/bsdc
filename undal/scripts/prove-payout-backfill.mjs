#!/usr/bin/env node
/** Scratch-only proof that the claims migration refuses ambiguity and backfills safely. */
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { postgresEnvironment } from './pg-connection.mjs';

const dsn = process.env.UNDAL_SCRATCH_DB_URL;
if (!dsn) throw new Error('Set UNDAL_SCRATCH_DB_URL to a disposable database, never production');
const env = postgresEnvironment(dsn);
const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '--single-transaction'];
const sql = readFileSync(new URL('../../supabase/migrations/0214_undal_payout_ledger_claims.sql', import.meta.url), 'utf8');
const run = (input) => spawnSync('psql', args, { input, env, encoding: 'utf8', timeout: 30_000 });
const must = (condition, message) => { if (!condition) throw new Error(message); };
const ledger = randomUUID(), first = randomUUID(), second = randomUUID();
const owner = `proof-backfill-${randomUUID()}`;
const insert = (id) => `insert into undal.undal_payouts (id, payee_kind, payee_uid, amount_poisha, ledger_ids, requested_by)
 values ('${id}', 'rider', '${owner}', 123, array['${ledger}'::uuid], 'proof-operator');`;
let failed = false;
try {
  // Disable and restore the trigger in one transaction to model pre-migration
  // historical rows; an interrupted fixture setup cannot leave the trigger off.
  const setup = run(`insert into undal.undal_ledger(id, owner_uid, kind, amount_poisha)
    values ('${ledger}', '${owner}', 'delivery', 123);
    alter table undal.undal_payouts disable trigger undal_payout_claims_insert_update;
    ${insert(first)} ${insert(second)}
    alter table undal.undal_payouts enable trigger undal_payout_claims_insert_update;`);
  must(setup.status === 0, 'fixture setup failed');
  const conflict = run(sql);
  must(conflict.status !== 0 && /active payouts overlap/.test(conflict.stderr), 'migration accepted overlapping historical payouts');
  must(run(`delete from undal.undal_payouts where id = '${second}';`).status === 0, 'fixture correction failed');
  must(run(sql).status === 0 && run(sql).status === 0, 'migration did not backfill and replay');
  const check = run(`select count(*) from undal.undal_payout_ledger_claims
    where ledger_id = '${ledger}' and payout_id = '${first}';`);
  must(check.status === 0 && check.stdout.trim() === '1', 'historical reservation was not backfilled');
  console.log('payout migration proof passed (ambiguous history refused; safe history backfilled twice)');
} catch (error) {
  failed = true;
  console.error(`payout migration proof failed: ${error instanceof Error ? error.message : 'unexpected error'}`);
} finally {
  const cleanup = run(`delete from undal.undal_payouts where id in ('${first}', '${second}');
    delete from undal.undal_ledger where id = '${ledger}' and owner_uid = '${owner}';`);
  if (cleanup.status !== 0) {
    failed = true;
    console.error('payout migration proof cleanup failed; inspect the disposable database');
  }
}
if (failed) process.exitCode = 1;
