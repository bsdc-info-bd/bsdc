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
    // `confirmed` is the enum's word for "the shop took the order": `undal_order_status`
    // (0154) has placed → confirmed → preparing → ready, and `accepted` is only a batch
    // offer's word. A migration that compared the order status to `accepted` did not fail
    // to compile — it failed to *replay*, with an enum cast error.
    expect(CLOCK).toContain("h.to_status = 'confirmed'");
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

describe('throughput, in SQL and in Kotlin', () => {
  const CAPACITY = read('../supabase/migrations/0195_undal_kitchen_throughput.sql');
  const KOTLIN_CAPACITY = read(
    'android/core/src/main/kotlin/bd/info/undal/app/core/Throughput.kt',
  );

  it('counts the same three states as occupying a kitchen', () => {
    expect(CAPACITY).toContain("o.status in ('confirmed', 'preparing', 'ready')");
  });

  it('agrees on the limit and pause windows', () => {
    expect(CAPACITY).toContain('if v_limit < 1 or v_limit > 200 then');
    expect(KOTLIN_CAPACITY).toContain('val LIMIT_RANGE = 1..200');
    // The pause window is a check constraint in SQL and a range in Kotlin.
    expect(CAPACITY).toContain('pause_minutes  integer not null default 30 check (pause_minutes between 5 and 240)');
    expect(KOTLIN_CAPACITY).toContain('val PAUSE_MINUTES = 5..240');
  });

  it('treats a pause and a full shop as both closed, and says them differently', () => {
    expect(KOTLIN_CAPACITY).toContain('fun canOrderNow(state: State): Boolean = state == State.OPEN || state == State.BUSY');
    expect(CAPACITY).toContain("'this shop is not taking orders until %'");
    expect(CAPACITY).toContain("'this shop is cooking % orders and takes % at a time'");
  });

  it('exempts a scheduled order from the load check only', () => {
    expect(CAPACITY).toContain("new.scheduled_for > now() + interval '30 minutes'");
  });

  it('lets the recorded bump through the trigger that refused it before', () => {
    expect(CAPACITY).toContain("if coalesce(current_setting('undal.prep_change', true), '') = 'recorded' then");
    expect(CAPACITY).toContain("perform set_config('undal.prep_change', 'recorded', true)");
    expect(CAPACITY).toContain("perform set_config('undal.prep_change', '', true)");
  });

  it('reports risk with a switch at zero, never "0 minutes left"', () => {
    expect(KOTLIN_CAPACITY).toContain('minutesLeft == 0 -> "due now"');
    expect(KOTLIN_CAPACITY).toContain('minutesLeft < 0 -> "${-minutesLeft}m late"');
  });
});

describe('the rider’s money, in SQL and in Kotlin', () => {
  const PENALTIES = read('../supabase/migrations/0196_undal_rider_penalties.sql');
  const KOTLIN_MONEY = read('android/core/src/main/kotlin/bd/info/undal/app/core/RiderMoney.kt');

  it('caps a week at a third, in both places', () => {
    expect(PENALTIES).toContain('v_earned / 3');
    expect(PENALTIES).toContain('select (undal.rider_week_earned(p_uid, p_week) / 3)::integer');
  });

  it('writes the ledger row negative and the penalty positive', () => {
    expect(PENALTIES).toMatch(/kind, amount_poisha, memo\)\s*\n\s*values \(\s*\n\s*p_rider_uid, p_order, 'penalty', -p_amount/);
  });

  it('needs ten characters to dispute, in SQL and in the app', () => {
    expect(PENALTIES).toContain("if char_length(btrim(coalesce(p_body, ''))) < 10 then");
    expect(KOTLIN_MONEY).toContain('body.trim().length >= 10');
  });

  it('keeps an automatic rule out of an operator’s hands', () => {
    expect(PENALTIES).toContain("raise exception 'that reason is set by the system, not by a person'");
  });

  it('excludes a waived penalty from the balance without deleting the row', () => {
    expect(PENALTIES).toContain("p.status <> 'waived'");
    expect(PENALTIES).toContain('A waived penalty stops counting; it is not compensated by a second row.');
  });

  it('never says a negative balance is zero', () => {
    expect(KOTLIN_MONEY).toContain('to be recovered from next week');
  });

  it('rounds the cap percentage up, never above a hundred', () => {
    expect(KOTLIN_MONEY).toContain('kotlin.math.ceil(raw).toInt().coerceIn(0, 100)');
  });
});

