/**
 * 0232: timezone sync, three streak windows, the minimum-6 engagement quota
 * and atomic device claims.
 *
 * Proves: update_my_timezone keeps profiles.timezone and quiet_hours_tz in
 * lock-step and refuses non-IANA zones; create_due_streak_reminders fires
 * morning/evening/critical at most once per local day in precedence order;
 * ensure_daily_engagement refuses a wrong secret, defers at 03:00 local,
 * mints one spaced fallback at midday and refuses a second within two
 * hours; push_claim_devices leases a device exactly once until
 * push_release_claims frees it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { as, asOwner, check, makeDb, MIGRATIONS_DIR, summary } from './lib.mjs';

// --- 0. Populated-database replay (the production failure this guards) ----
// The schema-from-nothing replay runs against an EMPTY profiles table. The
// original §1 (backfill UPDATE, then ALTER TABLE) passed there and failed on
// the live database: with rows present, the UPDATE queues deferred FK
// trigger events for profiles and Postgres refuses the ALTER ("cannot ALTER
// TABLE ... pending trigger events"). Seed one member BEFORE 0232, replay
// the file in one transaction exactly as db-push does, and prove the
// backfill + NOT NULL landing.
{
  const preDb = await makeDb({ maxExclusive: '0232' });
  await asOwner(
    preDb,
    `
    insert into public.profiles
      (uid, username, display_name, status, quiet_hours_tz,
       streak_reminders_enabled, streak_reminder_time, quiet_hours_enabled)
    values ('t232-preseeded', 't232_preseeded', 'Pre Seeded', 'active', 'Asia/Kolkata', false, '09:00', false);
    `,
  );
  const sql0232 = readFileSync(
    join(MIGRATIONS_DIR, '0232_engagement_quota_claims_and_streak_windows.sql'),
    'utf8',
  );
  let applyError = null;
  try {
    await preDb.exec('begin;\n' + sql0232 + '\ncommit;');
  } catch (e) {
    applyError = e;
    await preDb.exec('rollback;').catch(() => {});
  }
  check(
    applyError === null,
    '0232 applies cleanly on a populated profiles table',
    String(applyError?.message ?? ''),
  );
  if (!applyError) {
    const seeded = (
      await preDb.query(`select timezone from public.profiles where uid = 't232-preseeded'`)
    ).rows[0];
    check(
      seeded?.timezone === 'Asia/Kolkata',
      'timezone backfill takes each member\u2019s quiet_hours_tz',
      JSON.stringify(seeded),
    );
    const col = (
      await preDb.query(
        `select is_nullable, column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'profiles' and column_name = 'timezone'`,
      )
    ).rows[0];
    check(
      col?.is_nullable === 'NO' && String(col?.column_default).includes('Asia/Dhaka'),
      'timezone lands NOT NULL with the Asia/Dhaka default',
      JSON.stringify(col),
    );
  }
  await preDb.close();
}

const db = await makeDb();
const secret = 't232_flush_secret_0123456789abcdef0123456789';
const day = '2026-06-15';
const at = (hhmm) => `${day}T${hhmm}:00+06:00`; // Asia/Dhaka local wall-clock

const tzMember = 't232-tz-member';
const streakMember = 't232-streak-member';
const quotaMember = 't232-quota-member';

await asOwner(
  db,
  `
  insert into bsdc.push_settings (name, value)
  values ('flush_secret', '${secret}')
  on conflict (name) do update set value = excluded.value;

  insert into public.profiles
    (uid, username, display_name, status, quiet_hours_tz, timezone,
     streak_reminders_enabled, streak_reminder_time, quiet_hours_enabled)
  values
    ('${tzMember}', 't232_tz', 'TZ Member', 'active', 'Asia/Dhaka', 'Asia/Dhaka', false, '09:00', false),
    ('${streakMember}', 't232_streak', 'Streak Member', 'active', 'Asia/Dhaka', 'Asia/Dhaka', true, '09:00', false),
    ('${quotaMember}', 't232_quota', 'Quota Member', 'active', 'Asia/Dhaka', 'Asia/Dhaka', false, '09:00', false);

  -- Yesterday's meaningful action: the streak the critical window protects.
  insert into public.member_activity_events (uid, kind, source_id, occurred_at)
  values ('${streakMember}', 'learning', 't232-yesterday-lesson', '2026-06-14T10:00:00+06:00');
  `,
);

/** Run a query expected to throw; returns the error code, or null. */
async function errorCode(sql, params = []) {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    return e.code ?? String(e.message).split('\n')[0];
  }
}

// --- 1. Timezone sync -------------------------------------------------------
const tzResult = await as(
  db,
  tzMember,
  `select public.update_my_timezone('Europe/London') as tz`,
  'member updates their timezone',
);
check(
  tzResult?.rows[0]?.tz === 'Europe/London',
  'update_my_timezone returns the new zone',
  JSON.stringify(tzResult?.rows),
);
const tzRow = (
  await db.query(
    `select timezone, quiet_hours_tz from public.profiles where uid = $1`,
    [tzMember],
  )
).rows[0];
check(
  tzRow.timezone === 'Europe/London' && tzRow.quiet_hours_tz === 'Europe/London',
  'timezone column and quiet_hours_tz move together',
  JSON.stringify(tzRow),
);
const badTzCode = await (async () => {
  try {
    await db.exec(
      `set role authenticated; select set_config('request.jwt.claims', '{"sub":"${tzMember}","role":"authenticated"}', false);`,
    );
    await db.query(`select public.update_my_timezone('Mars/Olympus_Mons')`);
    return null;
  } catch (e) {
    return e.code ?? 'ERR';
  } finally {
    await db.exec('reset role;');
  }
})();
check(badTzCode !== null, 'a non-IANA zone is refused', String(badTzCode));

