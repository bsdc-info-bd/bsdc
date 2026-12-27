/**
 * Proof for 0213: automatic achievements, their public reads, and the two
 * client RPCs. This runs against the complete migration history in PGlite,
 * so it also protects the channel and achievement SEO functions from
 * accidental branch loss.
 */
import { readFileSync } from 'node:fs';
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const ada = 'achievement-ada';
const bob = 'achievement-bob';
const postId = '00000000-0000-4000-8000-000000000213';

async function hasBadge(uid, slug) {
  const result = await db.query(
    `select 1 from public.member_badges where uid = $1 and badge_slug = $2`,
    [uid, slug],
  );
  return result.rows.length === 1;
}

async function expectAnonInsertDenied(sql, label) {
  let code;
  try {
    await db.exec(
      `set role anon; select set_config('request.jwt.claims', '{"sub":"","role":"anon"}', false);`,
    );
    await db.query(sql);
  } catch (error) {
    code = error.code;
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claims', '{}', false);`);
  }
  check(code === '42501', label, `expected 42501, received ${code ?? 'no error'}`);
}

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${ada}', 'ach_ada', 'Achievement Ada', 'member', 'active'),
    ('${bob}', 'ach_bob', 'Achievement Bob', 'member', 'active');
  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, code_language, published_at)
  values
    ('${postId}', '${ada}', 'achievement-post', 'Achievement proof', 'A published post for the achievement proof.', 'Achievement proof', 'published', 'public', 'post', 'typescript', now());

  -- 0213 re-emits sitemap functions. Keep a public and a private channel so
  -- the proof checks both the restored branch and its privacy boundary.
  insert into public.groups (slug, name, description, privacy, owner_uid) values
    ('achievement-channel-group', 'Achievement channel group', 'A public channel for the sitemap proof.', 'public', '${ada}'),
    ('achievement-private-group', 'Achievement private group', 'A private channel must not enter the sitemap.', 'private', '${ada}');
  insert into public.channels (group_id, slug, name, "position")
  select g.id, 'general', 'General', 0 from public.groups g
   where g.slug in ('achievement-channel-group', 'achievement-private-group');
`);

check(
  (
    await db.query(
      `select count(*)::integer as total from public.achievement_badges where is_active`,
    )
  ).rows[0].total >= 1000,
  'the catalog contains at least 1000 active badges',
);
const catalogShape = await db.query(`
  select count(*) filter (
    where jsonb_typeof(how_to_earn) = 'array'
      and jsonb_typeof(trivia) = 'array'
  )::integer as array_rows,
  count(*)::integer as total
  from public.achievement_badges where is_active
`);
check(
  catalogShape.rows[0].array_rows === catalogShape.rows[0].total,
  'every catalog row has array-shaped earning steps and trivia',
  JSON.stringify(catalogShape.rows[0]),
);

const reactionCatalogQuery = `
  select count(distinct requirement_key) filter (
           where requirement_key like 'reaction:%'
         )::integer as kinds,
         count(*) filter (where requirement_key like 'reaction:%')::integer as ladders,
         count(*) filter (
           where slug = 'reaction-variety' and requirement_value = 9
         )::integer as full_palette
    from public.achievement_badges
   where is_active
