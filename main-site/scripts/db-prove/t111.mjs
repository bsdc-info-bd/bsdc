/**
 * 0151: members can read only their own report history, and staff decisions
 * require the public-facing explanation that the member's case page displays.
 */
import { makeDb, summary, check } from './lib.mjs';

const owner = '00000000-0000-4000-8000-000000000301';
const reporter = '00000000-0000-4000-8000-000000000302';
const author = '00000000-0000-4000-8000-000000000303';
const postId = '00000000-0000-4000-8000-000000000304';
const reportId = '00000000-0000-4000-8000-000000000305';
const db = await makeDb();

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('${owner}', 'proofowner', 'Proof Owner', 'owner', 'active'),
    ('${reporter}', 'proofreporter', 'Proof Reporter', 'member', 'active'),
    ('${author}', 'proofauthor', 'Proof Author', 'member', 'active');
  insert into public.posts (id, author_uid, kind, title, slug, body, status, published_at)
    values ('${postId}', '${author}', 'post', 'Proof post', 'proof-post', 'Body', 'published', now());
`);

async function as(uid, sql) {
  const claims = JSON.stringify({ sub: uid, role: 'authenticated' });
  await db.exec(`set role authenticated; select set_config('request.jwt.claims', $jwt$${claims}$jwt$, false);`);
  try {
    return { rows: (await db.query(sql)).rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec('reset role;');
  }
}

const submitted = await as(
  reporter,
  `insert into public.reports (id, reporter_uid, subject_type, subject_id, reason, details, created_at)
   values ('${reportId}', '${reporter}', 'post', '${postId}', 'spam', 'My report details', '2026-11-23T10:00:00Z')`,
);
check(submitted.error === null, 'a member can file a report for the history proof', submitted.error?.message);

const tooShort = await as(
  owner,
  `select public.resolve_report('${reportId}', 'warn', repeat('x ', 149))`,
);
check(
  tooShort.error?.code === '22023',
  'a moderator cannot decide a case with less than 300 non-space characters',
  tooShort.error?.message,
);

const explanation = `A detailed explanation for the decision, including what was reviewed, which community guideline applies, the evidence considered, and what the member can do next. ${'Additional context and specific guidance. '.repeat(8)}`.trim();
const resolved = await as(
  owner,
  `select public.resolve_report('${reportId}', 'warn', $reason$${explanation}$reason$) as status`,
);
check(resolved.error === null, 'a detailed decision is accepted', resolved.error?.message);

const reporterHistory = await as(reporter, 'select * from public.my_moderation_history(100)');
check(
  reporterHistory.rows.length === 1 &&
    reporterHistory.rows[0].event_type === 'reporter' &&
    reporterHistory.rows[0].details === 'My report details' &&
    reporterHistory.rows[0].resolution === explanation,
  'the reporter can read their report and the complete public decision',
  JSON.stringify({
    rows: reporterHistory.rows,
    expectedLength: explanation.length,
    actualLength: reporterHistory.rows[0]?.resolution?.length,
    exactMatch: reporterHistory.rows[0]?.resolution === explanation,
  }),
);

const authorHistory = await as(author, 'select * from public.my_moderation_history(100)');
check(
  authorHistory.rows.length === 1 &&
    authorHistory.rows[0].event_type === 'subject' &&
    authorHistory.rows[0].reason === '' &&
    authorHistory.rows[0].details === '' &&
    authorHistory.rows[0].resolution === explanation,
  'the content owner can see the outcome without the reporter identity or narrative',
  JSON.stringify(authorHistory.rows),
);

const outsiderHistory = await as(owner, 'select * from public.my_moderation_history(100)');
check(outsiderHistory.rows.length === 0, 'a third member cannot enumerate another account history');

const caseRecord = await as(
  reporter,
  `select * from public.my_moderation_case('${reportId}', '2026-11-23')`,
);
check(
  caseRecord.rows.length === 1 && caseRecord.rows[0].resolution === explanation,
  'the detail RPC verifies the UTC date and returns the complete record',
  JSON.stringify(caseRecord.rows),
);
const wrongDate = await as(
  reporter,
  `select * from public.my_moderation_case('${reportId}', '2026-11-24')`,
);
check(wrongDate.rows.length === 0, 'a mismatched date cannot resolve a case URL');

const notification = await db.query(
  `select target_url from public.notifications where uid = '${reporter}' and kind = 'feedback' and body like 'Report actioned:%' limit 1`,
);
check(
  notification.rows[0]?.target_url === `/u/moderation/2026-11-23/${reportId}`,
  'the report-outcome notification deep-links to its private case record',
  JSON.stringify(notification.rows),
);

const inbox = await as(reporter, 'select target_url from public.my_inbox(20)');
check(
  inbox.rows.some((row) => row.target_url === `/u/moderation/2026-11-23/${reportId}`),
  'the in-app inbox keeps the same safe deep link',
  JSON.stringify(inbox.rows),
);

let anonDenied = false;
try {
  await db.exec(`set role anon; select * from public.my_moderation_history(10);`);
} catch {
  anonDenied = true;
} finally {
  await db.exec('reset role;');
}
check(anonDenied, 'anonymous callers cannot execute the personal-history RPC');

await db.close();
process.exit(summary() === 0 ? 0 : 1);
