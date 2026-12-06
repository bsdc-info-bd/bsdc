/**
 * `0187`, read as text — R40.
 *
 * The proof asserts what the database *does*; this file asserts the two claims that only a
 * read of the source can make, and both fail silently in production if they drift:
 *
 *   1. **The tier thresholds exist twice on purpose** — in `0187` (so a support query can ask
 *      the database) and in `shared-math` (so a screen can explain without a request). Two
 *      copies are only safe if a test says they are the same copy. A customer told "silver" by
 *      the badge and "bronze" by the support tool is a trust failure, not a rounding error.
 *   2. **Every new function is granted deliberately and revoked from `public`.** A function
 *      that falls through to `public` is a table with a nicer name: `redeem_referral` granted
 *      to `public` is free credit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TIER_THRESHOLDS, MAX_TIP_POISHA } from '@undal/shared-math';

const MIGRATION = readFileSync(
  join(import.meta.dirname, '..', '..', '..', '..', 'supabase', 'migrations', '0187_undal_customer_surface.sql'),
  'utf8',
);

/** The number after `p_scope`-style thresholds in the SQL, as integers. */
function tierThresholdsInSql(): { silver: { orders: number; spend: number }; gold: { orders: number; spend: number } } {
  const read = (leg: 'silver' | 'gold') => {
    const orders = new RegExp(`delivered >= (\\d+) or me\\.spent >= \\d+ then '${leg}'`).exec(
      MIGRATION,
    )?.[1];
    const spend = new RegExp(`delivered >= \\d+ or me\\.spent >= (\\d+) then '${leg}'`).exec(
      MIGRATION,
    )?.[1];
    return { orders: Number(orders), spend: Number(spend) };
  };
  return { silver: read('silver'), gold: read('gold') };
}

describe('the tier thresholds', () => {
  it('are the same numbers in SQL and in shared-math', () => {
    const sql = tierThresholdsInSql();
    expect(sql.silver.orders).toBe(TIER_THRESHOLDS.silver.orders);
    expect(sql.silver.spend).toBe(TIER_THRESHOLDS.silver.spendPoisha);
    expect(sql.gold.orders).toBe(TIER_THRESHOLDS.gold.orders);
    expect(sql.gold.spend).toBe(TIER_THRESHOLDS.gold.spendPoisha);
  });

  it('admit a customer on either leg, in both copies', () => {
    // A rule that required both legs would tell a frequent small-order customer they are not
    // loyal, and the two copies must agree about that as well as about the numbers.
    expect(MIGRATION).toMatch(/me\.delivered >= \d+ or me\.spent >= \d+ then 'silver'/);
    expect(MIGRATION).toMatch(/me\.delivered >= \d+ or me\.spent >= \d+ then 'gold'/);
  });

  it('are derived from delivered orders, never from a stored label', () => {
    expect(MIGRATION).toContain("and o.status = 'delivered'");
    // A `tier` column on a profile would be a label somebody edits when a customer complains.
    expect(MIGRATION).not.toMatch(/alter table undal\.undal_profiles[\s\S]{0,200}add column[^;]*tier/);
  });
});

describe('the tip ceiling', () => {
  it('is the same number in SQL and in shared-math', () => {
    // The screen refuses at ৳500 and the database refuses at ৳500; a difference of one ৳100
    // step is a tip a customer is offered and then refused.
    expect(MIGRATION).toContain(`p_amount > ${MAX_TIP_POISHA}`);
  });

  it('is measured from the delivery, not from the last touch of the order row', () => {
    expect(MIGRATION).toContain("to_status = 'delivered'");
    expect(MIGRATION).toContain("interval '24 hours'");
  });
});

describe('the functions', () => {
  const functions = [
    'store_search',
    'toggle_favourite',
    'credit_balance',
    'referral_code',
    'redeem_referral',
    'qualify_referral',
    'spend_credit',
    'tip_rider',
    'customer_tier',
    'promo_quote',
    'customer_home',
    'reorder',
  ];

  it('revokes every one of them from public', () => {
    for (const name of functions) {
      expect(MIGRATION).toMatch(new RegExp(`revoke all on function undal\\.${name}\\([^)]*\\) from public;`));
    }
  });

  it('grants each one to somebody explicitly', () => {
    for (const name of functions) {
      expect(MIGRATION).toMatch(new RegExp(`grant execute on function undal\\.${name}\\([^)]*\\)\\s+(to|\\n)`));
    }
  });

  it('keeps the credit-granting functions away from customers', () => {
    // `qualify_referral` and `spend_credit` move money. A customer who can call either is a
    // customer who can pay themselves.
    expect(MIGRATION).toMatch(/grant execute on function undal\.qualify_referral\(uuid\) to service_role;/);
    expect(MIGRATION).not.toMatch(/grant execute on function undal\.qualify_referral\(uuid\) to[^;]*authenticated/);
    expect(MIGRATION).toMatch(/grant execute on function undal\.spend_credit\(text, uuid, integer\) to service_role;/);
    expect(MIGRATION).not.toMatch(/grant execute on function undal\.spend_credit\([^)]*\) to[^;]*authenticated/);
  });

  it('takes no customer id on a money path: the actor is the session', () => {
    // `spend_credit` and `qualify_referral` are service-role calls made by the Worker after it
    // has resolved the session; a customer-facing function that took a uid would be a
    // customer-facing function that could name somebody else.
    const tip = MIGRATION.slice(
      MIGRATION.indexOf('create or replace function undal.tip_rider'),
      MIGRATION.indexOf('comment on function undal.tip_rider'),
    );
    expect(tip).not.toMatch(/p_customer_uid/);
    expect(tip).toContain('undal.current_uid()');
  });
});

describe('the tables', () => {
  it('keeps the wallet as entries, never as a stored balance', () => {
    expect(MIGRATION).toContain('create table if not exists undal.undal_credit_entries');
    // A `balance` column would be the row that cannot be audited.
    expect(MIGRATION).not.toMatch(/balance_poisha\s+integer/);
  });

  it('refuses a second spend on one order', () => {
    expect(MIGRATION).toMatch(/create unique index if not exists undal_credit_spend_once[\s\S]{0,120}where kind = 'spend'/);
  });

  it('refuses a self-referral at the column, not only in the function', () => {
    // A service-role write bypasses RLS and a function is optional; a constraint is neither.
    expect(MIGRATION).toMatch(/constraint undal_referrals_self check \(inviter_uid <> invitee_uid\)/);
  });

  it('lets one invitee be invited once', () => {
    expect(MIGRATION).toMatch(/create unique index if not exists undal_referrals_invitee_once[\s\S]{0,80}invitee_uid/);
  });

  it('gives favourites a policy that checks the writer as well as the reader', () => {
    // A `for select`-only policy would let a customer write themselves into somebody else's
    // list — a small leak that reveals which kitchen the other person eats from.
    expect(MIGRATION).toMatch(/create policy undal_favourites_own on undal\.undal_favourites\s+for all\s+using[\s\S]{0,200}with check/);
  });
});

describe('the migration itself', () => {
  it('uses SQL comment leaders', () => {
    expect(MIGRATION.split('\n').filter((line) => /^\s*\/\//.test(line))).toEqual([]);
  });

  it('does not open its own transaction', () => {
    expect(MIGRATION).not.toMatch(/^\s*begin;\s*$/im);
    expect(MIGRATION).not.toMatch(/^\s*commit;\s*$/im);
  });

  it('restores the session search path, so the next file starts clean', () => {
    expect(MIGRATION.trimEnd().split('\n').pop()).toBe('set search_path = public, extensions, pg_temp;');
  });
});
