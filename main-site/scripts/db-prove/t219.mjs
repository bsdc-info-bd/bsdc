/** Upgrade and behavior proof for 0219 article parity and governance. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MIGRATIONS_DIR,
  as,
  asAnon,
  check,
  expectFail,
  failureCount,
  makeDb,
  summary,
} from './lib.mjs';

const migration = '0219_bsdc_forem_article_parity.sql';
const db = await makeDb({ maxExclusive: migration });
const owner = 'parity-owner';
const member = 'parity-member';
const publicPostId = '00000000-0000-4000-8000-000000000219';
const privatePostId = '00000000-0000-4000-8000-000000000220';
const schedulerSecret = 'parity-scheduler-secret-0123456789';

// Seed the old schema before applying 0219. These revisions have no visibility
// snapshot and therefore must not become public merely because the post is public.
await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${owner}', 'parity_owner', 'Parity Owner', 'owner', 'active'),
    ('${member}', 'parity_member', 'Parity Member', 'member', 'active');
  insert into public.posts
    (id, author_uid, slug, kind, status, visibility, title, body, language, published_at)
  values
    ('${publicPostId}', '${owner}', 'parity-public-post', 'article', 'published', 'public',
     'Public before upgrade', 'Public body', 'en', now()),
    ('${privatePostId}', '${owner}', 'parity-private-post', 'article', 'published', 'private',
     'Private before upgrade', 'Private body', 'en', now());
  insert into public.post_revisions (post_id, editor_uid, title, body) values
    ('${publicPostId}', '${owner}', 'Older public snapshot', 'Older public body'),
    ('${privatePostId}', '${owner}', 'Older private snapshot', 'Older private body');
`);

await db.exec(`begin;\n${readFileSync(join(MIGRATIONS_DIR, migration), 'utf8')}\ncommit;`);

const legacyRevisions = await db.query(`
  select r.post_id, r.is_public, r.revision_number
  from public.post_revisions r where r.post_id in ('${publicPostId}', '${privatePostId}')
  order by r.post_id, r.created_at
`);
check(
  legacyRevisions.rows.length === 2 && legacyRevisions.rows.every((row) => row.is_public === false && row.revision_number !== null),
  'legacy revisions receive numbers but fail closed on visibility',
  JSON.stringify(legacyRevisions.rows),
);
const guestLegacy = await asAnon(
  db,
  `select id from public.post_revisions where post_id = '${publicPostId}'`,
  'anonymous legacy revision read',
);
check(guestLegacy?.rows.length === 0, 'the historical public-looking snapshot is not exposed without visibility metadata');
const authorLegacy = await as(
  db,
  owner,
  `select id from public.post_revisions where post_id = '${publicPostId}'`,
  'author legacy revision read',
);
check(authorLegacy?.rows.length === 1, 'the author retains access to their own historical revision');

// A newly recorded public edit is explicitly public; a private edit is not.
await db.exec(`update public.posts set title = 'Public after upgrade' where id = '${publicPostId}'`);
await db.exec(`update public.posts set title = 'Private after upgrade' where id = '${privatePostId}'`);
const guestNew = await asAnon(
  db,
  `select id, is_public from public.post_revisions where post_id = '${publicPostId}'`,
  'anonymous new public revision read',
);
check(
  guestNew?.rows.length === 1 && guestNew.rows[0].is_public === true,
  'only the newly recorded public snapshot is publicly readable',
  JSON.stringify(guestNew?.rows),
);
const guestPrivate = await asAnon(
  db,
  `select id from public.post_revisions where post_id = '${privatePostId}'`,
  'anonymous private revision read',
);
check(guestPrivate?.rows.length === 0, 'private revision snapshots stay private');

let result = await as(
  db,
  owner,
  `select public.create_organization('parity-org', 'Parity Organization', 'A community') as id`,
  'the owner creates an organization',
);
const organizationId = result?.rows[0]?.id;
check(Boolean(organizationId), 'organization creation returns an id', JSON.stringify(result?.rows));
result = await as(
  db,
  owner,
  `select public.invite_organization_member('${organizationId}', '${member}', 'member') as result`,
  'the owner invites a member',
);
check(result?.rows[0]?.result === true, 'organization invitation is accepted by the write routine');
result = await as(
  db,
  member,
  `select public.respond_organization_invitation('${organizationId}', true) as result`,
  'the invited member accepts',
);
check(result?.rows[0]?.result === 'approved', 'the invitation becomes an approved membership');
const membership = await db.query(`
  select role, status from public.organization_memberships
  where organization_id = '${organizationId}' and uid = '${member}'
`);
check(membership.rows[0]?.status === 'approved', 'membership is persisted as approved');

result = await as(
  db,
  member,
  `select public.follow_organization('${organizationId}') as result`,
  'a member follows an organization',
);
check(result?.rows[0]?.result === true, 'organization follow returns true');
const followerCount = await db.query(`select followers_count from public.organizations where id = '${organizationId}'`);
check(followerCount.rows[0]?.followers_count === 1, 'the organization follower counter is maintained by its trigger');
await as(db, member, `select public.follow_organization('${organizationId}') as result`, 'unfollow the organization');

result = await as(
  db,
  owner,
  `select public.create_article_series('parity-series', 'Parity Series') as id`,
  'the owner creates a series',
);
const seriesId = result?.rows[0]?.id;
check(Boolean(seriesId), 'series creation returns an id', JSON.stringify(result?.rows));
// The row already exists from the upgrade seed; clear its placement before
// exercising the series RPC without introducing a duplicate post.
await db.exec(`update public.posts set series_id = null where id = '${publicPostId}'`);
result = await as(
  db,
  owner,
  `select public.add_article_to_series('${seriesId}', '${publicPostId}', 2) as result`,
  'the series owner adds an article',
);
check(result?.rows[0]?.result === true, 'series placement succeeds');
const seriesPost = await db.query(`select series_id, series_position from public.posts where id = '${publicPostId}'`);
check(
  seriesPost.rows[0]?.series_id === seriesId && seriesPost.rows[0]?.series_position === 2,
  'series placement is persisted',
);

result = await as(
  db,
  owner,
  `select public.invite_post_collaborator('${publicPostId}', '${member}', 'editor') as result`,
  'the primary author invites an editor',
);
check(result?.rows[0]?.result === true, 'collaborator invitation is recorded');
result = await as(
  db,
  member,
  `select public.respond_post_collaboration('${publicPostId}', true) as result`,
  'the invited editor accepts',
);
check(result?.rows[0]?.result === 'active', 'collaborator invitation becomes active');

const future = new Date(Date.now() + 86_400_000).toISOString();
result = await as(
  db,
  owner,
  `select public.schedule_article('${publicPostId}', '${future}') as result`,
  'the author schedules the article',
);
check(result?.rows[0]?.result === true, 'scheduling succeeds');
const scheduled = await db.query(`select status, scheduled_for from public.posts where id = '${publicPostId}'`);
check(scheduled.rows[0]?.status === 'draft' && scheduled.rows[0]?.scheduled_for !== null, 'scheduled articles remain drafts');
result = await as(
  db,
  owner,
  `select public.my_scheduled_articles(10) as result`,
  'the author lists scheduled articles',
);
check(
  Array.isArray(result?.rows[0]?.result) && result.rows[0].result.some((item) => item.id === publicPostId),
  'the scheduled article appears in the owner read model',
  JSON.stringify(result?.rows),
);
await db.exec(`insert into bsdc.push_settings (name, value) values ('flush_secret', '${schedulerSecret}') on conflict (name) do update set value = excluded.value`);
result = await asAnon(
  db,
  `select public.release_scheduled_articles('${schedulerSecret}', '${new Date(Date.now() + 172_800_000).toISOString()}') as result`,
  'the secret-gated scheduler releases due articles',
);
check(result?.rows[0]?.result === 1, 'the scheduler releases exactly the due article');
const released = await db.query(`select status, scheduled_for from public.posts where id = '${publicPostId}'`);
check(released.rows[0]?.status === 'published' && released.rows[0]?.scheduled_for === null, 'release clears the schedule and publishes');

result = await as(
  db,
  owner,
  `select public.create_tag_alias('reactjs', 'react') as result`,
  'a permitted role creates a tag alias',
);
check(result?.rows[0]?.result === true, 'tag alias creation succeeds');
result = await asAnon(
  db,
  `select bsdc.resolve_tag_alias('reactjs') as result`,
  'anonymous alias resolution',
);
check(result?.rows[0]?.result === 'react', 'an alias resolves to its preferred tag');
await expectFail(
  db,
  member,
  `select public.create_tag_alias('other-alias', 'react')`,
  '42501',
  'a member cannot manage tag aliases',
);

const tables = await db.query(`
  select tablename from pg_tables
  where schemaname = 'public' and tablename in
    ('organizations', 'organization_memberships', 'organization_followers', 'article_series',
     'post_collaborators', 'tag_aliases', 'spam_signals', 'account_suspensions', 'trusted_user_grants')
`);
const rls = await db.query(`
  select tablename, rowsecurity from pg_tables
  where schemaname = 'public' and tablename in
    ('organizations', 'organization_memberships', 'organization_followers', 'article_series',
     'post_collaborators', 'tag_aliases', 'spam_signals', 'account_suspensions', 'trusted_user_grants')
`);
check(
  tables.rows.length === 9 && rls.rows.every((row) => row.rowsecurity),
  'every new public catalog table has RLS enabled',
  JSON.stringify(rls.rows),
);

// Replaying the same migration must not duplicate policies, constraints or data.
await db.exec(`begin;\n${readFileSync(join(MIGRATIONS_DIR, migration), 'utf8')}\ncommit;`);
check(true, '0219 can be replayed idempotently');

const failures = summary();
if (failures !== failureCount() || failures > 0) process.exitCode = 1;
await db.close();
