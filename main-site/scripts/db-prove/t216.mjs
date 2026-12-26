/** Proof for 0216: the public tag catalog, private follows and safe feeds. */
import { readFileSync } from 'node:fs';
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const follower = 'tag-proof-follower';
const otherMember = 'tag-proof-other';
const author = 'tag-proof-author';
const postId = '00000000-0000-4000-8000-000000000216';
const privatePostId = '00000000-0000-4000-8000-000000000217';
const followersPostId = '00000000-0000-4000-8000-000000000218';
const authorFollower = 'tag-proof-author-follower';
const followedTag = 'bsd-web-react-start';
const secondTag = 'bsd-mobile-vue-guide';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${follower}', 'tag_proof_follower', 'Tag Proof Follower', 'member', 'active'),
    ('${otherMember}', 'tag_proof_other', 'Tag Proof Other', 'member', 'active'),
    ('${author}', 'tag_proof_author', 'Tag Proof Author', 'member', 'active');
`);

const catalog = await db.query(`
  select count(*) filter (where is_builtin)::integer as builtins,
         count(*) filter (where btrim(description) = '')::integer as missing_descriptions,
         count(*)::integer as total
    from public.tags
`);
check(
  catalog.rows[0].builtins >= 10000,
  'the migration seeds at least 10,000 built-in tags',
  JSON.stringify(catalog.rows[0]),
);
check(
  catalog.rows[0].missing_descriptions === 0,
  'every catalog tag has a description',
  JSON.stringify(catalog.rows[0]),
);

const firstToggle = await as(
  db,
  follower,
  `select public.toggle_tag_follow('${followedTag}') as followed`,
  'a member can follow a public tag',
);
check(firstToggle?.rows[0]?.followed === true, 'the first follow toggle returns true');
const secondToggle = await as(
  db,
  follower,
  `select public.toggle_tag_follow('${followedTag}') as followed`,
  'a member can unfollow a public tag',
);
check(secondToggle?.rows[0]?.followed === false, 'the second follow toggle returns false');
await as(
  db,
  follower,
  `select public.toggle_tag_follow('${followedTag}') as followed`,
  'a member can follow the tag again',
);

const otherFollows = await as(
  db,
  otherMember,
  `select count(*)::integer as total from public.tag_follows`,
  'another member cannot read the first member follow list',
);
check(
  otherFollows?.rows[0]?.total === 0,
  'follow rows are private to their owner',
  JSON.stringify(otherFollows?.rows),
);
const anonFollowGrant = await db.query(
  `select has_table_privilege('anon', 'public.tag_follows', 'select') as allowed`,
);
check(anonFollowGrant.rows[0]?.allowed === false, 'anonymous callers have no follow-table grant');
expectFail(
  db,
  otherMember,
  `insert into public.tag_follows (uid, tag_slug) values ('${otherMember}', '${followedTag}')`,
  '42501',
  'a member cannot write another follow row through the table',
);

const createdTag = await as(
  db,
  follower,
  `insert into public.tags (slug, label_en, label_bn, description)
   values ('tag-proof-member', '', '', '')
   returning slug, label_en, description, is_builtin, created_by`,
  'a member can create a described tag',
);
check(
  createdTag?.rows[0]?.label_en === 'Tag Proof Member' &&
    createdTag.rows[0].description.length > 0 &&
    createdTag.rows[0].is_builtin === false &&
    createdTag.rows[0].created_by === follower,
  'the tag trigger supplies metadata and records the actual creator',
  JSON.stringify(createdTag?.rows[0]),
);

await db.exec(`
  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at)
  values
    ('${postId}', '${author}', 'tag-proof-public-post', 'A public tag alert', 'Public body', 'Public summary', 'published', 'public', 'post', now()),
    ('${privatePostId}', '${author}', 'tag-proof-private-post', 'A private tag alert', 'Private body', 'Private summary', 'published', 'private', 'post', now());
  insert into public.post_tags (post_id, tag_slug) values
    ('${postId}', '${followedTag}'),
    ('${postId}', '${secondTag}'),
    ('${privatePostId}', '${followedTag}');
