/**
 * 0230: the IndexNow tables are locked by policy, not by omission.
 *
 * 0228 enabled RLS on `indexnow_queue` / `indexnow_settings` with no policies
 * ("only the definer RPCs touch these") — sound, but it tripped the
 * repository invariant `scripts/db-push.mjs --verify` enforces on real
 * Postgres: every table in public has at least one policy, so a forgotten
 * `enable row level security` can never pose as a locked table. 0230 adds an
 * explicit deny-all policy to both tables. This harness proves the invariant
 * now holds across the whole replayed schema, that both policies are
 * deny-all in substance (FOR ALL USING (false) WITH CHECK (false) in
 * pg_policies), and that the definer RPC still drains the queue.
 */
import { asAnon, check, makeDb, summary } from './lib.mjs';

const db = await makeDb();

const policies = await db.query(
  `select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('indexnow_queue', 'indexnow_settings')
    order by tablename, policyname`,
);
const names = policies.rows.map((row) => `${row.tablename}:${row.policyname}`);
check(
  names.includes('indexnow_queue:indexnow_queue_deny_all'),
  'indexnow_queue carries its deny-all policy',
  names.join(', '),
);
check(
  names.includes('indexnow_settings:indexnow_settings_deny_all'),
  'indexnow_settings carries its deny-all policy',
  names.join(', '),
);

// The exact invariant shape db-push --verify asserts on production Postgres.
const policyLess = await db.query(
  `select coalesce(string_agg(c.relname, ', '), '') as tables
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)`,
);
check(
  policyLess.rows[0]?.tables === '',
  'every public table has at least one policy (db-push invariant)',
  policyLess.rows[0]?.tables,
);

// Deny-all in substance: the catalogued policy expressions say so.
const details = await db.query(
  `select tablename, cmd, qual, with_check from pg_policies
    where schemaname = 'public'
      and tablename in ('indexnow_queue', 'indexnow_settings')`,
);
check(
  details.rows.length === 2 &&
    details.rows.every(
      (row) => row.cmd === 'ALL' && row.qual === 'false' && row.with_check === 'false',
    ),
  'both policies are FOR ALL USING (false) WITH CHECK (false)',
  JSON.stringify(details.rows),
);

// And invisible to the definer RPCs that are the queue's only readers.
await db.query(`insert into public.indexnow_queue (url, source) values ('/p/probe-230', 'posts')`);
const pending = await asAnon(
  db,
  `select * from public.indexnow_pending(10)`,
  'anon drains the queue through the definer RPC',
);
check(
  (pending?.rows ?? []).some((row) => row.url === '/p/probe-230'),
  'definer RPC still hands out the pending row',
  JSON.stringify(pending?.rows ?? []),
);

process.exitCode = summary() > 0 ? 1 : 0;
