/** Proof for 0214: cross-platform comment permalinks and channel privacy. */
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const ada = 'comment-ada';
const rahim = 'comment-rahim';
const nadia = 'comment-nadia';
const publicPost = '00000000-0000-4000-8000-000000000214';
const privatePost = '00000000-0000-4000-8000-000000000215';
const publicComment = '00000000-0000-4000-8000-000000000216';
const privateComment = '00000000-0000-4000-8000-000000000217';
const draftComment = '00000000-0000-4000-8000-000000000218';
const archivedComment = '00000000-0000-4000-8000-000000000219';
const removedComment = '00000000-0000-4000-8000-000000000220';
const trashedComment = '00000000-0000-4000-8000-000000000221';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${ada}', 'comment_ada', 'Comment Ada', 'member', 'active'),
    ('${rahim}', 'comment_rahim', 'Comment Rahim', 'member', 'active'),
    ('${nadia}', 'comment_nadia', 'Comment Nadia', 'member', 'active');

  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at)
  values
    ('${publicPost}', '${ada}', 'cross-platform-comment', 'A public discussion', 'Public body', 'Public discussion', 'published', 'public', 'post', now());

  insert into public.groups (slug, name, description, privacy, owner_uid) values
    ('comment-private-group', 'Private comment group', 'A private room for the comment proof.', 'private', '${ada}');
  insert into public.channels (group_id, slug, name, "position")
  select id, 'general', 'General', 0 from public.groups where slug = 'comment-private-group';
  insert into public.posts
    (id, author_uid, slug, title, body, excerpt, status, visibility, kind, channel_id, published_at)
  select '${privatePost}', '${ada}', 'private-comment-post', 'Private discussion', 'Private body', 'Private discussion', 'published', 'public', 'post', c.id, now()
    from public.channels c join public.groups g on g.id = c.group_id
   where g.slug = 'comment-private-group';

  insert into public.comments (id, post_id, author_uid, body) values
    ('${publicComment}', '${publicPost}', '${rahim}', 'A public comment with a permanent address.'),
    ('${privateComment}', '${privatePost}', '${rahim}', 'A private room comment must stay private.');

  insert into public.comments (id, post_id, author_uid, body, status, deleted_at) values
    ('${draftComment}', '${publicPost}', '${rahim}', 'Draft comments are not public.', 'draft', null),
    ('${archivedComment}', '${publicPost}', '${rahim}', 'Archived comments are not public.', 'archived', null),
    ('${removedComment}', '${publicPost}', '${rahim}', 'Removed comments are not public.', 'removed', null),
    ('${trashedComment}', '${publicPost}', '${rahim}', 'Trashed comments are recoverable but not public.', 'published', now());

  insert into public.comment_reactions (comment_id, uid) values
    ('${privateComment}', '${rahim}'),
    ('${trashedComment}', '${rahim}');
