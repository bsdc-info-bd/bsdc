/** Behavioral proof for 0221 publishing, tags and opportunity catalogs. */
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const owner = 'publishing-owner';
const member = 'publishing-member';
const other = 'publishing-other';
const articleId = '00000000-0000-4000-8000-000000000221';
const schedulerSecret = 'publishing-scheduler-secret-0123456789';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${owner}', 'publishing_owner', 'Publishing Owner', 'owner', 'active'),
    ('${member}', 'publishing_member', 'Publishing Member', 'member', 'active'),
    ('${other}', 'publishing_other', 'Publishing Other', 'member', 'active');
  insert into public.tags (slug, label_en, label_bn) values
    ('loop-a', 'Loop A', ''), ('loop-b', 'Loop B', '');
  insert into public.tag_aliases (alias_slug, preferred_slug, created_by) values
    ('loop-a', 'loop-b', '${owner}'), ('loop-b', 'loop-a', '${owner}');
`);

await expectFail(
  db,
  member,
  `select public.save_article(
     null, 'publishing-proof',
     jsonb_build_object('title', 'Publishing proof', 'body', 'A useful body', 'status', 'published'),
     array['bad tag'], null
   )`,
  '22023',
  'invalid tag syntax is rejected before publishing',
);
let result;
const created = await db.query(`select id from public.posts where slug = 'publishing-proof'`);
check(created.rows.length === 0, 'invalid tag input is rejected without creating a partial article');

result = await as(
  db,
  owner,
  `select public.create_tag_alias('reactjs', 'react') as result`,
  'the owner creates the React alias',
);
check(result?.rows[0]?.result === true, 'the React alias is available to publishers');
result = await as(
  db,
  member,
  `select public.save_article(
     null, 'publishing-proof',
     jsonb_build_object('title', 'Publishing proof', 'body', 'A useful body', 'status', 'published'),
     array['ReactJS'], null
   ) as result`,
  'a member publishes with a resolved tag alias',
);
const saved = result?.rows[0]?.result;
check(
  saved?.status === 'published' && JSON.stringify(saved?.tags) === JSON.stringify(['react']),
  'publishing resolves the alias and returns the preferred tag',
  JSON.stringify(saved),
);
const savedId = saved?.id ?? articleId;

result = await as(
  db,
  member,
  `select public.save_article(
     '${savedId}', null, jsonb_build_object('title', 'Updated publishing proof'), null, null
   ) as result`,
  'an edit omits the tag list',
);
check(
  JSON.stringify(result?.rows[0]?.result?.tags) === JSON.stringify(['react']),
  'an omitted tag list preserves existing tags',
  JSON.stringify(result?.rows),
);
result = await as(
  db,
  member,
  `select public.save_article('${savedId}', null, '{}'::jsonb, array[]::text[], null) as result`,
  'an edit explicitly clears the tag list',
);
check(
  Array.isArray(result?.rows[0]?.result?.tags) && result.rows[0].result.tags.length === 0,
  'an explicit empty tag array clears tags',
  JSON.stringify(result?.rows),
);
await expectFail(
  db,
  member,
  `select public.save_article('${savedId}', null, '{}'::jsonb, array['bad tag'], null)`,
  '22023',
  'invalid tag syntax is rejected atomically',
);
await expectFail(
  db,
  member,
  `select public.save_article('${savedId}', null, '{}'::jsonb, array['loop-a'], null)`,
  '22023',
  'an unresolvable alias cycle is rejected',
);
await expectFail(
  db,
  other,
  `select public.save_article('${savedId}', null, jsonb_build_object('title', 'Stolen title'), null, null)`,
  '42501',
  'another member cannot edit the article',
);
await expectFail(
  db,
  '',
  `select public.save_article(null, 'anonymous-proof', jsonb_build_object('title', 'Nope', 'body', 'Nope'), null, null)`,
  '42501',
  'an empty subject cannot publish',
);
const anonPrivilege = await db.query(`
  select has_function_privilege('anon', 'public.save_article(uuid,text,jsonb,text[],timestamptz)', 'execute') as allowed
