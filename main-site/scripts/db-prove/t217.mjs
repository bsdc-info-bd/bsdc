/** Proof for 0217: personalized recommendations share the controlled push path. */
import { readFileSync } from 'node:fs';
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const secret = 'smart_notification_test_secret_0123456789abcdef';
const matchUid = 'smart-match-member';
const blockedUid = 'smart-blocked-member';
const dailyUid = 'smart-daily-member';
const capUid = 'smart-cap-member';
const legacyUid = 'smart-legacy-member';
const inactiveUid = 'smart-inactive-member';
const authorUid = 'smart-author-member';
const postId = '00000000-0000-4000-8000-000000000217';
const privatePostId = '00000000-0000-4000-8000-000000000218';
const generalPostId = '00000000-0000-4000-8000-000000000219';
const dailyPostId = '00000000-0000-4000-8000-000000000220';
const capPostId = '00000000-0000-4000-8000-000000000221';
const legacyEndpoint = 'https://fcm.googleapis.com/wp/smart-legacy-fallback';
const inactiveEndpoint = 'https://fcm.googleapis.com/wp/smart-inactive-fallback';
const jobId = '00000000-0000-4000-8000-000000000222';
const commentId = '00000000-0000-4000-8000-000000000223';
const clock = await db.query(`
  select to_char((now() at time zone 'Asia/Dhaka')::date, 'YYYY-MM-DD') as today
`);
const today = clock.rows[0].today;
const morning = `${today}T00:00:00+00:00`; // 06:00 in Asia/Dhaka

await db.exec(`
  insert into public.profiles
    (uid, username, display_name, role, status, language, skills, interests, quiet_hours_tz)
  values
    ('${matchUid}', 'smart_match', 'Smart Match', 'member', 'active', 'en', array['Python','React'], array['react'], 'Asia/Dhaka'),
    ('${blockedUid}', 'smart_blocked', 'Smart Blocked', 'member', 'active', 'en', array['Python'], array['react'], 'Asia/Dhaka'),
    ('${dailyUid}', 'smart_daily', 'Smart Daily', 'member', 'active', 'en', array['Python'], array['react'], 'Asia/Dhaka'),
    ('${capUid}', 'smart_cap', 'Smart Cap', 'member', 'active', 'en', array['Python'], array['react'], 'Asia/Dhaka'),
    ('${authorUid}', 'smart_author', 'Smart Author', 'member', 'active', 'en', array['React'], array['react'], 'Asia/Dhaka');
  update public.profiles set smart_daily_target = 5 where uid = '${capUid}';
  insert into bsdc.push_settings (name, value) values ('flush_secret', '${secret}')
  on conflict (name) do update set value = excluded.value;
  insert into public.blocks (blocker_uid, blocked_uid) values ('${blockedUid}', '${authorUid}');

  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, language, published_at, created_at)
  values
    ('${postId}', '${authorUid}', 'smart-public-post', 'Python and React discussion', 'A public discussion about Python and React', 'Public summary', 'published', 'public', 'post', 'en', now() - interval '2 hours', now() - interval '2 hours'),
    ('${privatePostId}', '${authorUid}', 'smart-private-post', 'Private Python post', 'Private body', 'Private summary', 'published', 'private', 'post', 'en', now() - interval '2 hours', now() - interval '2 hours'),
    ('${generalPostId}', '${authorUid}', 'smart-general-post', 'General community news', 'General body', 'General summary', 'published', 'public', 'post', 'en', now() - interval '3 hours', now() - interval '3 hours'),
    ('${dailyPostId}', '${authorUid}', 'smart-daily-post', 'Daily Python recommendation', 'Daily body', 'Daily summary', 'published', 'public', 'post', 'en', '${morning}'::timestamptz - interval '2 hours', '${morning}'::timestamptz - interval '2 hours'),
    ('${capPostId}', '${authorUid}', 'smart-cap-post', 'Cap test post', 'Cap body', 'Cap summary', 'published', 'public', 'post', 'en', now() - interval '2 hours', now() - interval '2 hours');
  insert into public.post_tags (post_id, tag_slug) values
    ('${postId}', 'python'), ('${postId}', 'react'),
    ('${privatePostId}', 'python'), ('${generalPostId}', 'react'),
    ('${dailyPostId}', 'python'), ('${capPostId}', 'python');
  insert into public.jobs
    (id, slug, title, company, description, poster_uid, status, work_mode, skills, published_at, created_at)
  values
    ('${jobId}', 'smart-python-job', 'Python engineer', 'BSDC', 'Build Python services', '${authorUid}', 'open', 'remote', array['Python'], now() - interval '2 hours', now() - interval '2 hours');
  insert into public.comments (id, post_id, author_uid, body, status)
  values ('${commentId}', '${postId}', '${authorUid}', 'A useful Python comment', 'published');
`);

