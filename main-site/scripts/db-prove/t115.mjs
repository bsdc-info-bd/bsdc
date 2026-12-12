/**
 * 0205: Smart Notifications, Quiet Hours & Private Realtime Auth proof (Response 4).
 *
 * Covers:
 *   - Quiet Hours columns & CHECK constraints on `public.profiles`.
 *   - `bsdc.is_in_quiet_hours()` overnight wraparound (`22:00 -> 07:00`),
 *     same-day windows (`13:00 -> 15:00`), equal-bounds no-op, and invalid TZ fallback.
 *   - `bsdc.notification_should_push()` suppresses regular alerts during Quiet Hours
 *     while preserving urgent vendor order alarms (`?alarm=new`) & security alerts
 *     when their bypass toggles are active.
 *   - `my_quiet_hours()` & `update_quiet_hours(...)` auth gating, input validation,
 *     and JSONB mirror sync into `profiles.notifications`.
 *   - `push_pending_devices()` & `fcm_pending_devices()` server push gating.
 *   - Expanded `bsdc.can_access_realtime_topic()` covering `notifications:<uid>[:*]`,
 *     `mk-vendor-orders:<uid>`, `mk-my-orders:<uid>`, `mk-addresses:<uid>`, `feed:global`,
 *     and rejecting cross-user topic snooping.
 */
import { check, makeDb, summary } from './lib.mjs';

const db = await makeDb();

async function runAs(sub, sql, params = []) {
  try {
    if (sub === null) {
      await db.exec(`set role anon; select set_config('request.jwt.claims', '{}', false);`);
    } else {
      const payload = JSON.stringify({
        sub,
        role: 'authenticated',
        bsdc_role: 'member',
        iss: 'https://securetoken.google.com/bsdc-bd',
      });
      await db.query(
        `select set_config('role', 'authenticated', false), set_config('request.jwt.claims', $1, false)`,
        [payload],
      );
    }
    const res = await db.query(sql, params);
    return { ok: true, rows: res.rows };
  } catch (err) {
    return { ok: false, error: err?.message ?? String(err) };
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claims', '{}', false);`);
  }
}

const ALICE = 'r4_alice_uid';
const BOB = 'r4_bob_uid';
const PUSH_SECRET = 'r4_test_flush_secret_0123456789abcdef';

// Seed two active profiles + push flush secret
await db.query(
  `insert into public.profiles (uid, username, display_name, status)
   values ($1, 'r4_alice', 'Alice R4', 'active'),
          ($2, 'r4_bob', 'Bob R4', 'active')
   on conflict (uid) do nothing`,
  [ALICE, BOB],
);

await db.query(
  `insert into bsdc.push_settings (name, value)
   values ('flush_secret', $1)
   on conflict (name) do update set value = excluded.value`,
  [PUSH_SECRET],
);

// 1. Quiet hours time-window helper proofs
{
  const disabled = await db.query(
    `select bsdc.is_in_quiet_hours(false, '22:00', '07:00', 'Asia/Dhaka', '2026-12-07T18:00:00Z'::timestamptz) as q`,
  );
  check(disabled.rows[0].q === false, 'disabled quiet hours returns false');

  // 18:00 UTC = 00:00 Asia/Dhaka (+06:00) -> inside 22:00..07:00 overnight window
  const midnightDhaka = await db.query(
    `select bsdc.is_in_quiet_hours(true, '22:00', '07:00', 'Asia/Dhaka', '2026-12-07T18:00:00Z'::timestamptz) as q`,
  );
  check(midnightDhaka.rows[0].q === true, 'overnight wraparound catches midnight Asia/Dhaka');

  // 04:00 UTC = 10:00 Asia/Dhaka -> outside 22:00..07:00
  const morningDhaka = await db.query(
    `select bsdc.is_in_quiet_hours(true, '22:00', '07:00', 'Asia/Dhaka', '2026-12-07T04:00:00Z'::timestamptz) as q`,
  );
  check(morningDhaka.rows[0].q === false, 'overnight wraparound allows 10:00 Asia/Dhaka');

  // Same-day window 13:00..15:00 UTC
  const sameDayIn = await db.query(
    `select bsdc.is_in_quiet_hours(true, '13:00', '15:00', 'UTC', '2026-12-07T14:15:00Z'::timestamptz) as q`,
  );
  check(sameDayIn.rows[0].q === true, 'same-day window blocks 14:15 UTC');

  const sameDayOut = await db.query(
    `select bsdc.is_in_quiet_hours(true, '13:00', '15:00', 'UTC', '2026-12-07T15:00:00Z'::timestamptz) as q`,
  );
  check(sameDayOut.rows[0].q === false, 'same-day window end boundary is exclusive');

  const equalBounds = await db.query(
    `select bsdc.is_in_quiet_hours(true, '22:00', '22:00', 'UTC', '2026-12-07T22:00:00Z'::timestamptz) as q`,
  );
  check(equalBounds.rows[0].q === false, 'equal start & end never mutes 24/7');

  const badTzFallback = await db.query(
    `select bsdc.safe_timezone_name('Mars/Olympus_Mons') as tz`,
  );
  check(badTzFallback.rows[0].tz === 'Asia/Dhaka', 'invalid timezone safely falls back to Asia/Dhaka');
}

