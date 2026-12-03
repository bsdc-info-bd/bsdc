/**
 * 0152: account and network enforcement metadata is never directly visible to clients.
 */
import { makeDb, summary, check } from './lib.mjs';

const tables = [
  'security_edge_config',
  'account_ip_observations',
  'permanent_ip_bans',
  'permanent_email_bans',
];
const db = await makeDb();

const { rows: policies } = await db.query(
  `select c.relname as table_name,
          p.polcmd,
          pg_get_expr(p.polqual, p.polrelid) as using_expr,
          pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
     from pg_policy p
     join pg_class c on c.oid = p.polrelid
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any($1::text[])
      and p.polname = c.relname || '_internal_deny'
    order by c.relname`,
  [tables],
);

check(
  policies.length === tables.length,
  '0152 installs an explicit internal deny policy on each sensitive security table',
  `expected ${tables.length}, found ${policies.length}`,
);
check(
  policies.every(
    (policy) =>
      policy.polcmd === '*' && policy.using_expr === 'false' && policy.check_expr === 'false',
  ),
  'each internal policy denies every command and row',
  JSON.stringify(policies),
);

for (const role of ['anon', 'authenticated']) {
  const { rows } = await db.query(
    `select table_name
       from information_schema.role_table_grants
      where grantee = $1
        and table_schema = 'public'
        and table_name = any($2::text[])
        and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')`,
    [role, tables],
  );
  check(
    rows.length === 0,
    `${role} has no direct DML grants on sensitive security tables`,
    JSON.stringify(rows),
  );
}

await db.close();
process.exit(summary() === 0 ? 0 : 1);
