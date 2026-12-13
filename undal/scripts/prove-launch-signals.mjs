#!/usr/bin/env node
/** Scratch-only integration proof of the actual launch query. Fixtures roll back. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { postgresEnvironment } from './pg-connection.mjs';

const source = readFileSync(new URL('../supabase/checks/launch-signals.sql', import.meta.url), 'utf8');
function statement(name, ending) {
  const marker = `select '${name}' as signal,`;
  const start = source.indexOf(marker);
  const end = source.indexOf(ending, start);
  if (start < 0 || end < 0 || source.indexOf(marker, start + marker.length) !== -1) {
    throw new Error(`launch signal ${name} must occur exactly once`);
  }
  return source.slice(start, end + ending.length);
}
const ledger = statement('unbalanced_ledger_orders', ') unbalanced;');
const pending = statement('outbox_pending', "where status = 'pending';");
// Never run against production: the proof inserts actual records, even though it
// rolls back. It also refuses a nonempty outbox rather than clearing real work.
const sql = `
begin;
create temporary view proof_ledger_signal as ${ledger}
create temporary view proof_pending_signal as ${pending}
create temporary table proof_baseline as select value::bigint as n from proof_ledger_signal;
do $$ begin
  if exists (select 1 from undal.undal_outbox where status = 'pending') then
    raise exception 'scratch proof requires an empty pending outbox';
  end if;
end $$;
insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng)
values ('92340000-0000-4000-8000-000000000001', 'proof-launch-owner', 'restaurant', 'approved', 'Proof Launch', 24.9, 91.8);
insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha, delivery_fee_poisha, total_poisha)
values ('92340000-0000-4000-8000-000000000002', 'proof-launch-customer', '92340000-0000-4000-8000-000000000001', 'delivered', 100, 0, 100);
do $$ begin
  if (select value::bigint from proof_ledger_signal) <> (select n + 1 from proof_baseline) then
    raise exception 'delivered order with no ledger was not detected';
  end if;
end $$;
insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha)
values ('proof-launch-owner', '92340000-0000-4000-8000-000000000002', 'sale', 100);
do $$ begin
  if (select value::bigint from proof_ledger_signal) <> (select n from proof_baseline) then
    raise exception 'balanced order was reported unbalanced';
  end if;
end $$;
update undal.undal_ledger set amount_poisha = 99 where order_id = '92340000-0000-4000-8000-000000000002';
do $$ begin
  if (select value::bigint from proof_ledger_signal) <> (select n + 1 from proof_baseline) then
    raise exception 'unbalanced ledger was not detected';
  end if;
end $$;
insert into undal.undal_outbox (kind, dedupe_key, next_attempt_at)
values ('proof-launch', 'proof-launch-future', now() + interval '1 hour');
do $$ begin
  if (select value::bigint from proof_pending_signal) <> 0 then
    raise exception 'future retry incorrectly reported negative wait time';
  end if;
end $$;
update undal.undal_outbox set next_attempt_at = now() - interval '10 minutes' where dedupe_key = 'proof-launch-future';
do $$ begin
  if (select value::bigint from proof_pending_signal) < 600 then
    raise exception 'overdue retry age was not reported';
  end if;
end $$;
rollback;
`;
if (process.argv.includes('--print-sql')) {
  process.stdout.write(sql);
} else {
  const dsn = process.env.UNDAL_SCRATCH_DB_URL;
  if (!dsn) throw new Error('Set UNDAL_SCRATCH_DB_URL to a disposable database, never production');
  try {
    execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
      input: sql, env: postgresEnvironment(dsn), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    });
    console.log('launch signal SQL proof passed (transaction rolled back)');
  } catch {
    console.error('launch signal SQL proof failed; inspect only on a disposable database');
    process.exitCode = 1;
  }
}
