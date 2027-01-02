/**
 * 0234: feed_candidates paginates on a composite (published_at, id) keyset
 * cursor, so pages partition the feed exactly across timestamp ties.
 *
 * Six published posts: three share one instant (the tie), one post was
 * created early but published late (its sort instant is published_at, not
 * created_at), and the oldest post carries the largest id (time is primary,
 * id only breaks ties).
 * Paging two at a time must return every post exactly once, in
 * (instant desc, id desc) order — the old `published_at < cursor` filter
 * duplicated or skipped the tie group at the page boundary.
 */
import { MIGRATIONS_DIR, asAnon, asOwner, check, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const author = 't234-author';
const uid = 't234-reader';

const post = (suffix, slug, publishedAt, createdAt) => `
  insert into public.posts
    (id, author_uid, kind, status, visibility, slug, title, body, excerpt, language, published_at, created_at)
  values
    ('00000000-0000-4000-8000-0000000002${suffix}', '${author}', 'article', 'published', 'public',
     '${slug}', '${slug}', 'body of ${slug}', 'excerpt of ${slug}', 'en',
     ${publishedAt === null ? 'null' : `'${publishedAt}'`}, '${createdAt}');`;

await asOwner(
  db,
  `
  insert into public.profiles (uid, username, display_name, status)
  values ('${author}', 't234_author', 'Tie Author', 'active');

  ${post('35', 't234-newest', '2026-06-15T12:00:00Z', '2026-06-15T12:00:00Z')}
  ${post('41', 't234-published-late', '2026-06-15T11:30:00Z', '2026-06-15T09:00:00Z')}
  ${post('39', 't234-tie-high', '2026-06-15T11:00:00Z', '2026-06-15T11:00:00Z')}
  ${post('38', 't234-tie-mid', '2026-06-15T11:00:00Z', '2026-06-15T11:00:00Z')}
  ${post('37', 't234-tie-low', '2026-06-15T11:00:00Z', '2026-06-15T11:00:00Z')}
  ${post('40', 't234-oldest', '2026-06-15T10:00:00Z', '2026-06-15T10:00:00Z')}
  `,
);

const page = async (at, id) => {
  const result = await asAnon(
    db,
    `select post_id, published_at from public.feed_candidates(2, ${at === null ? 'null' : `'${at}'::timestamptz`}, ${id === null ? 'null' : `'${id}'::uuid`})`,
    `anon reads a feed page (cursor ${at === null ? 'start' : 'mid-feed'})`,
  );
  return result?.rows ?? [];
};

const slugsById = {
  '00000000-0000-4000-8000-000000000235': 't234-newest',
  '00000000-0000-4000-8000-000000000241': 't234-published-late',
  '00000000-0000-4000-8000-000000000239': 't234-tie-high',
  '00000000-0000-4000-8000-000000000238': 't234-tie-mid',
  '00000000-0000-4000-8000-000000000237': 't234-tie-low',
  '00000000-0000-4000-8000-000000000240': 't234-oldest',
};

const seen = [];
let cursorAt = null;
let cursorId = null;
for (let pageNo = 0; pageNo < 3; pageNo += 1) {
  const rows = await page(cursorAt, cursorId);
  check(rows.length === 2, `page ${pageNo + 1} returns a full page`, JSON.stringify(rows));
  for (const row of rows) seen.push(slugsById[row.post_id] ?? row.post_id);
  const last = rows[rows.length - 1];
  // PGlite hands timestamptz back as a Date (or its toString()); the cursor
  // is an ISO instant either way.
  const rawAt = last?.published_at ?? null;
  const parsed = rawAt instanceof Date ? rawAt : new Date(String(rawAt));
  cursorAt = rawAt === null || Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  cursorId = last?.post_id ?? null;
}

check(
  JSON.stringify(seen) ===
    JSON.stringify([
      't234-newest',
      't234-published-late',
      't234-tie-high',
      't234-tie-mid',
      't234-tie-low',
      't234-oldest',
    ]),
  'keyset pages partition the feed exactly: instant desc, id desc, no dup, no skip',
  JSON.stringify(seen),
);

const overloads = (
  await db.query(
    `select count(*)::int as n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
      where ns.nspname = 'public' and p.proname = 'feed_candidates'`,
  )
).rows[0].n;
check(overloads === 1, 'only the keyset signature remains (old overload dropped)', String(overloads));

// A member paging finds the same partition (the cursor is viewer-independent).
const memberPage = await db.query(
  `select post_id from public.feed_candidates(2, '2026-06-15T11:00:00Z'::timestamptz, '00000000-0000-4000-8000-000000000239'::uuid)`,
);
check(
  JSON.stringify(memberPage.rows.map((r) => slugsById[r.post_id])) ===
    JSON.stringify(['t234-tie-mid', 't234-tie-low']),
  'resuming mid-tie continues at the next id, not the next instant',
  JSON.stringify(memberPage.rows),
);

// Replay safety: the Database and Undal CI proofs apply every migration
// twice. A plain CREATE FUNCTION (or CREATE INDEX without IF NOT EXISTS)
// passes the first apply and fails the second — exactly how 0234 first
// shipped. Re-apply the file wholesale, then prove the routine still works.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const replayed = readFileSync(join(MIGRATIONS_DIR, '0234_feed_keyset_cursor.sql'), 'utf8');
let replayError = '';
try {
  await asOwner(db, replayed);
} catch (error) {
  replayError = error instanceof Error ? error.message : String(error);
}
check(replayError === '', '0234 replays cleanly (second apply is a no-op)', replayError.slice(0, 200));
const afterReplay = await db.query(
  `select post_id from public.feed_candidates(1, null, null)`,
);
check(afterReplay.rows.length === 1, 'feed_candidates still answers after replay');

process.exitCode = summary() > 0 ? 1 : 0;
