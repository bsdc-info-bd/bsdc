#!/usr/bin/env node
/**
 * Every proof this repository makes about its database, in one command.
 *
 * Each harness replays `supabase/migrations/` from nothing into an in-process
 * Postgres (PGlite), then asks the database the questions the migration
 * promised to answer — as `anon`, as a member, as staff, as the owner. Nothing
 * here touches a network or a secret: the schema is built from the files in
 * this repository, so a claim about production can be checked before it is
 * deployed, and checked again by CI on every pull request.
 *
 *      npm run db:prove
 *
 * Add a harness by dropping `tNN.mjs` in this directory **and listing it in
 * HARNESSES below** — a file that is present but unlisted is not run, and nothing
 * says so. A harness exits non-zero when any one of its checks fails.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

const HARNESSES = [
  ['t15.mjs', 'courses, quizzes, certificates and the counters behind them'],
  ['t19.mjs', 'the platform tables staff write — incidents, notices, service checks'],
  ['t20.mjs', 'the thirty day recovery window: trash, restore, expiry, purge'],
  ['t21.mjs', 'the messenger: publication, replica identity, reactions, receipts, privacy'],
  ['t22.mjs', 'a profile row without a handle, and a picture that survives a sign-in'],
  ['t23.mjs', 'the post author as moderator, and the row they can read again'],
  ['t24.mjs', '0046–0065 applied three times over: nothing doubles, nothing breaks'],
  ['t25.mjs', 'the new endpoints refuse anonymous callers and serve members'],
  ['t26.mjs', 'anonymous callers lose the routines that demand a member, and nobody else does'],
  ['t27.mjs', 'the first owner has a door, and nobody else walks through it'],
  ['t28.mjs', 'legacy Storage stays owner-scoped; new bytes go exclusively to ImgBB'],
  ['t29.mjs', 'a voice note has a kind, and an archive is a write a member can make'],
  [
    't30.mjs',
    'every directory has a door: a member can create an event, a job, a gig, a project, a group',
  ],
  ['t31.mjs', 'push reaches a closed browser, and only the people it should'],
  ['t32.mjs', 'who to follow next, why, and who is never suggested'],
  ['t33.mjs', 'changing a handle leaves the old address working and the new one free'],
  ['t34.mjs', 'a migration that meets a schema it does not own — production\u2019s storage'],
  ['t35.mjs', 'a project has its own permalink, SEO and live sitemap entry'],
  ['t36.mjs', 'a project can be corrected, taken down, and shown with more than one picture'],
  ['t37.mjs', 'a private page is refused by the database as firmly as robots.txt promises'],
  ['t39.mjs', 'a listing has a page, and the sitemap tells the truth: jobs and events'],
  ['t40.mjs', 'a gig has a page, and an address that is not a page answers as missing'],
  [
    't41.mjs',
    'channel post privacy, OAuth email proof, redirect origin safety, and staff review queues',
  ],
  ['t42.mjs', 'post child reads inherit parent visibility, trash and channel membership'],
  ['t43.mjs', 'raw-table column grants protect media credentials and event join links'],
  ['t44.mjs', 'database authority denies stale staff claims after demotion or suspension'],
  [
    't45.mjs',
    'push carries its words: the delivery worker reads keys, refused strangers, suspended members and retiring devices',
  ],
  [
    't46.mjs',
    'an upload remembers how long it was promised for, and only an abandoned picture is swept',
  ],
  ['t47.mjs', 'a staff account can get in without being a member first'],
  [
    't48.mjs',
    'the database tested here is the database production deploys: extensions in `extensions`',
  ],
  ['t49.mjs', 'the inbox has a shape: one call, coalesced, and it knows where every line leads'],
  [
    't50.mjs',
    'a campaign is made by staff and read by the owner who paid for it, and by nobody else',
  ],
  ['t51.mjs', 'three implementations of one poisha: the wallet, the operator and the advertiser'],
  [
    't52.mjs',
    'issuing an advertiser account: once, as the staff member, without printing a password',
  ],
  ['t53.mjs', 'advertising charges respect one shared wallet and daily caps'],
  ['t54.mjs', 'accurate performance reports, private receipts and faithful certificate reprints'],
  ['t55.mjs', 'current corporate authority for campaigns, certificates and reports'],
  ['t56.mjs', 'messenger retries, private drafts, safe replies and membership boundaries'],
  [
    't57.mjs',
    '0085: push re-wake on repeated activity, follower post alerts, feed_new_count and FCM tokens',
  ],
  [
    't58.mjs',
    '0086: certificate/notice editing & revision history, templates, CLI macros, and bulk governance',
  ],
  [
    't59.mjs',
    '0087/0088: complete A-to-Z notification coverage, unified routing, @mentions, and push dispatch',
  ],
  [
    't60.mjs',
    '0089: rich creative customization, platform/language/topic targeting, guest telemetry, and staff editing',
  ],
  [
    't61.mjs',
    '0090: per-device push delivery receipts, multi-device partial failures, push_content window, and seq-scoped instant trigger',
  ],
  [
    't62.mjs',
    '0091: certificate issuance, editing, amendment/reissue, revocation, and template RPC validation without 23514/23503 leaks',
  ],
  [
    't63.mjs',
    '0092: follower privacy (`showFollowers`), profile social lists, rich autocomplete, chat member picker, and group creation',
  ],
  [
    't64.mjs',
    'fresh-messenger reset: clears all conversations, messages, drafts, reactions, receipts, pins, stars, send requests, messenger reports, and messenger notifications atomically',
  ],
  [
    't65.mjs',
    '0093: every real ad click is counted and billed, with per-identity double-tap, hourly, and daily spam guards',
  ],
  [
    't66.mjs',
    '0094: cash-on-delivery marketplace: vendor application, credits, listing, ordering, order lifecycle, reviews, and RLS',
  ],
  [
    't67.mjs',
    '0101: self-service advertising: campaign builder, bKash payment reports, staff approval that credits the wallet, and money reserved once',
  ],
  [
    't68.mjs',
    "0102: the event calendar returns each event's own time zone, with its grants unchanged",
  ],
  [
    't69.mjs',
    '0103: listing skills are stored in one normalised form, so a skill filter finds jobs and gigs whatever case they were typed in',
  ],
  [
    't70.mjs',
    '0105: the main administrator can approve a vendor, and the owner holds every permission',
  ],
  [
    't71.mjs',
    '0106: marketplace products and shops are public, listed in the sitemap, and described to crawlers',
  ],
  ['t72.mjs', '0107: no live database function deletes without a WHERE clause (safe-update)'],
  ['t73.mjs', '0108: shop delivery areas and charges, and admin-editable credit package prices'],
  [
    't74.mjs',
    '0110: shop opening hours, 3-mode custom delivery fees, and self-healing push registration',
  ],
  [
    't75.mjs',
    '0111: a gig client answers a proposal, and only that client — with the status column still server-owned',
  ],
  [
    't76.mjs',
    '0116/0117: the lighter image variant is refused when it is not a picture of this product, and updated_at moves',
  ],
  [
    't77.mjs',
    '0118: the internal writers (audit, deployment notes) refuse anon and members, and the owner still writes through them',
  ],
  [
    't78.mjs',
    '0119: a member deletes their own account — everything personal goes, the tombstone keeps no name, the owner and anon are refused',
  ],
  ['t79.mjs', '0120: a comment carries its own picture — and the sweeper is told not to delete it'],
  ['t80.mjs', '0121: a poll that has votes keeps its options — and still dies with its post'],
  ['t81.mjs', '0122: the marketplace home reads a page of shops, not every shop and its ledger'],
  ['t82.mjs', '0123: a post is saved once, or not at all'],
  ['t83.mjs', '0124: a tag a member types is a tag, not a suggestion'],
  [
    't84.mjs',
    '0125: admin credit-purchase queues, review permissions, and one-time wallet/vendor credits',
  ],
  [
    't85.mjs',
    'the existing marketplace.settings RPCs seed, update, validate, and permission-check vendor credit packages',
  ],
  [
    't86.mjs',
    '0126: rich job applications, private review queue, direct-link validation, decisions and no legacy RPC overload',
  ],
  [
    't87.mjs',
    'both web registration transports refresh metadata and isolate device management by UID',
  ],
  [
    't88.mjs',
    '0128: gigs, jobs, groups and events can be corrected, closed and deleted — and the gig proposal queue loads',
  ],
  [
    't89.mjs',
    '0129: a post can be placed in a channel, read from it, attributed by the feed and refused with a reason',
  ],
  ['t90.mjs', '0130: a channel can be built, named, ordered and closed'],
  ['t91.mjs', '0131: a marketplace remembers an address, and a shop can set a minimum order'],
  ['t92.mjs', '0132: an uploaded picture is a picture its owner can find again'],
  [
    't93.mjs',
    'the member-site rollout gate evaluates the contract it enforces, against the schema it guards',
  ],
  [
    't94.mjs',
    '0134: the permission spine — grants, denials, scopes and expiry, with nobody\u2019s answer changed',
  ],
  [
    't95.mjs',
    '0135: the audit trail becomes a record \u2014 a hashed origin, a field diff, and a guard that refuses to write without one',
  ],
  [
    't96.mjs',
    '0136: the command deck \u2014 every card permission-aware, self-describing and a door into the rows it counts',
  ],
  [
    't97.mjs',
    '0137: a bulk operation you can look at before you run it \u2014 plans, fingerprints, and a row that moved',
  ],
  [
    't98.mjs',
    '0138: the audit and authority screens \u2014 why somebody holds what they hold, and who is signed in',
  ],
  ['t99.mjs', '0139: a decision reaches the person it was made about'],
  [
    't100.mjs',
    '0140: a receipt for every staff action \u2014 what was done, to whom, why and by which route',
  ],
  ['t101.mjs', '0141: SEO coverage, a redirect that cannot loop, and the 404s worth redirecting'],
  [
    't102.mjs',
    '0142: a case joins the reports that belong together, and its timeline cannot be edited',
  ],
  ['t103.mjs', '0143: a standing ledger, a derived cache, and the read that proves they agree'],
  [
    't104.mjs',
    '0144: telemetry with its own age, a delta and its source, and a clock on every queue',
  ],
  ['t105.mjs', '0145: a brand theme is published by somebody who meant to publish it'],
  [
    't106.mjs',
    '0146: a person record, an appeal nobody judges alone, and a ladder that says what comes next',
  ],
  [
    't107.mjs',
    '0147: a certificate that reproduces byte for byte, a code that survives a hundred callers, and a notice that says it was withdrawn',
  ],
  [
    't108.mjs',
    '0148: a setting that cannot be wrong, a page that cannot be published broken, and a block that cannot outlive its review',
  ],
  [
    't109.mjs',
    '0149: a budget that needs three breaches, an incident that keeps its internal note private, and a verification desk that cannot enumerate',
  ],
  ['t110.mjs', '0150: internal catalogs carry explicit deny-all row policies'],
  [
    't111.mjs',
    '0151: members can read their own complete moderation cases, and staff must explain outcomes',
  ],
  ['t112.mjs', '0152: account and network evidence tables are explicitly deny-all'],
  ['t113.mjs', '0153: all mutable updated_at records have a timestamp-maintenance trigger'],
  ['t114.mjs', '0204: enterprise zero-trust security hardening (Response 2)'],
  ['t115.mjs', '0205: smart notifications, quiet hours and private realtime auth (Response 4)'],
  [
    't116.mjs',
    '0206: synced saved opportunities, saved searches, marketplace wishlist and recently viewed (Response 6)',
  ],
  ['t117.mjs', '0207: BSDC enterprise algorithmic ads engine 2.0'],
  ['t118.mjs', '0208: the paid verification badge — bKash review, timed entitlement, renewal'],
  ['t119.mjs', '0209: the verified name check in search — additive column, anon-readable'],
  ['t213.mjs', '0213/0222: automatic achievements, nine reaction ladders, public grants and SEO'],
  ['t214.mjs', '0214: cross-platform comment permalinks and channel privacy'],
  ['t215.mjs', '0215: deterministic Mini AI, meaningful streaks and local reminders'],
  ['t216.mjs', '0216: public tag catalog, private follows, followed-tag alerts and safe feeds'],
  [
    't217.mjs',
    '0217: personalized smart recommendations, bounded fallback and controlled delivery',
  ],
  ['t218.mjs', '0218: native billboard authoring, safe delivery and telemetry'],
  ['t219.mjs', '0219: organization, series, scheduling, governance and revision visibility'],
  ['t220.mjs', '0220: multi-reaction compatibility, feeds, reading lists and threaded comments'],
  ['t221.mjs', '0221: atomic publishing, tag semantics, podcasts and classifieds'],
  [
    't227.mjs',
    '0227: real-time affinity engine, four suggestion engines, digests and event-driven dispatch',
  ],
  ['t228.mjs', '0228: seo_entity_for_path rich entities and the IndexNow queue'],
  ['t229.mjs', '0229: ratings attributed to the reviewed thing (vendor, not product)'],
  ['t230.mjs', '0230: IndexNow tables locked by deny-all RLS policies'],
  ['t231.mjs', '0231: full-length bodies in seo_entity_for_path for the crawlable shell'],
  ['t232.mjs', '0232: timezone sync, streak windows, engagement quota and atomic device claims'],
  ['t233.mjs', '0233: AI tech tips publishing, budget bookkeeping and tag-matched fan-out'],
  ['t234.mjs', '0234: feed keyset cursor partitions pages exactly across timestamp ties'],
  ['rls-proof-run.mjs', "the repository's own scripts/rls-proof.sql, the CI gate"],
];

// The header says a file that is present but unlisted is not run. That was a warning
// to readers, which is the weakest kind of guard: `db:prove` counts the list it was
// given, so an orphan board is a green board. The directory is now checked against the
// registry, in both directions.
const listed = new Set(HARNESSES.map(([file]) => file));
const orphans = readdirSync(HERE)
  .filter((file) => /^t\d+\.mjs$/.test(file) && !listed.has(file))
  .sort();
if (orphans.length > 0) {
  console.error(
    `db:prove: ${orphans.length} proof file(s) are not in HARNESSES and would be skipped: ${orphans.join(
      ', ',
    )}`,
  );
  process.exit(1);
}
const missing = HARNESSES.filter(
  ([file]) => /^t\d+\.mjs$/.test(file) && !readdirSync(HERE).includes(file),
);
if (missing.length > 0) {
  console.error(
    `db:prove: HARNESSES lists file(s) that are not on disk: ${missing.map(([f]) => f).join(', ')}`,
  );
  process.exit(1);
}

const results = [];
for (const [file, description] of HARNESSES) {
  process.stdout.write(`\n=== ${file} — ${description}\n`);
  const run = spawnSync(process.execPath, [join(HERE, file)], { stdio: 'inherit' });
  results.push({ file, description, ok: run.status === 0 });
}

console.log('\n=== db:prove summary');
for (const { file, description, ok } of results) {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${file.padEnd(18)} ${description}`);
}
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} of ${results.length} harnesses passed`);
process.exit(failed.length === 0 ? 0 : 1);
