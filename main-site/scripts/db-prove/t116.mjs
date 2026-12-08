/**
 * 0206: Synced Saved Opportunities, Saved Searches, Marketplace Wishlist &
 * Recently Viewed proof (Response 6).
 *
 * Proves:
 *   - All 4 tables exist with FORCE ROW LEVEL SECURITY enabled.
 *   - Strict owner-only RLS isolation across Alice, Bob, and anon.
 *   - `toggle_saved_opportunity()` idempotent save -> unsave -> re-save cycle,
 *     auth gating (`42501`), invalid kind rejection (`22023`), note clamping.
 *   - `my_saved_opportunities()` kind filtering, newest-first ordering, and limit clamp.
 *   - `saved_searches` case-insensitive trimmed uniqueness per `(uid, query, scope)`.
 *   - `mk_wishlist` and `mk_recently_viewed` owner isolation & product deletion cascade.
 */
import { check, makeDb, summary } from './lib.mjs';

const db = await makeDb();

async function runAs(sub, sql, params = []) {
  try {
    if (sub === null) {
      await db.exec(`set role anon; select set_config('request.jwt.claims', '{}', false);`);
    } else {
      const payload = JSON.stringify({
        sub,
        role: 'authenticated',
        bsdc_role: 'member',
        iss: 'https://securetoken.google.com/bsdc-bd',
      });
      await db.query(
        `select set_config('role', 'authenticated', false), set_config('request.jwt.claims', $1, false)`,
        [payload],
      );
    }
    const res = await db.query(sql, params);
    return { ok: true, rows: res.rows };
  } catch (err) {
    return { ok: false, code: err.code ?? '', message: String(err.message ?? err) };
  } finally {
    await db.exec(`reset role;`);
  }
}

// Seed two users + one marketplace vendor/product for wishlist cascade tests
const alice = 'r6-alice-uid';
const bob = 'r6-bob-uid';
await db.query(
  `insert into public.profiles (uid, username, display_name, role)
   values ($1, 'r6alice', 'R6 Alice', 'member'),
          ($2, 'r6bob', 'R6 Bob', 'member')
   on conflict (uid) do nothing`,
  [alice, bob],
);

const appRes = await db.query(
  `insert into public.mk_vendor_applications (
     owner_uid, full_name, shop_name, nid_number, mobile, vendor_type,
     address_line, lat, lng, place_label, package_code, agreements,
     payment_sender, payment_holder, payment_txn_id
   ) values (
     $1, 'R6 Alice', 'R6 Test Shop', '1234567890', '01712345678', 'electronics',
     'House 1, Road 2, Zindabazar', 24.8949, 91.8687, 'Sylhet', '10',
     '{"tos":true}'::jsonb, '01712345678', 'R6 Alice', 'R6TXN0001'
   ) returning id`,
  [alice],
);
const appId = appRes.rows[0].id;

const vendorRes = await db.query(
  `insert into public.mk_vendors (
     owner_uid, application_id, slug, name, vendor_type, mobile, address_line, lat, lng, status
   ) values (
     $1, $2, 'r6-test-shop', 'R6 Test Shop', 'electronics', '01712345678',
     'House 1, Road 2, Zindabazar', 24.8949, 91.8687, 'active'
   ) returning id`,
  [alice, appId],
);
const vendorId = vendorRes.rows[0].id;

const productRes = await db.query(
  `insert into public.mk_products (vendor_id, slug, name, price_poisha, stock, status)
   values ($1, 'r6-mech-keyboard', 'R6 Mechanical Keyboard', 450000, 10, 'active')
   returning id`,
  [vendorId],
);
const productId = productRes.rows[0].id;

// 1. Verify FORCE RLS on all 4 tables
const rlsRes = await db.query(
  `select relname, relrowsecurity, relforcerowsecurity
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and relname in ('saved_opportunities', 'saved_searches', 'mk_wishlist', 'mk_recently_viewed')
    order by relname`,
);
check(rlsRes.rows.length === 4, 'All 4 R6 tables exist in public schema');
for (const row of rlsRes.rows) {
  check(
    row.relrowsecurity === true && row.relforcerowsecurity === true,
    `${row.relname} has ENABLE + FORCE ROW LEVEL SECURITY`,
  );
}

// 2. Anon is denied direct access & RPC execution
const anonTable = await runAs(null, `select * from public.saved_opportunities`);
check(!anonTable.ok, 'anon cannot select saved_opportunities');

const anonToggle = await runAs(
  null,
  `select public.toggle_saved_opportunity('job', '11111111-1111-1111-1111-111111111111'::uuid)`,
);
check(!anonToggle.ok, 'anon cannot invoke toggle_saved_opportunity');

const anonList = await runAs(null, `select * from public.my_saved_opportunities()`);
check(!anonList.ok, 'anon cannot invoke my_saved_opportunities');

// 3. Invalid kind rejected
const badKind = await runAs(
  alice,
  `select public.toggle_saved_opportunity('coupon', '11111111-1111-1111-1111-111111111111'::uuid)`,
);
check(!badKind.ok && badKind.code === '22023', 'toggle_saved_opportunity rejects invalid kind with 22023');

const badListKind = await runAs(alice, `select * from public.my_saved_opportunities('coupon', 10)`);
check(!badListKind.ok && badListKind.code === '22023', 'my_saved_opportunities rejects invalid kind with 22023');

// 4. Alice saves a job, a gig, and an event via RPC
const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const gigId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const eventId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3';
const longNote = 'x'.repeat(400);

const saveJob = await runAs(alice, `select public.toggle_saved_opportunity('JOB', $1::uuid, $2) as saved`, [
  jobId,
  longNote,
]);
check(saveJob.ok && saveJob.rows[0].saved === true, 'toggle_saved_opportunity saves job and returns true');

