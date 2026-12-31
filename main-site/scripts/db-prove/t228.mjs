/**
 * 0228: the Knowledge Graph entity feed and the IndexNow queue.
 *
 * `seo_for_path` tells a crawler the title; this harness proves the second
 * function tells it the entity — a post with its author and tags, a job with
 * its salary — and that a record which is not public answers null rather
 * than leaking its fields. It also proves the queue: publishing a post
 * enqueues its URL exactly once, the pending RPC hands it to the edge, and
 * marking it sent takes it off the list.
 */
import { asAnon, asOwner, check, makeDb, summary } from './lib.mjs';

const owner = 'dddd2280-3333-4333-8333-000000000228';
const db = await makeDb();

await asOwner(
  db,
  `
  insert into public.profiles (uid, username, display_name, bio, skills)
  values ('${owner}', 'ada228', 'Ada Edge', 'Builds the web.', array['TypeScript','React']);

  insert into public.tags (slug, label_en, description, posts_count)
  values ('testing', 'Testing', 'Proofs and harnesses.', 1)
  on conflict (slug) do nothing;

  insert into public.posts (author_uid, kind, status, visibility, slug, title, body, excerpt, language, published_at)
  values ('${owner}', 'article', 'published', 'public', 'edge-seo-post', 'Edge SEO, Explained',
          'The full body of the post.', 'A short summary.', 'en', now()),
         ('${owner}', 'post', 'draft', 'public', 'edge-seo-draft', 'Draft', 'Body.', 'Summary.', 'en', null),
         ('${owner}', 'post', 'published', 'private', 'edge-seo-private', 'Private', 'Body.', 'Summary.', 'en', now());

  insert into public.post_tags (post_id, tag_slug)
  select id, 'testing' from public.posts where slug = 'edge-seo-post';

  insert into public.jobs (slug, title, company, description, job_type, work_mode, level, city, country,
                           salary_min, salary_max, salary_currency, salary_period, skills, status, poster_uid, published_at)
  values ('react-developer', 'React Developer', 'Acme Ltd', 'Build interfaces.', 'full_time', 'remote', 'mid', '', 'BD',
          60000, 90000, 'BDT', 'month', array['React'], 'open', '${owner}', now()),
         ('closed-role', 'Closed Role', 'Acme Ltd', 'Gone.', 'contract', 'remote', 'senior', '', 'BD',
          null, null, 'BDT', 'month', array[]::text[], 'closed', '${owner}', now());
  `,
);

const post = await asAnon(
  db,
  `select public.seo_entity_for_path('/p/edge-seo-post') as entity`,
  'anon reads the post entity',
);
const entity = post?.rows[0]?.entity;
check(entity?.kind === 'post', 'entity kind is post', JSON.stringify(entity));
check(entity?.post_kind === 'article', 'post_kind reaches the edge', entity?.post_kind);
check(entity?.author_username === 'ada228', 'author username present', entity?.author_username);
check(
  Array.isArray(entity?.tags) && entity.tags.includes('testing'),
  'tags present',
  JSON.stringify(entity?.tags),
);
check(entity?.published_at !== null && entity?.published_at !== undefined, 'published_at present');

const draft = await asAnon(
  db,
  `select public.seo_entity_for_path('/p/edge-seo-draft') as entity`,
  'anon asks for a draft entity',
);
check(draft?.rows[0]?.entity === null, 'a draft post answers null, not its fields');

const priv = await asAnon(
  db,
  `select public.seo_entity_for_path('/p/edge-seo-private') as entity`,
  'anon asks for a private entity',
);
check(priv?.rows[0]?.entity === null, 'a private post answers null');

const job = await asAnon(
  db,
  `select public.seo_entity_for_path('/jobs/react-developer') as entity`,
  'anon reads the job entity',
);
const jobEntity = job?.rows[0]?.entity;
check(jobEntity?.kind === 'job', 'entity kind is job', JSON.stringify(jobEntity));
check(
  Number(jobEntity?.salary_min) === 60000,
  'salary_min reaches the edge',
  jobEntity?.salary_min,
);
check(jobEntity?.work_mode === 'remote', 'work_mode reaches the edge', jobEntity?.work_mode);

const closed = await asAnon(
  db,
  `select public.seo_entity_for_path('/jobs/closed-role') as entity`,
  'anon asks for a closed job entity',
);
check(closed?.rows[0]?.entity === null, 'a closed job answers null');

const profile = await asAnon(
  db,
  `select public.seo_entity_for_path('/@ada228') as entity`,
  'anon reads the profile entity',
);
const profileEntity = profile?.rows[0]?.entity;
check(profileEntity?.kind === 'profile', 'entity kind is profile', JSON.stringify(profileEntity));
check(
  Array.isArray(profileEntity?.skills) && profileEntity.skills.includes('TypeScript'),
  'skills reach the edge',
);

// The queue: publishing the post above must have enqueued exactly its URL.
const queued = await db.query(
  `select url, source from public.indexnow_queue where url = '/p/edge-seo-post'`,
);
check(
  queued.rows.length === 1,
  'publishing enqueued the post URL once',
  String(queued.rows.length),
);
check(
  queued.rows[0]?.source === 'posts',
  'queue row names its source table',
  queued.rows[0]?.source,
);

const pending = await asAnon(db, `select * from public.indexnow_pending(10)`, 'anon lists pending');
check(
  (pending?.rows ?? []).some((row) => row.url === '/p/edge-seo-post'),
  'pending list contains the post URL',
);

const pendingId = pending?.rows.find((row) => row.url === '/p/edge-seo-post')?.id;
await asAnon(
  db,
  `select public.indexnow_mark_sent(array[${pendingId}]::bigint[], true)`,
  'anon marks the row sent',
);
const after = await asAnon(
  db,
  `select * from public.indexnow_pending(10)`,
  'anon lists pending again',
);
check(
  !(after?.rows ?? []).some((row) => row.url === '/p/edge-seo-post'),
  'a sent row leaves the pending list',
);

process.exitCode = summary() > 0 ? 1 : 0;