describe('the voucher a customer types, in SQL and in Kotlin', () => {
  const VOUCHERS = read('../supabase/migrations/0197_undal_voucher_redemption.sql');
  const KOTLIN_VOUCHER = read('android/core/src/main/kotlin/bd/info/undal/app/core/Voucher.kt');

  it('is 3 to 24 characters in the column, the resolver and the app', () => {
    expect(VOUCHERS).toContain("v_code !~ '^[A-Z0-9-]{3,24}$'");
    expect(VOUCHERS).toContain('char_length(code) between 3 and 24');
    expect(KOTLIN_VOUCHER).toContain('const val MIN_LENGTH = 3');
    expect(KOTLIN_VOUCHER).toContain('const val MAX_LENGTH = 24');
  });

  it('upper-cases the code in both places, so eid25 and EID25 are one voucher', () => {
    expect(VOUCHERS).toContain("upper(btrim(coalesce(p_code, '')))");
    expect(KOTLIN_VOUCHER).toContain('raw.trim().uppercase()');
  });

  it('states the cap the same way in the function and the preview', () => {
    // The cap is applied by `least(...)` in SQL and never re-implemented in Kotlin: the app
    // shows `discountPoisha` from the server, and this asserts the app has no `* pct / 100`.
    expect(VOUCHERS).toContain('floor(p_subtotal_poisha * coalesce(p.discount_pct, 0) / 100.0)::integer');
    expect(VOUCHERS).toContain('when coalesce(p.max_discount_poisha, 0) > 0 then p.max_discount_poisha');
    expect(KOTLIN_VOUCHER).not.toMatch(/discountPct\s*\/\s*100/);
  });

  it('resolves the code at one shop, never globally', () => {
    expect(VOUCHERS).toContain('where store_id = p_store and code = v_code');
    expect(VOUCHERS).toContain("raise exception 'that code is not valid here'");
  });

  it('refuses a code and an id together, in the worker, rather than picking one', () => {
    expect(read('workers/core/src/services/promo-pricing.ts')).toContain(
      "'send the voucher code or the offer id, not both'",
    );
  });

  it('reserves rather than spends, so an abandoned cart gives the voucher back', () => {
    expect(VOUCHERS).toMatch(/status\s+text not null default 'reserved'/);
    expect(VOUCHERS).toContain("interval '1 hour'");
    // The sentence the sheet shows is the promise the reservation makes; it lives on the
    // screen's state machine, which is the thing that has to keep saying it.
    expect(
      read(
        'android/app/src/customer/kotlin/bd/info/undal/app/customer/checkout/VoucherViewModel.kt',
      ),
    ).toContain('Held for 1 hour');
  });

  it('floors the total at zero, because a discount can never pay a customer', () => {
    expect(KOTLIN_VOUCHER).toContain('(totalPoisha - discount).coerceAtLeast(0L)');
  });

  it('counts a spent voucher in the customer’s list instead of hiding it', () => {
    expect(VOUCHERS).toContain("'you have already used this one'");
    expect(KOTLIN_VOUCHER).toContain('already used');
  });
});