`);

const alerts = await db.query(
  `select uid, kind, post_id, subject_key
     from public.notifications
    where post_id in ('${postId}', '${privatePostId}')
    order by uid, post_id`,
);
check(
  alerts.rows.filter((row) => row.uid === follower && row.post_id === postId).length === 1 &&
    alerts.rows.filter((row) => row.uid === follower && row.post_id === privatePostId).length ===
      0 &&
    alerts.rows.filter((row) => row.uid === otherMember).length === 0,
  'a followed tag creates one alert for a public post and none for a private post',
  JSON.stringify(alerts.rows),
);
check(
  alerts.rows.find((row) => row.uid === follower && row.post_id === postId)?.subject_key === null,
  'the tag alert shares the existing post-alert uniqueness key',
  JSON.stringify(alerts.rows),
);

await db.query(`select bsdc.notify_tag_followers('${postId}', '${followedTag}')`);
const deduplicated = await db.query(
  `select count(*)::integer as total from public.notifications
    where uid = '${follower}' and post_id = '${postId}'`,
);
check(deduplicated.rows[0]?.total === 1, 'replaying the tag notifier does not duplicate an alert');

// If the author-follow trigger runs second, its normal notification path must
// update the same row rather than creating a second post_published alert.
await db.query(`
  select bsdc.notify_path(
    p_uid := '${follower}',
    p_actor_uid := '${author}',
    p_kind := 'post_published',
    p_post_id := '${postId}',
    p_body := 'Author follow alert',
    p_target_url := '/p/tag-proof-public-post'
  )
`);
const reverseOrder = await db.query(
  `select count(*)::integer as total from public.notifications
    where uid = '${follower}' and post_id = '${postId}'`,
);
check(
  reverseOrder.rows[0]?.total === 1,
  'author-follow and tag triggers cannot double-notify in either order',
);

const feed = await asAnon(
  db,
  `select slug, title, body, author_username, tags from public.rss_posts(50, '${followedTag}')`,
  'anonymous callers can read the public tag feed RPC',
);
check(
  feed?.rows.some((row) => row.slug === 'tag-proof-public-post') &&
    !feed.rows.some((row) => row.slug === 'tag-proof-private-post'),
  'RSS includes public posts and excludes private posts',
  JSON.stringify(feed?.rows),
);
const feedAll = await asAnon(
  db,
  `select slug from public.rss_posts(50, '')`,
  'anonymous callers can read the general public feed RPC',
);
check(
  feedAll?.rows.some((row) => row.slug === 'tag-proof-public-post') &&
    !feedAll.rows.some((row) => row.slug === 'tag-proof-private-post'),
  'the general RSS feed applies the same visibility boundary',
  JSON.stringify(feedAll?.rows),
);

const expectedSitemapCount = await db.query(`
  select count(*)::integer as total
    from public.tags t
    left join public.seo_overrides o on o.path = '/tag/' || t.slug::text
   where t.posts_count > 0 and coalesce(o.robots, 'index') = 'index'
`);
const sitemapSection = await asAnon(
  db,
  `select section, urls, pages from public.tag_sitemap_sections(1000)`,
  'anonymous callers can count tag sitemap pages',
);
check(
  sitemapSection?.rows[0]?.section === 'tags' &&
    sitemapSection.rows[0].urls === expectedSitemapCount.rows[0]?.total &&
    sitemapSection.rows[0].pages >= 1,
  'the tag sitemap section counts only posts-bearing, indexable tags',
  JSON.stringify({ section: sitemapSection?.rows, expected: expectedSitemapCount.rows[0] }),
);
const sitemapPage = await asAnon(
  db,
  `select loc from public.tag_sitemap_urls(1, 1)`,
  'anonymous callers can read a tag sitemap page',
);
check(
  sitemapPage?.rows.length === Math.min(1, expectedSitemapCount.rows[0]?.total ?? 0) &&
    sitemapPage.rows.every((row) => row.loc.startsWith('/tag/')),
  'tag sitemap pages contain bounded public tag URLs',
  JSON.stringify({ count: sitemapPage?.rows.length, expected: expectedSitemapCount.rows[0] }),
);

// The deployment runner applies each migration once, but replay safety catches
// accidental non-idempotent seed/backfill statements before production does.
const migrationSql = readFileSync(
  new URL(
    '../../../supabase/migrations/0216_bsdc_tag_catalog_follows_and_feeds.sql',
    import.meta.url,
  ),
  'utf8',
);
await db.exec(`begin;\n${migrationSql}\ncommit;`);
const replay = await db.query(`
  select count(*) filter (where is_builtin)::integer as builtins,
         count(*) filter (where btrim(description) = '')::integer as missing_descriptions,
         (select count(*) from public.tag_follows)::integer as follows,
         (select is_builtin from public.tags where slug = 'tag-proof-member') as member_builtin
    from public.tags
