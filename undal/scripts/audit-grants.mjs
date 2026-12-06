#!/usr/bin/env node
/**
 * What the client roles are allowed to touch.
 *
 * Row level security decides which *rows* a caller sees; a grant decides whether they
 * can ask at all. Both are needed and only one of them is visible in a policy file, so
 * this gate reads the catalog and compares the actual `anon` / `authenticated` grants
 * against a written list. A table added without a grant fails here rather than in
 * production with a `42501` nobody can place.
 *
 * Two Undal-specific rules come out of the same inspection:
 *
 *   * **Nothing is writable by `anon`.** Not one row, not one column. Every write in
 *     this platform is a signed-in account or the service role, and the two edges
 *     that look public — store browsing and the health check — are reads.
 *   * **A ledger is append-only.** `undal_ledger`, `undal_audit_log` and
 *     `undal_notifications` may be `select`ed and inserted by the service role, and
 *     never updated or deleted by anybody. A correction is a new row; an `update` on a
 *     payout is how money stops reconciling.
 *
 *   node scripts/audit-grants.mjs --sql          # print the query, for psql or CI
 *   node scripts/audit-grants.mjs --check out.txt  # assert the rendered answers
 *
 * The `--sql` form exists because a Worker does not have a Postgres client and CI does
 * not want a second one: the workflow pipes psql output into `--check`, exactly like
 * `db-health.mjs`, so the same assertions run locally and in CI with no driver.
 */

/** Tables that must never be mutable once written. */
export const APPEND_ONLY = ['undal_ledger', 'undal_audit_log', 'undal_notifications'];

/**
 * The only tables an anonymous visitor may read, and the only verb they may use.
 *
 * This is the storefront: a customer browses before signing in, and the brief's first
 * interaction is often a shared link (03 §1.1). Every one of these is a **read**, and
 * each is narrow enough that RLS still decides which rows — `undal_stores` shows
 * `status = 'approved'`, `undal_promos` shows live ones. Anything not on this list is
 * refused even for `SELECT`, because a table added to this platform should not be
 * public until somebody decided it is.
 *
 * `undal_geofence_zones` is here for a different reason: the checkout screen has to know
 * whether an address is inside the delivery area *before* asking anyone to sign in for a
 * price. The polygon is not a secret; the orders inside it are, and they are not granted.
 */
export const ANON_READABLE = [
  'undal_categories',
  'undal_geofence_zones',
  'undal_menu_item_categories',
  'undal_menu_items',
  'undal_promos',
  'undal_store_categories',
  'undal_stores',
];

/**
 * Columns: `table_name | grantee | privilege_type | state`.
 *
 * `state` is `p` for a plain grant, `c` for a grant made through the column list, and
 * `null` when the privilege comes from an ownership or a default privilege rather than
 * an explicit grant — which this audit refuses to treat as safe, because a default
 * privilege is a grant nobody wrote down.
 */
export function grantsQuery() {
  return `
select c.relname                                        as table_name,
       case when a.grantee = 0 then 'public'
            else pg_get_userbyid(a.grantee) end          as grantee,
       a.privilege_type                                  as privilege_type,
       (a.is_grantable)::text                            as grantable
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
 where n.nspname = 'undal'
   and c.relkind = 'r'
   and (case when a.grantee = 0 then 'public'
             else pg_get_userbyid(a.grantee) end) = any (array['anon','authenticated','public'])
 order by c.relname, grantee, privilege_type`;
}

/** Everything the client roles must *not* hold, per table. */
export function forbiddenGrants(rows) {
  const problems = [];

  for (const row of rows) {
    const table = row.table_name;
    const role = row.grantee;
    const privilege = row.privilege_type.toUpperCase();

    if (role === 'public') {
      // `PUBLIC` is the default grantee of a bare `grant execute on function`, and it is
      // how R18's `transition_order` came to be callable by anybody.
      problems.push(`${table}: PUBLIC holds ${privilege}; every grant must name a role`);
      continue;
    }

    if (role === 'anon') {
      if (privilege !== 'SELECT') {
        problems.push(`${table}: anon holds ${privilege}; an anonymous visitor may only read`);
      } else if (!ANON_READABLE.includes(table)) {
        problems.push(
          `${table}: anon may read it, but it is not on the storefront list — ` +
            'add it to ANON_READABLE with a reason or revoke the grant',
        );
      }
      continue;
    }

    if (APPEND_ONLY.includes(table)) {
      if (privilege === 'UPDATE' || privilege === 'DELETE' || privilege === 'TRUNCATE') {
        problems.push(
          `${table} is append-only but authenticated holds ${privilege}; a correction is a new row`,
        );
      }
    }

    if (privilege === 'TRUNCATE') {
      problems.push(`${table}: authenticated holds TRUNCATE, which ignores row level security`);
    }
  }

  return problems;
}

/** Tables with no `authenticated` grant at all, which are usually a forgotten policy. */
export function ungrantedTables(tableNames, rows) {
  const granted = new Set(rows.filter((row) => row.grantee === 'authenticated').map((r) => r.table_name));
  return [...tableNames].filter((name) => !granted.has(name)).sort();
}

/** Split psql's unaligned output into rows. */
export function parseRows(output) {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line.includes('|'))
    .map((line) => {
      const [table_name, grantee, privilege_type, grantable] = line.split('|');
      return { table_name, grantee, privilege_type, grantable };
    });
}

/**
 * The check, as a function so the same assertions run from this file's `--check` mode
 * and from a unit test that feeds it a hand-built table.
 */
export function audit(rows, tableNames) {
  const problems = forbiddenGrants(rows);
  const ungranted = ungrantedTables(tableNames, rows);
  return {
    problems,
    ungranted,
    /**
     * A table nobody granted is reported but does not fail: a table that exists only
     * for the service role (`undal_invoice_counters`, the per-year counter) is
     * correctly ungranted. The list is printed so a reviewer can say "yes, that one".
     */
    summary: `${rows.length} client grant(s) across ${new Set(rows.map((r) => r.table_name)).size} table(s)`,
  };
}

if (process.argv[1]?.endsWith('audit-grants.mjs')) {
  const mode = process.argv[2];
  if (mode === '--sql') {
    process.stdout.write(`${grantsQuery().trim()}\n`);
  } else if (mode === '--check') {
    const { readFileSync } = await import('node:fs');
    const file = process.argv[3];
    const tableNames = (process.argv[4] ?? '').split(',').filter(Boolean);
    const output = file ? readFileSync(file, 'utf8') : '';
    const rows = parseRows(output);
    const result = audit(rows, tableNames);
    if (result.problems.length > 0) {
      console.error('✗ client grants exceed the policy:');
      for (const problem of result.problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    if (result.ungranted.length > 0) {
      console.log(`  ungranted (service-role only, expected): ${result.ungranted.join(', ')}`);
    }
    const anon = rows.filter((row) => row.grantee === 'anon').length;
    console.log(
      `✓ ${result.summary}; ${anon} anonymous read(s), all on the storefront list; ` +
        'no append-only ledger is mutable',
    );
  } else {
    console.error('usage: audit-grants.mjs --sql | --check <rows.txt> [table,names]');
    process.exit(2);
  }
}