const candidates = await asAnon(
  db,
  `select * from public.personalization_instant_candidates('${secret}', 'post', '${postId}')`,
  'the instant candidate RPC is secret-gated and returns public matches',
);
check(
  candidates?.rows.some((row) => row.uid === matchUid) &&
    !candidates.rows.some((row) => row.uid === blockedUid),
  'active matching members are candidates and blocked members are excluded',
  JSON.stringify(candidates?.rows?.map((row) => row.uid)),
);
check(
  candidates?.rows.find((row) => row.uid === matchUid)?.tags.includes('python'),
  'candidate content retains tags for TypeScript scoring',
);
const privateCandidates = await asAnon(
  db,
  `select * from public.personalization_instant_candidates('${secret}', 'post', '${privatePostId}')`,
  'private content never enters the candidate catalog',
);
check(privateCandidates?.rows.length === 0, 'a private post returns no recommendation candidates');
await expectFail(
  db,
  matchUid,
  `select * from public.personalization_instant_candidates('wrong-secret', 'post', '${postId}')`,
  '42501',
  'an incorrect gateway secret is refused',
);

const committed = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${matchUid}', 'kind', 'post', 'content_id', '${postId}',
       'score', 86, 'source', 'instant'
     )),
     now()
   ) as result`,
  'a high-relevance instant recommendation commits through the notification table',
);
check(
  committed?.rows[0]?.result?.committed === 1,
  'the first high-relevance commit is accepted',
  JSON.stringify(committed?.rows[0]),
);
const repeated = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${matchUid}', 'kind', 'post', 'content_id', '${postId}',
       'score', 86, 'source', 'instant'
     )),
     now()
   ) as result`,
  'replaying the same webhook is idempotent',
);
check(repeated?.rows[0]?.result?.skipped === 1, 'a retry does not create a second recommendation');
const notification = await db.query(
  `select kind::text, post_id, subject_key, target_url from public.notifications
   where uid = '${matchUid}' and subject_key = 'smart:post:${postId}'`,
);
check(
  notification.rows.length === 1 &&
    notification.rows[0].kind === 'post_published' &&
    notification.rows[0].target_url === '/p/smart-public-post',
  'the recommendation uses the existing inbox kind and safe permalink',
  JSON.stringify(notification.rows),
);
const lowScore = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${matchUid}', 'kind', 'post', 'content_id', '${generalPostId}',
       'score', 20, 'source', 'instant'
     )),
     now()
   ) as result`,
  'low-relevance content cannot use the instant alert path',
);
check(lowScore?.rows[0]?.result?.rejected === 1, 'an instant score below 70 is rejected');
const fallback = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${matchUid}', 'kind', 'post', 'content_id', '${generalPostId}',
       'score', 20, 'source', 'daily'
     )),
     now()
   ) as result`,
  'general readable activity can fill a scheduled daily slot',
);
check(
  fallback?.rows[0]?.result?.committed === 1,
  'the daily fallback accepts a lower-scoring item',
);

await db.exec(
  `update public.profiles set smart_fallback_enabled = false where uid = '${dailyUid}'`,
);
const noFallback = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${dailyUid}', 'kind', 'post', 'content_id', '${generalPostId}',
       'score', 10, 'source', 'daily'
     )),
     now()
   ) as result`,
  'a member with fallback disabled cannot commit general activity',
);
check(
  noFallback?.rows[0]?.result?.rejected === 1,
  'fallback preference is enforced at commit time',
);
await db.exec(`
  update public.profiles set smart_fallback_enabled = true where uid = '${dailyUid}';
  insert into public.feed_preferences (uid, muted_tags)
  values ('${dailyUid}', array['python']);
`);
const muted = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${dailyUid}', 'kind', 'post', 'content_id', '${dailyPostId}',
       'score', 90, 'source', 'daily'
     )),
     now()
   ) as result`,
  'a muted tag cannot be committed even with a high score',
);
check(muted?.rows[0]?.result?.rejected === 1, 'muted-tag preference is enforced at commit time');
await db.exec(`delete from public.feed_preferences where uid = '${dailyUid}'`);

await db.exec(`
  insert into public.notifications (uid, actor_uid, kind, post_id, body, target_url)
  values ('${dailyUid}', '${authorUid}', 'post_published', '${postId}', 'Existing ordinary alert', '/p/smart-public-post');
`);
const ordinaryDedup = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${dailyUid}', 'kind', 'post', 'content_id', '${postId}',
       'score', 90, 'source', 'instant'
     )),
     now()
   ) as result`,
  'an ordinary post alert suppresses a duplicate smart recommendation',
);
check(
  ordinaryDedup?.rows[0]?.result?.skipped === 1,
  'ordinary notification deduplication is preserved',
);
await db.exec(
  `delete from public.notifications where uid = '${dailyUid}' and post_id = '${postId}'`,
);

const stale = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${dailyUid}', 'kind', 'post', 'content_id', '${capPostId}',
       'score', 90, 'source', 'instant'
     )),
     now() - interval '1 day'
   ) as result`,
  'a stale commit timestamp cannot recommend future content',
);
check(
  stale?.rows[0]?.result?.rejected === 1,
  'commit timestamps are validated against publication time',
);

