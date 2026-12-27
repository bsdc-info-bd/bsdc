/** Behavioral proof for 0220: multi-reactions, feeds and threaded reads. */
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const author = 'forem-author';
const member = 'forem-member';
const postId = '00000000-0000-4000-8000-000000000220';
const privatePostId = '00000000-0000-4000-8000-000000000221';
const parentId = '00000000-0000-4000-8000-000000000222';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${author}', 'forem_author', 'Forem Author', 'member', 'active'),
    ('${member}', 'forem_member', 'Forem Member', 'member', 'active');
  insert into public.posts
    (id, author_uid, slug, kind, status, visibility, title, body, language, published_at)
  values
    ('${postId}', '${author}', 'forem-public-article', 'article', 'published', 'public',
     'Forem public article', 'A public article body', 'en', now()),
    ('${privatePostId}', '${author}', 'forem-private-article', 'article', 'published', 'private',
     'Forem private article', 'A private article body', 'en', now());
  insert into public.post_tags (post_id, tag_slug) values ('${postId}', 'react');
  insert into public.comments (id, post_id, author_uid, body, status)
  values ('${parentId}', '${postId}', '${author}', 'Parent comment', 'published');
`);

let result = await as(
  db,
  member,
  `select public.set_post_reaction('${postId}', 'like') as result`,
  'a member adds the like reaction',
);
check(result?.rows[0]?.result?.total === 1, 'the first reaction has total one', JSON.stringify(result?.rows));

result = await as(
  db,
  member,
  `select public.set_post_reaction('${postId}', 'fire') as result`,
  'the same member adds a different reaction kind',
);
check(
  result?.rows[0]?.result?.total === 2 &&
    JSON.stringify(result?.rows[0]?.result?.viewerReactions) === JSON.stringify(['like', 'fire']),
  'multiple kinds are retained and total counts reaction rows',
  JSON.stringify(result?.rows),
);
const rawPostRows = await db.query(
  `select reaction::text as reaction from public.post_reactions
   where post_id = '${postId}' and uid = '${member}' order by reaction::text`,
);
check(
  rawPostRows.rows.length === 2 &&
    rawPostRows.rows.map((row) => row.reaction).sort().join(',') === 'fire,like',
  'the raw reaction table contains one row per member and kind',
  JSON.stringify(rawPostRows.rows),
);

result = await as(
  db,
  member,
  `select public.post_reaction_summary('${postId}') as result`,
  'the member reads the complete reaction summary',
);
const summaryRow = result?.rows[0]?.result;
check(
  summaryRow?.total === 2 && summaryRow?.counts?.like === 1 && summaryRow?.counts?.fire === 1 &&
    summaryRow?.viewerReactions?.length === 2,
  'summary total and per-kind counts agree',
  JSON.stringify(summaryRow),
);
const storedPost = await db.query(`select likes_count from public.posts where id = '${postId}'`);
check(storedPost.rows[0]?.likes_count === 2, 'the stored post counter uses the same row-count semantics');

result = await as(
  db,
  member,
  `select * from public.post_interaction_state(array['${postId}']::uuid[])`,
  'the legacy batch state remains row-shaped',
);
check(
  result?.rows.length === 1 && result.rows[0]?.reaction === 'like',
  'legacy state returns one deterministic primary reaction without duplicate post rows',
  JSON.stringify(result?.rows),
);

result = await asAnon(
  db,
  `select public.post_reaction_summary('${postId}') as result`,
  'anonymous readers can read public reaction counts',
);
check(
  result?.rows[0]?.result?.total === 2 && result.rows[0].result.viewerReactions.length === 0,
  'anonymous summaries contain counts but no viewer identity',
  JSON.stringify(result?.rows),
);

const privateGuest = await asAnon(
  db,
  `select public.post_reaction_summary('${privatePostId}') as result`,
  'anonymous private-post summary lookup',
);
check(privateGuest?.rows[0]?.result === null, 'private post reactions are not exposed anonymously');
const privateMember = await as(
  db,
  member,
  `select public.post_reaction_summary('${privatePostId}') as result`,
  'non-author private-post summary lookup',
);
check(privateMember?.rows[0]?.result === null, 'a non-author cannot read private post reactions');

// The legacy batch RPC must not become a side door around post visibility.
await as(
  db,
  author,
  `select public.set_post_reaction('${privatePostId}', 'like') as result`,
  'the private-post author creates a reaction for the batch-state privacy proof',
);
const privateGuestState = await asAnon(
  db,
  `select * from public.post_interaction_state(array['${privatePostId}']::uuid[])`,
  'anonymous batch-state lookup for a private post',
);
check(privateGuestState?.rows.length === 0, 'anonymous batch state hides unreadable posts', JSON.stringify(privateGuestState?.rows));
const privateMemberState = await as(
  db,
  member,
  `select * from public.post_interaction_state(array['${privatePostId}']::uuid[])`,
  'member batch-state lookup for a private post',
);
check(privateMemberState?.rows.length === 0, 'a non-author batch state hides unreadable posts', JSON.stringify(privateMemberState?.rows));
const privateAuthorState = await as(
  db,
  author,
  `select * from public.post_interaction_state(array['${privatePostId}']::uuid[])`,
  'author batch-state lookup for a private post',
);
check(
  privateAuthorState?.rows.length === 1 && privateAuthorState.rows[0]?.reaction === 'like',
  'the author retains the readable private-post reaction state',
  JSON.stringify(privateAuthorState?.rows),
);

result = await as(
  db,
  member,
  `select * from public.toggle_reaction('${postId}', 'like')`,
  'the legacy post toggle removes the requested kind',
);
check(
  result?.rows[0]?.reacted === false && result.rows[0]?.total === 1,
  'legacy removal preserves the unrelated fire kind',
  JSON.stringify(result?.rows),
);
result = await as(
  db,
  member,
  `select public.post_reaction_summary('${postId}') as result`,
  'summary after legacy kind removal',
);
check(
  result?.rows[0]?.result?.total === 1 && result.rows[0].result.counts?.fire === 1 &&
    !result.rows[0].result.counts?.like,
  'the remaining reaction and counter stay synchronized',
  JSON.stringify(result?.rows),
);
const rawAfterLegacyRemoval = await db.query(
  `select reaction::text as reaction from public.post_reactions
   where post_id = '${postId}' and uid = '${member}'`,
);
check(
  rawAfterLegacyRemoval.rows.length === 1 && rawAfterLegacyRemoval.rows[0]?.reaction === 'fire',
  'legacy removal deletes only the requested raw row',
  JSON.stringify(rawAfterLegacyRemoval.rows),
);

// Restore a multi-set, then prove the legacy switch still works for old clients.
await as(db, member, `select public.set_post_reaction('${postId}', 'like') as result`, 'restore like for legacy switch proof');
result = await as(
  db,
  member,
  `select * from public.toggle_reaction('${postId}', 'celebrate')`,
  'the legacy toggle switches to a new kind',
);
check(
  result?.rows[0]?.reacted === true && result.rows[0]?.reaction === 'celebrate' && result.rows[0]?.total === 1,
  'a legacy client can still switch to one kind',
  JSON.stringify(result?.rows),
);
const rawAfterLegacySwitch = await db.query(
  `select reaction::text as reaction from public.post_reactions
   where post_id = '${postId}' and uid = '${member}'`,
);
check(
  rawAfterLegacySwitch.rows.length === 1 && rawAfterLegacySwitch.rows[0]?.reaction === 'celebrate',
  'the legacy switch leaves exactly one raw reaction row',
  JSON.stringify(rawAfterLegacySwitch.rows),
);

result = await as(
  db,
  member,
  `select public.set_comment_reaction('${parentId}', 'like') as result`,
  'a member reacts to a comment',
);
check(result?.rows[0]?.result?.total === 1, 'the first comment reaction is counted');
await as(db, member, `select public.set_comment_reaction('${parentId}', 'fire') as result`, 'a member adds another comment reaction kind');
result = await as(
  db,
  member,
  `select public.comment_reaction_summary('${parentId}') as result`,
  'the comment summary exposes both kinds',
);
check(
  result?.rows[0]?.result?.total === 2 && result.rows[0].result.counts?.fire === 1,
  'comment totals count reaction rows too',
  JSON.stringify(result?.rows),
);
const rawCommentRows = await db.query(
  `select reaction::text as reaction from public.comment_reactions
   where comment_id = '${parentId}' and uid = '${member}' order by reaction::text`,
);
check(
  rawCommentRows.rows.length === 2 &&
    rawCommentRows.rows.map((row) => row.reaction).sort().join(',') === 'fire,like',
  'comment reactions also use one raw row per member and kind',
  JSON.stringify(rawCommentRows.rows),
);
result = await as(
  db,
  member,
  `select * from public.toggle_comment_reaction('${parentId}')`,
  'the legacy comment toggle turns the set off',
);
check(
  result?.rows[0]?.reacted === false && result.rows[0]?.total === 0,
  'the old comment control clears its legacy reaction set',
  JSON.stringify(result?.rows),
);
const rawCommentsAfterToggle = await db.query(
  `select reaction::text as reaction from public.comment_reactions
   where comment_id = '${parentId}' and uid = '${member}'`,
);
check(rawCommentsAfterToggle.rows.length === 0, 'the legacy comment toggle removes all raw rows', JSON.stringify(rawCommentsAfterToggle.rows));

result = await as(
  db,
  member,
  `select public.toggle_reading_list('${postId}') as result`,
  'a member adds an article to the reading list',
);
check(result?.rows[0]?.result === true, 'reading-list insertion returns true');
result = await as(
  db,
  member,
  `select public.my_reading_list(10) as result`,
  'the member reads their reading list',
);
check(
  Array.isArray(result?.rows[0]?.result) && result.rows[0].result.some((item) => item.id === postId),
  'the reading list contains the saved article',
  JSON.stringify(result?.rows),
);
await as(db, member, `select public.toggle_reading_list('${postId}') as result`, 'remove the reading-list entry');

result = await as(
  db,
  member,
  `select public.create_threaded_comment('${postId}', '${parentId}', 'A nested reply') as result`,
  'a member creates a threaded reply',
);
check(
  result?.rows[0]?.result?.parentId === parentId && result.rows[0].result?.depth === 1,
  'the reply retains its parent and computed depth',
  JSON.stringify(result?.rows),
);
const comments = await asAnon(
  db,
  `select public.forem_comments('${postId}', 100) as result`,
  'anonymous readers load the public comment thread',
);
check(
  Array.isArray(comments?.rows[0]?.result) && comments.rows[0].result.length === 2,
  'the threaded comment feed includes parent and reply',
  JSON.stringify(comments?.rows),
);
await expectFail(
  db,
  member,
  `select public.create_threaded_comment('${privatePostId}', null, 'not allowed')`,
  'P0002',
  'a member cannot comment on an unreadable private post',
);

const feed = await asAnon(
  db,
  `select public.forem_feed('latest', 10, null, null, null, null) as result`,
  'anonymous readers load the latest article feed',
);
check(
  Array.isArray(feed?.rows[0]?.result) && feed.rows[0].result.some((item) => item.id === postId) &&
    !feed.rows[0].result.some((item) => item.id === privatePostId),
  'the feed includes public articles and excludes private articles',
  JSON.stringify(feed?.rows),
);

const failures = summary();
if (failures !== failureCount() || failures > 0) process.exitCode = 1;
await db.close();
