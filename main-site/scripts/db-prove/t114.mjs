/**
 * 0204: Enterprise zero-trust security hardening proof (Response 2).
 *
 * Covers:
 *   - SEC-01: Web Push endpoint host allowlist + cross-account endpoint hijack refusal.
 *   - SEC-02: `record_media_asset` validates `thumb_url`, `delete_token`, cross-user
 *             `delete_token` reuse, and restricts `ad-creative` to active staff.
 *   - SEC-03: Dedicated `media_purge_secret` and `staff_bootstrap_secret` reject
 *             `flush_secret` once provisioned (and use SHA-256 comparison).
 *   - SEC-08: `bsdc.can_access_realtime_topic` enforces conversation membership.
 *   - SEC-13: `record_vitals_batch` records bounded vitals + errors in one RPC.
 *   - SEC-15: `clear_my_push_devices` removes caller Web Push + FCM tokens & audits.
 *   - SEC-18: `save_post` `client_id` prevents duplicate posts on retry.
 */
import { check, makeDb, summary } from './lib.mjs';

const db = await makeDb();

async function runAs(sub, sql, params = [], extraClaims = {}) {
  try {
    if (sub === null) {
      await db.exec(`set role anon; select set_config('request.jwt.claims', '{}', false);`);
    } else {
      const payload = JSON.stringify({
        sub,
        role: 'authenticated',
        bsdc_role: 'member',
        iss: 'https://securetoken.google.com/bsdc-bd',
        ...extraClaims,
      });
      await db.exec(
        `set role authenticated; select set_config('request.jwt.claims', $jwt$${payload}$jwt$, false);`,
      );
    }
    const res = await db.query(sql, params);
    return { ok: true, rows: res.rows, code: null, message: '' };
  } catch (error) {
    return { ok: false, rows: [], code: error.code ?? null, message: error.message ?? String(error) };
  } finally {
    await db.exec('reset role;');
  }
}

const ada = 'sec0204-ada-uid-0001';
const rahim = 'sec0204-rahim-uid-0002';
const mod = 'sec0204-mod-uid-0003';

const flushSecret = 'flush-secret-0123456789abcdefghijklmnop';
const purgeSecret = 'purge-secret-0123456789abcdefghijklmnop';
const bootSecret = 'boot-secret-0123456789abcdefghijklmnopq';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status, onboarding_complete)
  values
    ('${ada}', 'sec_ada', 'Ada', 'member', 'active', true),
    ('${rahim}', 'sec_rahim', 'Rahim', 'member', 'active', true),
    ('${mod}', 'sec_mod', 'Mod', 'moderator', 'active', true)
  on conflict (uid) do nothing;

  insert into bsdc.push_settings (name, value)
  values ('flush_secret', '${flushSecret}')
  on conflict (name) do update set value = excluded.value;
