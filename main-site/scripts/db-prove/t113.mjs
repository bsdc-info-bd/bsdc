/**
 * 0153: every mutable table with updated_at has a trigger that maintains it.
 */
import { makeDb, summary, check } from './lib.mjs';

const expected = ['metric_definitions', 'sla_policies', 'warning_policy', 'security_edge_config'];
const db = await makeDb();
const { rows } = await db.query(
  `select c.relname as table_name,
          t.tgname as trigger_name,
          p.proname as function_name
     from pg_trigger t
     join pg_class c on c.oid = t.tgrelid
     join pg_namespace n on n.oid = c.relnamespace
     join pg_proc p on p.oid = t.tgfoid
    where n.nspname = 'public'
      and not t.tgisinternal
      and t.tgname = c.relname || '_touch_updated_at'
    order by c.relname`,
);
const tables = rows.map((row) => row.table_name);
check(
  expected.every((table) => tables.includes(table)),
  '0153 installs a timestamp trigger on every previously uncovered mutable table',
  `expected ${expected.join(', ')}; found ${tables.join(', ')}`,
);
check(
  rows.length === expected.length && rows.every((row) => row.function_name === 'touch_updated_at'),
  'each trigger calls the shared timestamp-maintenance function exactly once',
  JSON.stringify(rows),
);

await db.close();
process.exit(summary() === 0 ? 0 : 1);