await db.exec(`
  update public.profiles
  set notifications = jsonb_set(coalesce(notifications, '{}'::jsonb), '{comments}', 'false'::jsonb)
  where uid = '${dailyUid}';
`);
const commentsOff = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}',
     jsonb_build_array(jsonb_build_object(
       'uid', '${dailyUid}', 'kind', 'comment', 'content_id', '${commentId}',
       'score', 90, 'source', 'instant'
     )),
     now()
   ) as result`,
  'the existing comments preference applies to recommendations',
);
check(
  commentsOff?.rows[0]?.result?.rejected === 1,
  'comment preference is enforced at commit time',
);
await db.exec(`
  update public.profiles
  set notifications = jsonb_set(coalesce(notifications, '{}'::jsonb), '{comments}', 'true'::jsonb)
  where uid = '${dailyUid}';
`);

const dailyCandidates = await asAnon(
  db,
  `select * from public.personalization_daily_candidates(
     '${secret}', '${morning}'::timestamptz, 0, 1, 10
   )`,
  'the scheduled candidate batch runs on the member-local morning boundary',
);
const dailyRow = dailyCandidates?.rows.find((row) => row.uid === dailyUid);
check(
  dailyRow?.desired_count === 3 &&
    Array.isArray(dailyRow?.candidates) &&
    dailyRow.candidates.length > 0,
  'morning planning reserves two slots and returns readable general candidates',
  JSON.stringify(dailyRow),
);
check(
  dailyRow?.candidates.every((item) => item.content_id !== privatePostId),
  'scheduled candidates exclude private content',
);
const pagedCandidates = await asAnon(
  db,
  `with first_page as (
     select uid from public.personalization_daily_candidates(
       '${secret}', '${morning}'::timestamptz, 0, 1, 2, ''
     )
   ), second_page as (
     select uid from public.personalization_daily_candidates(
       '${secret}', '${morning}'::timestamptz, 0, 1, 2,
       (select coalesce(max(uid), '~~~~') from first_page)
     )
   ), third_page as (
     select uid from public.personalization_daily_candidates(
       '${secret}', '${morning}'::timestamptz, 0, 1, 2,
       (select coalesce(max(uid), '~~~~') from second_page)
     )
   ), all_rows as (
     select uid from public.personalization_daily_candidates(
       '${secret}', '${morning}'::timestamptz, 0, 1, 50, ''
     )
   ), paged as (
     select uid from first_page
     union all select uid from second_page
     union all select uid from third_page
   )
   select
     (select count(*)::integer from all_rows) as total,
     (select count(*)::integer from paged) as paged_count,
     (select count(distinct uid)::integer from paged) as distinct_count,
     (select count(*)::integer from all_rows a
       where not exists (select 1 from paged p where p.uid = a.uid)) as missing`,
  'daily candidate pagination covers every eligible member',
);
check(
  pagedCandidates?.rows[0]?.total === pagedCandidates?.rows[0]?.paged_count &&
    pagedCandidates.rows[0]?.distinct_count === pagedCandidates.rows[0]?.total &&
    pagedCandidates.rows[0]?.missing === 0,
  'user cursors do not skip or duplicate members',
  JSON.stringify(pagedCandidates?.rows[0]),
);

const completedPage = await asAnon(
  db,
  `select public.personalization_complete_daily(
     '${secret}', jsonb_build_array('${dailyUid}'), '${morning}'::timestamptz
   ) as completed`,
  'a clean daily page can be marked complete',
);
check(completedPage?.rows[0]?.completed === 1, 'daily completion ledger records the boundary');
const afterCompletion = await asAnon(
  db,
  `select * from public.personalization_daily_candidates(
     '${secret}', '${morning}'::timestamptz, 0, 1, 50, ''
   ) where uid = '${dailyUid}'`,
  'a completed member is not scanned again on the same boundary',
);
check(afterCompletion?.rows.length === 0, 'completed pages stay out of later retries');
await db.exec(
  `delete from bsdc.smart_daily_plan_completion where uid = '${dailyUid}' and local_date = '${today}' and boundary = 6`,
);

// Future publication is not an instant event until its due time. Three rows
// also make the due scan's ascending keyset cursor observable in one proof.
const futureUid = 'smart-future-member';
const futurePostIds = [224, 225, 226].map(
  (suffix) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`,
);
const futurePostId = futurePostIds[0];
const dueAt = new Date(Date.now() - 20 * 60 * 1000).toISOString();
await db.exec(`
  insert into public.profiles
    (uid, username, display_name, role, status, language, quiet_hours_tz)
  values
    ('${futureUid}', 'smart_future', 'Smart Future', 'member', 'active', 'en', 'UTC');
  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, language, published_at, created_at)
  select
    ('00000000-0000-4000-8000-' || lpad((224 + g)::text, 12, '0'))::uuid,
    '${authorUid}', 'future-post-' || g, 'Scheduled post ' || g, 'Scheduled body', 'Scheduled summary',
    'published', 'public', 'post', 'en', now() + interval '1 hour', now()
  from generate_series(0, 2) g;
`);
const futureCandidates = await asAnon(
  db,
  `select * from public.personalization_instant_candidates('${secret}', 'post', '${futurePostId}')`,
  'future publication does not enter instant candidates',
);
check(futureCandidates?.rows.length === 0, 'a future post has no instant recipients');
const futureCommit = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}', jsonb_build_array(jsonb_build_object(
       'uid', '${futureUid}', 'kind', 'post', 'content_id', '${futurePostId}',
       'score', 90, 'source', 'instant'
     )), now()
   ) as result`,
  'a future post cannot be committed early',
);
check(futureCommit?.rows[0]?.result?.rejected === 1, 'future commit is rejected');
const futureDue = await db.query(
  `select count(*)::integer as total from public.personalization_due_content(
     '${secret}', now(), null, 100
   ) where content_id = '${futurePostId}'::uuid`,
);
check(futureDue.rows[0]?.total === 0, 'a future post is absent from the due scan');
await db.exec(`
  update public.posts
  set published_at = '${dueAt}'::timestamptz -
    ((substring(slug from 'future-post-([0-9]+)')::integer + 1) || ' minutes')::interval
  where slug like 'future-post-%';