`;
const reactionCatalog = await db.query(reactionCatalogQuery);
check(
  reactionCatalog.rows[0].kinds === 9 && reactionCatalog.rows[0].ladders === 36,
  'the catalog contains four rungs for each of the nine reaction kinds',
  JSON.stringify(reactionCatalog.rows[0]),
);
check(
  reactionCatalog.rows[0].full_palette === 1,
  'Full Palette requires all nine reaction kinds',
  JSON.stringify(reactionCatalog.rows[0]),
);

// Replaying the forward upgrade must not duplicate badges or change the catalog.
await db.exec(readFileSync(
  new URL('../../../supabase/migrations/0222_bsdc_nine_reaction_achievements.sql', import.meta.url),
  'utf8',
));
const replayedReactionCatalog = await db.query(reactionCatalogQuery);
check(
  JSON.stringify(replayedReactionCatalog.rows[0]) === JSON.stringify(reactionCatalog.rows[0]),
  '0222 replay preserves the nine-kind catalog and Full Palette threshold',
  JSON.stringify(replayedReactionCatalog.rows[0]),
);

check(
  await hasBadge(ada, 'first-post'),
  'publishing a post awards the first-post badge automatically',
);
check(
  await hasBadge(ada, 'act-posts-1'),
  'publishing a post updates the activity ladder automatically',
);
check(
  await hasBadge(ada, 'lang-typescript-1'),
  'a TypeScript post awards the language ladder automatically',
);
check(await hasBadge(ada, 'rep-1'), 'the first reputation point awards its badge automatically');

await db.exec(`
  insert into public.comments (post_id, author_uid, body)
  values ('${postId}', '${bob}', 'A helpful comment for the achievement proof.');
`);
check(
  await hasBadge(bob, 'first-comment'),
  'publishing a comment awards the first-comment badge automatically',
);

await db.exec(`
  insert into public.post_reactions (post_id, uid, reaction)
  values ('${postId}', '${bob}', 'like');
`);
check(
  await hasBadge(bob, 'first-like'),
  'giving a reaction awards the first-like badge automatically',
);

await db.exec(`
  insert into public.follows (follower_uid, followee_uid) values ('${bob}', '${ada}');