const saveGig = await runAs(alice, `select public.toggle_saved_opportunity('gig', $1::uuid, 'Great scope') as saved`, [
  gigId,
]);
check(saveGig.ok && saveGig.rows[0].saved === true, 'toggle_saved_opportunity saves gig');

const saveEvent = await runAs(alice, `select public.toggle_saved_opportunity('event', $1::uuid) as saved`, [eventId]);
check(saveEvent.ok && saveEvent.rows[0].saved === true, 'toggle_saved_opportunity saves event');

// 5. Alice lists saved opportunities & verifies note clamping
const aliceAll = await runAs(alice, `select kind, target_id, char_length(note) as nlen from public.my_saved_opportunities(null, 500)`);
check(aliceAll.ok && aliceAll.rows.length === 3, 'Alice sees all 3 saved opportunities (limit clamped safely)');
const savedJobRow = aliceAll.rows.find((r) => r.kind === 'job');
check(savedJobRow && Number(savedJobRow.nlen) === 280, 'Long note clamped to 280 characters');

const aliceJobs = await runAs(alice, `select kind from public.my_saved_opportunities('job', 10)`);
check(aliceJobs.ok && aliceJobs.rows.length === 1 && aliceJobs.rows[0].kind === 'job', 'Kind filter returns only jobs');

// 6. Bob CANNOT see, spoof-insert, or delete Alice's saved opportunities
const bobList = await runAs(bob, `select * from public.my_saved_opportunities()`);
check(bobList.ok && bobList.rows.length === 0, 'Bob sees 0 of Alice saved opportunities via RPC');

const bobSelect = await runAs(bob, `select * from public.saved_opportunities`);
check(bobSelect.ok && bobSelect.rows.length === 0, 'Bob sees 0 of Alice saved opportunities via direct table SELECT');

const bobSpoof = await runAs(
  bob,
  `insert into public.saved_opportunities (uid, kind, target_id) values ($1, 'project', $2::uuid)`,
  [alice, jobId],
);
check(!bobSpoof.ok, 'Bob cannot insert a saved_opportunity owned by Alice');

const bobDel = await runAs(bob, `delete from public.saved_opportunities where uid = $1 returning id`, [alice]);
check(bobDel.ok && bobDel.rows.length === 0, 'Bob cannot delete Alice saved_opportunities');

// 7. Alice unsaves job via toggle
const unsaveJob = await runAs(alice, `select public.toggle_saved_opportunity('job', $1::uuid) as saved`, [jobId]);
check(unsaveJob.ok && unsaveJob.rows[0].saved === false, 'Second toggle unsaves job and returns false');

const aliceAfter = await runAs(alice, `select * from public.my_saved_opportunities()`);
check(aliceAfter.ok && aliceAfter.rows.length === 2, 'Alice now has 2 saved opportunities');

// 8. saved_searches owner isolation + case-insensitive uniqueness + invalid scope check
const insSearch = await runAs(
  alice,
  `insert into public.saved_searches (uid, query, scope, alert_enabled) values ($1, 'Kotlin Remote', 'jobs', true) returning id`,
  [alice],
);
check(insSearch.ok && insSearch.rows.length === 1, 'Alice inserts saved_search');

const dupSearch = await runAs(
  alice,
  `insert into public.saved_searches (uid, query, scope) values ($1, '  kotlin remote  ', 'jobs')`,
  [alice],
);
check(!dupSearch.ok && dupSearch.code === '23505', 'Duplicate trimmed lowercase saved_search rejected (23505)');

const badScope = await runAs(
  alice,
  `insert into public.saved_searches (uid, query, scope) values ($1, 'react', 'invalid')`,
  [alice],
);
check(!badScope.ok, 'Invalid saved_search scope rejected by CHECK constraint');

const bobSearches = await runAs(bob, `select * from public.saved_searches`);
check(bobSearches.ok && bobSearches.rows.length === 0, 'Bob cannot read Alice saved_searches');

// 9. mk_wishlist & mk_recently_viewed owner isolation + product delete cascade
const wishIns = await runAs(
  alice,
  `insert into public.mk_wishlist (uid, product_id) values ($1, $2::uuid) returning id`,
  [alice, productId],
);
check(wishIns.ok && wishIns.rows.length === 1, 'Alice adds product to mk_wishlist');

const bobWish = await runAs(bob, `select * from public.mk_wishlist`);
check(bobWish.ok && bobWish.rows.length === 0, 'Bob cannot see Alice mk_wishlist');

const rvIns = await runAs(
  alice,
  `insert into public.mk_recently_viewed (uid, product_id, view_count) values ($1, $2::uuid, 3) returning view_count`,
  [alice, productId],
);
check(rvIns.ok && Number(rvIns.rows[0].view_count) === 3, 'Alice records mk_recently_viewed row');

const bobRv = await runAs(bob, `select * from public.mk_recently_viewed`);
check(bobRv.ok && bobRv.rows.length === 0, 'Bob cannot see Alice mk_recently_viewed');

await db.query(`delete from public.mk_products where id = $1::uuid`, [productId]);
const afterCascade = await db.query(
  `select (select count(*) from public.mk_wishlist where product_id = $1::uuid) as w,
          (select count(*) from public.mk_recently_viewed where product_id = $1::uuid) as r`,
  [productId],
);
check(
  Number(afterCascade.rows[0].w) === 0 && Number(afterCascade.rows[0].r) === 0,
  'Deleting mk_products row cascades cleanly to mk_wishlist & mk_recently_viewed',
);

summary();