`);
const duePages = await db.query(`
  with first_page as materialized (
    select * from public.personalization_due_content('${secret}', '${dueAt}'::timestamptz, null, 2)
  ), cursor as (
    select jsonb_build_object(
      'published_at', published_at, 'content_kind', content_kind, 'content_id', content_id
    ) as value
    from first_page
    order by published_at asc, content_kind asc, content_id asc
    limit 1 offset 1
  ), second_page as materialized (
    select * from public.personalization_due_content(
      '${secret}', '${dueAt}'::timestamptz, (select value from cursor), 2
    )
  )
  select
    (select count(*)::integer from first_page) as first_count,
    (select count(*)::integer from second_page) as second_count,
    (select count(*)::integer from first_page f
      join second_page s using (content_kind, content_id)) as duplicates,
    (select count(*)::integer from (
      select content_kind, content_id from first_page
      union all select content_kind, content_id from second_page
    ) all_rows) as total
`);
check(
  duePages.rows[0]?.first_count === 2 &&
    duePages.rows[0]?.second_count === 1 &&
    duePages.rows[0]?.duplicates === 0 &&
    duePages.rows[0]?.total === 3,
  'due content pages arrive in order without skipping or duplicating rows',
  JSON.stringify(duePages.rows[0]),
);
const dueCandidates = await asAnon(
  db,
  `select * from public.personalization_instant_candidates('${secret}', 'post', '${futurePostId}')`,
  'due publication becomes eligible for instant candidates',
);
check(
  dueCandidates?.rows.some((row) => row.uid === futureUid),
  'the due post reaches the existing instant candidate path',
);

// A bounded scan can leave rows pending after the discovery window. They must
// remain retryable, while a completed item is excluded from the next scan.
const laterDueAt = new Date(Date.parse(dueAt) + 11 * 60 * 1000).toISOString();
const pendingAfterWindow = await db.query(`
  select content_id from public.personalization_due_content(
    '${secret}', '${laterDueAt}'::timestamptz, null, 100
  ) where content_id in (${futurePostIds.map((id) => `'${id}'`).join(',')})
`);
check(
  pendingAfterWindow.rows.length === 3,
  'pending due rows remain eligible after the ten-minute discovery window',
  JSON.stringify(pendingAfterWindow.rows),
);

// A rejected prefix must not monopolize every bounded Worker invocation.
// Isolate the three pending fixtures in a transaction, then prove that six
// one-item reads rotate through all of them. Rollback preserves the later
// completion and cleanup proofs exactly as they were.
await db.exec('begin');
await db.exec(`
  update bsdc.smart_due_scan_log
  set completed_at = now()
  where completed_at is null
    and content_id not in (${futurePostIds.map((id) => `'${id}'`).join(',')});
`);
const fairScanIds = [];
for (let index = 0; index < 6; index += 1) {
  const page = await db.query(`
    select content_id from public.personalization_due_content_batch(
      '${secret}', '${dueAt}'::timestamptz, 1
    )
  `);
  if (page.rows[0]) fairScanIds.push(page.rows[0].content_id);
}
check(
  new Set(fairScanIds).size === 3 && futurePostIds.every((id) => fairScanIds.includes(id)),
  'bounded due batches rotate rejected pending rows instead of starving them',
  JSON.stringify(fairScanIds),
);

// Changing a publication version must not strand the older pending version
// outside the discovery window. The current catalog row remains retryable and
// the completion RPC will supersede the old version when it finishes.
const changedDueId = futurePostIds[2];
const changedPublishedAt = new Date(Date.parse(dueAt) - 60 * 60 * 1000).toISOString();
await db.exec(`
  update public.posts set published_at = '${changedPublishedAt}'::timestamptz
  where id = '${changedDueId}'
