/** Proof for 0215: deterministic Mini AI, meaningful streaks and reminders. */
import { as, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb({ maxExclusive: '0216' });
const clock = await db.query(`
  select to_char((now() at time zone 'Asia/Dhaka')::date, 'YYYY-MM-DD') as today,
         to_char(((now() at time zone 'Asia/Dhaka')::date - 1), 'YYYY-MM-DD') as yesterday,
         to_char(((now() at time zone 'Asia/Dhaka')::date + 1), 'YYYY-MM-DD') as tomorrow
`);
const { today, yesterday, tomorrow } = clock.rows[0];
// Keep the original 09:00 Dhaka scenario, but anchor it to the database's
// current local calendar day. The public insights RPC uses now(), so a fixed
// historical fixture would incorrectly fail after local midnight.
const at = `${today}T09:00:00+06:00`;
const previousAt = `${yesterday}T09:00:00+06:00`;
const nextAt = `${tomorrow}T09:00:00+06:00`;
const quietAt = `${today}T00:00:00+06:00`;
const streakUid = 'mini-streak-member';
const reminderA = 'mini-reminder-a';
const reminderB = 'mini-reminder-b';
const reminderC = 'mini-reminder-c';
const postId = '00000000-0000-4000-8000-000000000215';
const courseId = '00000000-0000-4000-8000-000000000216';
const lessonId = '00000000-0000-4000-8000-000000000217';
const secondCourseId = '00000000-0000-4000-8000-000000000218';
const secondLessonId = '00000000-0000-4000-8000-000000000219';
const secret = 'mini_ai_test_flush_secret_0123456789abcdef';

await db.exec(`
  insert into public.profiles
    (uid, username, display_name, role, status, quiet_hours_tz,
     streak_reminders_enabled, mini_ai_enabled)
  values
    ('${streakUid}', 'mini_streak', 'Mini Streak', 'member', 'active', 'Asia/Dhaka', true, true),
    ('${reminderA}', 'mini_reminder_a', 'Reminder A', 'member', 'active', 'Asia/Dhaka', true, true),
    ('${reminderB}', 'mini_reminder_b', 'Reminder B', 'member', 'active', 'Asia/Dhaka', true, true),
    ('${reminderC}', 'mini_reminder_c', 'Reminder C', 'member', 'active', 'Asia/Dhaka', true, true);

  insert into bsdc.push_settings (name, value)
  values ('flush_secret', '${secret}')
  on conflict (name) do update set value = excluded.value;

  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at, created_at)
  values
    ('${postId}', '${streakUid}', 'mini-streak-post', 'A meaningful post', 'A meaningful post', 'A meaningful post', 'published', 'public', 'post', '${at}', '${at}');

  -- A second distinct local day makes the streak calculation observable.
  insert into public.member_activity_events (uid, kind, source_id, occurred_at)
  values ('${streakUid}', 'learning', 'mini-old-lesson', '${previousAt}');
`);

await db.exec(`
  insert into public.courses (id, slug, title, instructor_uid, status, published_at)
  values ('${courseId}', 'mini-streak-course', 'Mini Streak Course', '${streakUid}', 'published', '${at}');
  insert into public.lessons (id, course_id, slug, title, position)
  values ('${lessonId}', '${courseId}', 'mini-streak-lesson', 'A completed lesson', 1);
  insert into public.enrollments (course_id, uid) values ('${courseId}', '${streakUid}');
  insert into public.lesson_progress (lesson_id, course_id, uid, seconds_spent, completed_at)
  values ('${lessonId}', '${courseId}', '${streakUid}', 25, null);
`);

const incompleteProgress = await db.query(
  `select id, completed_at from public.lesson_progress where lesson_id = $1 and uid = $2`,
  [lessonId, streakUid],
);
check(
  incompleteProgress.rows[0]?.completed_at === null,
  'a progress-only lesson row can remain incomplete',
  JSON.stringify(incompleteProgress.rows),
);
const incompleteActivity = await db.query(
  `select 1 from public.member_activity_events
   where uid = $1 and kind = 'learning' and source_id = $2`,
  [streakUid, `lesson-progress:${incompleteProgress.rows[0]?.id ?? ''}`],
);
check(
  incompleteActivity.rows.length === 0,
  'an incomplete lesson insert does not record streak activity',
  JSON.stringify(incompleteActivity.rows),
);
const incompleteEnrollment = await db.query(
  `select progress from public.enrollments where course_id = $1 and uid = $2`,
  [courseId, streakUid],
);
check(
  incompleteEnrollment.rows[0]?.progress === 0,
  'an incomplete lesson does not inflate enrollment progress',
  JSON.stringify(incompleteEnrollment.rows),
);

const activity = await db.query(
  `select kind, source_id from public.member_activity_events where uid = $1 order by kind, source_id`,
  [streakUid],
);
check(
  activity.rows.some((row) => row.kind === 'post' && row.source_id === `post:${postId}`),
  'publishing a post records a meaningful activity fact',
  JSON.stringify(activity.rows),
);
check(
  activity.rows.filter((row) => row.kind === 'learning').length === 1,
  'the activity fixture has one learning fact',
  JSON.stringify(activity.rows),
);

const insightResult = await as(
  db,
  streakUid,
  `select public.my_member_insights('Asia/Dhaka') as insights`,
  'the authenticated member insights RPC runs',
);
const insights = insightResult?.rows[0]?.insights;
check(
  insights?.current_streak === 2 &&
    insights?.longest_streak === 2 &&
    insights?.active_today === true,
  'the streak counts distinct local days and stays active through today',
  JSON.stringify(insights),
);
check(
  Array.isArray(insights?.active_dates) &&
    insights.active_dates.includes(yesterday) &&
    insights.active_dates.includes(today),
  'the insights expose local active dates for the calendar',
  JSON.stringify(insights?.active_dates),
);
check(
  Array.isArray(insights?.suggestions) &&
    insights.suggestions.length <= 3 &&
    insights.suggestions.every(
      (item) => item.title?.en && item.title?.bn && item.body?.en && item.body?.bn,
    ),
  'Mini AI returns at most three bilingual deterministic suggestions',
  JSON.stringify(insights?.suggestions),
);

const utcResult = await as(
  db,
  streakUid,
  `select public.my_member_insights('UTC') as insights`,
  'the member can request an explicit IANA timezone',
);
check(
  utcResult?.rows[0]?.insights?.timezone === 'UTC',
  'the insights response honors the requested timezone',
  JSON.stringify(utcResult?.rows[0]),
);

const syncResult = await as(
  db,
  streakUid,
  `select public.sync_member_timezone('Asia/Dhaka')`,
  'the device timezone synchronization RPC runs',
);
check(syncResult !== null, 'the device timezone synchronization returns successfully');
const synced = await db.query(
  `select quiet_hours_tz, timezone_source from public.profiles where uid = $1`,
  [streakUid],
);
check(
  synced.rows[0]?.quiet_hours_tz === 'Asia/Dhaka' && synced.rows[0]?.timezone_source === 'device',
  'device timezone synchronization updates only the member profile',
  JSON.stringify(synced.rows),
);

expectFail(
  db,
  streakUid,
  `select public.sync_member_timezone('not/a-timezone')`,
  '22023',
  'an invalid device timezone is rejected',
);

await as(
  db,
  streakUid,
  `select public.update_member_reminder_preferences(p_mini_ai_enabled := false)`,
  'the member can disable Mini AI',
);
const miniAiDisabled = await as(
  db,
  streakUid,
  `select public.my_member_insights('Asia/Dhaka') as insights`,
  'the insights RPC honors the Mini AI preference',
);
check(
  miniAiDisabled?.rows[0]?.insights?.mini_ai_enabled === false &&
    Array.isArray(miniAiDisabled?.rows[0]?.insights?.suggestions) &&
    miniAiDisabled.rows[0].insights.suggestions.length === 0,
  'disabling Mini AI removes its suggestions instead of merely hiding the label',
  JSON.stringify(miniAiDisabled?.rows[0]?.insights),
);
const disabledRuleResult = await db.query(
  `select bsdc.mini_ai_suggestions_for($1, 'Asia/Dhaka', $2::timestamptz, 2, true) as suggestions`,
  [streakUid, at],
);
check(
  Array.isArray(disabledRuleResult.rows[0]?.suggestions) &&
    disabledRuleResult.rows[0].suggestions.length === 0,
  'the internal rule evaluator also fails closed when Mini AI is disabled',
  JSON.stringify(disabledRuleResult.rows),
);
await as(
  db,
  streakUid,
  `select public.update_member_reminder_preferences(p_mini_ai_enabled := true)`,
  'the member can re-enable Mini AI',
);

const ownEvents = await as(
  db,
  streakUid,
  `select count(*)::integer as total from public.member_activity_events`,
  'the member can read activity through RLS',
);
check(
  ownEvents?.rows[0]?.total === activity.rows.length,
  'RLS exposes only the signed-in member activity facts',
  JSON.stringify(ownEvents?.rows),
);

// The production dedupe index treats a null actor as distinct. Give this one
// isolated fixture a deterministic actor through a test-only trigger so the
// proof really exercises ON CONFLICT DO NOTHING rather than assuming it does.
await db.exec(`
  insert into public.notifications
    (uid, actor_uid, kind, body, target_url, subject_key, created_at)
  values
    ('${reminderB}', '${streakUid}', 'notice_reminder', 'Reminder B | BSDC বিএসডিসি', '/streak', 'streak:${reminderB}:${today}', '${at}');

  create function public.mini_ai_test_actor()
  returns trigger language plpgsql as $fn$
  begin
    if new.uid = '${reminderB}' and new.kind = 'notice_reminder' then
      new.actor_uid = '${streakUid}';
    end if;
    return new;
  end;
  $fn$;
  create trigger mini_ai_test_actor
  before insert on public.notifications
  for each row execute function public.mini_ai_test_actor();
`);

async function createReminders(limit = 1) {
  const result = await db.query(
    `select public.create_due_streak_reminders($1, $2::timestamptz, $3) as n`,
    [secret, at, limit],
  );
  return result.rows[0]?.n;
}

const first = await createReminders();
const firstRows = await db.query(
  `select uid from public.member_reminder_ledger where uid in ($1, $2, $3) order by uid`,
  [reminderA, reminderB, reminderC],
);
check(
  first === 1 && firstRows.rows.length === 1,
  'the first limited reminder run creates exactly one ledger row',
  JSON.stringify({ first, rows: firstRows.rows }),
);
const second = await createReminders();
const secondRows = await db.query(
  `select uid from public.member_reminder_ledger where uid in ($1, $2, $3) order by uid`,
  [reminderA, reminderB, reminderC],
);
check(
  second === 1 && secondRows.rows.length === 3,
  'a notification conflict does not consume the limit or starve the next eligible member',
  JSON.stringify({ second, rows: secondRows.rows }),
);
const third = await createReminders();
const notificationRows = await db.query(
  `select uid, kind, body, target_url from public.notifications
   where kind = 'notice_reminder' and uid in ($1, $2, $3) order by uid`,
  [reminderA, reminderB, reminderC],
);
check(
  third === 0 && notificationRows.rows.length === 3,
  'a repeated run is idempotent and creates no duplicate reminders',
  JSON.stringify({ third, rows: notificationRows.rows }),
);
check(
  notificationRows.rows.every(
    (row) =>
      row.target_url === '/streak' &&
      row.body.includes(' | ') &&
      row.body.includes('BSDC') &&
      row.body.includes('বিএসডিসি'),
  ),
  'reminders retain the bilingual body and streak destination',
  JSON.stringify(notificationRows.rows),
);
await db.exec(`
  drop trigger if exists mini_ai_test_actor on public.notifications;
  drop function if exists public.mini_ai_test_actor();
  update public.profiles set streak_reminders_enabled = false where uid = '${reminderC}';
`);

const disabled = await db.query(
  `update public.profiles set streak_reminders_enabled = false where uid = $1 returning uid`,
  [reminderA],
);
check(disabled.rows.length === 1, 'the reminder preference can be disabled for a member');
const nextDay = await db.query(
  `select public.create_due_streak_reminders($1, $2::timestamptz, 10) as n`,
  [secret, nextAt],
);
check(
  Number(nextDay.rows[0]?.n) >= 1,
  'a later local day can produce a new reminder',
  JSON.stringify(nextDay.rows),
);

// Delivery-policy regression coverage for the scoped 0215 override. The quiet
// instant is midnight in Asia/Dhaka, inside the member's 22:00–07:00 window.
async function shouldPush(uid, kind, targetUrl) {
  const result = await db.query(
    `select bsdc.notification_should_push($1, $2, $3, $4::timestamptz) as allow`,
    [uid, kind, targetUrl, quietAt],
  );
  return result.rows[0]?.allow;
}

await db.query(
  `update public.profiles set
     quiet_hours_enabled = true,
     quiet_hours_start = '22:00',
     quiet_hours_end = '07:00',
     quiet_hours_tz = 'Asia/Dhaka',
     notification_digest_mode = 'hourly',
     bypass_order_alarm = true,
     bypass_security = false,
     streak_reminders_enabled = true
   where uid = $1`,
  [reminderB],
);
check(
  (await shouldPush(reminderB, 'notice_reminder', '/streak')) === true,
  'an enabled daily streak reminder bypasses quiet hours',
);
check(
  (await shouldPush(reminderB, 'notice_reminder', '/streak?source=push')) === true,
  'the reminder exception retains safe streak query destinations',
);
check(
  (await shouldPush(reminderB, 'comment', '/p/hello')) === false,
  'an ordinary comment remains suppressed during quiet hours',
);
check(
  (await shouldPush(reminderB, 'comment', '/streak')) === false,
  'a streak URL does not make an ordinary notification urgent',
);
check(
  (await shouldPush(reminderB, 'order_alarm', '/vendor/console')) === true,
  'the pre-existing urgent order-alarm policy is unchanged',
);
check(
  (await shouldPush(reminderB, 'notice_reminder', '/streakish')) === false,
  'a lookalike path does not receive the streak reminder exception',
);

await db.query(`update public.profiles set notification_digest_mode = 'off' where uid = $1`, [
  reminderB,
]);
check(
  (await shouldPush(reminderB, 'notice_reminder', '/streak')) === true,
  'an enabled daily streak reminder bypasses digest-off',
);
check(
  (await shouldPush(reminderB, 'comment', '/p/hello')) === false,
  'digest-off still suppresses an ordinary notification',
);

await db.query(`update public.profiles set streak_reminders_enabled = false where uid = $1`, [
  reminderB,
]);
check(
  (await shouldPush(reminderB, 'notice_reminder', '/streak')) === false,
  'disabling the member reminder preference suppresses the delivery exception',
);

await db.query(
  `update public.profiles set
     streak_reminders_enabled = true,
     quiet_hours_enabled = false,
     notification_digest_mode = 'hourly'
   where uid = $1`,
  [reminderB],
);
check(
  (await shouldPush(reminderB, 'notice_reminder', '/notifications')) === true,
  'a non-streak reminder-shaped row retains the prior outside-quiet-hours policy',
);
check(
  (await shouldPush('missing-mini-reminder-member', 'notice_reminder', '/streak')) === false,
  'the delivery policy fails closed for an unknown member',
);

// Completing the same row is the explicit transition that creates learning
// activity; replaying it must not create a second fact.
const completedLesson = await as(
  db,
  streakUid,
  `select public.complete_lesson('${lessonId}', 12) as progress`,
  'the member can explicitly complete the progress-only lesson',
);
check(
  completedLesson?.rows[0]?.progress === 100,
  'completion recalculates enrollment progress from completed rows only',
  JSON.stringify(completedLesson?.rows),
);
const completedProgress = await db.query(
  `select completed_at from public.lesson_progress where id = $1`,
  [incompleteProgress.rows[0]?.id],
);
check(
  completedProgress.rows[0]?.completed_at !== null,
  'complete_lesson persists the completion timestamp',
  JSON.stringify(completedProgress.rows),
);
const learningBadge = await db.query(
  `select 1 from public.member_badges
   where uid = $1 and badge_slug = 'learn-lessons-1'`,
  [streakUid],
);
check(
  learningBadge.rows.length === 1,
  'the completion transition awards the learning badge without a lazy client sync',
  JSON.stringify(learningBadge.rows),
);
const completedActivity = await db.query(
  `select 1 from public.member_activity_events
   where uid = $1 and kind = 'learning' and source_id = $2`,
  [streakUid, `lesson-progress:${incompleteProgress.rows[0]?.id}`],
);
check(
  completedActivity.rows.length === 1,
  'completion records exactly one learning activity fact',
  JSON.stringify(completedActivity.rows),
);
await as(
  db,
  streakUid,
  `select public.complete_lesson('${lessonId}', 12)`,
  'replaying lesson completion is safe',
);
const replayedActivity = await db.query(
  `select 1 from public.member_activity_events
   where uid = $1 and kind = 'learning' and source_id = $2`,
  [streakUid, `lesson-progress:${incompleteProgress.rows[0]?.id}`],
);
check(
  replayedActivity.rows.length === 1,
  'replaying completion does not duplicate the learning activity fact',
  JSON.stringify(replayedActivity.rows),
);
const completedOutline = await as(
  db,
  streakUid,
  `select completed from public.course_outline('mini-streak-course')`,
  'the course outline reads the completed lesson state',
);
check(
  completedOutline?.rows[0]?.completed === true,
  'the course outline does not expose progress-only rows as completed',
  JSON.stringify(completedOutline?.rows),
);

// Moving a completion row must recalculate both the old and new enrollment.
await db.exec(`
  insert into public.courses (id, slug, title, instructor_uid, status, published_at)
  values ('${secondCourseId}', 'mini-streak-second-course', 'Mini Streak Second Course', '${streakUid}', 'published', '${at}');
  insert into public.lessons (id, course_id, slug, title, position)
  values ('${secondLessonId}', '${secondCourseId}', 'mini-streak-second-lesson', 'A second lesson', 1);
  insert into public.enrollments (course_id, uid) values ('${secondCourseId}', '${streakUid}');
  update public.lesson_progress
     set course_id = '${secondCourseId}', lesson_id = '${secondLessonId}'
   where id = '${incompleteProgress.rows[0]?.id}';
`);
const movedEnrollments = await db.query(
  `select course_id::text as course_id, progress, status::text as status,
          completed_at, last_lesson_id::text as last_lesson_id
   from public.enrollments
   where uid = $1 and course_id in ($2, $3)`,
  [streakUid, courseId, secondCourseId],
);
const oldCourse = movedEnrollments.rows.find((row) => row.course_id === courseId);
const newCourse = movedEnrollments.rows.find((row) => row.course_id === secondCourseId);
check(
  oldCourse?.progress === 0 &&
    oldCourse?.status === 'active' &&
    oldCourse?.completed_at === null &&
    oldCourse?.last_lesson_id === null,
  'moving a completion row clears the old course enrollment state',
  JSON.stringify(movedEnrollments.rows),
);
check(
  newCourse?.progress === 100 &&
    newCourse?.status === 'completed' &&
    newCourse?.last_lesson_id === secondLessonId,
  'moving a completion row recalculates the destination course',
  JSON.stringify(movedEnrollments.rows),
);

// Un-completing and deleting are both recalculation transitions, not just
// inserts. The completion status and pointer must not remain stale.
await db.exec(
  `update public.lesson_progress set completed_at = null where id = '${incompleteProgress.rows[0]?.id}'`,
);
const uncompletedEnrollment = await db.query(
  `select progress, status::text as status, completed_at
   from public.enrollments where course_id = $1 and uid = $2`,
  [secondCourseId, streakUid],
);
check(
  uncompletedEnrollment.rows[0]?.progress === 0 &&
    uncompletedEnrollment.rows[0]?.status === 'active' &&
    uncompletedEnrollment.rows[0]?.completed_at === null,
  'removing a completion timestamp reopens the enrollment',
  JSON.stringify(uncompletedEnrollment.rows),
);
await db.exec(`delete from public.lesson_progress where id = '${incompleteProgress.rows[0]?.id}'`);
const deletedEnrollment = await db.query(
  `select progress, last_lesson_id::text as last_lesson_id
   from public.enrollments where course_id = $1 and uid = $2`,
  [secondCourseId, streakUid],
);
check(
  deletedEnrollment.rows[0]?.progress === 0 && deletedEnrollment.rows[0]?.last_lesson_id === null,
  'deleting the last progress row clears the last-lesson pointer',
  JSON.stringify(deletedEnrollment.rows),
);

await db.close();
process.exit(summary() || failureCount() ? 1 : 0);
