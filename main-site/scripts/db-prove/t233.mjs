/**
 * 0233: AI tech tips — bounded generation bookkeeping, autonomous publishing
 * with slug de-duplication, published-only reads, and tag-matched fan-out.
 *
 * Proves: every secret-gated RPC refuses a wrong secret with 42501;
 * ai_publish_tips publishes valid tips, suffixes a colliding slug with -2,
 * and rejects an invalid difficulty without aborting the batch;
 * ai_record_generation feeds ai_daily_budget; anon sees published tips only
 * (RPC and raw table alike); ai_fanout_tips delivers a tip notification
 * once, never repeats it, and stops at two tips per member per day.
 */
import { asAnon, asOwner, check, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const secret = 't233_flush_secret_0123456789abcdef0123456789';
const member = 't233-tip-member';
const clock = await db.query(
  `select to_char((now() at time zone 'Asia/Dhaka')::date, 'YYYY-MM-DD') as today`,
);
const fanoutAt = `${clock.rows[0].today}T12:00:00+06:00`;

await asOwner(
  db,
  `
  insert into bsdc.push_settings (name, value)
  values ('flush_secret', '${secret}')
  on conflict (name) do update set value = excluded.value;

  insert into public.profiles
    (uid, username, display_name, status, quiet_hours_tz, timezone, skills, interests)
  values
    ('${member}', 't233_tips', 'Tip Member', 'active', 'Asia/Dhaka', 'Asia/Dhaka',
     array['React'], array['Kotlin']);
  `,
);

/** Run a query expected to throw; returns the error code, or null. */
async function errorCode(sql, params = []) {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    return e.code ?? String(e.message).split('\n')[0];
  }
}

const tip = (slug, tags, difficulty) => ({
  slug,
  title: `Tip ${slug}`,
  summary: `Summary of ${slug}`,
  markdown_body: `# ${slug}\n\nA useful body with a code snippet.\n\n\`\`\`ts\nconst x = 1;\n\`\`\`\n\nDeep dive text.`,
  category_tags: tags,
  difficulty,
});

// --- 1. Secrets -------------------------------------------------------------
check(
  (await errorCode(`select * from public.ai_daily_budget('wrong-secret')`)) === '42501',
  'ai_daily_budget refuses a wrong secret',
);
check(
  (await errorCode(`select * from public.ai_publish_tips('wrong-secret', '[]'::jsonb)`)) ===
    '42501',
  'ai_publish_tips refuses a wrong secret',
);
check(
  (await errorCode(`select * from public.ai_fanout_tips('wrong-secret')`)) === '42501',
  'ai_fanout_tips refuses a wrong secret',
);

// --- 2. Publishing: valid, slug collision, invalid difficulty ---------------
const batch = [
  tip('react-hooks-rule', ['react'], 'beginner'),
  tip('react-hooks-rule', ['react'], 'intermediate'),
  tip('bad-difficulty-tip', ['rust'], 'expert'),
];
const published = (
  await db.query(`select slug, status from public.ai_publish_tips($1, $2::jsonb)`, [
    secret,
    JSON.stringify(batch),
  ])
).rows;
check(
  JSON.stringify(published.map((r) => r.status)) ===
    JSON.stringify(['published', 'published', 'rejected']),
  'batch publishes the valid tips and rejects the invalid one',
  JSON.stringify(published),
);
check(
  published[1].slug === 'react-hooks-rule-2',
  'a colliding slug is de-duplicated with a numeric suffix',
  JSON.stringify(published),
);
const publishedCount = (
  await db.query(`select count(*)::int as n from public.ai_tech_tips where status = 'published'`)
).rows[0].n;
check(publishedCount === 2, 'exactly the two valid tips are stored', String(publishedCount));

// --- 3. Generation bookkeeping feeds the budget -----------------------------
const genId = (
  await db.query(
    `select public.ai_record_generation($1, '@cf/meta/llama-3.2-1b-instruct', 3, 2, 1, 100, 18) as id`,
    [secret],
  )
).rows[0].id;
check(genId !== null, 'a generation run is recorded');
const budget = (
  await db.query(`select * from public.ai_daily_budget($1)`, [secret])
).rows[0];
check(
  budget.active_users >= 1 && budget.published_tips === 2 && budget.generations_today === 3 &&
    budget.neurons_estimate_today === 18,
  'the budget snapshot reports pool, generations and neuron estimate',
  JSON.stringify(budget),
);

