/**
 * Proof for 0209: the verified badge beside the name, in search.
 *
 * Proves on real Postgres (PGlite) against every migration in the repository:
 *  - global_search_v2 answers anon: the widened function is new, and a
 *    signed-out visitor is exactly whom the glyph informs, so the proof asks as
 *    anon throughout
 *  - a person row carries the member's own verified_until, and an unverified
 *    member's row carries null rather than a missing key
 *  - a post row carries its AUTHOR's verified_until, so a hit on a post can
 *    show the check beside the author name without a second request
 *  - a post by an unverified author carries null, not the neighbour's value:
 *    the scalar subquery is per row, not per result set
 *  - the column is additive: every row still carries the eight columns the
 *    function promised before 0209, in the same order
 *  - the eight-column `global_search` is a projection of v2 and not a second
 *    copy: same rows, same order, eight columns. This is the drift guard. The
 *    first draft of 0209 was written against 0017's body and silently lost
 *    0050's `deleted_at is null`, which put posts a member had deleted back into
 *    search — t20 caught it through the old name, and the last check below
 *    catches it at the source, so a future widening cannot drop a filter again
 *    without failing here as well as there.
 *
 * The seed never touches search_vector: it is a generated column, so the
 * inserted names and bodies are themselves the search index.
 */
import { makeDb } from './lib.mjs';

let pass = 0;
const bad = [];
function check(condition, label, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`ok    ${label}`);
  } else {
    bad.push(label);
    console.log(`FAIL  ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

const db = await makeDb();
const veri = 'nc-veri';
const plain = 'nc-plain';
const veriPost = '00000000-0000-4000-8000-000000000001';
const plainPost = '00000000-0000-4000-8000-000000000002';
const gonePost = '00000000-0000-4000-8000-000000000003';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status, location, skills) values
    ('${veri}', 'nc_veri', 'Veriana Checkworth', 'member', 'active', 'Dhaka', '{}'),
    ('${plain}', 'nc_plain', 'Plaino Unmarked', 'member', 'active', 'Sylhet', '{}');
  update public.profiles
     set verified_until = now() + interval '30 days'
   where uid = '${veri}';
  insert into public.posts (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at) values
    ('${veriPost}', '${veri}', 'nc-post-1', 'Veriana launch post', 'nametestword launch', 'nametestword launch', 'published', 'public', 'post', now()),
    ('${plainPost}', '${plain}', 'nc-post-2', 'Plaino launch post', 'nametestword again', 'nametestword again', 'published', 'public', 'post', now());
  -- The same body, then deleted the way 0050 lets a member delete: soft, and
  -- recoverable for thirty days. Search must not offer it back to a stranger.
  insert into public.posts (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at, deleted_at) values
    ('${gonePost}', '${veri}', 'nc-post-3', 'Veriana retracted post', 'nametestword retracted', 'nametestword retracted', 'published', 'public', 'post', now(), now());
`);

async function asAnon(sql) {
  await db.exec(`set role anon; select set_config('request.jwt.claims', '{}', false);`);
  try {
    const result = await db.query(sql);
    return { rows: result.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec('reset role');
  }
}

const people = await asAnon(
  `select kind, id, verified_until from public.global_search_v2('veriana')`,
);
check(
  people.error === null,
  'anon can call the widened global_search_v2',
  String(people.error ?? ''),
);
const legacy = await asAnon(`select kind, id from public.global_search('veriana')`);
check(
  legacy.error === null,
  'anon can still call the eight-column global_search it wraps',
  String(legacy.error ?? ''),
);

const veriRow = people.rows.find((r) => r.id === veri);
const plainPeople = await asAnon(
  `select kind, id, verified_until from public.global_search_v2('plaino')`,
);
const plainRow = plainPeople.rows.find((r) => r.id === plain);
check(
  veriRow !== undefined && veriRow.kind === 'person',
  'a searchable verified member appears as a person hit',
  JSON.stringify(people.rows),
);
check(
  // PGlite hands timestamptz back as a Date, PostgREST as a string; the proof
  // cares that the value is present, not which transport carried it.
  veriRow !== undefined && veriRow.verified_until !== null && veriRow.verified_until !== undefined,
  'the person row carries the member own verified_until',
  JSON.stringify(veriRow),
);
check(
  plainRow !== undefined && 'verified_until' in plainRow && plainRow.verified_until === null,
  'an unverified person row carries verified_until as null, not as a missing key',
  JSON.stringify(plainRow),
);

const posts = await asAnon(
  `select kind, id, verified_until from public.global_search_v2('nametestword')`,
);
const postByVeri = posts.rows.find((r) => r.id === veriPost);
const postByPlain = posts.rows.find((r) => r.id === plainPost);
check(
  postByVeri !== undefined && postByVeri.verified_until !== null,
  'a post row carries its AUTHOR verified_until',
  JSON.stringify(postByVeri),
);
check(
  postByPlain !== undefined && postByPlain.verified_until === null,
  'a post by an unverified author carries null, not the neighbour value',
  JSON.stringify(posts.rows),
);

const shape = await asAnon(`select * from public.global_search_v2('veriana') limit 1`);
const keys = shape.rows[0] ? Object.keys(shape.rows[0]) : [];
check(
  JSON.stringify(keys.slice(0, 8)) ===
    JSON.stringify(['kind', 'id', 'slug', 'title', 'subtitle', 'image_url', 'rank', 'created_at']),
  'the eight pre-0209 columns keep their names and their order',
  JSON.stringify(keys),
);
check(keys[8] === 'verified_until', 'the new column is ninth, additive', JSON.stringify(keys));

const legacyShape = await asAnon(`select * from public.global_search('veriana') limit 1`);
const legacyKeys = legacyShape.rows[0] ? Object.keys(legacyShape.rows[0]) : [];
check(
  JSON.stringify(legacyKeys) ===
    JSON.stringify(['kind', 'id', 'slug', 'title', 'subtitle', 'image_url', 'rank', 'created_at']),
  'the wrapper still returns exactly the eight columns its callers were promised',
  JSON.stringify(legacyKeys),
);

// One body decides what search returns. If the wrapper ever grew its own copy of
// the query, these two would be free to disagree about who is findable.
const wide = await asAnon(
  `select kind, id, slug, rank from public.global_search_v2('nametestword', null, 50)`,
);
const narrow = await asAnon(
  `select kind, id, slug, rank from public.global_search('nametestword', null, 50)`,
);
check(
  wide.rows.length > 0 && JSON.stringify(wide.rows) === JSON.stringify(narrow.rows),
  'the wrapper returns the same rows in the same order as the function it wraps',
  `${wide.rows.length} vs ${narrow.rows.length}: ${JSON.stringify(narrow.rows)}`,
);

// 0050's filter, asserted at the source rather than only through t20: a post its
// author deleted is in neither function, whichever name a caller reaches for.
check(
  !wide.rows.some((r) => r.id === gonePost) && !narrow.rows.some((r) => r.id === gonePost),
  'a post deleted under the thirty-day recovery is in neither search',
  JSON.stringify(wide.rows.map((r) => r.id)),
);

console.log(`\nt119: ${pass} passed, ${bad.length} failed`);
if (bad.length > 0) {
  console.log(bad.join('\n'));
  process.exit(1);
}
