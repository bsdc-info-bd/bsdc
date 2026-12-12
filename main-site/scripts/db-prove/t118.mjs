/**
 * Proof for 0208: the paid verification badge.
 *
 * Proves on real Postgres (PGlite) against every migration in the repository:
 *  - the plan ladder is public: 120 taka a month against a 200 list price, and
 *    the per-month and saved figures are computed server-side
 *  - the price cannot be chosen by the caller: an `amount_poisha` in the request
 *    body is ignored and the plan decides the amount
 *  - identity validation: NID must be 10, 13 or 17 digits, phone and bKash
 *    sender must be Bangladeshi mobile numbers, +880 is normalised to 01…
 *  - one bKash transaction buys one badge, and one member has one pending request
 *  - a member cannot verify themselves: `profiles.verified_until` is not in the
 *    column-limited UPDATE grant of 0038
 *  - NID rows are unreachable directly: the deny-all policy and the revocation
 *    both refuse a member reading `badge_applications`
 *  - the staff queue and the decision need `badge.review`, which fails closed
 *  - approving grants exactly the bought term, and renewing while active extends
 *    from the current expiry so paid days are never lost
 *  - expiry needs no cron: once the timestamp passes, the badge is not active,
 *    the status says so, and the verified-only analytics refuse the caller
 *  - the admin analytics count revenue in integer poisha
 *  - re-running 0208 changes nothing (the database workflow applies twice)
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDb } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

let pass = 0;
const bad = [];
function check(condition, label, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`ok    ${label}`);
  } else {
    bad.push(label);
    console.log(`FAIL  ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

const db = await makeDb();
const staff = 'badge-staff';
const buyer = 'badge-buyer';
const other = 'badge-other';
const plain = 'badge-plain';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status, location, skills) values
    ('${staff}', 'badge_staff', 'Badge Staff',  'admin',  'active', 'Dhaka', '{}'),
    ('${buyer}', 'badge_buyer', 'Badge Buyer',  'member', 'active', 'Sylhet', '{kotlin}'),
    ('${other}', 'badge_other', 'Other Member', 'member', 'active', 'Dhaka', '{}'),
    ('${plain}', 'badge_plain', 'Plain Member', 'member', 'active', 'Rajshahi', '{}');
`);

async function as(uid, sql) {
  const claims = JSON.stringify({ sub: uid, role: 'authenticated' });
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claims', $jwt$${claims}$jwt$, false);`,
  );
  try {
    const result = await db.query(sql);
    return { rows: result.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec('reset role');
  }
}

async function asAnon(sql) {
  await db.exec(`set role anon; select set_config('request.jwt.claims', '{}', false);`);
  try {
    const result = await db.query(sql);
    return { rows: result.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec('reset role');
  }
}

const payload = (over = {}) =>
  `$json$${JSON.stringify({
    plan_id: 'monthly',
    full_name: 'Rifat Ahmed',
    nid_number: '1234567890',
    date_of_birth: '1998-04-01',
    phone_number: '01712345678',
    address: 'Sylhet, Bangladesh',
    occupation: 'Software engineer',
    note_to_reviewer: 'Happy to provide more documents.',
    sender_number: '01712345678',
    account_holder: 'Rifat Ahmed',
    txn_id: 'BKSH0001',
    ...over,
  })}$json$::jsonb`;

// ---------------------------------------------------------------------------
// 1. The price ladder is public, and the arithmetic is the database's
// ---------------------------------------------------------------------------
const anonPlans = await asAnon('select public.badge_list_plans() as plans');
const plans = anonPlans.rows[0]?.plans ?? [];
check(anonPlans.error === null, 'a signed-out visitor can read the plan list', anonPlans.error?.message);
check(plans.length === 4, 'four plans are on offer', String(plans.length));
const monthly = plans.find((p) => p.id === 'monthly') ?? {};
check(monthly.price_poisha === 12000, 'the monthly plan is 120 taka', String(monthly.price_poisha));
check(monthly.list_price_poisha === 20000, 'the monthly list price is 200 taka', String(monthly.list_price_poisha));
check(monthly.per_month_poisha === 12000, 'per-month figure is computed server-side');
check(monthly.saved_poisha === 8000, 'the discount is computed server-side');
const ladder = plans.map((p) => p.per_month_poisha);
check(
  ladder.every((v, i) => i === 0 || v <= ladder[i - 1]),
  'the longer the term, the cheaper the month',
  ladder.join(','),
);

// ---------------------------------------------------------------------------
// 2. Instructions need a member, and report the shared bKash number
// ---------------------------------------------------------------------------
const anonInstr = await asAnon('select public.badge_instructions()');
check(anonInstr.error !== null, 'instructions refuse a signed-out caller');
const instr = await as(buyer, 'select public.badge_instructions() as i');
check(instr.error === null, 'a member gets the payment instructions', instr.error?.message);
check(instr.rows[0]?.i?.monthly_price_poisha === 12000, 'instructions quote 120 taka');
check(instr.rows[0]?.i?.already_verified === false, 'a new member is not verified yet');
check(
  typeof instr.rows[0]?.i?.bikash_number === 'string',
  'instructions carry the bKash number from mk_settings',
);

// ---------------------------------------------------------------------------
// 3. Nobody can read or write the badge behind the functions' backs
// ---------------------------------------------------------------------------
const selfVerify = await as(
  buyer,
  `update public.profiles set verified_until = now() + interval '10 years' where uid = '${buyer}'`,
);
check(
  selfVerify.error !== null,
  'a member cannot write verified_until on their own profile (0038 column grant)',
  selfVerify.error ? '' : 'the update succeeded',
);
const directRead = await as(buyer, 'select count(*)::int as n from public.badge_applications');
check(
  directRead.error !== null,
  'a member cannot read badge_applications directly (NID rows are RPC-only)',
);
const stillNull = await db.query(
  `select verified_until from public.profiles where uid = '${buyer}'`,
);
check(stillNull.rows[0]?.verified_until === null, 'the blocked self-verify left no badge behind');

// ---------------------------------------------------------------------------
// 4. Identity and payment validation
// ---------------------------------------------------------------------------
const badNid = await as(buyer, `select public.badge_submit_application(${payload({ nid_number: '12345' })})`);
check(badNid.error?.code === '22023', 'a 5-digit NID is refused', badNid.error?.code);
const badNid11 = await as(buyer, `select public.badge_submit_application(${payload({ nid_number: '12345678901' })})`);
check(badNid11.error?.code === '22023', 'an 11-digit NID is refused', badNid11.error?.code);
const nid13 = await as(buyer, `select public.badge_submit_application(${payload({ nid_number: '1998123456789', txn_id: 'BKSHNID13' })})`);
check(nid13.error === null, 'a 13-digit NID is accepted', nid13.error?.message);
await db.exec(`delete from public.badge_applications where txn_id = 'BKSHNID13'`);

const badPhone = await as(buyer, `select public.badge_submit_application(${payload({ phone_number: '1234567890' })})`);
check(badPhone.error?.code === '22023', 'a non-Bangladeshi phone is refused', badPhone.error?.code);
const plus880 = await as(buyer, `select public.badge_submit_application(${payload({ sender_number: '+8801712345678', txn_id: 'BKSH880' })})`);
check(plus880.error === null, 'a +880 sender number is accepted', plus880.error?.message);
const normalised = await db.query(
  `select sender_number from public.badge_applications where txn_id = 'BKSH880'`,
);
check(normalised.rows[0]?.sender_number === '01712345678', '+880 is normalised to 01…', normalised.rows[0]?.sender_number);
await db.exec(`delete from public.badge_applications where txn_id = 'BKSH880'`);

const noPlan = await as(buyer, `select public.badge_submit_application(${payload({ plan_id: 'lifetime' })})`);
check(noPlan.error?.code === 'P0002', 'an invented plan is refused', noPlan.error?.code);
const shortTxn = await as(buyer, `select public.badge_submit_application(${payload({ txn_id: 'AB' })})`);
check(shortTxn.error?.code === '22023', 'a too-short transaction ID is refused', shortTxn.error?.code);

// ---------------------------------------------------------------------------
// 5. The price is the database's, not the caller's
// ---------------------------------------------------------------------------
const cheap = await as(
  buyer,
  `select public.badge_submit_application(${payload({ plan_id: 'yearly', amount_poisha: 1, months: 99 })}) as r`,
);
check(cheap.error === null, 'a yearly request is accepted', cheap.error?.message);
check(
  cheap.rows[0]?.r?.amount_poisha === 108000,
  'the amount comes from the plan, not the request body',
  String(cheap.rows[0]?.r?.amount_poisha),
);
check(cheap.rows[0]?.r?.months === 12, 'the term comes from the plan, not the request body');
const cheapId = cheap.rows[0]?.r?.application_id;

const whilePending = await as(buyer, `select public.badge_submit_application(${payload({ txn_id: 'BKSH0002' })})`);
check(
  whilePending.error?.code === '22023',
  'a second request while one is pending is refused',
  whilePending.error?.code,
);
const reusedTxn = await as(other, `select public.badge_submit_application(${payload({ txn_id: 'BKSH0002' })})`);
check(reusedTxn.error === null, 'another member may submit their own request', reusedTxn.error?.message);
const dupTxn = await as(other, `select public.badge_submit_application(${payload({ txn_id: 'BKSH0002' })})`);
check(
  dupTxn.error?.code === '22023',
  'the same transaction ID cannot buy a second badge',
  dupTxn.error?.code,
);
const otherId = dupTxn.rows[0]?.r?.application_id ?? (await db.query(
  `select id from public.badge_applications where owner_uid = '${other}' and status = 'pending' limit 1`,
)).rows[0]?.id;

// ---------------------------------------------------------------------------
// 6. The decision needs badge.review, which fails closed
// ---------------------------------------------------------------------------
const memberQueue = await as(buyer, `select public.badge_admin_list_applications('pending', 50)`);
check(memberQueue.error?.code === '42501', 'a member cannot open the review queue', memberQueue.error?.code);
const memberDecide = await as(buyer, `select public.badge_admin_decide_application('${cheapId}', 'approve', '')`);
check(memberDecide.error?.code === '42501', 'a member cannot approve their own badge', memberDecide.error?.code);

const queue = await as(staff, `select public.badge_admin_list_applications('pending', 50) as q`);
check(queue.error === null, 'staff can open the review queue', queue.error?.message);
const queued = queue.rows[0]?.q ?? [];
check(queued.length === 2, 'the queue holds both pending requests', String(queued.length));
const row = queued.find((r) => r.id === cheapId) ?? {};
check(row.nid_number === '1234567890', 'the reviewer sees the NID number');
check(row.amount_poisha === 108000, 'the reviewer sees the server-computed amount');
check(row.currently_verified_until === null, 'the queue flags this as a first purchase, not a renewal');
check(row.display_name === 'Badge Buyer', 'the queue carries who the reviewer is looking at');

const shortNote = await as(staff, `select public.badge_admin_decide_application('${otherId}', 'reject', 'no')`);
check(shortNote.error?.code === '22023', 'a rejection needs a real reason', shortNote.error?.code);
const badDecision = await as(staff, `select public.badge_admin_decide_application('${otherId}', 'maybe', '')`);
check(badDecision.error?.code === '22023', 'the decision is approve or reject', badDecision.error?.code);

// ---------------------------------------------------------------------------
// 7. Approval grants exactly the term that was bought
// ---------------------------------------------------------------------------
const approved = await as(staff, `select public.badge_admin_decide_application('${cheapId}', 'approve', 'Receipt matched.') as r`);
check(approved.error === null, 'staff can approve', approved.error?.message);
check(approved.rows[0]?.r?.status === 'approved', 'the request is marked approved');
const term = await db.query(
  `select active_from, active_until,
          extract(epoch from (active_until - active_from)) / 86400.0 as days
     from public.badge_applications where id = '${cheapId}'`,
);
const days = Number(term.rows[0]?.days ?? 0);
check(days > 360 && days < 372, 'a yearly approval grants about twelve months', String(days));
const badge = await db.query(
  `select verified_until, verified_since from public.profiles where uid = '${buyer}'`,
);
check(badge.rows[0]?.verified_until !== null, 'the badge is written to the profile');
check(badge.rows[0]?.verified_since !== null, 'the first verification is remembered');
const isActive = await db.query(`select bsdc.badge_is_active('${buyer}') as a, bsdc.badge_is_active('${plain}') as b`);
check(isActive.rows[0]?.a === true, 'the buyer is verified now');
check(isActive.rows[0]?.b === false, 'somebody who never paid is not');

const twice = await as(staff, `select public.badge_admin_decide_application('${cheapId}', 'approve', '')`);
check(twice.error?.code === '22023', 'the same request cannot be approved twice', twice.error?.code);

// ---------------------------------------------------------------------------
// 8. Status and the verified-only analytics
// ---------------------------------------------------------------------------
const status = await as(buyer, 'select public.badge_my_status() as s');
check(status.rows[0]?.s?.is_verified === true, 'the member sees themselves verified');
const remaining = Number(status.rows[0]?.s?.days_remaining ?? 0);
check(remaining > 350 && remaining <= 367, 'the countdown shows the bought term', String(remaining));
check(status.rows[0]?.s?.lifetime_months === 12, 'lifetime months are counted');
check(status.rows[0]?.s?.lifetime_poisha === 108000, 'lifetime spend is counted in poisha');
check(status.rows[0]?.s?.renewal_due === false, 'a year of cover is not a renewal warning');

const analytics = await as(buyer, 'select public.badge_my_analytics() as a');
check(analytics.error === null, 'a verified member unlocks the detailed analytics', analytics.error?.message);
check(analytics.rows[0]?.a?.followers === 0, 'analytics carry the audience counters');
check(Array.isArray(analytics.rows[0]?.a?.top_posts), 'analytics carry a top-posts list');
// A member who has never posted must still get counters, not nulls: an
// aggregate over no rows answers with one row of null sums, so each sum is
// coalesced in SQL. This is the regression guard for that.
check(analytics.rows[0]?.a?.reach?.views === 0, 'reach reports an integer for a member with no posts', JSON.stringify(analytics.rows[0]?.a?.reach));
check(analytics.rows[0]?.a?.reach?.likes === 0, 'reach likes is an integer, never null');
check(analytics.rows[0]?.a?.last_30_days?.comments === 0, 'the 30-day window reports integers too', JSON.stringify(analytics.rows[0]?.a?.last_30_days));
const plainAnalytics = await as(plain, 'select public.badge_my_analytics()');
check(
  plainAnalytics.error?.code === '42501',
  'detailed analytics refuse a member without the badge',
  plainAnalytics.error?.code,
);

// Now give the buyer something to measure, including one post outside the
// 30-day window, so the window is proved to be a window rather than a total.
await db.exec(`
  insert into public.posts (author_uid, kind, slug, title, body, status, visibility, published_at,
                            views_count, likes_count, comments_count)
  values ('${buyer}', 'article', 'badge-recent-post', 'A recent post', 'Body.', 'published', 'public',
          now() - interval '2 days', 100, 10, 4),
         ('${buyer}', 'article', 'badge-old-post', 'An older post', 'Body.', 'published', 'public',
          now() - interval '90 days', 500, 40, 20);
`);
const measured = (await as(buyer, 'select public.badge_my_analytics() as a')).rows[0]?.a;
check(measured?.reach?.posts === 2, 'lifetime reach counts every published post', String(measured?.reach?.posts));
check(measured?.reach?.views === 600, 'lifetime reach sums views', String(measured?.reach?.views));
check(measured?.last_30_days?.posts === 1, 'the 30-day window excludes the older post', String(measured?.last_30_days?.posts));
check(measured?.last_30_days?.views === 100, 'the 30-day window sums only recent views', String(measured?.last_30_days?.views));
const top = measured?.top_posts ?? [];
check(top.length === 2, 'both posts are ranked');
check(
  top[0]?.slug === 'badge-old-post',
  'the ranking is likes*3 + comments*5 + views, so the older post leads',
  top[0]?.slug,
);
check(top[0]?.score === 720, 'the score is exposed so the UI can show why it ranked', String(top[0]?.score));

const history = await as(buyer, 'select public.badge_my_applications(30) as h');
check((history.rows[0]?.h ?? []).length === 1, 'the buyer sees their own receipt');
check(history.rows[0]?.h?.[0]?.txn_id === 'BKSH0002' ? false : true, 'the receipt is the yearly request');
const otherHistory = await as(other, 'select public.badge_my_applications(30) as h');
check(
  (otherHistory.rows[0]?.h ?? []).every((r) => r.owner_uid === undefined || r.owner_uid === other),
  'a member only ever sees their own requests',
);

// ---------------------------------------------------------------------------
// 9. Renewing while active extends: paid days are never lost
// ---------------------------------------------------------------------------
const before = badge.rows[0]?.verified_until;
const renewal = await as(buyer, `select public.badge_submit_application(${payload({ plan_id: 'monthly', txn_id: 'BKSHRENEW' })}) as r`);
check(renewal.error === null, 'a verified member may renew', renewal.error?.message);
const renewalQueue = await as(staff, `select public.badge_admin_list_applications('pending', 50) as q`);
const renewalRow = (renewalQueue.rows[0]?.q ?? []).find((r) => r.id === renewal.rows[0]?.r?.application_id) ?? {};
check(renewalRow.currently_verified_until !== null, 'the reviewer can see this is a renewal');
await as(staff, `select public.badge_admin_decide_application('${renewal.rows[0]?.r?.application_id}', 'approve', 'Renewal.')`);
const after = (await db.query(`select verified_until from public.profiles where uid = '${buyer}'`)).rows[0]
  ?.verified_until;
check(after > before, 'renewing pushes the expiry further out');
const extendedBy = await db.query(
  `select extract(epoch from ('${after.toISOString()}'::timestamptz - '${before.toISOString()}'::timestamptz)) / 86400.0 as d`,
);
const added = Number(extendedBy.rows[0]?.d ?? 0);
check(added > 27 && added < 32, 'the renewal added one month on top of the time left', String(added));
const stillKept = (await as(buyer, 'select public.badge_my_status() as s')).rows[0]?.s;
check(stillKept?.lifetime_months === 13, 'lifetime months accumulate across renewals');
check(stillKept?.lifetime_poisha === 120000, 'lifetime spend accumulates across renewals');

// ---------------------------------------------------------------------------
// 10. Expiry needs no cron job
// ---------------------------------------------------------------------------
await db.exec(`update public.profiles set verified_until = now() - interval '1 hour' where uid = '${buyer}'`);
const expiredActive = await db.query(`select bsdc.badge_is_active('${buyer}') as a`);
check(expiredActive.rows[0]?.a === false, 'the badge is not active once the time has passed');
const expiredStatus = (await as(buyer, 'select public.badge_my_status() as s')).rows[0]?.s;
check(expiredStatus?.is_verified === false, 'the member is told the badge has expired');
check(expiredStatus?.days_remaining === 0, 'an expired badge has no days left');
check(expiredStatus?.renewal_due === false, 'an expired badge is past renewal, not due for it');
const expiredAnalytics = await as(buyer, 'select public.badge_my_analytics()');
check(
  expiredAnalytics.error?.code === '42501',
  'the detailed analytics close again when the badge expires',
  expiredAnalytics.error?.code,
);

// ---------------------------------------------------------------------------
// 11. Rejection, and the admin's own numbers
// ---------------------------------------------------------------------------
const rejected = await as(staff, `select public.badge_admin_decide_application('${otherId}', 'reject', 'The transaction ID does not appear in the bKash statement.') as r`);
check(rejected.rows[0]?.r?.status === 'rejected', 'staff can reject with a reason');
const otherStatus = (await as(other, 'select public.badge_my_status() as s')).rows[0]?.s;
check(otherStatus?.is_verified === false, 'a rejected member is not verified');
const otherAfterReject = await db.query(
  `select verified_until from public.profiles where uid = '${other}'`,
);
check(otherAfterReject.rows[0]?.verified_until === null, 'a rejection writes no badge');

// 'all' must be a real filter. Without it, a reviewer who asks for everything
// gets an empty queue and no error, which is indistinguishable from a queue
// that is genuinely clear.
const everything = await as(staff, `select public.badge_admin_list_applications('all', 50) as q`);
const allRows = everything.rows[0]?.q ?? [];
check(allRows.length === 3, "'all' returns every request, whatever its status", String(allRows.length));
const statuses = allRows.map((r) => r.status).sort();
check(
  statuses.join(',') === 'approved,approved,rejected',
  "'all' really spans the statuses rather than repeating one",
  statuses.join(','),
);
const pendingNow = await as(staff, `select public.badge_admin_list_applications('pending', 50) as q`);
check((pendingNow.rows[0]?.q ?? []).length === 0, 'a clear pending queue still reads as clear');
const blankStatus = await as(staff, `select public.badge_admin_list_applications('', 50) as q`);
check(
  (blankStatus.rows[0]?.q ?? []).length === 0,
  'an empty status falls back to pending rather than to everything',
);
const capped = await as(staff, `select public.badge_admin_list_applications('all', 100000) as q`);
check((capped.rows[0]?.q ?? []).length <= 200, 'the queue page size is capped, not trusted');

const stats = await as(staff, 'select public.badge_admin_stats() as s');
const s = stats.rows[0]?.s ?? {};
check(stats.error === null, 'staff can read the badge analytics', stats.error?.message);
check(s.approved === 2, 'two approvals are counted', String(s.approved));
check(s.rejected === 1, 'one rejection is counted', String(s.rejected));
check(Number(s.revenue_poisha) === 120000, 'revenue is counted in integer poisha', String(s.revenue_poisha));
check(s.expired === 1, 'the expired badge is visible to staff', String(s.expired));
check(Array.isArray(s.by_plan) && s.by_plan.length === 2, 'revenue is broken down by plan');
const memberStats = await as(buyer, 'select public.badge_admin_stats()');
check(memberStats.error?.code === '42501', 'a member cannot read the staff analytics', memberStats.error?.code);

// ---------------------------------------------------------------------------
// 12. Re-running the migration changes nothing
// ---------------------------------------------------------------------------
const sql = readFileSync(resolve(HERE, '..', '..', '..', 'supabase', 'migrations', '0208_bsdc_verified_badge.sql'), 'utf8');
let rerun = null;
try {
  await db.exec(sql);
} catch (error) {
  rerun = error;
}
check(rerun === null, '0208 can be applied a second time', rerun?.message);
const plansAfter = (await asAnon('select public.badge_list_plans() as plans')).rows[0]?.plans ?? [];
check(plansAfter.length === 4, 'the plan ladder is not duplicated by a re-run', String(plansAfter.length));
const revenueAfter = (await as(staff, 'select public.badge_admin_stats() as s')).rows[0]?.s;
check(Number(revenueAfter?.revenue_poisha) === 120000, 'a re-run does not double-count revenue');

console.log(`\nt118: ${pass} passed, ${bad.length} failed`);
if (bad.length > 0) {
  for (const b of bad) console.log(`  failed: ${b}`);
  process.exit(1);
}
await db.close();