// --- 4. Published-only reads ------------------------------------------------
await asOwner(
  db,
  `insert into public.ai_tech_tips (slug, title, summary, markdown_body, status)
   values ('draft-tip', 'Draft', 'Hidden draft', 'draft body', 'draft')`,
);
const listed = await asAnon(
  db,
  `select slug from public.list_ai_tips()`,
  'anon lists published tips',
);
const listedSlugs = (listed?.rows ?? []).map((t) => t.slug);
check(
  listedSlugs.includes('react-hooks-rule') && !listedSlugs.includes('draft-tip'),
  'anon list shows published tips and hides drafts',
  JSON.stringify(listedSlugs),
);
const rawCount = (
  await db.query(`select count(*)::int as n from public.ai_tech_tips`)
).rows[0].n;
const anonCount = await asAnon(
  db,
  `select count(*)::int as n from public.ai_tech_tips`,
  'anon counts the raw tips table',
);
check(
  anonCount?.rows[0]?.n === 2 && rawCount === 3,
  'raw-table RLS is published-only for anon',
  JSON.stringify({ rawCount, anon: anonCount?.rows[0]?.n }),
);
const one = await asAnon(
  db,
  `select markdown_body from public.get_ai_tip('react-hooks-rule')`,
  'anon reads one tip by slug',
);
check(
  typeof one?.rows[0]?.markdown_body === 'string' &&
    one.rows[0].markdown_body.includes('code snippet'),
  'get_ai_tip returns the full markdown body',
);
const tags = await asAnon(
  db,
  `select tag, tips_count from public.ai_tip_tags()`,
  'anon reads tip tags',
);
check(
  (tags?.rows ?? []).some((t) => t.tag === 'react' && Number(t.tips_count) === 2),
  'tag counts cover both published react tips',
  JSON.stringify(tags?.rows),
);

// --- 5. Fan-out: deliver once, never repeat, cap at two a day ---------------
const fanout = async () =>
  (
    await db.query(`select uid, tip_slug, created from public.ai_fanout_tips($1, 200, $2::timestamptz)`, [
      secret,
      fanoutAt,
    ])
  ).rows;
const deliveries = async () =>
  (
    await db.query(`select tip_id from bsdc.ai_tip_deliveries where uid = $1`, [member])
  ).rows;
const tipNotifs = async () =>
  (
    await db.query(
      `select count(*)::int as n from public.notifications where uid = $1 and kind = 'ai_tip'`,
      [member],
    )
  ).rows[0].n;

const deliveredSlugs = async () =>
  (
    await db.query(
      `select t.slug from bsdc.ai_tip_deliveries d join public.ai_tech_tips t on t.id = d.tip_id
        where d.uid = $1 order by t.slug`,
      [member],
    )
  ).rows.map((r) => r.slug);

const firstFan = await fanout();
check(
  firstFan.some((r) => r.uid === member && r.created === true) && (await deliveries()).length === 1 &&
    (await tipNotifs()) === 1,
  'first fan-out delivers one tip notification to the member',
  JSON.stringify(firstFan),
);

// Two tips are published, so the second fan-out delivers the OTHER unseen
// tip (never a repeat) and reaches the two-per-day cap.
await fanout();
const twoSlugs = await deliveredSlugs();
check(
  (await deliveries()).length === 2 &&
    (await tipNotifs()) === 2 &&
    twoSlugs[0] !== twoSlugs[1],
  'second fan-out delivers the other tip, never a repeat',
  JSON.stringify(twoSlugs),
);

// No fresh tips left and the cap reached: further fan-outs change nothing,
// even after publishing more tips.
await db.query(`select * from public.ai_publish_tips($1, $2::jsonb)`, [
  secret,
  JSON.stringify([tip('kotlin-coroutines-tip', ['kotlin'], 'beginner')]),
]);
await fanout();
check(
  (await deliveries()).length === 2 && (await tipNotifs()) === 2,
  'the two-tips-per-day cap holds even with fresh tips available',
);
await db.query(`select * from public.ai_publish_tips($1, $2::jsonb)`, [
  secret,
  JSON.stringify([tip('rust-ownership-tip', ['rust'], 'advanced')]),
]);
await fanout();
check(
  (await deliveries()).length === 2 && (await tipNotifs()) === 2,
  'the cap still holds after another publish',
);

process.exitCode = summary() > 0 ? 1 : 0;