`);

// --- SEC-01: Push endpoint SSRF & hijacking ----------------------------------
for (const [label, ep] of [
  ['rejects arbitrary non-push HTTPS host (SSRF)', 'https://evil.example.com/webhook/1234567890'],
  ['rejects explicit port on push endpoint', 'https://fcm.googleapis.com:8443/fcm/send/1234567890'],
  ['rejects userinfo credentials on push endpoint', 'https://user:pass@fcm.googleapis.com/fcm/send/1234567890'],
  ['rejects cloud metadata IP literal', 'https://169.254.169.254/latest/meta-data/'],
]) {
  const r = await runAs(
    ada,
    `select public.register_push_subscription($1, 'p256dh-key-012345678901234', 'auth-secret-012345')`,
    [ep],
  );
  check(!r.ok && r.code === '22023', label, `${r.code}: ${r.message}`);
}

const validEp = 'https://fcm.googleapis.com/fcm/send/sec204-device-token-abcdef123456';
const validKey = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuB';
const validAuth = 'tBHItJI5svbpez7KI4CCXg';
const regOk = await runAs(
  ada,
  `select public.register_push_subscription($1, $2, $3, 'Chrome', 'en')`,
  [validEp, validKey, validAuth],
);
check(regOk.ok, 'accepts legitimate FCM Web Push endpoint', regOk.message);

const hijack = await runAs(
  rahim,
  `select public.register_push_subscription($1, 'wrong-key-0000000000000000000', 'wrong-auth-0000', 'Chrome', 'en')`,
  [validEp],
);
check(!hijack.ok && hijack.code === '42501', 'blocks blind cross-account push endpoint hijacking', `${hijack.code}: ${hijack.message}`);

const sharedOk = await runAs(
  rahim,
  `select public.register_push_subscription($1, $2, $3, 'Chrome', 'bn')`,
  [validEp, validKey, validAuth],
);
check(sharedOk.ok, 'allows shared-device transfer with matching browser key proof', sharedOk.message);

// --- SEC-02: Media asset validation ------------------------------------------
const badThumb = await runAs(
  ada,
  `select public.record_media_asset('imgbb', 'image', 'https://i.ibb.co/ok1/a.webp', 'https://evil.example.com/pixel.png', 'https://ibb.co/delete/t1')`,
);
check(!badThumb.ok && badThumb.code === '22023', 'rejects foreign thumb_url host on record_media_asset', `${badThumb.code}: ${badThumb.message}`);

const badDel = await runAs(
  ada,
  `select public.record_media_asset('imgbb', 'image', 'https://i.ibb.co/ok2/a.webp', '', 'https://evil.example.com/ssrf')`,
);
check(!badDel.ok && badDel.code === '22023', 'rejects non-ImgBB delete_token URL', `${badDel.code}: ${badDel.message}`);

const memberAd = await runAs(
  ada,
  `select public.record_media_asset('imgbb', 'image', 'https://i.ibb.co/ok3/a.webp', '', 'https://ibb.co/delete/ad1', 600, 300, 12000, 'image/webp', null, 'ad-creative')`,
);
check(!memberAd.ok && memberAd.code === '42501', 'blocks non-staff member from recording ad-creative asset', `${memberAd.code}: ${memberAd.message}`);

const modAd = await runAs(
  mod,
  `select public.record_media_asset('imgbb', 'image', 'https://i.ibb.co/ok4/ad.webp', 'https://i.ibb.co/ok4/ad-t.webp', 'https://ibb.co/delete/mod-ad-1', 600, 300, 12000, 'image/webp', null, 'ad-creative') as id`,
);
check(modAd.ok, 'allows active staff to record ad-creative asset', modAd.message);

const stealDel = await runAs(
  rahim,
  `select public.record_media_asset('imgbb', 'image', 'https://i.ibb.co/ok5/stolen.webp', '', 'https://ibb.co/delete/mod-ad-1')`,
);
check(!stealDel.ok && stealDel.code === '42501', 'blocks stealing another account delete_token', `${stealDel.code}: ${stealDel.message}`);

// --- SEC-03: Secret separation -----------------------------------------------
const beforeSplit = await runAs(null, `select public.media_claim_purge($1, '{}'::uuid[]) as n`, [
  flushSecret,
]);
check(beforeSplit.ok, 'media purge accepts flush_secret only prior to rotation', beforeSplit.message);

await db.exec(`
  insert into bsdc.push_settings (name, value)
  values
    ('media_purge_secret', '${purgeSecret}'),
    ('staff_bootstrap_secret', '${bootSecret}')
  on conflict (name) do update set value = excluded.value;