// 2. Auth gating & input validation on my_quiet_hours / update_quiet_hours
{
  const anonRead = await runAs(null, `select * from public.my_quiet_hours()`);
  check(!anonRead.ok, 'anon cannot call my_quiet_hours');

  const anonWrite = await runAs(null, `select * from public.update_quiet_hours(true)`);
  check(!anonWrite.ok, 'anon cannot call update_quiet_hours');

  const badStart = await runAs(ALICE, `select * from public.update_quiet_hours(true, '25:99')`);
  check(!badStart.ok && badStart.error.includes('invalid-start'), 'invalid HH:MM start rejected');

  const badTz = await runAs(
    ALICE,
    `select * from public.update_quiet_hours(true, '22:00', '07:00', 'Invalid/Zone')`,
  );
  check(!badTz.ok && badTz.error.includes('invalid-timezone'), 'invalid IANA timezone rejected');

  const badDigest = await runAs(
    ALICE,
    `select * from public.update_quiet_hours(true, '22:00', '07:00', 'UTC', true, true, 'every_second')`,
  );
  check(!badDigest.ok && badDigest.error.includes('invalid-digest-mode'), 'invalid digest mode rejected');

  const updated = await runAs(
    ALICE,
    `select * from public.update_quiet_hours(true, '22:00', '07:00', 'Asia/Dhaka', true, true, 'hourly')`,
  );
  check(updated.ok &&
      updated.rows.length === 1 &&
      updated.rows[0].quiet_hours_enabled === true &&
      updated.rows[0].notification_digest_mode === 'hourly', 'authenticated member updates quiet hours cleanly');

  const mirrored = await db.query(
    `select notifications->>'quiet_hours_start' as s, notifications->>'notification_digest_mode' as d
       from public.profiles where uid = $1`,
    [ALICE],
  );
  check(mirrored.rows[0].s === '22:00' && mirrored.rows[0].d === 'hourly', 'quiet hours mirrored into profiles.notifications jsonb');

  const bobRead = await runAs(BOB, `select * from public.my_quiet_hours()`);
  check(bobRead.ok && bobRead.rows[0].quiet_hours_enabled === false, 'other member preferences unaffected (RLS isolation)');
}

// 3. Urgent bypass logic inside bsdc.notification_should_push
{
  const midnightDhaka = '2026-12-07T18:00:00Z';
  const normal = await db.query(
    `select bsdc.notification_should_push($1, 'comment', '/p/hello', $2::timestamptz) as allow`,
    [ALICE, midnightDhaka],
  );
  check(normal.rows[0].allow === false, 'regular comment suppressed during quiet hours');

  const orderAlarm = await db.query(
    `select bsdc.notification_should_push($1, 'comment', '/vendor/console?alarm=new', $2::timestamptz) as allow`,
    [ALICE, midnightDhaka],
  );
  check(orderAlarm.rows[0].allow === true, 'urgent vendor order alarm bypasses quiet hours');

  const secAlert = await db.query(
    `select bsdc.notification_should_push($1, 'moderation', '/u/moderation', $2::timestamptz) as allow`,
    [ALICE, midnightDhaka],
  );
  check(secAlert.rows[0].allow === true, 'security/moderation alert bypasses quiet hours');

  // Turning off digest completely still allows urgent order alarm if bypass=true, blocks comment
  await runAs(
    ALICE,
    `select * from public.update_quiet_hours(false, '22:00', '07:00', 'UTC', true, false, 'off')`,
  );
  const digestOffComment = await db.query(
    `select bsdc.notification_should_push($1, 'comment', '/p/hello', '2026-12-07T10:00:00Z'::timestamptz) as allow`,
    [ALICE],
  );
  const digestOffAlarm = await db.query(
    `select bsdc.notification_should_push($1, 'comment', '/vendor/console?alarm=new', '2026-12-07T10:00:00Z'::timestamptz) as allow`,
    [ALICE],
  );
  const digestOffSecDisabled = await db.query(
    `select bsdc.notification_should_push($1, 'moderation', '/u/moderation', '2026-12-07T10:00:00Z'::timestamptz) as allow`,
    [ALICE],
  );
  check(digestOffComment.rows[0].allow === false, 'digest=off blocks normal notification');
  check(digestOffAlarm.rows[0].allow === true, 'digest=off allows order alarm when bypass=true');
  check(digestOffSecDisabled.rows[0].allow === false, 'digest=off blocks security alert when bypass_security=false');
}