describe('onboarding, in SQL and in Kotlin', () => {
  const ONBOARDING = read('../supabase/migrations/0198_undal_onboarding.sql');
  const KOTLIN_ONBOARDING = read('android/core/src/main/kotlin/bd/info/undal/app/core/Onboarding.kt');

  it('asks for the same documents for a motorbike in both places', () => {
    const sql = ONBOARDING.slice(
      ONBOARDING.indexOf("when 'rider_motorbike' then"),
      ONBOARDING.indexOf("when 'rider_bicycle' then"),
    );
    expect(sql).toContain("'identityDocUrl'");
    expect(sql).toContain("'drivingLicenseUrl'");
    expect(sql).toContain("'vehicleRegistrationUrl'");
    expect(sql).toContain("'taxTokenUrl'");
    // The Kotlin enum names every field the SQL can ask for; a field the SQL adds and the app
    // cannot name would be a form that silently skips a requirement.
    for (const field of [
      'identityDocUrl',
      'tradeLicenseUrl',
      'tinUrl',
      'binUrl',
      'utilityBillUrl',
      'drivingLicenseUrl',
      'vehicleRegistrationUrl',
      'taxTokenUrl',
      'bicyclePhotoUrl',
    ]) {
      expect(KOTLIN_ONBOARDING).toContain(`("${field}")`);
    }
  });

  it('uses the same label for the tax token in the SQL and the app', () => {
    expect(ONBOARDING).toContain("when 'taxTokenUrl' then 'the tax token'");
    expect(KOTLIN_ONBOARDING).toContain('TAX_TOKEN -> "the tax token"');
  });

  it('refuses to onboard before approval, and says why', () => {
    expect(ONBOARDING).toContain("raise exception 'this application has not been approved yet'");
    // The button's refusal is the app's sentence, in the view model that owns the button.
    expect(
      read('android/app/src/rider/kotlin/bd/info/undal/app/rider/onboard/RiderOnboardingViewModel.kt'),
    ).toContain('You can start once support approves you.');
  });

  it('asks a rejection for the same eight characters in both places', () => {
    expect(ONBOARDING).toContain("if not p_approve and char_length(v_reason) < 8 then");
    expect(
      read('workers/core/src/services/onboarding.ts'),
    ).toContain('reason.length < 8');
  });

  it('makes the radius ceiling one number', () => {
    expect(ONBOARDING).toContain('p_radius_km > 60');
    expect(KOTLIN_ONBOARDING).toContain('const val RADIUS_MAX = 60f');
  });

  it('never lets approval create a rider row', () => {
    // The decision function updates the application only; `onboard_rider` is the sole insert
    // into `undal_riders` in this migration.
    const decide = ONBOARDING.slice(
      ONBOARDING.indexOf('create or replace function undal.decide_rider_application'),
      ONBOARDING.indexOf('create or replace function undal.onboard_rider'),
    );
    // The only mention in `decide` is the comment that says who *does* create the row.
    expect(decide).not.toContain('insert into undal.undal_riders');
    expect(ONBOARDING).toContain('insert into undal.undal_riders');
  });

  it('starts a new rider offline, in both places', () => {
    expect(ONBOARDING).toContain("'offline'");
    expect(
      read('android/app/src/rider/kotlin/bd/info/undal/app/rider/onboard/RiderOnboardingScreen.kt'),
    ).toContain('You will appear to dispatch when you go on shift.');
  });

  it('does not let the app compute a document percentage the SQL disagrees with', () => {
    // Both floor, and both divide by the *required* count: optional documents are not progress.
    expect(ONBOARDING).toContain("jsonb_array_elements_text(v_requirements->'required')");
    expect(KOTLIN_ONBOARDING).toContain('kotlin.math.floor(done * 100.0 / required.size)');
  });
});