`);
check(
  replay.rows[0]?.builtins >= 10000 &&
    replay.rows[0]?.missing_descriptions === 0 &&
    replay.rows[0]?.follows === 1 &&
    replay.rows[0]?.member_builtin === false,
  'replaying 0216 preserves the catalog, descriptions, follows and member classification',
  JSON.stringify(replay.rows[0]),
);

// A followers-only post is visible to author followers, not to everybody who
// follows its tag. Insert the post before adding the author relationship so the
// tag trigger itself must enforce the boundary.
await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${authorFollower}', 'tag_proof_reader', 'Tag Proof Author Follower', 'member', 'active');
  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at)
  values
    ('${followersPostId}', '${author}', 'tag-proof-followers-post', 'Followers only preview',
     'Followers only body', 'Followers only summary', 'published', 'followers', 'post', now());
  insert into public.post_tags (post_id, tag_slug) values ('${followersPostId}', '${followedTag}');
`);
const followersOnlyAlerts = await db.query(
  `select uid from public.notifications where post_id = '${followersPostId}'`,
);
check(
  followersOnlyAlerts.rows.length === 0,
  'a tag follower who does not follow the author receives no followers-only preview',
  JSON.stringify(followersOnlyAlerts.rows),
);

await db.exec(`
  insert into public.follows (follower_uid, followee_uid) values ('${authorFollower}', '${author}');
  insert into public.tag_follows (uid, tag_slug) values ('${authorFollower}', '${followedTag}');
  select bsdc.notify_tag_followers('${followersPostId}', '${followedTag}');
`);
const allowedFollowerAlerts = await db.query(
  `select uid from public.notifications where post_id = '${followersPostId}' order by uid`,
);
check(
  allowedFollowerAlerts.rows.length === 1 && allowedFollowerAlerts.rows[0]?.uid === authorFollower,
  'an author follower who follows the tag still receives the permitted alert',
  JSON.stringify(allowedFollowerAlerts.rows),
);

const tagTimelineQuery = `
  select p.slug
    from public.posts p
    join public.post_tags pt on pt.post_id = p.id
   where pt.tag_slug = '${followedTag}'
     and p.status = 'published' and p.deleted_at is null
   order by p.slug`;
const anonymousTimeline = await asAnon(
  db,
  tagTimelineQuery,
  'the tag timeline query runs for an anonymous reader',
);
check(
  JSON.stringify(anonymousTimeline?.rows.map((row) => row.slug)) ===
    JSON.stringify(['tag-proof-public-post']),
  'RLS keeps private and followers-only posts out of the anonymous tag timeline',
  JSON.stringify(anonymousTimeline?.rows),
);
const memberTimeline = await as(
  db,
  otherMember,
  tagTimelineQuery,
  'the tag timeline query runs for an unrelated member',
);
check(
  JSON.stringify(memberTimeline?.rows.map((row) => row.slug)) ===
    JSON.stringify(['tag-proof-public-post']),
  'RLS keeps private and followers-only posts out of an unrelated member timeline',
  JSON.stringify(memberTimeline?.rows),
);
const authorFollowerTimeline = await as(
  db,
  authorFollower,
  tagTimelineQuery,
  'the tag timeline query runs for an author follower',
);
check(
  JSON.stringify(authorFollowerTimeline?.rows.map((row) => row.slug)) ===
    JSON.stringify(['tag-proof-followers-post', 'tag-proof-public-post']),
  'RLS permits the author follower to read the followers-only tag post',
  JSON.stringify(authorFollowerTimeline?.rows),
);

await db.close();
process.exit(summary() || failureCount() ? 1 : 0);