`);
const versionedDue = await db.query(`
  select content_id, published_at = '${changedPublishedAt}'::timestamptz as matches
  from public.personalization_due_content_batch(
    '${secret}', '${dueAt}'::timestamptz, 100
  ) where content_id = '${changedDueId}'
`);
check(
  versionedDue.rows.length === 1 && versionedDue.rows[0].matches === true,
  'pending due rows follow publication-version changes',
  JSON.stringify(versionedDue.rows),
);
await db.exec('rollback');

const completedDue = await db.query(`
  select public.personalization_due_content_complete(
    '${secret}',
    jsonb_build_array(jsonb_build_object(
      'content_kind', 'post',
      'content_id', '${futurePostId}',
      'published_at', (select published_at from public.posts where id = '${futurePostId}')
    ))
  ) as marked
`);
check(completedDue.rows[0]?.marked === 1, 'the due completion RPC marks a finished item');
const afterDueCompletion = await db.query(`
  select content_id from public.personalization_due_content(
    '${secret}', '${laterDueAt}'::timestamptz, null, 100
  ) where content_id in (${futurePostIds.map((id) => `'${id}'`).join(',')})
`);
check(
  afterDueCompletion.rows.length === 2 &&
    !afterDueCompletion.rows.some((row) => row.content_id === futurePostId),
  'completed due rows stay deduplicated while other pending rows remain retryable',
  JSON.stringify(afterDueCompletion.rows),
);
await expectFail(
  db,
  futureUid,
  `select public.personalization_due_content_complete('wrong-secret', '[]'::jsonb)`,
  '42501',
  'the due completion RPC remains secret-gated',
);
await expectFail(
  db,
  futureUid,
  `select * from public.personalization_due_content_batch('wrong-secret', now(), 5)`,
  '42501',
  'the bounded due batch RPC remains secret-gated',
);
await db.exec(`reset role;
  select set_config('request.jwt.claims', '{}', false);
  delete from bsdc.smart_due_scan_log
  where content_id in (${futurePostIds.map((id) => `'${id}'`).join(',')});
  delete from public.posts where slug like 'future-post-%';
  delete from public.profiles where uid = '${futureUid}';
`);

// Forty-one real rows prove that the content cursor, not just the Worker
// mock, advances beyond the first page without repeating an item.
const cursorUid = 'smart-cursor-member';
const cursorBoundary = new Date();
cursorBoundary.setUTCHours(20, 0, 0, 0);
if (cursorBoundary.getTime() <= Date.now())
  cursorBoundary.setUTCDate(cursorBoundary.getUTCDate() + 1);
const cursorAt = cursorBoundary.toISOString();
await db.exec(`
  insert into public.profiles
    (uid, username, display_name, role, status, language, quiet_hours_tz)
  values
    ('${cursorUid}', 'smart_cursor', 'Smart Cursor', 'member', 'active', 'en', 'UTC');
  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, language, published_at, created_at)
  select
    ('00000000-0000-4000-8000-' || lpad((300 + g)::text, 12, '0'))::uuid,
    '${authorUid}', 'cursor-post-' || g, 'Cursor general ' || g, 'General body', 'Cursor summary',
    'published', 'public', 'post', 'en',
    now() - ((g + 1) || ' minutes')::interval,
    now() - ((g + 1) || ' minutes')::interval
  from generate_series(0, 40) g;
`);
const contentPages = await db.query(`
  with first_page as materialized (
    select * from public.personalization_daily_content(
      '${secret}', '${cursorUid}', '${cursorAt}'::timestamptz, null, 40
    )
  ), cursor as (
    select jsonb_build_object(
      'published_at', published_at, 'content_kind', content_kind, 'content_id', content_id
    ) as value
    from first_page
    order by published_at desc, content_kind asc, content_id asc
    limit 1 offset 39
  ), second_page as materialized (
    select * from public.personalization_daily_content(
      '${secret}', '${cursorUid}', '${cursorAt}'::timestamptz,
      (select value from cursor), 40
    )
  )
  select
    (select count(*)::integer from first_page) as first_count,
    (select count(*)::integer from second_page) as second_count,
    (select count(*)::integer from first_page f
      join second_page s using (content_kind, content_id)) as duplicates,
    (select count(*)::integer from second_page
      where content_id = '00000000-0000-4000-8000-000000000340'::uuid) as oldest_in_second
`);
check(
  contentPages.rows[0]?.first_count === 40 &&
    contentPages.rows[0]?.second_count > 0 &&
    contentPages.rows[0]?.duplicates === 0 &&
    contentPages.rows[0]?.oldest_in_second === 1,
  'content cursors exhaust a forty-item page without skipping or duplicating items',
  JSON.stringify(contentPages.rows[0]),
);
await expectFail(
  db,
  cursorUid,
  `select * from public.personalization_daily_content(
     'wrong-secret', '${cursorUid}', now(), null, 40
   )`,
  '42501',
  'the content cursor RPC is secret-gated',
);
await db.exec(`reset role;
  select set_config('request.jwt.claims', '{}', false);
  delete from public.posts where author_uid = '${authorUid}' and slug like 'cursor-post-%';
  delete from public.profiles where uid = '${cursorUid}';