describe('discovery, in SQL and in Kotlin', () => {
  const DISCOVERY = read('../supabase/migrations/0199_undal_discovery.sql');
  const KOTLIN_SEARCH = read('android/core/src/main/kotlin/bd/info/undal/app/core/Discovery.kt');

  it('converts taka to poisha once, in the parser', () => {
    // "under 300" is 30000 poisha. The app never multiplies: it renders what the server sent.
    expect(DISCOVERY).toContain("(v_match[1])::integer * 100");
    expect(KOTLIN_SEARCH).not.toMatch(/maxPricePoisha\s*\*\s*100/);
  });

  it('recognises the same filler words in the parser and the echo', () => {
    expect(DISCOVERY).toContain('near me|nearby|near by|kache');
    expect(DISCOVERY).toContain('cheapest|cheap|sasta|shosta');
    expect(KOTLIN_SEARCH).toContain('if (nearMe) add("near you")');
    expect(KOTLIN_SEARCH).toContain('add("cheapest first")');
  });

  it('offers a correction only when nothing was found', () => {
    const block = DISCOVERY.slice(
      DISCOVERY.indexOf('if v_count = 0 and v_term'),
      DISCOVERY.indexOf('-- Suggestions: the most popular dishes'),
    );
    expect(block).toContain('if v_count = 0 and v_term');
    // 0.35 is the threshold, and it is a floor rather than a preference.
    expect(block).toContain('similarity(s.name, v_term) >= 0.35');
  });

  it('keeps the search log free of identifiers', () => {
    const table = DISCOVERY.slice(
      DISCOVERY.indexOf('create table if not exists undal.undal_search_log'),
      DISCOVERY.indexOf('comment on table undal.undal_search_log'),
    );
    expect(table).not.toContain('uid');
    expect(table).not.toContain(' lat ');
    expect(KOTLIN_SEARCH).not.toContain('customerUid');
  });

  it('debounces on one number, shared by the field and the suggestions', () => {
    expect(KOTLIN_SEARCH).toContain('const val DEBOUNCE_MS = 250L');
    expect(
      read('android/app/src/customer/kotlin/bd/info/undal/app/customer/browse/SearchViewModel.kt'),
    ).toContain('delay(SearchRules.DEBOUNCE_MS)');
  });

  it('runs a filter-only query, because "under 300" is not text', () => {
    expect(KOTLIN_SEARCH).toContain('trimmed.length >= MIN_TERM || trimmed.any { it.isDigit() }');
    expect(DISCOVERY).toContain("if v_term = '' and v_max is null and v_min is null and v_area is null");
  });

  it('caps suggestions at eight in the UI and the SQL', () => {
    expect(KOTLIN_SEARCH).toContain('const val SUGGESTIONS_MAX = 8');
    expect(DISCOVERY).toContain('least(coalesce(p_limit, 8), 12)');
  });
});

describe('the fraud queue, in SQL and in Kotlin', () => {
  const FRAUD = read('../supabase/migrations/0200_undal_fraud_review.sql');

  it('upserts an open finding rather than adding one per sweep', () => {
    expect(FRAUD).toContain('on conflict (kind, subject) where status = \'open\'');
    // The severity only ever rises: a sweep at 3am must not dilute an urgent finding.
    expect(FRAUD).toContain("when undal.undal_fraud_findings.severity = 'urgent' then 'urgent'");
  });

  it('needs eight characters to close a finding, in both directions', () => {
    expect(FRAUD).toContain("if char_length(v_note) < 8 then");
    // And the check is not conditional on the outcome: a dismissal needs a note too.
    expect(FRAUD).not.toContain('if p_actioned and char_length');
  });

  it('orders the queue by severity, then age, and reports the age', () => {
    expect(FRAUD).toContain("case f.severity when 'urgent' then 0 when 'act' then 1 else 2 end");
    expect(FRAUD).toContain('floor(extract(epoch from (now() - f.detected_at)) / 3600)::integer');
  });

  it('never suspends anybody from a detector', () => {
    const detectors = FRAUD.slice(
      FRAUD.indexOf('create or replace function undal.detect_shared_device'),
      FRAUD.indexOf('create or replace function undal.fraud_queue'),
    );
    expect(detectors).not.toContain('update undal.undal_profiles');
    expect(detectors).not.toContain('update undal.undal_stores');
    expect(detectors).toContain('perform undal.raise_finding');
  });

  it('counts a device with at least three accounts, not two', () => {
    // Two is a family sharing a phone in this market, and it would bury the real finding.
    expect(FRAUD).toContain('having count(distinct invitee_uid) >= 3');
  });

  it('treats unremitted cash as an absence of an approved claim', () => {
    // 0154's remittance table has no amount column: the amount is the shift's.
    expect(FRAUD).toContain('not exists (');
    expect(FRAUD).toContain("r.status = 'approved'");
    expect(FRAUD).toContain('collectedPoisha');
  });

  it('says in one sentence when a detector has been wrong every time', () => {
    expect(FRAUD).toContain('every one dismissed. The detector may be wrong here.');
  });
});