`);

const flushPurgeBlocked = await runAs(
  null,
  `select public.media_claim_purge($1, '{}'::uuid[])`,
  [flushSecret],
);
check(
  !flushPurgeBlocked.ok && flushPurgeBlocked.code === '42501',
  'once media_purge_secret is provisioned, flush_secret is rejected for media purge',
  `${flushPurgeBlocked.code}: ${flushPurgeBlocked.message}`,
);

const dedicatedPurge = await runAs(
  null,
  `select public.media_claim_purge($1, '{}'::uuid[]) as n`,
  [purgeSecret],
);
check(dedicatedPurge.ok, 'dedicated media_purge_secret works for media purge', dedicatedPurge.message);

const flushBootBlocked = await runAs(
  null,
  `select * from public.bootstrap_staff_identity($1, 'sec0204-new-staff-1', 'New Staff', 'admin', 'staff@bsdc.info.bd')`,
  [flushSecret],
);
check(
  !flushBootBlocked.ok && flushBootBlocked.code === '42501',
  'once staff_bootstrap_secret is provisioned, flush_secret is rejected for staff bootstrap',
  `${flushBootBlocked.code}: ${flushBootBlocked.message}`,
);

const dedicatedBoot = await runAs(
  null,
  `select uid, role from public.bootstrap_staff_identity($1, 'sec0204-new-staff-1', 'New Staff', 'admin', 'staff@bsdc.info.bd')`,
  [bootSecret],
);
check(
  dedicatedBoot.ok && dedicatedBoot.rows[0]?.role === 'admin',
  'dedicated staff_bootstrap_secret provisions new staff profile',
  dedicatedBoot.message,
);

// --- SEC-08: Realtime private topic authorization ----------------------------
const ownTopic = await runAs(ada, `select bsdc.can_access_realtime_topic($1) as ok`, [`user:${ada}`]);
const otherTopic = await runAs(ada, `select bsdc.can_access_realtime_topic($1) as ok`, [`user:${rahim}`]);
const fakeRoom = await runAs(
  ada,
  `select bsdc.can_access_realtime_topic('messenger:00000000-0000-4000-8000-000000000099') as ok`,
);
const ownInbox = await runAs(
  ada,
  `select bsdc.can_access_realtime_topic($1) as ok`,
  [`inbox:${ada}:tab1:1`],
);
const otherInbox = await runAs(
  ada,
  `select bsdc.can_access_realtime_topic($1) as ok`,
  [`inbox:${rahim}:tab1:1`],
);
const fakeConv = await runAs(
  ada,
  `select bsdc.can_access_realtime_topic('conversation:00000000-0000-4000-8000-000000000099') as ok`,
);
check(ownTopic.ok && ownTopic.rows[0]?.ok === true, 'allows member own user:<uid> realtime topic');
check(otherTopic.ok && otherTopic.rows[0]?.ok === false, 'denies foreign user:<uid> realtime topic');
check(ownInbox.ok && ownInbox.rows[0]?.ok === true, 'allows member own inbox:<uid>:* realtime topic');
check(otherInbox.ok && otherInbox.rows[0]?.ok === false, 'denies foreign inbox:<uid>:* realtime topic');
check(fakeRoom.ok && fakeRoom.rows[0]?.ok === false, 'denies non-member messenger:<uuid> realtime topic');
check(fakeConv.ok && fakeConv.rows[0]?.ok === false, 'denies non-member conversation:<uuid> realtime topic');

// --- SEC-13: Batched vitals --------------------------------------------------
const batchRes = await runAs(
  null,
  `select public.record_vitals_batch($1::jsonb, $2::jsonb) as n`,
  [
    JSON.stringify([{ route: '/', metric: 'LCP', value: 1240, device: 'mobile', app: 'main-site' }]),
    JSON.stringify([{ fingerprint: 'fp-sec204', name: 'TypeError', message: 'boom', route: '/' }]),
  ],
);
check(
  batchRes.ok && batchRes.rows[0]?.n === 2,
  'record_vitals_batch writes vitals and errors in a single RPC call',
  batchRes.message,
);

// --- SEC-15: Clear my push devices + issuer helper ---------------------------
const projRes = await runAs(ada, `select bsdc.jwt_project_id() as p`);
check(projRes.ok && projRes.rows[0]?.p === 'bsdc-bd', 'jwt_project_id parses verified Firebase issuer');

await runAs(
  rahim,
  `select public.register_fcm_token('sec204-fcm-token-0123456789abcdefgh', 'android', 'Pixel', 'en')`,
);
const cleared = await runAs(rahim, `select public.clear_my_push_devices() as res`);
check(
  cleared.ok &&
    cleared.rows[0]?.res?.web_push_cleared === 1 &&
    cleared.rows[0]?.res?.fcm_cleared === 1,
  'clear_my_push_devices removes all caller web push & FCM tokens',
  JSON.stringify(cleared.rows[0] ?? cleared.message),
);

// --- SEC-18: save_post client_id idempotency ---------------------------------
const clientId = '11111111-2222-4333-8444-555555555555';
const postPayload = JSON.stringify({
  kind: 'post',
  status: 'published',
  title: 'Hello',
  body: 'World',
  client_id: clientId,
});
const firstPost = await runAs(
  ada,
  `select public.save_post(null, $1::jsonb, 'idempotent-post', '{}'::text[], '[]'::jsonb, '{}'::text[], null) as res`,
  [postPayload],
);
const secondPost = await runAs(
  ada,
  `select public.save_post(null, $1::jsonb, 'idempotent-post', '{}'::text[], '[]'::jsonb, '{}'::text[], null) as res`,
  [postPayload],
);
check(
  firstPost.ok &&
    secondPost.ok &&
    firstPost.rows[0]?.res?.id &&
    firstPost.rows[0]?.res?.id === secondPost.rows[0]?.res?.id,
  'save_post returns the same post id when retried with identical client_id',
  `${firstPost.message} | ${secondPost.message}`,
);

await db.close();
process.exit(summary() === 0 ? 0 : 1);