`);
check(
  await hasBadge(bob, 'first-follow'),
  'following a member awards the first-follow badge automatically',
);
check(
  await hasBadge(ada, 'act-followers-1'),
  'the follower ladder counts the follows row without waiting for a later sync',
);
check(
  await hasBadge(bob, 'act-following-1'),
  'the following ladder counts the follows row without waiting for a later sync',
);

const firstSync = await as(
  db,
  ada,
  'select public.sync_my_badges() as fresh',
  'the authenticated sync RPC is executable',
);
check(
  Number.isInteger(firstSync?.rows[0]?.fresh),
  'the authenticated sync RPC returns an integer',
  JSON.stringify(firstSync?.rows[0]),
);
const beforeSecondSync = await db.query(
  'select count(*)::integer as total from public.member_badges where uid = $1',
  [ada],
);
await as(db, ada, 'select public.sync_my_badges()', 'a repeated sync is executable');
const afterSecondSync = await db.query(
  'select count(*)::integer as total from public.member_badges where uid = $1',
  [ada],
);
check(
  beforeSecondSync.rows[0].total === afterSecondSync.rows[0].total,
  'syncing an already-awarded member is idempotent',
  `${beforeSecondSync.rows[0].total} vs ${afterSecondSync.rows[0].total}`,
);

const board = await asAnon(
  db,
  `select uid, rank, reputation from public.leaderboard('reputation', 'all', 50)`,
  'anon can call the public leaderboard',
);
const adaRow = board?.rows.find((row) => row.uid === ada);
const bobRow = board?.rows.find((row) => row.uid === bob);
check(
  Boolean(adaRow && bobRow),
  'the public leaderboard includes active discoverable members',
  JSON.stringify(board?.rows),
);
check(
  Boolean(adaRow && bobRow && adaRow.rank < bobRow.rank),
  'the leaderboard ranks reputation in descending order',
  JSON.stringify(board?.rows),
);

const seo = await asAnon(
  db,
  `select title, robots, source from public.seo_for_path('/badge/first-post')`,
  'anon can read badge SEO',
);
check(
  seo?.rows[0]?.robots === 'index' && seo.rows[0]?.source === 'badge',
  'badge detail SEO is public and indexable',
  JSON.stringify(seo?.rows[0]),
);
const missingSeo = await asAnon(
  db,
  `select robots, source from public.seo_for_path('/badge/not-a-real-badge')`,
  'anon can read missing-badge SEO',
);
check(
  missingSeo?.rows[0]?.robots === 'noindex' && missingSeo.rows[0]?.source === 'missing',
  'an unknown badge is noindex rather than a false achievement page',
  JSON.stringify(missingSeo?.rows[0]),
);

const badgeSitemap = await asAnon(
  db,
  `select loc from public.sitemap_urls('badges', 1, 5000)`,
  'anon can read the badges sitemap',
);
const locations = badgeSitemap?.rows.map((row) => row.loc) ?? [];
check(
  ['/badges', '/leaderboard', '/digest', '/badge/first-post'].every((path) =>
    locations.includes(path),
  ),
  'the badges sitemap includes both hubs and badge detail pages',
  JSON.stringify(locations.slice(0, 8)),
);
const sections = await asAnon(
  db,
  'select section, urls from public.sitemap_sections(5000)',
  'anon can read sitemap section counts',
);
const badgeSection = sections?.rows.find((row) => row.section === 'badges');
check(
  badgeSection?.urls >= 1000,
  'the sitemap section count includes the complete active badge catalog',
  JSON.stringify(badgeSection),
);

const channelSitemap = await asAnon(
  db,
  `select loc from public.sitemap_urls('channels', 1, 5000)`,
  'anon can read the channels sitemap',
);
const channelLocations = channelSitemap?.rows.map((row) => row.loc) ?? [];
check(
  channelLocations.includes('/g/achievement-channel-group/c/general'),
  'the channels sitemap retains public channel rows',
  JSON.stringify(channelLocations),
);
check(
  !channelLocations.includes('/g/achievement-private-group/c/general'),
  'the channels sitemap excludes private channels',
  JSON.stringify(channelLocations),
);
const channelSection = sections?.rows.find((row) => row.section === 'channels');
check(
  channelSection?.urls === 1,
  'the channels section count retains the public/private boundary',
  JSON.stringify(channelSection),
);

const publicRead = await asAnon(
  db,
  'select count(*)::integer as total from public.member_badges',
  'anon can read public badge grants',
);
check(
  Number.isInteger(publicRead?.rows[0]?.total),
  'anonymous readers can read public badge grants',
  JSON.stringify(publicRead?.rows[0]),
);
await expectFail(
  db,
  ada,
  `insert into public.member_badges (uid, badge_slug) values ('${ada}', 'first-post')`,
  '42501',
  'members cannot manufacture another member badge grant',
);
// The direct table grant is deliberately absent for anon as well as members.
await expectAnonInsertDenied(
  `insert into public.member_badges (uid, badge_slug) values ('${ada}', 'first-post')`,
  'anonymous callers cannot manufacture badge grants',
);

// Exercise the actual variety counter, not just the catalog threshold. The
// member gives every wire kind on the existing readable post, then syncs.
const varietyUid = 'achievement-variety';
await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status)
  values ('${varietyUid}', 'ach_variety', 'Achievement Variety', 'member', 'active');
  insert into public.post_reactions (post_id, uid, reaction) values
    ('${postId}', '${varietyUid}', 'like'),
    ('${postId}', '${varietyUid}', 'insightful'),
    ('${postId}', '${varietyUid}', 'celebrate'),
    ('${postId}', '${varietyUid}', 'support'),
    ('${postId}', '${varietyUid}', 'curious'),
    ('${postId}', '${varietyUid}', 'unicorn'),
    ('${postId}', '${varietyUid}', 'exploding_head'),
    ('${postId}', '${varietyUid}', 'raised_hands'),
    ('${postId}', '${varietyUid}', 'fire');
`);
await as(db, varietyUid, 'select public.sync_my_badges()', 'the nine-kind variety sync is executable');
check(
  await hasBadge(varietyUid, 'reaction-variety'),
  'giving all nine reaction kinds awards Full Palette automatically',
);

const failures = failureCount();
summary();
await db.close();
if (failures > 0) process.exit(1);
