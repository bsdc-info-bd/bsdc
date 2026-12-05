/**
 * What the app promises about invitations and about time — R44.
 *
 * This is a *mirror* test in the sense the rest of `undal/test` uses: it reads the SQL and the
 * Kotlin and asserts the sentences and bounds agree, so a change to one without the other fails
 * here rather than in a customer's hands. Nothing in this file talks to a database.
 *
 * The three things it protects:
 *
 *   * a code is twelve characters, and the app's validator and `referral_code`'s substring
 *     length are the same number;
 *   * a prep bump's cap (three in two hours) is stated once in SQL and once in the worker's
 *     `PREP_BUMP_LIMIT`, and they must not drift;
 *   * the customer is told about a delay of ten minutes or more — the threshold is a promise,
 *     so it is asserted by name.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Paths are cwd-relative (`undal/`), like every other mirror in this directory: the migrations
// live in the repo root's `supabase/`, one level above this package.
const read = (path: string) => readFileSync(path, 'utf8');

const REFERRALS = read('../supabase/migrations/0193_undal_referral_programme.sql');
const CLOCK = read('../supabase/migrations/0194_undal_rider_queue_and_prep.sql');
const CODE = read('../supabase/migrations/0187_undal_customer_surface.sql');
const PROGRAMME = read('workers/core/src/services/referrals.ts');
const KITCHEN = read('workers/core/src/services/kitchen-clock.ts');
const KOTLIN = read(
  'android/core/src/main/kotlin/bd/info/undal/app/core/ReferralCard.kt',
);

describe('the invitation code', () => {
  it('is twelve characters in SQL and in the app’s validator', () => {
    // The code itself is 0187's; 0193 builds the programme around it and must not restate it.
    expect(CODE).toContain("substr(md5('undal-referral:' || coalesce(p_uid, '')), 1, 12)");
    expect(REFERRALS).toContain('undal.referral_code(p_uid)');
    // The worker accepts exactly twelve, which is the SQL's substring length.
    expect(PROGRAMME).toMatch(/\^\[0-9A-F\]\{12\}\$/);
  });

  it('takes the label off before filtering, because UNDAL is spelled in hex letters', () => {
    // A regression guard with a comment attached: the replacement must come before the
    // character filter, or a pasted share line becomes a fourteen-character code.
    const label = PROGRAMME.indexOf("replace(/UNDAL/g, '')");
    const filter = PROGRAMME.indexOf('replace(/[^0-9A-F]/g');
    expect(label).toBeGreaterThan(-1);
    expect(filter).toBeGreaterThan(label);
  });
});

describe('the campaign', () => {
  it('is single-active, enforced by a partial unique index', () => {
    expect(REFERRALS).toContain('undal_referral_campaigns_one_active_idx');
    expect(REFERRALS).toMatch(/where active;/);
  });

  it('counts pending invitations against the cap, not only paid ones', () => {
    expect(REFERRALS).toMatch(/status in \('pending', 'qualified', 'paid'\)/);
    expect(REFERRALS).toContain("'You have %s of %s invitations left.'");
  });

  it('freezes the credits on the invitation at redemption', () => {
    expect(REFERRALS).toMatch(/v_campaign\.inviter_credit_poisha, v_campaign\.invitee_credit_poisha/);
  });

  it('holds a referral with the inviter’s phone rather than paying it', () => {
    expect(REFERRALS).toContain("v_signals := v_signals || 'same phone number'");
    expect(REFERRALS).toContain("v_risk := v_risk + 40");
    expect(REFERRALS).toContain("case when v_risk >= 40 then 'void' else 'pending' end");
  });

  it('refuses a held invitation at delivery, with the reason', () => {
    expect(REFERRALS).toContain("'held for review'");
    expect(REFERRALS).toMatch(/v_flag\.decision in \('held', 'void'\)/);
  });

  it('will not let anyone but staff decide', () => {
    expect(REFERRALS).toContain("raise exception 'only support may decide a referral'");
  });
});

describe('the streak', () => {
  it('counts Dhaka weeks, not UTC weeks', () => {
    expect(REFERRALS).toContain("at time zone 'Asia/Dhaka'");
  });

  it('does not go up for a week with no order', () => {
    expect(REFERRALS).toContain('if not v_has_this_week then');
  });
});

describe('the kitchen clock', () => {
  it('caps a bump at three in two hours, in SQL and in the worker', () => {
    expect(CLOCK).toMatch(/v_changes >= 3/);
    expect(CLOCK).toContain("interval '2 hours'");
    expect(KITCHEN).toContain('export const PREP_BUMP_LIMIT = 3');
  });

  it('tells the customer at ten minutes or more, in both places', () => {
    expect(CLOCK).toMatch(/p_minutes - v_from >= 10/);
    expect(KITCHEN).toContain('export const PREP_NOTIFY_THRESHOLD = 10');
  });

  it('keeps the promise bounded to one and two hundred minutes', () => {
    expect(CLOCK).toMatch(/p_minutes > 200/);
    expect(KITCHEN).toContain('export const PREP_MINUTES_MAX = 200');
    expect(KITCHEN).toContain('export const PREP_MINUTES_MIN = 1');
  });

  it('measures lateness from acceptance, not from placement', () => {
    expect(CLOCK).toContain("h.to_status = 'accepted'");
    expect(CLOCK).not.toMatch(/minutes_elapsed.*o\.created_at.*-- from placement/);
  });

  it('refuses the promise once the bag is moving', () => {
    expect(CLOCK).toContain("'picked_up', 'on_the_way'");
  });
});

describe('the rider note', () => {
  it('is its own column, capped at 240, and never touches the fee', () => {
    expect(CLOCK).toContain('rider_note text not null default');
    expect(CLOCK).toContain('char_length(rider_note) <= 240');
    expect(CLOCK).not.toMatch(/rider_note[\s\S]{0,200}delivery_fee_poisha\s*=/);
  });

  it('is refused once collected, in SQL and in the worker', () => {
    expect(CLOCK).toContain("raise exception 'the rider already has this order'");
    expect(KITCHEN).toContain('a rider note is 240 characters at most');
  });
});

describe('the Kotlin card agrees with the SQL', () => {
  it('states the same bump cap and threshold', () => {
    expect(KOTLIN).toContain('const val MAX_BUMPS = 3');
    expect(KOTLIN).toContain('const val NOTIFY_FROM_MINUTES = 10');
    expect(KOTLIN).toContain('val ALLOWED_MINUTES = 1..200');
  });

  it('names the same five-character floor for a reason', () => {
    expect(KOTLIN).toContain('const val REASON_MIN = 5');
    expect(KITCHEN).toContain('BUMP_REASON_MIN = 5');
  });

  it('strips the label before filtering hex, as the worker does', () => {
    const label = KOTLIN.indexOf('replace("UNDAL", "")');
    const filter = KOTLIN.indexOf('filter { it in "0123456789ABCDEF" }');
    expect(label).toBeGreaterThan(-1);
    expect(filter).toBeGreaterThan(label);
  });

  it('pays on delivery in both the copy and the migration', () => {
    expect(KOTLIN).toContain('once it is delivered');
    expect(REFERRALS).toContain("'the credit is applied when your first order is delivered'");
  });
});

describe('the re-offer cap', () => {
  const QUEUE = read('workers/dispatch/src/services/rider-queue.ts');

  it('stops at four offers in SQL and in the dispatcher', () => {
    expect(CLOCK).toMatch(/v_attempt >= 4/);
    expect(CLOCK).toContain('send them back to the board');
    expect(QUEUE).toContain('export const MAX_OFFERS_PER_ORDER = 4');
  });

  it('records why the offer moved, so the fourth refusal is explainable', () => {
    expect(CLOCK).toContain('reason = left(p_reason, 500)');
    expect(QUEUE).toContain('say why the batch is being passed on');
  });
});
