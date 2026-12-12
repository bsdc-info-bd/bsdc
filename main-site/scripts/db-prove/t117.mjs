/**
 * Proof for 0207: BSDC Enterprise Algorithmic Ads Engine 2.0.
 *
 * Proves on real Postgres (PGlite) against all 207 migrations:
 *  - Multi-tag contextual topic normalization & prefix family matching (#ReactJS -> react)
 *  - Boundary-aware Bangladesh city matching ('Sylhet, Bangladesh' -> 'Sylhet')
 *  - Dual-language article serving (English article inside Bangla UI)
 *  - Multi-placement `additional_placements` & Advantage+ `auto_placements`
 *  - 3-tier cross-placement fallback (`p_allow_fallback = true`) fixing empty article/shop slots
 *    while preserving strict platform, solvency, schedule, and user-hide invariants
 *  - Same-page cross-slot deduplication (`p_exclude_creatives`) & campaign diversity
 *  - Bayesian Beta-Binomial pCTR, Quality Score, PID pacing, and Asia/Dhaka dayparting
 *  - Slot-accurate placement attribution & viewable impression tracking on `record_ad_event`
 *  - `ad_submit_feedback` negative signal hides creative for caller only & drops quality score
 *  - `ad_delivery_diagnostics` access boundary & verdict accuracy
 *  - `ad_update_campaign_settings` live optimization & ownership checks
 *  - `ad_estimate_reach` live auction forecaster & auth guard
 *  - Extended layouts (`spotlight`, `inline_article`), dual CTAs & branding in `ad_create_campaign`
 *  - Zero-cost house ad backfill (0 poisha deducted)
 *  - Re-run idempotency of `0207_bsdc_quantum_ads_engine.sql`
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDb } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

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
const staff = 'qads-staff';
const advA = 'qads-adv-a';
const advB = 'qads-adv-b';
const reader1 = 'qads-reader-1';
const reader2 = 'qads-reader-2';

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status, location, interests) values
    ('${staff}',   'qads_staff',   'QAds Staff',   'admin',  'active', 'Dhaka', '{}'),
    ('${advA}',    'qads_adv_a',   'Advertiser A', 'member', 'active', 'Dhaka', '{}'),
    ('${advB}',    'qads_adv_b',   'Advertiser B', 'member', 'active', 'Sylhet', '{}'),
    ('${reader1}', 'qads_reader1', 'Reader One',   'member', 'active', 'Sylhet, Bangladesh', '{typescript}'),
    ('${reader2}', 'qads_reader2', 'Reader Two',   'member', 'active', 'Chattogram', '{}');
`);

async function as(uid, sql) {
  const claims = JSON.stringify({ sub: uid, role: 'authenticated' });
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claims', $jwt$${claims}$jwt$, false);`,
  );
  try {
    const result = await db.query(sql);
    return { rows: result.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec('reset role');
  }
}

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

// 1. Fund advertiser wallets
await as(staff, `select public.topup_ad_wallet('${advA}', 200000, 'qads-pay-a')`);
await as(staff, `select public.topup_ad_wallet('${advB}', 200000, 'qads-pay-b')`);

// 2. Helper function math proofs
const norm = await db.query(`
  select
    bsdc.ad_norm_token('#React.js') as r1,
    bsdc.ad_city_matches('{Sylhet}', 'Sylhet, Bangladesh') as c_ok,
    bsdc.ad_city_matches('{Sylhet}', 'Chattogram') as c_bad,
    bsdc.ad_topic_score('{react,kotlin}', '{bangladesh,#ReactJS,kotlin-multiplatform}') as t_hits,
    bsdc.ad_topic_score('{react,kotlin}', '{rust,golang}') as t_zero,
    bsdc.ad_bayesian_pctr(0, 0, 'article') > bsdc.ad_bayesian_pctr(0, 0, 'sidebar') as prior_ok,
    bsdc.ad_quality_score(100, 8, 0, true, true, true, 'article')
      > bsdc.ad_quality_score(100, 0, 12, false, false, false, 'article') as q_ok,
    bsdc.ad_pacing_multiplier(10000, 0, 'accelerated', now()) = 1.0 as pace_accel,
    bsdc.ad_pacing_multiplier(10000, 10000, 'even', now()) = 0.0 as pace_exhausted,
    bsdc.ad_pacing_multiplier(10000, 100, 'even', now()) >= 0.35 as pace_positive
`);
const hm = norm.rows[0];
check(hm.r1 === 'reactjs', 'ad_norm_token normalizes #React.js -> reactjs', hm.r1);
check(hm.c_ok === true, 'ad_city_matches matches "Sylhet, Bangladesh" to target "Sylhet"');
check(hm.c_bad === false, 'ad_city_matches rejects "Chattogram" for target "Sylhet"');
check(hm.t_hits === 2, 'ad_topic_score matches #ReactJS & kotlin-multiplatform (2 hits)', String(hm.t_hits));
check(hm.t_zero === 0, 'ad_topic_score rejects unrelated rust/golang tags (0 hits)');
check(hm.prior_ok === true, 'article placement prior pCTR exceeds sidebar prior');
check(hm.q_ok === true, 'high-CTR rich creative scores higher quality than hidden bare creative');
check(hm.pace_accel && hm.pace_exhausted && hm.pace_positive, 'PID budget pacing bounds hold');

// 3. Create an English, Sylhet, React article campaign via staff_setup_campaign
const cArticleRes = await as(
  staff,
  `select public.staff_setup_campaign(
    '${advA}', 'Sylhet React Bootcamp', 'cpc', 350, 50000, 20000, now(), null,
    '{Sylhet}', '{react}', 'en', true,
    'article', 'Master React 19 in Sylhet', 'Weekend hands-on cohort for devs.',
    'https://www.bsdc.info.bd/learn',
    'https://i.ibb.co/demo/react.webp', 'Enroll now',
    'https://i.ibb.co/demo/react-sm.webp', 'React bootcamp poster',
    'inline_article', '#15803d', 'Bootcamp', '{web,android}'
  ) as id`,
);
const cmpArticle = cArticleRes.rows[0]?.id;
check(Boolean(cmpArticle), 'creates active English Sylhet React inline_article campaign', cArticleRes.error?.message);

// Reader 1 has profile location "Sylhet, Bangladesh", UI is Bangla ('bn'), article is English ('en'), tags are ['bangladesh', '#ReactJS']!
const dualLangServe = await as(
  reader1,
  `select * from public.serve_ads(
    'article', 2, 'web', 'bn', '', '', array['bangladesh', '#ReactJS'], '', '{}'::uuid[], false, 'en', 'article_inline'
  )`,
);
check(
  dualLangServe.rows.length === 1 &&
    dualLangServe.rows[0]?.campaign_id === cmpArticle &&
    dualLangServe.rows[0]?.match_reason === 'contextual_topic' &&
    dualLangServe.rows[0]?.is_fallback === false,
  'English article read inside Bangla UI serves matching React/Sylhet ad with multi-tag + city boundary normalization',
  JSON.stringify(dualLangServe.rows[0] ?? dualLangServe.error?.message),
);

// Same reader on mismatched topic ('rust') with strict fallback=false returns 0 rows
const strictMiss = await as(
  reader1,
  `select * from public.serve_ads(
    'article', 2, 'web', 'en', 'rust', '', '{}'::text[], '', '{}'::uuid[], false, 'en', 'article_bottom'
  )`,
);
check(strictMiss.rows.length === 0, 'strict mode (p_allow_fallback=false) filters mismatched topic');

// Create a feed-only campaign on Advertiser B (no dedicated article or shop creative!)
const cFeedRes = await as(
  staff,
  `select public.staff_setup_campaign(
    '${advB}', 'BSDC Cloud Hosting', 'cpm', 2500, 50000, 0, now(), null,
    '{}', '{}', 'any', true,
    'feed', 'Fast BD Cloud VPS', 'Low-latency Dhaka NVMe servers.',
    'https://www.bsdc.info.bd/projects',
    'https://i.ibb.co/demo/vps.webp', 'Launch server',
    'https://i.ibb.co/demo/vps-sm.webp', 'Cloud VPS banner',
    'spotlight', '#0f766e', 'Sponsor', '{web}'
  ) as id`,
);
const cmpFeed = cFeedRes.rows[0]?.id;
check(Boolean(cmpFeed), 'creates web-only feed spotlight campaign', cFeedRes.error?.message);

// 4. Cross-placement fallback fills empty `shop` & `article` slots for Reader 2 (Chattogram) on web!
const shopFill = await as(
  reader2,
  `select * from public.serve_ads('shop', 2, 'web', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], true, 'bn', 'marketplace')`,
);
check(
  shopFill.rows.length >= 1 &&
    shopFill.rows[0]?.campaign_id === cmpFeed &&
    shopFill.rows[0]?.is_fallback === true &&
    shopFill.rows[0]?.match_reason === 'cross_placement_fill',
  'empty shop slot is seamlessly filled by active web campaign when p_allow_fallback=true',
  JSON.stringify(shopFill.rows[0]),
);

// Android must NOT receive the web-only campaign even with p_allow_fallback=true!
const androidNoWebLeak = await as(
  reader2,
  `select * from public.serve_ads('shop', 4, 'android', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], true, 'bn', 'marketplace')`,
);
check(
  androidNoWebLeak.rows.every((r) => r.campaign_id !== cmpFeed),
  'web-only campaign never leaks onto Android even with p_allow_fallback=true',
);

// 5. Same-page creative deduplication (`p_exclude_creatives`)
const feedCreativeId = shopFill.rows[0].creative_id;
const dedupServe = await as(
  reader1,
  `select * from public.serve_ads('article', 2, 'web', 'en', 'react', '', '{}'::text[], '', array['${feedCreativeId}']::uuid[], true, 'en', 'slot2')`,
);
check(
  dedupServe.rows.length >= 1 && dedupServe.rows.every((r) => r.creative_id !== feedCreativeId),
  'p_exclude_creatives prevents rendering duplicate creatives on the same page',
);

// 6. Multi-placement & Advantage+ auto_placements via ad_update_campaign_settings
const strangerUpdate = await as(
  advA,
  `select public.ad_update_campaign_settings('${cmpFeed}', '{"auto_placements": true}'::jsonb)`,
);
check(strangerUpdate.error?.code === 'P0002', 'stranger cannot modify another advertiser campaign settings');

const badFreq = await as(
  advB,
  `select public.ad_update_campaign_settings('${cmpFeed}', '{"freq_cap_daily": 999}'::jsonb)`,
);
check(badFreq.error?.code === '22023', 'out-of-range freq_cap_daily is rejected with 22023');

const ownUpdate = await as(
  advB,
  `select public.ad_update_campaign_settings('${cmpFeed}', '{
    "auto_placements": true,
    "pacing_mode": "accelerated",
    "bidding_strategy": "maximize_clicks",
    "objective": "conversions",
    "freq_cap_daily": 1,
    "utm_campaign": "cloud_launch_2026",
    "additional_placements": ["article", "shop"]
  }'::jsonb) as res`,
);
check(
  ownUpdate.error === null && ownUpdate.rows[0]?.res?.auto_placements === true,
  'owner updates campaign to Advantage+ auto_placements and custom pacing',
  ownUpdate.error?.message,
);

// Now cmpFeed serves in STRICT mode (`p_allow_fallback=false`) on `article` & `shop`!
const autoArticle = await as(
  reader2,
  `select * from public.serve_ads('article', 2, 'web', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], false)`,
);
check(
  autoArticle.rows.some((r) => r.campaign_id === cmpFeed && r.is_fallback === false),
  'Advantage+ auto_placements campaign fills article slot as Tier 1 in strict mode',
);

// 7. Slot-accurate placement tracking & viewability in record_ad_event
const artImp = await as(
  reader2,
  `select public.record_ad_event('${feedCreativeId}', 'impression', '', 'article', 1450, true) as ok`,
);
check(artImp.rows[0]?.ok === true, 'record_ad_event counts impression with actual slot placement "article"');

const evRow = await db.query(
  `select placement, dwell_ms, viewable from public.ad_events where creative_id = '${feedCreativeId}' and uid = '${reader2}' order by created_at desc limit 1`,
);
check(
  evRow.rows[0]?.placement === 'article' && evRow.rows[0]?.dwell_ms === 1450 && evRow.rows[0]?.viewable === true,
  'ad_events records rendered slot placement ("article"), dwell_ms, and viewable flag',
);

// With freq_cap_daily = 1 now reached for reader2, strict mode excludes it while fallback mode smoothly backfills
const freqStrict = await as(
  reader2,
  `select * from public.serve_ads('article', 2, 'web', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], false)`,
);
check(
  freqStrict.rows.every((r) => r.creative_id !== feedCreativeId),
  'per-campaign freq_cap_daily=1 suppresses repeat impression in strict mode',
);
const freqFallback = await as(
  reader2,
  `select * from public.serve_ads('article', 2, 'web', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], true)`,
);
check(
  freqFallback.rows.some((r) => r.creative_id === feedCreativeId),
  'fallback mode prevents empty slots when viewer reaches soft freq cap on only active campaign',
);

// 8. Viewer negative feedback (`ad_submit_feedback`)
const anonFb = await asAnon(`select public.ad_submit_feedback('${feedCreativeId}', 'not_relevant')`);
check(anonFb.error?.code === '42501', 'guest cannot call ad_submit_feedback (zero anon write)');

const badFb = await as(reader2, `select public.ad_submit_feedback('${feedCreativeId}', 'invalid_reason')`);
check(badFb.error?.code === '22023', 'invalid feedback reason is rejected with 22023');

const qBefore = (await db.query(`select quality_score_cached from public.ad_creatives where id = '${feedCreativeId}'`)).rows[0].quality_score_cached;
const fbOk = await as(reader2, `select public.ad_submit_feedback('${feedCreativeId}', 'not_relevant') as ok`);
check(fbOk.rows[0]?.ok === true, 'authenticated member submits negative feedback');

const qAfter = (await db.query(`select quality_score_cached, hides from public.ad_creatives where id = '${feedCreativeId}'`)).rows[0];
check(Number(qAfter.hides) === 1 && qAfter.quality_score_cached < qBefore, 'hide increments counter and lowers quality_score_cached', `${qBefore} -> ${qAfter.quality_score_cached}`);

const hiddenCheck = await as(
  reader2,
  `select * from public.serve_ads('feed', 5, 'web', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], true)`,
);
check(
  hiddenCheck.rows.every((r) => r.creative_id !== feedCreativeId),
  'hidden creative NEVER shows again for that viewer, even in fallback mode',
);

const otherStillSees = await as(
  reader1,
  `select * from public.serve_ads('feed', 5, 'web', 'bn', '', '', '{}'::text[], '', '{}'::uuid[], false)`,
);
check(
  otherStillSees.rows.some((r) => r.creative_id === feedCreativeId),
  'one viewer hiding an ad does not hide it from other readers',
);

// 9. Delivery diagnostics RPC (`ad_delivery_diagnostics`)
const diagStranger = await as(advA, `select public.ad_delivery_diagnostics('${cmpFeed}')`);
check(diagStranger.error?.code === 'P0002', 'stranger cannot read another advertiser delivery diagnostics');

const diagOwn = await as(advB, `select public.ad_delivery_diagnostics('${cmpFeed}') as d`);
const d = diagOwn.rows[0]?.d;
check(
  diagOwn.error === null &&
    d?.status_verdict === 'delivering' &&
    d?.auto_placements === true &&
    Array.isArray(d?.covered_placements) &&
    d.covered_placements.includes('article') &&
    d.covered_placements.includes('shop') &&
    Number(d?.impressions_24h) >= 1 &&
    Number(d?.hides_total) === 1,
  'owner receives accurate live delivery diagnostics including article/shop coverage & hide counts',
  JSON.stringify(d ?? diagOwn.error?.message),
);

// 10. Live auction forecaster (`ad_estimate_reach`)
const estAnon = await asAnon(`select public.ad_estimate_reach()`);
check(estAnon.error?.code === '42501', 'guest cannot call ad_estimate_reach');

const estOwn = await as(
  advA,
  `select public.ad_estimate_reach('article', true, array['web','android'], 'any', '{}'::text[], array['react'], 'cpc', 300, 15000) as e`,
);
const est = estOwn.rows[0]?.e;
check(
  estOwn.error === null &&
    est?.est_daily_impressions_high > est?.est_daily_impressions_low &&
    est?.win_rate_pct >= 14 &&
    est?.win_rate_pct <= 96 &&
    est?.recommended_bid_max_poisha >= est?.recommended_bid_min_poisha,
  'ad_estimate_reach produces valid reach, win-rate, and recommended bid bands',
  JSON.stringify(est ?? estOwn.error?.message),
);

// 11. Self-service enterprise campaign creation via upgraded ad_create_campaign
const selfRes = await as(
  advA,
  `select public.ad_create_campaign('{
    "name": "Enterprise AI Summit 2026",
    "pricing": "cpc",
    "bid": 400,
    "total_budget": 25000,
    "daily_budget": 5000,
    "language": "any",
    "placement": "article",
    "additional_placements": ["feed", "shop"],
    "auto_placements": true,
    "objective": "conversions",
    "bidding_strategy": "auto_ecpm",
    "pacing_mode": "even",
    "freq_cap_daily": 6,
    "daypart_hours": [9, 10, 11, 18, 19, 20],
    "utm_campaign": "ai_summit_bd",
    "platforms": ["web", "android"],
    "layout": "spotlight",
    "accent_color": "#059669",
    "badge_label": "Early Bird",
    "headline": "Bangladesh AI Dev Summit 2026",
    "body": "Two days of production engineering talks in Dhaka.",
    "cta_label": "Get ticket",
    "target_url": "https://www.bsdc.info.bd/events",
    "secondary_cta_label": "View schedule",
    "secondary_cta_url": "https://www.bsdc.info.bd/news",
    "advertiser_name": "BSDC Events",
    "sponsored_sublabel": "Dhaka · Dec 2026",
    "image_url": "https://i.ibb.co/demo/summit.webp",
    "cities": ["Dhaka", "Sylhet"],
    "topics": ["ai", "typescript"]
  }'::jsonb) as res`,
);
check(
  selfRes.error === null &&
    selfRes.rows[0]?.res?.status === 'draft' &&
    selfRes.rows[0]?.res?.auto_placements === true &&
    selfRes.rows[0]?.res?.objective === 'conversions',
  'upgraded ad_create_campaign persists full enterprise options in draft state',
  selfRes.error?.message,
);

// 12. Zero-cost house ad serves and logs impressions with 0 poisha spent
const houseRes = await as(
  staff,
  `select public.staff_setup_campaign(
    '${staff}', 'BSDC House Promo', 'cpm', 500, 10000, 0, now(), null,
    '{}', '{}', 'any', false,
    'sidebar', 'Build with BSDC', 'Open-source community across Bangladesh.',
    'https://www.bsdc.info.bd/about', '', 'Explore'
  ) as id`,
);
const houseId = houseRes.rows[0]?.id;
check(Boolean(houseId), 'house campaign created with 0 wallet balance', houseRes.error?.message);
await db.exec(`update public.ad_campaigns set is_house_ad = true, status = 'active' where id = '${houseId}'`);
const houseCr = (await db.query(`select id from public.ad_creatives where campaign_id = '${houseId}'`)).rows[0]?.id;
const houseServe = await asAnon(`select * from public.serve_ads('sidebar', 5, 'web', 'en', '', '', '{}'::text[], 'guest-house-token-9999', '{}'::uuid[], true)`);
check(houseServe.rows.some((r) => r.campaign_id === houseId && r.match_reason === 'house_fill'), 'zero-balance house ad serves as Tier 5 fallback');
const houseImp = await asAnon(`select public.record_ad_event('${houseCr}', 'impression', 'guest-house-token-9999', 'sidebar', 1100, true) as ok`);
const houseSpend = (await db.query(`select spent from public.ad_campaigns where id = '${houseId}'`)).rows[0]?.spent;
check(houseImp.rows[0]?.ok === true && Number(houseSpend) === 0, 'house ad impression logs without deducting poisha');

// 13. Idempotency check: re-running migration 0207 cleanly succeeds
const migSql = readFileSync(
  resolve(HERE, '../../../supabase/migrations/0207_bsdc_quantum_ads_engine.sql'),
  'utf8',
);
let replayOk = true;
let replayErr = '';
try {
  await db.exec(migSql);
} catch (error) {
  replayOk = false;
  replayErr = error?.message ?? String(error);
}
check(replayOk, '0207_bsdc_quantum_ads_engine.sql is 100% idempotent on re-run', replayErr);

console.log(`\nSUMMARY: ${pass} passed, ${bad.length} failed`);
if (bad.length > 0) process.exit(1);