`);

const capItems = [
  { kind: 'post', content_id: capPostId, score: 90, source: 'instant' },
  { kind: 'job', content_id: jobId, score: 10, source: 'daily' },
  { kind: 'post', content_id: dailyPostId, score: 90, source: 'instant' },
  { kind: 'post', content_id: postId, score: 30, source: 'daily' },
  { kind: 'comment', content_id: commentId, score: 90, source: 'instant' },
  { kind: 'post', content_id: generalPostId, score: 90, source: 'instant' },
].map((item) => ({ uid: capUid, ...item }));
const capResult = await asAnon(
  db,
  `select public.personalization_commit_batch(
     '${secret}', '${JSON.stringify(capItems)}'::jsonb, now()
   ) as result`,
  'the cap fixture accepts five recommendations and rejects the sixth',
);
check(
  capResult?.rows[0]?.result?.committed === 5 && capResult?.rows[0]?.result?.rejected === 1,
  'the per-member daily cap is enforced across instant and fallback paths',
  JSON.stringify(capResult?.rows[0]),
);

// Quiet hours hold delivery; they do not discard the recommendation or consume
// a second transport. Use a one-hour window around the database clock so the
// proof is valid at any UTC time, including an overnight wraparound.
const quietUid = 'smart-quiet-member';
await db.exec(`
  insert into public.profiles
    (uid, username, display_name, role, status, language, quiet_hours_tz,
     quiet_hours_enabled, quiet_hours_start, quiet_hours_end)
  values
    ('${quietUid}', 'smart_quiet', 'Smart Quiet', 'member', 'active', 'en', 'UTC', true,
     to_char((now() - interval '1 hour') at time zone 'UTC', 'HH24:MI'),
     to_char((now() + interval '1 hour') at time zone 'UTC', 'HH24:MI'));
  insert into public.push_subscriptions (endpoint, uid, p256dh, auth, user_agent, language)
  values ('https://fcm.googleapis.com/wp/smart-quiet-fallback', '${quietUid}',
          'p256dh_quiet_test', 'auth_quiet_test', 'Mozilla/5.0', 'en');
`);
const quietCommit = await db.query(`
  select public.personalization_commit_batch(
    '${secret}',
    '${JSON.stringify([{ uid: quietUid, kind: 'post', content_id: postId, score: 90, source: 'instant' }])}'::jsonb,
    now()
  ) as result
`);
check(
  quietCommit.rows[0]?.result?.committed === 1,
  'a quiet-hours recommendation is committed without being delivered',
  JSON.stringify(quietCommit.rows[0]),
);
const quietPending = await db.query(
  `select n.subject_key from public.push_pending_devices('${secret}', 50, 24) pending
   join public.notifications n on n.id = pending.notification_id
   where pending.uid = '${quietUid}'`,
);
check(
  !quietPending.rows.some((row) => String(row.subject_key ?? '').startsWith('smart:')),
  'quiet hours hold an already-queued smart row',
  JSON.stringify(quietPending.rows),
);
await db.exec(`update public.profiles set quiet_hours_enabled = false where uid = '${quietUid}';`);
const releasedPending = await db.query(
  `select n.subject_key from public.push_pending_devices('${secret}', 50, 24) pending
   join public.notifications n on n.id = pending.notification_id
   where pending.uid = '${quietUid}'`,
);
check(
  releasedPending.rows.some((row) => String(row.subject_key ?? '').startsWith('smart:')),
  'the held smart row becomes pending after quiet hours',
  JSON.stringify(releasedPending.rows),
);
await db.exec(`
  delete from public.push_subscriptions where uid = '${quietUid}';
  delete from public.notifications where uid = '${quietUid}';
  delete from public.profiles where uid = '${quietUid}';