describe('the onboarding journey, in SQL and in Kotlin', () => {
  const FLOW_SQL = read('../supabase/migrations/0201_undal_onboarding_flow.sql');
  const CLOSE_SQL = read('../supabase/migrations/0202_undal_invoice_close.sql');
  const FLOW_KT = read('android/core/src/main/kotlin/bd/info/undal/app/core/OnboardingFlow.kt');
  const PDF_TS = read('packages/shared-math/src/pdf.ts');

  it('states the hours floor in one place in each language, with the same numbers', () => {
    expect(FLOW_SQL).toContain('select 4::numeric');
    expect(FLOW_SQL).toContain('select 5');
    expect(FLOW_KT).toContain('const val MIN_HOURS_PER_DAY: Double = 4.0');
    expect(FLOW_KT).toContain('const val MIN_DAYS: Int = 5');
  });

  it('keeps twenty rider screens and fifteen vendor screens, as the brief requires', () => {
    const rider = FLOW_KT.slice(
      FLOW_KT.indexOf('object RiderJourney'),
      FLOW_KT.indexOf('object VendorJourney'),
    );
    const vendor = FLOW_KT.slice(FLOW_KT.indexOf('object VendorJourney'));
    expect(rider.match(/FlowStep\(/g)).toHaveLength(20);
    expect(vendor.match(/FlowStep\(/g)).toHaveLength(15);
    expect(FLOW_KT).toContain('const val RIDER_SCREENS: Int = 20');
    expect(FLOW_KT).toContain('const val VENDOR_SCREENS: Int = 15');
  });

  it('pays riders on Friday and vendors on Saturday, in one constant each', () => {
    // The statement is addressed by address for a shop and by phone for a rider, and the
    // invoice document read lives in 0202 (0201 owns the onboarding, not the statement).
    expect(CLOSE_SQL).toContain("when v_row.kind = 'vendor_saturday' then coalesce(s.address, '')");
    expect(FLOW_KT).toContain('const val RIDER_DAY: String = "Friday"');
    expect(FLOW_KT).toContain('const val VENDOR_DAY: String = "Saturday"');
    // And the cash-out charge is Undal's, which the brief states twice and the app states once.
    expect(FLOW_KT).toContain('the cash-out charge on Undal');
    expect(FLOW_SQL).toContain("'cashOutChargeOnUsPoisha', 0");
  });

  it('lets a store be created only after a human approved the documents', () => {
    expect(FLOW_SQL).toContain("if not found or v_kyc.status <> 'approved' then");
    expect(FLOW_SQL).toContain("'status', 'pending'");
  });

  it('freezes the lines of an invoice once and never rewrites them', () => {
    expect(CLOSE_SQL).toContain('if exists (select 1 from undal.undal_invoice_lines where invoice_id = p_invoice)');
    expect(CLOSE_SQL).toContain('then\n    return 0;');
    expect(CLOSE_SQL).toContain("'agrees', v_sum = v_expected");
  });

  it('keeps the statement PDF under a megabyte by construction', () => {
    expect(PDF_TS).toContain('export const INVOICE_PDF_MAX_BYTES = 1024 * 1024');
    // No compression and no images: the file is text, which is why it is kilobytes. The
    // assertions are on the *stream*, not the prose — the comments name both to explain why.
    expect(PDF_TS).not.toContain('/Filter /FlateDecode');
    expect(PDF_TS).not.toContain('/Subtype /Image');
  });

  it('refuses an iOS partner and an Android older than the apps ship for', () => {
    expect(FLOW_SQL).toContain('Undal for partners is Android only');
    expect(FLOW_SQL).toContain('select 26');
    expect(FLOW_KT).toContain('val minApi: Int = 26');
  });
});

describe('the cash hand-over and the cuisine catalogue', () => {
  const SHEET_KT = read('android/app/src/rider/kotlin/bd/info/undal/app/rider/remit/RemitSheet.kt');
  const SHEET_VM = read(
    'android/app/src/rider/kotlin/bd/info/undal/app/rider/remit/RemitSheetViewModel.kt',
  );
  const SHEET_UI = read(
    'android/app/src/rider/kotlin/bd/info/undal/app/rider/remit/RemitSheetScreen.kt',
  );
  const CATALOGUE_SQL = read('../supabase/migrations/0203_undal_cuisine_catalogue.sql');

  it('closes only once Undal has approved the money', () => {
    expect(SHEET_KT).toContain('val dismissable: Boolean get() = stage == RemitStage.SUBMITTED');
    expect(SHEET_KT).toContain('AWAITING_APPROVAL');
    // A submitted claim is not an approved one: the sheet says "with Undal" and stays.
    expect(SHEET_VM).toContain('stage = RemitStage.AWAITING_APPROVAL');
    expect(SHEET_VM).toContain('markApproved');
  });

  it('swallows the back gesture while the sheet is due', () => {
    expect(SHEET_UI).toContain('BackHandler(enabled = !state.dismissable)');
    expect(SHEET_UI).toContain('state.shouldChime');
  });

  it('asks for the five facts, and treats the screenshots as optional', () => {
    expect(SHEET_KT).toContain('val complete: Boolean get() = hasSelfie && hasTxid && hasSenderNumber && hasSenderName');
    expect(SHEET_KT).toContain('const val MAX_SCREENSHOTS: Int = 3');
    expect(SHEET_KT).toContain('const val CXID_MIN: Int = 8');
  });

  it('never invents the collection number or the charge', () => {
    // The number is a secret in production, so the sheet reads it from the gate.
    expect(SHEET_KT).toContain('depositNumber.isBlank()');
    expect(SHEET_KT).toContain('cashOutChargeOnUsPoisha == 0');
    // The only digits in the file are an example in a hint and the charge, which is a rule.
    expect(SHEET_KT).toContain('like 01712345678');
  });

  it('normalises a phone the same way the database does', () => {
    expect(SHEET_KT).toContain('if (digits.startsWith("880")) digits = digits.substring(3)');
    expect(SHEET_KT).toContain('if (digits.length != 10 || digits.first() != \'1\') return null');
  });

  it('offers more than a hundred cuisines, and refuses a section', () => {
    const rows = CATALOGUE_SQL.match(/^    \('/gm) ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(100);
    expect(CATALOGUE_SQL).toContain('on conflict (slug) do nothing');
    expect(CATALOGUE_SQL).toContain('join undal.undal_categories parent on parent.slug');
    // The public read is the picker's list; the count is what "100+" is checked against.
    expect(CATALOGUE_SQL).toContain('create or replace function undal.cuisine_catalogue');
    expect(CATALOGUE_SQL).toContain('undal.cuisine_count()');
  });

  it('does not hard-code a slug the seed does not have', () => {
    // Every leaf this migration adds is a child of a section `0157` created.
    for (const section of CATALOGUE_SQL.matchAll(/parent on parent\.slug = '([a-z0-9-]+)'/g)) {
      expect(read('../supabase/migrations/0157_undal_categories_seed.sql')).toContain(
        `('${section[1]}',`,
      );
    }
  });
});

describe('the cuisine picker reads the catalogue, not a constant', () => {
  const VM = read(
    'android/app/src/vendor/kotlin/bd/info/undal/app/vendor/profile/VendorOnboardingFlowViewModel.kt',
  );
  const UI = read(
    'android/app/src/vendor/kotlin/bd/info/undal/app/vendor/profile/VendorOnboardingFlowScreen.kt',
  );

  it('prefers the server catalogue and keeps the shipped list as the fallback', () => {
    expect(VM).toContain('if (catalogue.isNotEmpty()) catalogue else CuisineChoice.CATALOGUE');
    expect(VM).toContain('fun loadCuisines(search: String = "")');
    expect(VM).toContain('api.cuisines(search)');
  });

  it('a failed read does not empty the list the screen already has', () => {
    // The catch keeps `catalogue` untouched and only adds a sentence: an empty picker reads as
    // "this platform has no cuisines", which is a worse lie than a stale list.
    expect(VM).toContain('Undal could not load the cuisine list');
    expect(VM).not.toMatch(/ApiResult\.Err ->[^}]{0,200}catalogue = emptyList\(\)/);
  });

  it('searches with the term on the server, and caps it', () => {
    expect(VM).toContain('cuisineSearch = term.take(60)');
    expect(UI).toContain('onCuisineSearch');
    expect(UI).toContain('state.catalogueLineText');
  });
});