`);

const publicPath = `/p/cross-platform-comment/comments/${publicComment}`;
const privatePath = `/p/private-comment-post/comments/${privateComment}`;

const publicSeo = await asAnon(
  db,
  `select path, title, description, canonical, robots, source from public.comment_seo_for_path('${publicPath}')`,
  'anonymous comment SEO lookup runs',
);
check(
  publicSeo?.rows[0]?.path === publicPath &&
    publicSeo?.rows[0]?.canonical === publicPath &&
    publicSeo?.rows[0]?.robots === 'index' &&
    publicSeo?.rows[0]?.source === 'comment' &&
    String(publicSeo?.rows[0]?.description).includes('permanent address'),
  'a public nested comment has its own indexable canonical and description',
  JSON.stringify(publicSeo?.rows[0]),
);

const privateSeo = await asAnon(
  db,
  `select robots, source, description from public.comment_seo_for_path('${privatePath}')`,
  'private comment SEO lookup runs',
);
check(
  privateSeo?.rows[0]?.robots === 'noindex' &&
    privateSeo?.rows[0]?.source === 'comment' &&
    privateSeo?.rows[0]?.description === 'This comment is not public.',
  'a private-room comment is noindex and does not leak its body',
  JSON.stringify(privateSeo?.rows[0]),
);

const missingSeo = await asAnon(
  db,
  `select robots, source from public.comment_seo_for_path('/p/cross-platform-comment/comments/00000000-0000-4000-8000-000000000299')`,
  'missing comment SEO lookup runs',
);
check(
  missingSeo?.rows[0]?.robots === 'noindex' && missingSeo?.rows[0]?.source === 'missing',
  'an unknown comment id is a missing record, not a post page',
  JSON.stringify(missingSeo?.rows[0]),
);

for (const [label, id] of [
  ['draft', draftComment],
  ['archived', archivedComment],
  ['removed', removedComment],
  ['trashed', trashedComment],
]) {
  const hiddenSeo = await asAnon(
    db,
    `select robots, source, description from public.comment_seo_for_path('/p/cross-platform-comment/comments/${id}')`,
    `${label} comment SEO lookup runs`,
  );
  check(
    hiddenSeo?.rows[0]?.robots === 'noindex' &&
      hiddenSeo?.rows[0]?.source === 'missing' &&
      hiddenSeo?.rows[0]?.description === 'This comment does not exist.',
    `a ${label} comment never becomes indexable or leaks its body`,
    JSON.stringify(hiddenSeo?.rows[0]),
  );
}

const locations = await asAnon(
  db,
  `select loc from public.comment_sitemap_urls(1, 100) order by loc`,
  'comment sitemap lookup runs',
);
check(
  locations?.rows.length === 1 && locations.rows[0].loc === publicPath,
  'the comment sitemap contains the public permalink and no private-room permalink',
  JSON.stringify(locations?.rows),
);
const sections = await asAnon(
  db,
  `select section, urls, pages from public.comment_sitemap_sections(1000)`,
  'comment sitemap section lookup runs',
);
check(
  sections?.rows.length === 1 &&
    sections.rows[0].section === 'comments' &&
    Number(sections.rows[0].urls) === 1 &&
    Number(sections.rows[0].pages) === 1,
  'the sitemap index advertises one comment section with the correct count',
  JSON.stringify(sections?.rows),
);

const strangerRows = await as(
  db,
  nadia,
  `select id from public.comments where id in ('${publicComment}', '${privateComment}', '${draftComment}', '${archivedComment}', '${removedComment}', '${trashedComment}') order by id`,
  'a stranger reads comments through RLS',
);
check(
  strangerRows?.rows.length === 1 && strangerRows.rows[0].id === publicComment,
  'RLS hides private, draft, archived, removed and trashed comments from a stranger',
  JSON.stringify(strangerRows?.rows),
);

const recoveryRows = await as(
  db,
  rahim,
  `select id from public.comments where id = '${trashedComment}'`,
  'the comment author can still read a trashed row for recovery',
);
check(
  recoveryRows?.rows.length === 1 && recoveryRows.rows[0].id === trashedComment,
  'owner-only trashed-row access remains available to the recovery bin',
  JSON.stringify(recoveryRows?.rows),
);

const profileRows = await as(
  db,
  nadia,
  `select c.id from public.comments c join public.posts p on p.id = c.post_id
    where c.author_uid = '${rahim}' and c.status = 'published' and c.deleted_at is null`,
  'the profile comment query shape respects both RLS policies',
);
check(
  profileRows?.rows.length === 1 && profileRows.rows[0].id === publicComment,
  'the profile comments feed cannot leak a private post through its join',
  JSON.stringify(profileRows?.rows),
);

const strangerReactions = await as(
  db,
  nadia,
  `select comment_id from public.comment_reactions
    where comment_id in ('${privateComment}', '${trashedComment}') order by comment_id`,
  'a stranger cannot read reactions on private or trashed comments',
);
check(
  strangerReactions?.rows.length === 0,
  'reaction reads follow the comment lifecycle instead of exposing hidden activity',
  JSON.stringify(strangerReactions?.rows),
);

for (const [label, id] of [
  ['private', privateComment],
  ['draft', draftComment],
  ['archived', archivedComment],
  ['removed', removedComment],
  ['trashed', trashedComment],
]) {
  await expectFail(
    db,
    nadia,
    `select * from public.toggle_comment_reaction('${id}')`,
    'P0002',
    `a stranger cannot react to a ${label} comment`,
  );
}

const hiddenReactionRows = await db.query(
  `select comment_id, uid from public.comment_reactions
    where comment_id in ('${privateComment}', '${draftComment}', '${archivedComment}', '${removedComment}', '${trashedComment}')
    order by comment_id`,
);
check(
  hiddenReactionRows.rows.length === 2 &&
    hiddenReactionRows.rows.every((row) => row.uid === rahim),
  'refused reaction calls leave the hidden rows unchanged',
  JSON.stringify(hiddenReactionRows.rows),
);

const publicReaction = await as(
  db,
  nadia,
  `select * from public.toggle_comment_reaction('${publicComment}')`,
  'a member can react to a visible published comment',
);
check(
  publicReaction?.rows[0]?.reacted === true && Number(publicReaction?.rows[0]?.total) === 1,
  'the visible reaction path still writes and returns the new count',
  JSON.stringify(publicReaction?.rows),
);

const ownerReactions = await as(
  db,
  rahim,
  `select comment_id from public.comment_reactions
    where comment_id in ('${privateComment}', '${trashedComment}') order by comment_id`,
  'the author can read their own reaction during recovery',
);
check(
  ownerReactions?.rows.length === 2,
  'owner recovery retains access to their own reaction rows without exposing others',
  JSON.stringify(ownerReactions?.rows),
);

const failures = failureCount();
summary();
await db.close();
if (failures > 0) process.exit(1);
