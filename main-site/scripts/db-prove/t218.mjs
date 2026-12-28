/** Proof for 0218: native billboard authoring, safe delivery and telemetry. */
import { as, asAnon, check, expectFail, failureCount, makeDb, summary } from './lib.mjs';

const db = await makeDb();
const manager = '00000000-0000-4000-8000-000000000218';
const member = '00000000-0000-4000-8000-000000000219';
const guestToken = 'billboard-proof-guest-token';
const eventKey = (suffix) => `20000000-0000-4000-8000-${suffix.padStart(12, '0')}`;

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status)
  values
    ('${manager}', 'billboard_manager', 'Billboard Manager', 'manager', 'active'),
    ('${member}', 'billboard_member', 'Billboard Member', 'member', 'active');
`);

const base = {
  internal_name: 'Billboard proof',
  placement: 'feed_first',
  template: 'plain',
  body_markdown: 'Hello **world**',
  body_html: '<p>Hello</p>',
  image_url: '',
  image_alt: '',
  cta_label: 'Read more',
  cta_url: '/p/example',
  badge_label: 'Announcement',
  accent_color: '#15803d',
  display_to: 'all',
  target_tags: [],
  audience_segment: 'all',
  target_platforms: ['web', 'android'],
  excluded_paths: [],
  priority_weight: 5,
  freq_cap_daily: 3,
  starts_at: null,
  ends_at: null,
  dismissible: true,
};

async function create(name, patch = {}) {
  const payload = { ...base, ...patch, internal_name: name };
  const result = await as(
    db,
    manager,
    `select public.admin_billboard_upsert(null, $payload$${JSON.stringify(payload)}$payload$) as id`,
    `manager creates ${name}`,
  );
  const id = result?.rows[0]?.id;
  check(Boolean(id), `${name} returns an id`, JSON.stringify(result?.rows ?? result));
  return id;
}

async function review(id, approved = true, published = true) {
  return as(
    db,
    manager,
    `select public.admin_billboard_review('${id}', ${approved}, ${published}) as reviewed`,
    `manager reviews ${id}`,
  );
}

async function serveAnon(placement, path = '/', tags = [], platform = 'web', token = guestToken) {
  return asAnon(
    db,
    `select * from public.serve_billboards(
      '${path}', array[${tags.map((tag) => `'${tag}'`).join(',')}]::text[],
      '${placement}', 6, '${token}', '${platform}', now()
    )`,
    `anon serves ${placement} on ${platform}`,
  );
}

async function serveMember(placement, path = '/', tags = [], platform = 'web') {
  return as(
    db,
    member,
    `select * from public.serve_billboards(
      '${path}', array[${tags.map((tag) => `'${tag}'`).join(',')}]::text[],
      '${placement}', 6, '', '${platform}', now()
    )`,
    `member serves ${placement} on ${platform}`,
  );
}

// Authorization and the draft/approval boundary.
const feedId = await create('Feed house placement', { freq_cap_daily: 1 });
await expectFail(
  db,
  member,
  `select public.admin_billboard_upsert(null, $payload$${JSON.stringify(base)}$payload$)`,
  '42501',
  'a member cannot author a central billboard',
);
const draft = await db.query(`select is_published, approved_at from public.billboards where id = '${feedId}'`);
check(draft.rows[0]?.is_published === false && draft.rows[0]?.approved_at === null, 'a new billboard is an unapproved draft');
const beforeApproval = await serveAnon('feed_first');
check(beforeApproval?.rows.length === 0, 'a draft is never served to anonymous readers');
await review(feedId);
const afterApproval = await serveAnon('feed_first');
check(afterApproval?.rows.length === 1 && afterApproval.rows[0].id === feedId, 'an approved published billboard is served');

// Targeted rows win over global fallbacks, with normalized tag matching.
const globalId = await create('Global sidebar fallback', { placement: 'sidebar_right_1' });
const targetedId = await create('React sidebar target', {
  placement: 'sidebar_right_1', target_tags: ['React'],
});
await review(globalId);
await review(targetedId);
const targeted = await serveAnon('sidebar_right_1', '/', ['#react']);
check(targeted?.rows.length === 1 && targeted.rows[0].id === targetedId, 'a normalized matching tag selects the targeted billboard');
const fallback = await serveAnon('sidebar_right_1', '/', ['rust']);
check(fallback?.rows.length === 1 && fallback.rows[0].id === globalId, 'the global fallback serves when no target matches');

// Schedule, audience and platform/path constraints.
const scheduledId = await create('Scheduled announcement', {
  placement: 'post_footer', starts_at: new Date(Date.now() + 86_400_000).toISOString(),
});
await review(scheduledId);
const scheduledServe = await serveAnon('post_footer');
check(scheduledServe?.rows.length === 0, 'a future scheduled billboard is not delivered early');
const memberOnlyId = await create('Member only announcement', {
  placement: 'sidebar_right_2', display_to: 'member',
});
await review(memberOnlyId);
const guestOnly = await serveAnon('sidebar_right_2');
const memberOnly = await serveMember('sidebar_right_2');
check(guestOnly?.rows.length === 0 && memberOnly?.rows.length === 1, 'member-only delivery follows the signed-in identity');
const androidId = await create('Android only announcement', {
  placement: 'mobile_pull', target_platforms: ['android'],
});
await review(androidId);
const webOnly = await serveAnon('mobile_pull', '/', [], 'web');
const androidOnly = await serveAnon('mobile_pull', '/', [], 'android');
check(webOnly?.rows.length === 0 && androidOnly?.rows.length === 1, 'platform targeting keeps Android and Web inventory separate');
const excludedId = await create('Excluded settings announcement', {
  placement: 'post_comments_top', excluded_paths: ['/settings'],
});
await review(excludedId);
const excluded = await serveAnon('post_comments_top', '/settings');
const included = await serveAnon('post_comments_top', '/feed');
check(excluded?.rows.length === 0 && included?.rows.length === 1, 'page exclusions include descendant paths');

// Events are accepted only with a verified impression, and retries are idempotent.
await expectFail(
  db,
  member,
  `select public.record_billboard_event('${feedId}', 'impression', '', '${eventKey('001')}', 999, true)`,
  '22023',
  'an impression shorter than one second is rejected',
);
const firstImpression = await as(
  db, member,
  `select public.record_billboard_event('${feedId}', 'impression', '', '${eventKey('002')}', 1000, true) as recorded`,
  'a verified impression is recorded',
);
const replayImpression = await as(
  db, member,
  `select public.record_billboard_event('${feedId}', 'impression', '', '${eventKey('002')}', 1000, true) as recorded`,
  'the same impression event key can be retried',
);
const eventCount = await db.query(`select count(*)::integer as count from public.billboard_events where billboard_id = '${feedId}'`);
check(firstImpression?.rows[0]?.recorded === true && replayImpression?.rows[0]?.recorded === true && eventCount.rows[0].count === 1, 'event retries do not inflate metrics');
const capped = await serveMember('feed_first');
check(capped?.rows.length === 0, 'the daily impression frequency cap suppresses further delivery');
await as(db, member, `select public.record_billboard_event('${feedId}', 'click', '', '${eventKey('003')}', 1200, true) as recorded`, 'an asynchronous click is recorded');
await expectFail(
  db, member,
  `select public.record_billboard_event('${feedId}', 'dismiss', '', '${eventKey('004')}', 0, true)`,
  '22023', 'billboards are part of the page: a dismissible billboard also rejects dismissal events',
);
const suppression = await db.query(`select count(*)::integer as count from public.billboard_dismissals where billboard_id = '${feedId}'`);
check(suppression.rows[0].count === 0, 'no viewer suppression is ever written');

// Non-dismissible inventory and content changes have explicit server guards.
const permanentId = await create('Permanent announcement', { placement: 'mobile_slide', dismissible: false });
await review(permanentId);
await expectFail(
  db, member,
  `select public.record_billboard_event('${permanentId}', 'dismiss', '', '${eventKey('005')}', 0, true)`,
  '22023', 'a non-dismissible billboard rejects dismissal events',
);
// Body markup is trusted staff-authored creative: scripts, handlers, frames
// and unknown elements are all accepted for the renderer's execution wrapper.
const trustedHtmlId = await as(
  db, manager,
  `select public.admin_billboard_upsert(null, $payload$${JSON.stringify({
    ...base,
    internal_name: 'Trusted creative unit',
    body_html: '<style>.bb{color:#0a7f4f}</style><svg viewBox="0 0 10 10"><circle r="4"/></svg><script>window.__bb=1</script>',
    body_markdown: 'Before <iframe src="https://www.youtube.com/embed/x"></iframe> after',
  })}$payload$) as id`,
  'manager authors trusted creative: script, style, svg, handlers and iframes',
);
check(Boolean(trustedHtmlId?.rows[0]?.id), 'trusted staff creative saves without rejection');
await review(trustedHtmlId?.rows[0]?.id);
const uppercaseUrls = await as(
  db, manager,
  `select public.admin_billboard_upsert(null, $payload$${JSON.stringify({
    ...base,
    internal_name: 'Case insensitive HTTPS',
    body_markdown: 'Read <https://www.bsdc.info.bd/docs>',
    image_url: 'HTTPS://i.ibb.co/demo/upper.webp',
    cta_url: 'HTTPS://www.bsdc.info.bd/upper',
  })}$payload$) as id`,
  'manager authors case-insensitive HTTPS URLs and a Markdown autolink',
);
check(
  Boolean(uppercaseUrls?.rows[0]?.id),
  'the RPC and table constraints accept uppercase HTTPS without rejecting Markdown autolinks',
  uppercaseUrls?.error?.message ?? '',
);
// A page session is shared by sibling slots: the verified allocation is
// re-served on every refetch so live slots never blink out, the fresh-unit
// budget is enforced by SQL, and legacy dismissal rows never suppress delivery.
const sessionIds = [];
for (const name of ['Session unit one', 'Session unit two', 'Session unit three', 'Session replacement']) {
  const id = await create(name, { placement: 'feed_second', freq_cap_daily: 20 });
  await review(id);
  sessionIds.push(id);
}
const sessionToken = 'billboard-page-session-proof-token';
const sessionPageKey = 'page-session-proof-0001';
async function serveSession(pageKey = sessionPageKey) {
  return asAnon(
    db,
    `select * from public.serve_billboards(
      '/', '{}'::text[], 'feed_second', 6, '${sessionToken}', 'web', now(), '${pageKey}'
    )`,
    `anon serves the page-session inventory with ${pageKey}`,
  );
}
const sessionBatch = await serveSession();
const sessionShown = sessionBatch?.rows.slice(0, 3).map((row) => row.id) ?? [];
check(sessionShown.length === 3, 'the page-session batch contains three units to verify');
for (const [index, id] of sessionShown.entries()) {
  await asAnon(
    db,
    `select public.record_billboard_event(
      '${id}', 'impression', '${sessionToken}', '${eventKey(String(100 + index))}', 1000, true, '${sessionPageKey}'
    ) as recorded`,
    `a verified impression is stored for page session unit ${index + 1}`,
  );
}
const sessionRefetch = await serveSession();
const refetchIds = sessionRefetch?.rows.map((row) => row.id) ?? [];
check(
  refetchIds.length === 3 && sessionShown.every((id) => refetchIds.includes(id)),
  'a poll refetch re-serves exactly the verified page-session allocation',
  JSON.stringify(sessionRefetch?.rows ?? sessionRefetch),
);
// Rotation shuffles the first batch, so the fresh outsider is whichever unit
// the first three did not verify — not a fixed creation index.
const freshOutsider = sessionIds.find((id) => !sessionShown.includes(id));
check(
  typeof freshOutsider === 'string' && !refetchIds.includes(freshOutsider),
  'a fresh unit cannot join a page session whose budget is already spent',
);
const legacyDismissalId = sessionShown[0];
await db.query(
  `insert into public.billboard_dismissals (billboard_id, viewer_key)
   values ('${legacyDismissalId}', bsdc.billboard_viewer_key('${sessionToken}'))`,
);
const afterLegacyDismissal = await serveSession();
check(
  (afterLegacyDismissal?.rows.map((row) => row.id) ?? []).includes(legacyDismissalId),
  'a legacy dismissal row never suppresses delivery',
  JSON.stringify(afterLegacyDismissal?.rows ?? afterLegacyDismissal),
);
await db.query(`delete from public.billboard_dismissals`);
const freshSession = await serveSession('page-session-proof-0002');
check(
  freshSession?.rows.some((row) => sessionShown.slice(1).includes(row.id)),
  'a different page key starts a fresh allocation session',
);
await expectFail(
  db, member,
  `select public.serve_billboards('/', '{}'::text[], 'feed_second', 1, '', 'web', now(), 'not a valid page key')`,
  '22023', 'serving rejects an invalid page key',
);
await expectFail(
  db, member,
  `select public.record_billboard_event('${sessionIds[0]}', 'click', '', '${eventKey('111')}', 0, true, 'not a valid page key')`,
  '22023', 'events reject an invalid page key',
);

await as(db, manager, `select public.admin_billboard_upsert('${feedId}', $payload$${JSON.stringify({ ...base, internal_name: 'Feed house placement', freq_cap_daily: 1, body_markdown: 'Changed after approval' })}$payload$) as id`, 'manager edits approved content');
const changed = await db.query(`select is_published, approved_at from public.billboards where id = '${feedId}'`);
check(changed.rows[0]?.is_published === false && changed.rows[0]?.approved_at === null, 'content edits require a fresh approval');

const metrics = await as(db, manager, `select * from public.admin_billboard_metrics()`, 'manager reads real-time billboard metrics');
const scheduledMetric = metrics?.rows.find((row) => row.id === scheduledId);
const feedMetric = metrics?.rows.find((row) => row.id === feedId);
check(scheduledMetric?.status === 'scheduled', 'metrics expose Scheduled status');
check(feedMetric?.status === 'draft' && Number(feedMetric?.impressions) === 1 && Number(feedMetric?.clicks) === 1 && Number(feedMetric?.dismissals) === 0, 'metrics expose Draft status and event totals');

const defaultTemplate = await db.query(`select column_default from information_schema.columns where table_schema = 'public' and table_name = 'billboards' and column_name = 'template'`);
check(defaultTemplate.rows[0]?.column_default === "'plain'::text", 'the template default is a valid plain card');
const directAnon = await db.query(`select has_table_privilege('anon', 'public.billboards', 'select') as allowed`);
check(directAnon.rows[0]?.allowed === false, 'anonymous callers cannot read the raw billboard table');

const failures = summary();
if (failures !== failureCount()) process.exitCode = 1;
else if (failures > 0) process.exitCode = 1;