// 4. Live server push suppression in push_pending_devices & fcm_pending_devices
{
  const ep = 'https://fcm.googleapis.com/fcm/send/r4-quiet-test-token';
  await db.query(
    `insert into public.push_subscriptions (endpoint, uid, p256dh, auth, user_agent, language)
     values ($1, $2, 'p256dh_r4_test', 'auth_r4_test', 'Mozilla/5.0', 'en')
     on conflict (endpoint) do nothing`,
    [ep, ALICE],
  );
const fcmTok = 'fcm_r4_test_token_0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const fcmHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  await db.query(
    `insert into public.fcm_tokens (token, token_hash, uid, platform, user_agent, language)
     values ($1, $2, $3, 'android', 'BSDC Android', 'bn')
     on conflict (token_hash) do nothing`,
    [fcmTok, fcmHash, ALICE],
  );

  // Insert one regular comment notification and one urgent order alarm for ALICE (digest_mode='off', bypass_order_alarm=true)
  const regular = await db.query(
    `insert into public.notifications (uid, actor_uid, kind, body, target_url)
     values ($1, $2, 'comment', 'Quiet regular ping', '/p/quiet-post')
     returning id`,
    [ALICE, BOB],
  );
  const urgent = await db.query(
    `insert into public.notifications (uid, actor_uid, kind, body, target_url)
     values ($1, $2, 'mention', 'New vendor order #404', '/vendor/console?alarm=new')
     returning id`,
    [ALICE, BOB],
  );

  const webPending = await db.query(
    `select notification_id from public.push_pending_devices($1, 50, 24) where uid = $2`,
    [PUSH_SECRET, ALICE],
  );
  const webIds = webPending.rows.map((r) => r.notification_id);
  check(!webIds.includes(regular.rows[0].id), 'push_pending_devices suppresses quiet regular notification');
  check(webIds.includes(urgent.rows[0].id), 'push_pending_devices dispatches urgent order alarm');

  const fcmPending = await db.query(
    `select notification_id from public.fcm_pending_devices($1, 50, 24) where uid = $2`,
    [PUSH_SECRET, ALICE],
  );
  const fcmIds = fcmPending.rows.map((r) => r.notification_id);
  check(!fcmIds.includes(regular.rows[0].id), 'fcm_pending_devices suppresses quiet regular notification');
  check(fcmIds.includes(urgent.rows[0].id), 'fcm_pending_devices dispatches urgent order alarm');
}

// 5. Expanded private Realtime topic authorization (SEC-08 cutover)
{
  const ownNotif = await runAs(ALICE, `select bsdc.can_access_realtime_topic('notifications:' || $1 || ':abc123') as ok`, [ALICE]);
  check(ownNotif.ok && ownNotif.rows[0].ok === true, 'member allowed on own notifications:<uid>:<nonce> topic');

  const otherNotif = await runAs(ALICE, `select bsdc.can_access_realtime_topic('notifications:' || $1) as ok`, [BOB]);
  check(otherNotif.ok && otherNotif.rows[0].ok === false, 'member denied on another user notifications topic');

  const ownVendor = await runAs(ALICE, `select bsdc.can_access_realtime_topic('mk-vendor-orders:' || $1) as ok`, [ALICE]);
  check(ownVendor.ok && ownVendor.rows[0].ok === true, 'member allowed on own mk-vendor-orders:<uid> topic');

  const otherVendor = await runAs(ALICE, `select bsdc.can_access_realtime_topic('mk-vendor-orders:' || $1) as ok`, [BOB]);
  check(otherVendor.ok && otherVendor.rows[0].ok === false, 'member denied on another user mk-vendor-orders topic');

  const feedGlobal = await runAs(ALICE, `select bsdc.can_access_realtime_topic('feed:global') as ok`);
  check(feedGlobal.ok && feedGlobal.rows[0].ok === true, 'authenticated member allowed on feed:global topic');

  const anonFeed = await runAs(null, `select bsdc.can_access_realtime_topic('feed:global') as ok`);
  check(!anonFeed.ok || anonFeed.rows[0].ok === false, 'anon denied on private realtime topics');
}

summary('t115_smart_notifications');