`);

// A preference change must also hold rows that were queued before the change.
await db.exec(`
  insert into public.push_subscriptions (endpoint, uid, p256dh, auth, user_agent, language)
  values ('https://fcm.googleapis.com/wp/smart-opt-out', '${capUid}', 'p256dh_smart_test', 'auth_smart_test', 'Mozilla/5.0', 'en');
  insert into public.fcm_tokens (token, token_hash, uid, platform, user_agent, language)
  values ('smart-opt-out-token-0123456789abcdef', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', '${capUid}', 'android', 'BSDC Android', 'en');
  insert into public.notifications (uid, actor_uid, kind, body, target_url)
  values ('${capUid}', '${authorUid}', 'mention', 'Ordinary alert', '/notifications');
  update public.profiles set smart_notifications_enabled = false where uid = '${capUid}';
`);
const webPending = await db.query(
  `select n.subject_key from public.push_pending_devices('${secret}', 50, 24) pending
   join public.notifications n on n.id = pending.notification_id
   where pending.uid = '${capUid}'`,
);
const fcmPending = await db.query(
  `select n.subject_key from public.fcm_pending_devices('${secret}', 50, 24) pending
   join public.notifications n on n.id = pending.notification_id
   where pending.uid = '${capUid}'`,
);
for (const [label, rows] of [
  ['web', webPending.rows],
  ['fcm', fcmPending.rows],
]) {
  check(
    rows.some((row) => row.subject_key === null) &&
      !rows.some((row) => String(row.subject_key ?? '').startsWith('smart:')),
    `${label} pending delivery honors a later smart opt-out`,
    JSON.stringify(rows),
  );
}
await db.exec(`
  update public.profiles set smart_notifications_enabled = true where uid = '${capUid}';
  delete from public.push_subscriptions where uid = '${capUid}';
  delete from public.fcm_tokens where uid = '${capUid}';
  delete from public.notifications where uid = '${capUid}' and subject_key is null;
`);

// The old empty-wake-up fallback is still callable by existing deployments.
// Exercise it with a held smart row older than an ordinary row: delivering the
// ordinary row must not advance a cursor past the smart row.
await db.exec(`
  insert into public.profiles
    (uid, username, display_name, role, status, language, quiet_hours_tz)
  values
    ('${legacyUid}', 'smart_legacy', 'Smart Legacy', 'member', 'active', 'en', 'Asia/Dhaka'),
    ('${inactiveUid}', 'smart_inactive', 'Smart Inactive', 'member', 'suspended', 'en', 'Asia/Dhaka');
  insert into public.push_subscriptions
    (endpoint, uid, p256dh, auth, user_agent, language)
  values
    ('${legacyEndpoint}', '${legacyUid}', 'p256dh_legacy', 'auth_legacy', 'Mozilla/5.0', 'en'),
    ('${inactiveEndpoint}', '${inactiveUid}', 'p256dh_inactive', 'auth_inactive', 'Mozilla/5.0', 'en');
  insert into bsdc.push_content_cursors (endpoint, last_seq)
  values ('${legacyEndpoint}', 0);
  insert into public.notifications
    (uid, actor_uid, kind, post_id, body, target_url, subject_key, created_at)
  values
    ('${legacyUid}', '${authorUid}', 'post_published', '${postId}', 'Held smart row', '/p/smart-public-post', 'smart:post:${postId}', now() - interval '2 minutes'),
    ('${legacyUid}', '${authorUid}', 'mention', null, 'Ordinary fallback row', '/notifications', null, now() - interval '1 minute'),
    ('${legacyUid}', '${authorUid}', 'post_published', '${generalPostId}', 'Future smart row', '/p/smart-general-post', 'smart:post:${generalPostId}', now() + interval '1 hour'),
    ('${inactiveUid}', '${authorUid}', 'mention', null, 'Inactive member row', '/notifications', null, now() - interval '1 minute');
`);

const legacyPendingInitial = (
  await db.query(
    `select pending.uid, n.subject_key
     from public.push_pending('${secret}', 500) pending
     join public.notifications n on n.id = pending.notification_id
     where pending.uid in ('${legacyUid}', '${inactiveUid}')`,
  )
).rows;
check(
  legacyPendingInitial.length === 2 &&
    legacyPendingInitial.some((row) => row.uid === legacyUid && row.subject_key === null) &&
    legacyPendingInitial.some(
      (row) => row.uid === legacyUid && row.subject_key === `smart:post:${postId}`,
    ) &&
    !legacyPendingInitial.some((row) => row.uid === inactiveUid),
  'legacy pending excludes future rows and inactive members while retaining eligible rows',
  JSON.stringify(legacyPendingInitial),
);

await db.exec(`
  update public.profiles
  set quiet_hours_enabled = true,
      quiet_hours_start = to_char((now() at time zone 'Asia/Dhaka') - interval '1 minute', 'HH24:MI'),
      quiet_hours_end = to_char((now() at time zone 'Asia/Dhaka') + interval '1 minute', 'HH24:MI')
  where uid = '${legacyUid}';
`);
const legacyQuietPending = await db.query(
  `select notification_id from public.push_pending('${secret}', 500) where uid = '${legacyUid}'`,
);
const legacyQuietContent = await db.query(
  `select id from public.push_content('${legacyEndpoint}', 20)`,
);
check(legacyQuietPending.rows.length === 0, 'legacy pending honors quiet hours');
check(legacyQuietContent.rows.length === 0, 'legacy content honors quiet hours');

await db.exec(`
  update public.profiles
  set quiet_hours_enabled = false, smart_notifications_enabled = false
  where uid = '${legacyUid}';
`);
const legacyOptOutPending = (
  await db.query(
    `select n.subject_key
     from public.push_pending('${secret}', 500) pending
     join public.notifications n on n.id = pending.notification_id
     where pending.uid = '${legacyUid}'`,
  )
).rows;
check(
  legacyOptOutPending.length === 1 && legacyOptOutPending[0].subject_key === null,
  'legacy pending holds smart rows after a later opt-out but keeps ordinary alerts',
  JSON.stringify(legacyOptOutPending),
);
const legacyOptOutContent = (
  await db.query(
    `select c.id, n.subject_key
     from public.push_content('${legacyEndpoint}', 20) c
     join public.notifications n on n.id = c.id`,
  )
).rows;
check(
  legacyOptOutContent.length === 1 && legacyOptOutContent[0].subject_key === null,
  'legacy content applies the smart opt-out without hiding ordinary alerts',
  JSON.stringify(legacyOptOutContent),
);
const legacyOptOutRepeat = await db.query(
  `select id from public.push_content('${legacyEndpoint}', 20)`,
);
check(legacyOptOutRepeat.rows.length === 0, 'legacy content deduplicates an immediate repeat');

await db.exec(`
  update public.profiles set smart_notifications_enabled = true where uid = '${legacyUid}';
`);
const legacyDelayedContent = (
  await db.query(
    `select c.id, n.subject_key
     from public.push_content('${legacyEndpoint}', 20) c
     join public.notifications n on n.id = c.id`,
  )
).rows;
check(
  legacyDelayedContent.length === 1 &&
    legacyDelayedContent[0].subject_key === `smart:post:${postId}`,
  'a held smart row remains deliverable after a newer ordinary row is read',
  JSON.stringify(legacyDelayedContent),
);
const legacyDelayedRepeat = await db.query(
  `select id from public.push_content('${legacyEndpoint}', 20)`,
);
check(legacyDelayedRepeat.rows.length === 0, 'the delayed smart row is delivered only once');
const legacyInactiveContent = await db.query(
  `select id from public.push_content('${inactiveEndpoint}', 20)`,
);
check(legacyInactiveContent.rows.length === 0, 'legacy content excludes inactive members');

// An empty wake-up can be marked delivered before its content is requested.
// That delivery receipt must not hide the content from the device.
const receiptContent = await db.query(`
  insert into public.notifications (uid, actor_uid, kind, body, target_url)
  values ('${legacyUid}', '${matchUid}', 'mention', 'Receipt content', '/notifications')
  returning id
`);
const receiptContentId = receiptContent.rows[0]?.id;
await db.query(`
  select public.push_mark_device_deliveries(
    '${secret}',
    jsonb_build_array(jsonb_build_object('id', '${receiptContentId}', 'endpoint', '${legacyEndpoint}'))
  )
`);
const receiptContentRows = await db.query(
  `select id from public.push_content('${legacyEndpoint}', 20) where id = '${receiptContentId}'`,
);
check(
  receiptContentRows.rows.length === 1,
  'legacy content remains readable after an empty-wake-up delivery receipt',
);
await db.exec(`
  update public.notifications set seq = seq + 1 where id = '${receiptContentId}';
`);
const rearmedContentRows = await db.query(
  `select id from public.push_content('${legacyEndpoint}', 20) where id = '${receiptContentId}'`,
);
check(
  rearmedContentRows.rows.length === 1,
  're-arming a notification clears its legacy content read marker',
);
await expectFail(
  db,
  legacyUid,
  `select * from public.push_pending('wrong-secret', 50)`,
  '42501',
  'the legacy pending fallback remains secret-gated',
);
await db.exec(`
  delete from public.profiles where uid in ('${legacyUid}', '${inactiveUid}');
`);

const preferences = await as(
  db,
  matchUid,
  `select * from public.update_smart_notification_preferences(false, 7, false)`,
  'a member can update their own smart notification preferences',
);
check(
  preferences?.rows[0]?.enabled === false &&
    preferences.rows[0]?.daily_target === 7 &&
    preferences.rows[0]?.fallback_enabled === false,
  'the preference RPC returns the saved values',
  JSON.stringify(preferences?.rows),
);
await as(
  db,
  matchUid,
  `select public.update_smart_notification_preferences(true, 5, true)`,
  'the test member preferences are restored',
);
await expectFail(
  db,
  matchUid,
  `select public.update_smart_notification_preferences(true, 0, true)`,
  '22023',
  'a zero daily target is refused',
);
await expectFail(
  db,
  matchUid,
  `select public.update_smart_notification_preferences(true, 4, true)`,
  '22023',
  'a daily target below the required five is refused',
);
const triggers = await db.query(`
  select tgname from pg_trigger
  where tgname in ('smart_posts_webhook', 'smart_comments_webhook', 'smart_jobs_webhook')
  order by tgname
`);
check(triggers.rows.length === 3, 'all three content tables have non-blocking database webhooks');

const migrationSql = readFileSync(
  new URL(
    '../../../supabase/migrations/0217_bsdc_personalized_smart_notifications.sql',
    import.meta.url,
  ),
  'utf8',
);
await db.exec('reset role;');
await db.exec(`begin;\n${migrationSql}\ncommit;`);
const replay = await db.query(
  `select count(*)::integer as total from bsdc.smart_recommendation_log`,
);
check(replay.rows[0]?.total >= 3, 'replaying the migration preserves recommendation ledgers');

const failures = failureCount();
summary();
if (failures > 0) process.exit(1);