`);
check(anonPrivilege.rows[0]?.allowed === false, 'the anonymous role has no save_article execute grant');

// Scheduling through the same atomic write path keeps the article a draft.
const future = new Date(Date.now() + 86_400_000).toISOString();
result = await as(
  db,
  member,
  `select public.save_article(
     null, 'scheduled-publishing-proof',
     jsonb_build_object('title', 'Scheduled publishing proof', 'body', 'Body', 'scheduledFor', '${future}'),
     null, null
   ) as result`,
  'a member schedules an article through save_article',
);
check(result?.rows[0]?.result?.status === 'draft', 'a future schedule forces draft status');
const scheduledId = result?.rows[0]?.result?.id;
await db.exec(`insert into bsdc.push_settings (name, value) values ('flush_secret', '${schedulerSecret}') on conflict (name) do update set value = excluded.value`);
result = await asAnon(
  db,
  `select public.release_scheduled_articles('${schedulerSecret}', '${new Date(Date.now() + 172_800_000).toISOString()}') as result`,
  'the scheduler releases the saved article',
);
check(result?.rows[0]?.result === 1 && scheduledId !== undefined, 'the scheduled article is released once');

// Podcast and classified writes use the caller's identity, not a supplied owner.
result = await as(
  db,
  member,
  `insert into public.podcasts (slug, owner_uid, title, feed_url, is_published)
   values ('publishing-podcast', '${member}', 'Publishing Podcast', 'https://example.com/feed.xml', true)
   returning id`,
  'a member creates a published podcast',
);
const podcastId = result?.rows[0]?.id;
check(Boolean(podcastId), 'podcast insertion returns an id', JSON.stringify(result?.rows));
result = await as(
  db,
  member,
  `insert into public.podcast_episodes (podcast_id, slug, title, audio_url, published_at)
   values ('${podcastId}', 'first-episode', 'First Episode', 'https://example.com/episode.mp3', now())
   returning id`,
  'the podcast owner creates an episode',
);
check(Boolean(result?.rows[0]?.id), 'episode insertion returns an id');
result = await as(
  db,
  member,
  `insert into public.classifieds (slug, owner_uid, title, category, price, status)
   values ('publishing-classified', '${member}', 'Housing for proof', 'housing', 1000, 'open')
   returning id`,
  'a member creates an open classified',
);
const classifiedId = result?.rows[0]?.id;
check(Boolean(classifiedId), 'classified insertion returns an id');
await expectFail(
  db,
  member,
  `insert into public.podcasts (slug, owner_uid, title) values ('stolen-podcast', '${other}', 'Stolen')`,
  '42501',
  'a member cannot create a podcast for another owner',
);
const publicCatalog = await asAnon(
  db,
  `select (select count(*)::integer from public.podcasts where slug = 'publishing-podcast') as podcasts,
          (select count(*)::integer from public.classifieds where slug = 'publishing-classified') as classifieds`,
  'anonymous readers see published opportunities',
);
check(
  publicCatalog?.rows[0]?.podcasts === 1 && publicCatalog.rows[0]?.classifieds === 1,
  'published podcast and open classified rows are anonymous-readable',
  JSON.stringify(publicCatalog?.rows),
);
const privateCatalog = await asAnon(
  db,
  `select count(*)::integer as count from public.podcasts where slug = 'stolen-podcast'`,
  'anonymous read of a refused podcast row',
);
check(privateCatalog?.rows[0]?.count === 0, 'a refused podcast row does not exist');

const rls = await db.query(`
  select tablename, rowsecurity from pg_tables
  where schemaname = 'public' and tablename in ('podcasts', 'podcast_episodes', 'classifieds')
`);
check(rls.rows.length === 3 && rls.rows.every((row) => row.rowsecurity), 'all opportunity tables have RLS enabled');

const failures = summary();
if (failures !== failureCount() || failures > 0) process.exitCode = 1;
await db.close();
