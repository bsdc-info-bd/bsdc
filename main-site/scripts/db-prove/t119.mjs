/**
 * Proof for 0209: the verified badge beside the name, in search.
 *
 * Proves on real Postgres (PGlite) against every migration in the repository:
 *  - global_search still answers anon: dropping and recreating the function
 *    restated its grant, and a signed-out visitor is exactly whom the glyph
 *    informs, so the proof asks as anon throughout
 *  - a person row carries the member's own verified_until, and an unverified
 *    member's row carries null rather than a missing key
 *  - a post row carries its AUTHOR's verified_until, so a hit on a post can
 *    show the check beside the author name without a second request
 *  - a post by an unverified author carries null, not the neighbour's value:
 *    the scalar subquery is per row, not per result set
 *  - the column is additive: every row still carries the eight columns the
 *    function promised before 0209, in the same order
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

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status, location, skills) values
    ('${veri}', 'nc_veri', 'Veriana Checkworth', 'member', 'active', 'Dhaka', '{}'),
    ('${plain}', 'nc_plain', 'Plaino Unmarked', 'member', 'active', 'Sylhet', '{}');
  update public.profiles
     set verified_until = now() + interval '30 days'
   where uid = '${veri}';
  insert into public.posts (id, author_uid, slug, title, body, excerpt, status, visibility, kind, published_at) values
    ('00000000-0000-4000-8000-000000000001', '${veri}', 'nc-post-1', 'Veriana launch post', 'nametestword launch', 'nametestword launch', 'published', 'public', 'post', now()),
    ('00000000-0000-4000-8000-000000000002', '${plain}', 'nc-post-2', 'Plaino launch post', 'nametestword again', 'nametestword again', 'published', 'public', 'post', now());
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

const people = await asAnon(`select kind, id, verified_until from public.global_search('veriana')`);
check(
  people.error === null,
  'anon can still call global_search after the drop and recreate',
  String(people.error ?? ''),
);
const veriRow = people.rows.find((r) => r.id === veri);
const plainPeople = await asAnon(`select kind, id, verified_until from public.global_search('plaino')`);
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

const posts = await asAnon(`select kind, id, verified_until from public.global_search('nametestword')`);
const postByVeri = posts.rows.find((r) => r.id === '00000000-0000-4000-8000-000000000001');
const postByPlain = posts.rows.find((r) => r.id === '00000000-0000-4000-8000-000000000002');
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

const shape = await asAnon(`select * from public.global_search('veriana') limit 1`);
const keys = shape.rows[0] ? Object.keys(shape.rows[0]) : [];
check(
  JSON.stringify(keys.slice(0, 8)) ===
    JSON.stringify(['kind', 'id', 'slug', 'title', 'subtitle', 'image_url', 'rank', 'created_at']),
  'the eight pre-0209 columns keep their names and their order',
  JSON.stringify(keys),
);
check(keys[8] === 'verified_until', 'the new column is ninth, additive', JSON.stringify(keys));

console.log(`\nt119: ${pass} passed, ${bad.length} failed`);
if (bad.length > 0) {
  console.log(bad.join('\n'));
  process.exit(1);
}
