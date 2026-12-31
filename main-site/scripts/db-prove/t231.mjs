/**
 * 0231: seo_entity_for_path carries full bodies for the crawlable shell.
 *
 * The edge serves every record page with a server-rendered article shell;
 * before this migration that shell held only the meta description (the RPC
 * clipped bodies at 8000 chars and descriptions at 300–400). 0231 raises the
 * body caps to the columns' own limits under a new `body` key while the
 * `description` clip — the meta/JSON-LD text — stays exactly as it was.
 * This harness seeds a 15000-char post body and a 9000-char job description
 * (both past the old 8000 cap) plus a 5000-char project description, and
 * proves the full text reaches the edge while the clipped description does not grow.
 */
import { asAnon, asOwner, check, makeDb, summary } from './lib.mjs';

const owner = 'dddd2310-3333-4333-8333-000000000231';
const db = await makeDb();

const postBody = 'x'.repeat(14990) + 'ENDMARKER9'; // 15000 chars, past the old 8000 cap
const jobBody = 'jobbody '.repeat(1125); // 9000 chars
const projectBody = 'projbody '.repeat(556); // 5004 chars

await asOwner(
  db,
  `
  insert into public.profiles (uid, username, display_name, bio, skills)
  values ('${owner}', 'ada231', 'Ada Fullbody', 'Builds the web.', array['TypeScript']);

  insert into public.posts (author_uid, kind, status, visibility, slug, title, body, excerpt, language, published_at)
  values ('${owner}', 'article', 'published', 'public', 'full-body-post', 'Full Body Post',
          '${postBody}', 'A short summary.', 'en', now());

  insert into public.jobs (slug, title, company, description, job_type, work_mode, level, city, country,
                           salary_min, salary_max, salary_currency, salary_period, skills, status, poster_uid, published_at)
  values ('full-body-job', 'Full Body Job', 'Acme Ltd', '${jobBody}', 'full_time', 'remote', 'mid', '', 'BD',
          60000, 90000, 'BDT', 'month', array['React'], 'open', '${owner}', now());

  insert into public.projects (slug, name, tagline, description, repo_url, demo_url, tech, license, owner_uid)
  values ('full-body-project', 'Full Body Project', 'A project', '${projectBody}',
          'https://github.com/example/full-body-project', '', array['TypeScript'], 'MIT', '${owner}');
  `,
);

const post = await asAnon(
  db,
  `select public.seo_entity_for_path('/p/full-body-post') as entity`,
  'anon reads the long post entity',
);
const postEntity = post?.rows[0]?.entity;
check(
  typeof postEntity?.body === 'string' && postEntity.body.length === 15000,
  'post body reaches the edge in full (15000 chars, past the old 8000 cap)',
  String(postEntity?.body?.length),
);
check(
  typeof postEntity?.body === 'string' && postEntity.body.endsWith('ENDMARKER9'),
  'post body tail survives (no silent truncation)',
);
check(
  typeof postEntity?.description === 'string' && postEntity.description.length < 400,
  'post description clip is unchanged for meta/JSON-LD',
  String(postEntity?.description?.length),
);

const job = await asAnon(
  db,
  `select public.seo_entity_for_path('/jobs/full-body-job') as entity`,
  'anon reads the long job entity',
);
const jobEntity = job?.rows[0]?.entity;
check(
  typeof jobEntity?.body === 'string' && jobEntity.body.length === 9000,
  'job body reaches the edge in full (9000 chars)',
  String(jobEntity?.body?.length),
);
check(
  typeof jobEntity?.description === 'string' && jobEntity.description.length < 500,
  'job description clip is unchanged',
  String(jobEntity?.description?.length),
);

const project = await asAnon(
  db,
  `select public.seo_entity_for_path('/projects/full-body-project') as entity`,
  'anon reads the project entity with its new body',
);
const projectEntity = project?.rows[0]?.entity;
check(projectEntity?.kind === 'project', 'entity kind is project', JSON.stringify(projectEntity));
check(
  typeof projectEntity?.body === 'string' && projectEntity.body.length === 5004,
  'project body was added at full length',
  String(projectEntity?.body?.length),
);

process.exitCode = summary() > 0 ? 1 : 0;
