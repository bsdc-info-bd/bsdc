/**
 * Governance, structurally — Response 39.
 *
 * Two claims that only a text read can make, and both are the kind that fails silently in
 * production:
 *
 *   1. **The scope table in `0186` and the table in `roles.ts` agree.** They are written
 *      twice on purpose — one is the refusing opinion (Postgres), one is the drawing opinion
 *      (the screen) — but "written twice" is only safe if a test says the two copies are the
 *      same. A button the database refuses teaches an operator to distrust both.
 *   2. **The secret is not reachable from a read path.** `staff_totp_secret` is
 *      service-role-only and returns one column; no policy and no grant on `undal_staff`
 *      may hand out `totp_secret` with the rest of the roster.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STAFF_ROLES, STAFF_SCOPES, hasScope } from '@undal/shared-config';

const MIGRATION = readFileSync(
  join(import.meta.dirname, '..', '..', '..', '..', 'supabase', 'migrations', '0186_undal_governance.sql'),
  'utf8',
);

/** Pull `(me.role = 'x' and p_scope in ('a','b'))` clauses out of `has_scope`. */
function scopesInSql(): Record<string, string[]> {
  const block = MIGRATION.slice(
    MIGRATION.indexOf('create or replace function undal.has_scope'),
    MIGRATION.indexOf("comment on function undal.has_scope"),
  );
  const table: Record<string, string[]> = {};
  const pattern = /me\.role = '([a-z]+)'\s+and p_scope in \(([^)]*)\)/g;
  for (const match of block.matchAll(pattern)) {
    table[match[1]!] = [...match[2]!.matchAll(/'([^']+)'/g)].map((quoted) => quoted[1]!);
  }
  return table;
}

describe('the scope table', () => {
  it('names every narrow role in SQL, and no others', () => {
    expect(Object.keys(scopesInSql()).sort()).toEqual(
      STAFF_ROLES.filter((role) => role !== 'owner' && role !== 'admin').sort(),
    );
  });

  it('holds the same scopes row for row', () => {
    const sql = scopesInSql();
    for (const role of STAFF_ROLES) {
      if (role === 'owner' || role === 'admin') continue;
      expect({ role, scopes: [...(sql[role] ?? [])].sort() }).toEqual({
        role,
        scopes: [...STAFF_SCOPES[role]].sort(),
      });
    }
  });

  it('gives the wildcard to owner and admin in SQL, not a list that can fall behind', () => {
    expect(MIGRATION).toMatch(/me\.role in \('owner', 'admin'\)/);
  });

  it('agrees with `hasScope` for a probe scope on every role', () => {
    // A second, independent walk: if the two tables ever drift, this catches it even when the
    // row-for-row test above is edited to match the mistake.
    const sql = scopesInSql();
    for (const role of STAFF_ROLES) {
      for (const scope of ['payouts.approve', 'kyc.decide', 'audit.read', 'fleet.reassign']) {
        const inSql = role === 'owner' || role === 'admin' || (sql[role] ?? []).includes(scope);
        expect({ role, scope, inSql }).toEqual({ role, scope, inSql: hasScope(role, scope) });
      }
    }
  });
});

describe('the second factor in the schema', () => {
  it('returns the secret from a function, never from a table read', () => {
    expect(MIGRATION).toMatch(/create or replace function undal\.staff_totp_secret\(p_uid text\)/);
    expect(MIGRATION).toMatch(/returns table \(totp_secret text\)/);
  });

  it('grants that function to service_role only', () => {
    expect(MIGRATION).toMatch(/revoke all on function undal\.staff_totp_secret\(text\) from public;/);
    expect(MIGRATION).toMatch(/grant execute on function undal\.staff_totp_secret\(text\) to service_role;/);
    expect(MIGRATION).not.toMatch(/grant execute on function undal\.staff_totp_secret\(text\) to[^;]*authenticated/);
  });

  it('requires a factor for every role except the owner, so a locked-out owner is not locked out', () => {
    // A locked-out owner is locked out of their own platform; every narrow role sees money.
    expect(MIGRATION).toMatch(/s\.role::text <> 'owner',/);
    expect(MIGRATION).toMatch(/mfa_required boolean/);
  });
});

describe('the read audit in the schema', () => {
  it('is append-only, enforced by a trigger rather than by convention', () => {
    expect(MIGRATION).toMatch(/create trigger undal_read_audit_guard/);
    expect(MIGRATION).toMatch(/before update or delete on undal\.undal_read_audit/);
  });

  it('records the role as well as the uid: a person changes jobs, a role does not', () => {
    expect(MIGRATION).toMatch(/actor_role/);
  });
});

describe('the payout constraints in the schema', () => {
  const constraints = [
    'undal_payouts_paid_has_stamp',
    'undal_payouts_approved_has_stamp',
    'undal_payouts_two_pairs_of_eyes',
    'undal_payouts_payer_is_not_approver',
  ];

  it('enforces four eyes with constraints, not only in the service', () => {
    for (const name of constraints) expect(MIGRATION).toContain(name);
  });

  it('never accepts an amount parameter: the ledger decides the number', () => {
    const signature = MIGRATION.slice(
      MIGRATION.indexOf('create or replace function undal.raise_payout'),
      MIGRATION.indexOf('create or replace function undal.move_payout'),
    );
    expect(signature).not.toMatch(/p_amount/);
    expect(signature).toMatch(/sum\(/i);
  });

  it('refuses a ledger row that is already in a live payout', () => {
    expect(MIGRATION).toMatch(/already/);
    expect(MIGRATION).toMatch(/23505|unique_violation/);
  });
});

describe('the migration itself', () => {
  it('uses SQL comment leaders, not TypeScript ones', () => {
    // A copied `//` is not a comment in Postgres, and the runner stops on the first line.
    expect(MIGRATION.split('\n').filter((line) => /^\s*\/\//.test(line))).toEqual([]);
  });

  it('does not open its own transaction: the runner wraps every file in one', () => {
    expect(MIGRATION).not.toMatch(/^\s*begin;\s*$/im);
    expect(MIGRATION).not.toMatch(/^\s*commit;\s*$/im);
  });

  it('ends by resetting the search path, so the next file starts clean', () => {
    expect(MIGRATION.trimEnd().split('\n').pop()).toBe(
      'set search_path = public, extensions, pg_temp;',
    );
  });
});
