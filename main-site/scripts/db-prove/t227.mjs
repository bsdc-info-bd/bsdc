/** Proof for 0227: real-time affinity engine, four suggestion engines, and digests. */
import { as, asOwner, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const uid = 'affinity-test-member';
const otherUid = 'affinity-test-other';
const authorUid = 'affinity-test-author';
const foafUid = 'affinity-test-foaf';
const postId = '00000000-0000-5000-8000-000000000227';
const post2Id = '00000000-0000-5000-8000-000000000228';
const commentId = '00000000-0000-5000-8000-000000000229';
const jobId = '00000000-0000-5000-8000-000000000230';

await db.exec(`
  insert into public.tags (slug, label_en, label_bn, description) values
    ('python', 'Python', '', 'Python programming'),
    ('react', 'React', '', 'React development'),
    ('typescript', 'TypeScript', '', 'TypeScript language'),
    ('go', 'Go', '', 'Go language')
  on conflict (slug) do nothing;

  insert into public.profiles
    (uid, username, display_name, role, status, language, skills, interests, onboarding_complete, location)
  values
    ('${uid}', 'affinity_test', 'Affinity Test', 'member', 'active', 'en',
     array['Python','React','TypeScript'], array['webdev','opensource'], true, 'Sylhet'),
    ('${otherUid}', 'affinity_other', 'Affinity Other', 'member', 'active', 'en',
     array['Python','Go'], array['backend'], true, 'Dhaka'),
    ('${authorUid}', 'affinity_author', 'Affinity Author', 'member', 'active', 'en',
     array['React','Node'], array['webdev'], true, 'Sylhet'),
    ('${foafUid}', 'affinity_foaf', 'Affinity Foaf', 'member', 'active', 'en',
     array['Python','Go'], array['backend'], true, 'Dhaka');

  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, language, published_at, created_at, views_count, likes_count, comments_count)
  values
    ('${postId}', '${authorUid}', 'affinity-post-1', 'Python React Guide', 'A guide about Python and React', 'Python React summary', 'published', 'public', 'post', 'en', now() - interval '2 hours', now() - interval '2 hours', 100, 10, 2),
    ('${post2Id}', '${authorUid}', 'affinity-post-2', 'Go Backend Tips', 'Backend tips in Go', 'Go backend summary', 'published', 'public', 'post', 'en', now() - interval '1 hour', now() - interval '1 hour', 50, 5, 1);

  insert into public.post_tags (post_id, tag_slug) values
    ('${postId}', 'python'), ('${postId}', 'react'), ('${postId}', 'typescript'),
    ('${post2Id}', 'go'), ('${post2Id}', 'python');

  insert into public.comments (id, post_id, author_uid, body, status)
  values ('${commentId}', '${postId}', '${otherUid}', 'Great post', 'published');

  insert into public.jobs
    (id, slug, title, company, description, poster_uid, status, work_mode, skills, level, city, published_at, created_at)
  values
    ('${jobId}', 'affinity-python-job', 'Python Developer', 'BSDC', 'Build Python services', '${authorUid}', 'open', 'remote', array['Python','React'], 'mid', 'Sylhet', now() - interval '2 hours', now() - interval '2 hours');

  -- Set the push worker URL so the webhook trigger has a target.
  insert into bsdc.push_settings (name, value) values ('worker_url', 'https://push.api.bsdc.info.bd/run')
  on conflict (name) do update set value = excluded.value;
  insert into bsdc.push_settings (name, value) values ('flush_secret', '${'a'.repeat(40)}')
  on conflict (name) do update set value = excluded.value;
`);

// --- 1. Record explicit affinity signals and verify decayed scores ---

// Skill tags in profile (+6 each, from the profile trigger on insert).
const skillSignals = await db.query(`
  select target_value, raw_score, signal_count
  from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'skill'
  order by target_value
`);
check(skillSignals.rows.length === 3, 'profile skills record +6 affinity signals for each skill');
check(
  skillSignals.rows.every((r) => Number(r.raw_score) === 6),
  'each skill signal has raw_score 6',
);

// Followed tags (+8).
await db.query(`insert into public.tag_follows (uid, tag_slug) values ('${uid}', 'python')`);
const tagFollow = await db.query(`
  select raw_score, signal_count from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'tag' and target_value = 'python'
`);
check(
  Number(tagFollow.rows[0]?.raw_score) === 8,
  'followed tag records +8 affinity signal',
);

// Post view (+1).
const viewResult = await as(
  db,
  uid,
  `select public.record_post_view('${postId}'::uuid, '${uid}') as recorded`,
  'record_post_view records a view',
);
check(viewResult?.rows[0]?.recorded === true, 'record_post_view returns true for a new view');
const viewSignal = await db.query(`
  select raw_score from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'post' and target_value = '${postId}'
`);
check(Number(viewSignal.rows[0]?.raw_score) === 1, 'post view records +1 affinity signal');

// Idempotent: same view on same day does not double-count.
const viewAgain = await as(
  db,
  uid,
  `select public.record_post_view('${postId}'::uuid, '${uid}') as recorded`,
  'record_post_view is idempotent per day',
);
check(viewAgain?.rows[0]?.recorded === false, 'record_post_view returns false for a duplicate view');

// Like (+3 to tags, post, and author).
await db.query(`insert into public.post_reactions (post_id, uid, reaction) values ('${postId}', '${uid}', 'like')`);
const likeTags = await db.query(`
  select target_value, raw_score from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'tag'
  order by target_value
`);
check(likeTags.rows.length >= 3, 'like records affinity signals for post tags');
const likeAuthor = await db.query(`
  select raw_score from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'author' and target_value = '${authorUid}'
`);
check(Number(likeAuthor.rows[0]?.raw_score) === 3, 'like records +3 to the author');

// Bookmark (+4).
await db.query(`insert into public.bookmarks (uid, post_id) values ('${uid}', '${postId}')`);
const bookmarkSignal = await db.query(`
  select raw_score from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'post' and target_value = '${postId}'
`);
check(
  Number(bookmarkSignal.rows[0]?.raw_score) === 8,
  'bookmark adds +4 to the post (1+3+4 = 8)',
);

// Comment (+5).
await db.query(`insert into public.comments (id, post_id, author_uid, body, status) values (gen_random_uuid(), '${postId}', '${uid}', 'Nice', 'published')`);
const commentSignal = await db.query(`
  select raw_score from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'post' and target_value = '${postId}'
`);
check(
  Number(commentSignal.rows[0]?.raw_score) === 13,
  'comment adds +5 to the post (1+3+4+5 = 13)',
);

// Follow (+5 to followee's skills).
await db.query(`insert into public.follows (follower_uid, followee_uid) values ('${uid}', '${otherUid}')`);
const followSkill = await db.query(`
  select raw_score from bsdc.user_affinity_scores
  where uid = '${uid}' and target_type = 'skill' and target_value = 'Go'
`);
check(Number(followSkill.rows[0]?.raw_score) === 5, "follow records +5 to the followee's skills");

// --- 2. Decayed scores are positive and less than or equal to raw ---

const decayResult = await db.query(`
  select count(*)::integer as total,
         count(*) filter (where decayed_score > 0)::integer as decayed_positive,
         count(*) filter (where decayed_score <= raw_score)::integer as decay_le_raw
  from bsdc.user_affinity_scores
  where uid = '${uid}'
`);
check(decayResult.rows[0].total > 0, 'user has affinity signal rows');
check(decayResult.rows[0].decayed_positive > 0, 'decayed scores are positive for recent signals');
check(
  decayResult.rows[0].decay_le_raw === decayResult.rows[0].total,
  'all decayed scores are <= raw scores',
);

// Recompute all decayed scores.
const recomputed = await db.query(`select bsdc.recompute_all_decayed_scores() as count`);
check(recomputed.rows[0].count >= 0, 'recompute_all_decayed_scores returns a count');

// --- 3. get_recommended_posts ---

const recPosts = await as(
  db,
  uid,
  `select * from public.get_recommended_posts('${uid}', 5)`,
  'get_recommended_posts returns rows',
);
check(recPosts?.rows.length > 0, 'get_recommended_posts returns at least one post');
check(
  recPosts?.rows.some((r) => r.post_id === postId),
  'get_recommended_posts includes the post matching user tags',
);
check(
  recPosts?.rows.every((r) => r.reason.length > 0),
  'every recommended post has a reason label',
);
check(
  recPosts?.rows.every((r) => r.author_uid !== uid),
  'get_recommended_posts excludes the user own posts',
);

// --- 4. get_suggested_tags ---

const recTags = await as(
  db,
  uid,
  `select * from public.get_suggested_tags('${uid}', 10)`,
  'get_suggested_tags returns rows',
);
check(recTags?.rows.length > 0, 'get_suggested_tags returns suggestions');
check(
  recTags?.rows.every((r) => r.reason.length > 0),
  'every suggested tag has a reason label',
);

// --- 5. get_suggested_developers ---

await db.query(`insert into public.follows (follower_uid, followee_uid) values ('${uid}', '${authorUid}')`);
await db.query(`insert into public.follows (follower_uid, followee_uid) values ('${authorUid}', '${foafUid}')`);
const recDevs = await as(
  db,
  uid,
  `select * from public.get_suggested_developers('${uid}', 10)`,
  'get_suggested_developers returns rows',
);
check(recDevs?.rows.length > 0, 'get_suggested_developers returns friend-of-friend suggestions');
check(
  recDevs?.rows.every((r) => r.reason.length > 0),
  'every suggested developer has a reason label',
);
check(
  recDevs?.rows.every((r) => r.uid !== uid),
  'get_suggested_developers excludes the user',
);

// --- 6. get_suggested_opportunities ---

const recOpps = await as(
  db,
  uid,
  `select * from public.get_suggested_opportunities('${uid}', 10)`,
  'get_suggested_opportunities returns rows',
);
check(recOpps?.rows.length > 0, 'get_suggested_opportunities returns at least one match');
check(
  recOpps?.rows.some((r) => r.opportunity_id === jobId),
  'get_suggested_opportunities includes the matching job',
);
check(
  recOpps?.rows.every((r) => r.reason.length > 0),
  'every suggested opportunity has a reason label',
);

// --- 7. get_personalized_suggestions (combined RPC) ---

const combined = await as(
  db,
  uid,
  `select public.get_personalized_suggestions('${uid}', 5)::jsonb as suggestions`,
  'get_personalized_suggestions returns a JSON payload',
);
check(combined?.rows[0]?.suggestions !== null, 'get_personalized_suggestions returns non-null JSON');
const suggestions = combined?.rows[0]?.suggestions;
if (suggestions && typeof suggestions === 'object') {
  check('posts' in suggestions, 'combined payload has posts key');
  check('tags' in suggestions, 'combined payload has tags key');
  check('developers' in suggestions, 'combined payload has developers key');
  check('opportunities' in suggestions, 'combined payload has opportunities key');
}

// --- 8. Notification RPCs (deduped per day) ---

const notified = await as(
  db,
  uid,
  `select public.notify_suggestion_posts('${uid}', 3) as count`,
  'notify_suggestion_posts creates notification rows',
);
check(notified?.rows[0]?.count > 0, 'notify_suggestion_posts returns a positive count');

const notifiedAgain = await as(
  db,
  uid,
  `select public.notify_suggestion_posts('${uid}', 3) as count`,
  'notify_suggestion_posts is deduped per day',
);
check(notifiedAgain?.rows[0]?.count === 0, 'notify_suggestion_posts returns 0 on the second call (dedup)');

// --- 9. generate_personalized_digests ---

const today = await db.query(`select to_char((now() at time zone 'utc')::date, 'YYYY-MM-DD') as today`);
const digestDate = today.rows[0].today;

const digestResult = await db.query(`
  select * from bsdc.generate_personalized_digests('${digestDate}'::date, 'daily')
`);
check(digestResult.rows.length > 0, 'generate_personalized_digests returns rows for active members');
check(
  digestResult.rows.some((r) => r.member_uid === uid),
  'generate_personalized_digests includes the active test member',
);

// Idempotent: running again for the same date does not duplicate.
const digestAgain = await db.query(`
  select * from bsdc.generate_personalized_digests('${digestDate}'::date, 'daily')
`);
check(digestAgain.rows.length === 0, 'generate_personalized_digests is idempotent per date');

// The digest notification was created.
const digestNotif = await db.query(`
  select count(*)::integer as count from public.notifications
  where uid = '${uid}' and kind = 'personalized_digest'
`);
check(digestNotif.rows[0].count > 0, 'generate_personalized_digests created a notification row');

// --- 10. Materialized views ---

// Refresh first — the matviews were populated at migration time with empty data.
await db.query(`select bsdc.refresh_tag_materialized_views()`);

const cooc = await db.query(`
  select count(*)::integer as count from bsdc.mv_tag_cooccurrence
`);
check(cooc.rows[0].count > 0, 'tag co-occurrence materialized view has rows');

const trending = await db.query(`
  select count(*)::integer as count from bsdc.mv_trending_tags
`);
check(trending.rows[0].count > 0, 'trending tags materialized view has rows');

// Refresh works.
await db.query(`select bsdc.refresh_tag_materialized_views()`);
check(true, 'refresh_tag_materialized_views executes without error');

// --- 11. RLS: anon cannot access affinity tables ---

await expectFail(
  db,
  '',
  `select * from bsdc.user_affinity_scores limit 1`,
  '42501',
  'anon cannot read user_affinity_scores',
);

// --- 12. pg_net webhook trigger is guarded (PGlite has no pg_net) ---

// In PGlite, to_regprocedure('net.http_post...') is null, so the trigger
// returns null without attempting a network call. We verify this by inserting
// a notification and confirming the insert succeeds (the trigger must not
// throw or roll back the insert).
const notifInsert = await db.query(`
  insert into public.notifications (uid, actor_uid, kind, body, target_url)
  values ('${uid}', '${authorUid}', 'comment', 'test', '/p/affinity-post-1')
  returning id
`);
check(notifInsert.rows.length === 1, 'notification insert succeeds (webhook trigger is guarded)');

// --- Summary ---

summary();
process.exit(failureCount() > 0 ? 1 : 0);