// --- 2. Streak windows ------------------------------------------------------
const streakAt = async (hhmm) =>
  (
    await db.query(`select public.create_due_streak_reminders($1, $2::timestamptz, 100) as n`, [
      secret,
      at(hhmm),
    ])
  ).rows[0].n;
const windows = async () =>
  (
    await db.query(
      `select "window" from public.member_reminder_ledger where uid = $1 and kind = 'streak' order by "window"`,
      [streakMember],
    )
  ).rows.map((r) => r.window);

check((await streakAt('08:00')) === 0, 'no reminder before the morning window opens');
check((await streakAt('10:00')) === 1, 'morning window fires at the reminder time');
check((await streakAt('10:05')) === 0, 'morning window does not fire twice in a day');
check((await streakAt('20:00')) === 1, 'evening window fires');
check((await streakAt('23:00')) === 1, 'critical window fires for a live streak');
check(
  JSON.stringify(await windows()) === JSON.stringify(['critical', 'evening', 'morning']),
  'all three windows are ledgered for the day',
  JSON.stringify(await windows()),
);
check(
  (await errorCode(`select public.create_due_streak_reminders('wrong-secret')`)) === '42501',
  'streak reminders refuse a wrong secret',
);

// --- 3. Engagement quota ----------------------------------------------------
const ensure = (when, sec = secret) =>
  db.query(
    `select uid, created, deferred from public.ensure_daily_engagement($1, 0, 1, $2::timestamptz, 200, $3)`,
    [sec, when, quotaMember],
  );
const quotaNotifs = async () =>
  (
    await db.query(`select count(*)::int as n from public.notifications where uid = $1`, [
      quotaMember,
    ])
  ).rows[0].n;

const wrongSecret = await errorCode(
  `select * from public.ensure_daily_engagement('wrong-secret', 0, 1, $1::timestamptz, 200, $2)`,
  [at('10:00'), quotaMember],
);
check(wrongSecret === '42501', 'engagement quota refuses a wrong secret', String(wrongSecret));

const night = (await ensure(at('03:00'))).rows.find((r) => r.uid === quotaMember);
check(
  night?.created === 0 && night?.deferred === true && (await quotaNotifs()) === 0,
  '03:00 local defers with no notification minted',
  JSON.stringify(night),
);

const midday = (await ensure(at('10:00'))).rows.find((r) => r.uid === quotaMember);
check(
  midday?.created === 1 && (await quotaNotifs()) === 1,
  'midday mints exactly one spaced fallback',
  JSON.stringify(midday),
);

const tooSoon = (await ensure(at('10:30'))).rows.find((r) => r.uid === quotaMember);
check(
  tooSoon?.created === 0 && (await quotaNotifs()) === 1,
  'a second fallback inside two hours is deferred',
  JSON.stringify(tooSoon),
);

const later = (await ensure(at('12:30'))).rows.find((r) => r.uid === quotaMember);
check(
  later?.created === 1 && (await quotaNotifs()) === 2,
  'a fallback mints again once the two-hour spacing has passed',
  JSON.stringify(later),
);

// --- 4. Atomic device claims ------------------------------------------------
const endpoint = 'https://push.example.test/t232-device';
await asOwner(
  db,
  `
  insert into public.push_subscriptions (endpoint, uid, p256dh, auth, language)
  values ('${endpoint}', '${quotaMember}', 'bp256dh', 'bauth', 'en');

  -- A fresh notification inside the claim lookback (the quota fixtures above
  -- are pinned to a fixed local day, which is correctly outside it).
  insert into public.notifications (uid, kind, body, target_url, created_at)
  values ('${quotaMember}', 'notice_reminder', 'claim me', '', now());
  `,
);
const claimRows = async () =>
  (
    await db.query(
      `select notification_id, claim_id from public.push_claim_devices($1, 200, 72, 300) where endpoint = $2`,
      [secret, endpoint],
    )
  ).rows;

const first = await claimRows();
check(
  first.length >= 1 && first[0].claim_id !== null,
  'first pass claims the device with a lease id',
  JSON.stringify(first),
);
check(
  (await claimRows()).length === 0,
  'second concurrent pass gets nothing while the lease lives',
);
const released = (
  await db.query(`select public.push_release_claims($1, $2::uuid[]) as n`, [
    secret,
    first.map((r) => r.claim_id),
  ])
).rows[0].n;
check(released >= 1, 'releasing the claim frees the lease', String(released));
check(
  (await claimRows()).length >= 1,
  'the device is claimable again after release',
);
check(
  (await errorCode(`select * from public.push_claim_devices('wrong-secret')`)) === '42501',
  'device claims refuse a wrong secret',
);

process.exitCode = summary() > 0 ? 1 : 0;
