# 09a — Response log archive: Responses 3–13

> Split out of `09-response-log.md` to keep that file inside the 700-line budget.
> Responses 14 onward stay there; the two files together are the log, and every commit
> hash in this half is still the hash that shipped.

---

## Responses 3–13

### Response 13 — Tracking

- **Commit:** `59a2282`. **Undal CI:** watched once; BSDC suites deferred to R30.
- **Files:** new Worker `undal/workers/tracking/` (`d1.ts`, 23 tests against real SQLite);
  `shared-edge/src/geo.ts`; `0167`; `prove-tracking.sql`; **new `10-as-built.md`**.
- **A plpgsql body is not validated when it is created.** `end_rider_shift()` wrote
  `undal_presence.updated_at` where the table has `last_heartbeat_at`: green migration,
  a failure on the first real Offline tap, at night.
- **The sweep cleared the wrong mirror:** Postgres positions were cleared for *ghost*
  sessions — the set with nothing to clear — so a parked rider kept a live-looking pin.
- **A position is not availability:** `zone_dispatch_supply()` joins the mirror to
  `undal_riders.status`, so a rider who ended their shift vanishes despite a good fix.
- **SQL is a value, not a side effect.** The first `d1.ts` took an executor and ran
  statements; the functions return SQL text — production on D1, CI on `node:sqlite`.
- **The heartbeat is the easy rule to omit:** a rider at a red light stops writing and "last
  seen 4 minutes ago" reads as a crash. 120 s is the compromise.
- **`stored:false` is a 200, an impossible fix a 400:** the first is a fix not worth a row
  (a 4xx makes a correct client log a failure at every red light), the second a GPS→cell
  handover that teleports the dot 4 km.
- **`03` reached 726/700 lines**, so the four "as built" notes for R10–13 moved to
  `10-as-built.md`; the contract tables never moved.
- **Carried forward:** `dispatch`'s delivery path should call `clear_rider_position()`
  rather than wait for the rider's next Offline tap.

### Response 12 — Notifications

- **Commit:** `6095398`. **Undal CI:** watched once; BSDC suites deferred to R30.
- **Files:** new Worker `workers/notifications/` (two services, 27 tests);
  `shared-edge/src/{fcm,fcm-send}.ts` (29 tests, a real 2048-bit key generated in-test);
  `0166`; `prove-notifications.sql`; both workflows.
- **`(uid, token)` was the wrong primary key, and it reads fine.** A token belongs to the
  *installation*, not the account: one phone signing in as two vendors produced two rows
  holding one token, so a push for the first landed in the second's pocket. 0166 adds a
  **partial unique index on `token` alone** and `register_push_token()` moves the row. The
  proof's first group is that sequence, because it is the bug a reviewer's eyes slide past.
- **`{ messageId }` could not answer what it looks like it answers.** An account has a phone
  and a tablet, so `/send` returns `ok = delivered > 0`; a wiped tablet must not make a live
  phone look broken.
- **A route guarded only by a service binding is guarded by nothing.** `/send` requires
  `X-Internal-Secret`, and **both existing callers** sent no header — which the new guard
  turns into a silent 403 on every offer push.
- **The secret's name stopped moving.** It was `DISPATCH_SECRET` with an empty placeholder in
  each Worker; three Workers sharing it is three chances to mistype a name whose only symptom
  is an unexplained 403. Now `UNDAL_INTERNAL_SECRET` end to end.
- **FCM v1 has no server key:** every send carries an `OAuth2` bearer bought with a JWT. The
  signer caches with a 5-minute margin and one in-flight renewal; a 401 retries **once** — a
  second is a credential problem pretending to be transient.
- **Data-only, and strings only.** No `notification` field, ever — the OS would render a
  banner the app cannot act on. Numbers are stringified, because FCM v1 rejects one with a
  400 indistinguishable from a working system.
- **A dead token is deleted; the fact is kept.** `undal_notifications` records `status`,
  `attempts` and `detail` for every send — the only way to answer "when did this rider stop
  receiving pushes".
- **Deliberately not done:** no idempotency key on `/send` — a duplicate push is a
  nuisance, suppressing a genuine one is a lost order.
- **Carried forward:** `core` sends `order_placed`/`cancelled`, `dispatch`
  `dispatch_offer`/`rider_assigned`; `GET /tokens` is R13's settings screen.

### Response 11 — Dispatch

- **Commit:** `264d205`. **Undal CI ✅** (`47358595126`) — all four jobs including the
  new `prove-dispatch.sql`; BSDC suites deferred to R30.
- **Files:** `workers/dispatch/` (`assignment`, `batching`, 29 tests); `dispatch.ts` (+36);
  `0165`; `prove-dispatch.sql`; `realtime` gained `runTimedSweeps()` and the `DISPATCH`
  binding; `05` §4.6.
- **`undal_rider_assignments` had a status column and no writer since 0154.** This is the
  writer, and where four sentences become refusals: one live offer per order (a partial
  unique index, not a racing `SELECT`), an offer belonging to one rider, a single-use pickup
  code, a delivery that pays once.
- **The ranking is in minutes, not kilometres.** `rankRiders()` scores *time to the vendor*:
  one 2 km away finishing a drop is worse than one 3 km away standing still. The radius
  *excludes* rather than depresses — 0.01 that could win a quiet afternoon is how someone
  waits forty minutes.
- **Two facts that look alike and are not.** An *expired* offer has had its minute; a
  *declined* one is available and only ranked 0.05 lower. Conflating them bounces an order
  between two riders until it dies — the bug the first test caught.
- **Batching's detour rule had to be re-read.** §2.5's "detour ≤ 15%" against the sum of
  separate routes can never exceed 1 — batching always saves the trip to the kitchen — so it
  rejects nothing. The rule that protects the customer is *marginal*.
- **The ledger index was wrong, and this is the first code that noticed.**
  `undal_ledger_sale_once` was `(order_id, kind)` and rejected the second `small_fee_share`
  row §2.4 *requires*; widened to `(order_id, kind, owner_uid)`, the double-tap guard
  survives. `complete_delivery()` writes seven rows, moves the COD purse, frees the rider.
- **Two deadlines that had no clock now have one.** `expire_unaccepted_orders()` and the
  60 s sweep ride `realtime`'s minute tick, both counted and neither fatal: an unreachable
  dispatch means an offer lives a minute longer, not that the tick failed.
- **The QR never leaves the Worker in the clear.** `/pickup/verify` hashes the scanned
  token before the RPC, so a Postgres log cannot be replayed at a counter — and three
  failure modes get three `code` values: "expired, rescan" and "check the digits" are
  different actions.
- **Carried forward:** `POST /assign` had no caller (R15); R13's mirror is what it reads.

### Response 10 — Realtime & presence

- **Commit:** `7af0ff5`, **Undal CI ✅** (`47355964198`, 42 tests). **Files:** `0164`,
  `prove-realtime.sql`, `scheduled()`, `workers/realtime/`.
- **The clock is now real.** `lifecycle.ts` held `advancePresence()` and `watchVendor()`
  since R2, every branch tested, with no caller. Every promise about a quiet phone — 2 s,
  5 min, 120 s — was arithmetic in a library.
- **Three decisions the brief does not spell out:** a **heartbeat is a write and always
  wins** (`online` is written, not recomputed — a 2.1 s stall must not mark a live vendor
  disconnected on the beat that proves otherwise); **the prompt is raised once per
  disconnect**, tracked by `prompted_at`, because a muted vendor has in effect cancelled
  every order they will receive; and **the watchdog recomputes rather than schedules**, so
  a vendor who checks in at 1:59 saves the order (`prove-realtime` §5, 119 s vs 121 s).
- **The cron and the route are one function:** `scheduled()` and `POST /watchdog/tick`
  both call `runTick()`, so neither can cancel an order the other would have saved.
- **Two things happen outside Postgres, and the tick owns them:** going offline purges the
  rider's D1 row, and the first disconnect raises a **data-only** `checkin_prompt`. Each is
  caught separately, so a dead binding cannot stop the cancels later in the tick.
- **`POST /watchdog/tick` accepts a `now`, and bounds it:** replay is how the 119/121
  boundary is shown in production, and an unbounded `now` is the ability to cancel any
  order by claiming it is two minutes away.
- **Presence reads as of *now*:** `GET /presence/:uid` derives state from
  `last_heartbeat_at`; the stored row is a minute stale. **Carried:** the
  `expire_unaccepted_orders()` caller (R11), the real FCM signer (R12).

### Response 9 — Brain v1

- **Commit:** `9931d43`. **Undal CI ✅** (`47354155175`) — all four jobs including the
  new `prove-brain.sql`; BSDC suites deferred to R30.
- **Files:** `0163`; `prove-brain.sql`; `brain.ts`, `ranking.ts`, `routes/brain.ts`;
  `eta.ts` (+20 tests); `brain.test.ts` (19); `http.ts` `private`.
- **The ranker was a facade, and this response is the fix.** `rankStores` had ten stages
  since R3 and `listStores` called it since R6 with eight of ten inputs hard-zeroed;
  `brain_store_signals()` now supplies all ten in one round trip.
- **Affinity is real.** `undal_interactions` + `undal.record_interaction()` record the
  brief's eight events with its weights, decayed to zero at 30 days. Two open definitions
  are stated, not buried: saturation at **5 units**, and negatives **clamp to zero** —
  inventing a dislike would bury a kitchen for a single mis-tap.
- **Zones are real.** `undal_geofence_zones` existed since 0154 with nothing reading it;
  `point_in_ring()` and `zone_for_point()` now give "demand balance" a meaning, and a
  customer outside every zone falls back to the platform rather than to nothing.
- **ETA exists.** `shared-math/eta.ts` adds the two things a single number cannot say: a
  confidence, and therefore a **range** (`25–35 min`, collapsing to a point when sure). A
  confirmed vendor promise replaces the estimate; the floor is 10 minutes, because "5 min"
  is arithmetic no bike can honour.
- **"Why am I seeing this"** — `GET /brain/explain/:id` scores with the same function the
  list uses, so it cannot describe a ranking that did not happen, and it names only the
  stages doing something, including reasons that *lower* a position.
- **Personalised responses say so.** `json()` gained a `private` flag: a ranking
  that reads the caller's own history must not be stored by a shared cache, and
  `max-age=0` does not say that.

#### Two things I got wrong in this response and reverted

1. **I changed the geo stage's decay from 10 km to 8 km** on the theory that the fare
   horizon should win; the brief's table and Example D (`geo(2) = 0.8`) say 10. Reverted —
   8 km is a *delivery* rule, not a ranking rule.
2. **I asserted `affinity = 0.68`** for 3 past orders and 0.5 interaction; the formula
   gives `0.38`. The test was wrong, not the code.

**Carried forward:** stage 3 reads `vendor_prep_stats()` from R8, and stage 7's
order-history half reads `undal_orders` directly. R21 replaces the ETA's weather input with
the real feed.

### Response 8 — Vendor order ops

- **Commit:** `973ea8e`. **Undal CI ✅** (`47352258662`, with the new
  `prove-vendor-ops.sql` step). BSDC suites are deferred to R30 by instruction.
- **Files:** migration `0162`; `prove-vendor-ops.sql`; `services/vendor-orders.ts`;
  `routes/vendor-orders.ts`; `vendor-board-pages.ts`, `vendor-orders-client.js`;
  board i18n (en/bn); `workers/core/test/vendor-ops.test.ts` (34),
  `apps/site/test/vendor-board-pages.test.ts` (27).
- **The accept window is a deadline, not a convention.** A trigger sets
  `accept_by = created_at + 2 minutes`, `vendor_transition_order()` refuses a confirm after
  it, and `expire_unaccepted_orders()` cancels the stragglers as
  `vendor_device_unreachable` — the reason the customer's screen already had copy for.
  Service-role only: a vendor who could run it would clear a rival's board.
- **A promise cannot be moved upward.** `guard_prep_minutes()` allows a prep time only
  after acceptance, and during `preparing` only a *downward* correction through
  `record_prep_change()`. A late kitchen has one honest move — tell the platform — and the
  row lands in `undal_order_status_history`, so "we said 20, it became 30, why?" is
  answerable months later.
- **Prep reliability exists before the ranker that needs it.**
  `undal.vendor_prep_stats()` measures on-time from `confirmed`, not `created_at`: a kitchen
  should not be charged for the two minutes it was allowed to think. It returns a **null**
  ratio under five preps, because a zero would bury a kitchen that has not cooked yet.
- **The board** (`/vendor/orders/`, both languages) is the brief's V3 moment: a warning-ink
  bar reading "1:47 left — accept this order", tabular digits, one timer for the whole
  board, and an expired ticket that stays on screen saying why it went.

#### Three defects this response found in its own work

1. **`vendor_transition_order` set the prep time before moving the status.** The latch
   correctly refuses a prep time on a `placed` order, so accepting *with* a promise failed.
   The guard caught my own ordering — the argument for putting the rule in the database.
   Fixed by moving first, promising second.
2. **The board linked `/vendor.css`, which no build step writes.** A 404 and an unstyled
   screen on the page a kitchen leaves open all day. It now links `/vendor-board.css`, and
   the test asserts the filename rather than the tag.
3. **The countdown rebuilt its own label every second.** `remove()` then re-append
   restarted layout on each tick, which on a cheap phone reflows the line while it is read.
   Two nodes are created once; a test forbids the rebuild returning.

**Deliberate:** `suggestPrepMinutes` takes `weather: 'clear'` until Response 21
builds the weather feed. Passing rain now would inflate every ETA on the platform
on the strength of no data.

### Response 7 — Cart & checkout

- **Commits:** `98bdad1` (the response), `de2580f` (CI discovery), `d8c0d00`
  (`search_path`). **Undal CI ✅ · CI ✅ · Android ✅** at `d8c0d00`.
- **Files:** `0161`; `prove-cart.sql`; services `cart`, `checkout`; `routes/checkout.ts`;
  `checkout-pages.ts`, `checkout-client.js`; i18n (`en`/`bn`); cart and checkout tests
  (35), split from one 739-line file when the size gate refused it — the gate was right.
- **The cart is priced by the database, not the client.** `undal.guard_cart_item()`
  overwrites `unit_price_poisha` from `undal_menu_items` on every insert *and* update.
  Before this, `"unit_price_poisha": 1` bought a 22,000-poisha tehari for one taka — the
  Worker would have recomputed on checkout, but the cart screen showed the lie first.
- **One cart holds one kitchen.** Adding an item from another store is refused (23514)
  rather than silently swapping the store or emptying the basket; the store changes only
  once the cart is empty, which is what "clear and start again" needs.
- **One order per double-tap.** `clientToken` is minted once per checkout screen
  and guarded by a partial unique index on `(customer_uid, client_token)`. The
  same token from a *different* customer is a different order: the index is not
  global, because two phones can pick the same string and neither should lose.
- **Quote, then place.** `POST /checkout/quote` returns the priced cart and a 10-minute
  TTL; `POST /orders` re-prices through the same `priceCheckout()` and answers 409 with the
  new numbers if anything moved. One pricing implementation, so quote and charge agree.
- **The QR token is shown once.** 20 characters from a CSPRNG over an alphabet without
  `0/1/l/o/i`, stored only as `sha256`, rejected if consumed, expired (30 min) or
  mismatched. A retried `clientToken` returns `qrToken: ''`: the token is not recoverable,
  and handing it out again makes the pickup handshake replayable.
- **Checkout page:** `/checkout/` and `/orders/`, both languages, `noindex`, two same-origin
  scripts, no money arithmetic in the browser — every number is formatted from a poisha
  value the quote returned, and the test asserts the only division is `taka()`'s `/ 100`.

#### Four defects found in this response's own work

1. **`EMPTY_CART.blockedReason` was `null`.** A first-time visitor got a disabled
   "Place order" button with no explanation — the exact button a customer taps
   twice and then abandons. It now says the cart is empty, and the *same*
   `checkoutBlocker()` produces that sentence as produces every other one.
2. **A lost race on the unique index would have been a 500.** The catch tested
   `String(error)` for `23505`, but `SupabaseError` puts the response body in
   `.detail` and only `supabase request failed (409)` in `.message`. The customer's
   own order existed; they were shown an error anyway. `isDuplicateKey()` now
   reads both, and the test drives the real error shape.
3. **The Response 5 grant gap, closed.** `undal_menu_items` and
   `undal_menu_item_categories` had RLS write policies and no table grants, so a
   vendor editing a dish through PostgREST got 42501 before RLS was consulted —
   the policy was decoration, the same defect `0158` had already fixed for
   `undal_stores`. 0161 grants the write and adds
   `undal.guard_menu_item_price()`, which caps a vendor-set price at
   `platform.max_item_price_poisha` (default 5,000 BDT) and stamps `updated_at`.
   Granting write on a price column without a ceiling would have been the worse
   bug.
4. **Every Undal migration leaked its `search_path` into the next one.**
   `0154`–`0161` open with `set search_path = public, undal, extensions, pg_temp`,
   which is session-scoped. `main-site`'s `db:prove` replays the entire migration
   directory on one connection, so after Undal's migrations ran, `citext` — which
   lives in `extensions` — no longer resolved. An unrelated product's harness
   `t33` failed with `type "citext" does not exist`, and it had been failing since
   Response 1: 95/96 instead of 96/96. Each file now restores
   `public, extensions, pg_temp` as its last statement, `scripts/lint-search-path.mjs`
   fails CI if a future one does not, and the full 96-harness suite passes.
5. **`prove-cart.sql` asserted that RLS raises.** It does not: `using` *filters*,
   so a cross-vendor `update` matched zero rows and raised nothing. The honest
   assertion is that the row is unchanged. The fixture also gave both stores to
   one vendor, which made every cross-store check pass through ownership and prove
   nothing; it now has two vendors.

**Known and deliberate:** the small-order fee, commission and tax rates are the
`shared-math` constants for this response; Response 8 owns the configurable
pricing rules. Promo codes are store-scoped percentage windows (`0154` ships no
code field), so there is no redemption counter to race yet.

### Response 6 — Menus & catalog

- **Files:** migrations `0159`, `0160`; catalog read path rewritten
  (`services/catalog.ts`), `routes/catalog.ts`, `StoreCard`/`StorePage` contracts,
  catalog constants, browse pages + controller, tests, `prove-store.sql` §6.
- **Commit:** `257c8d5`.
- **Undal CI ✅** — run `47334463569`. All four jobs green, including
  `prove-store.sql` §6 against a database built from nothing in that job.
- **Tests:** 433 passing (was 394). `npm run verify` green.

#### What shipped

- **Category pages that work.** `/category/:slug` is prerendered for 12 top-level
  categories in both languages (26 URLs, all in the sitemap), and the store list
  under it is live from `core.api`.
- **A store page in one call** — `GET /stores/:id/page` returns the detail, the
  menu grouped into sections in the category rail's order, and a sold-out count.
- **`/stores` gained `type`, `offset` and `total`**, so there is a page 2 and the
  client knows when it has reached the end.
- **A card now says what it costs** — `deliveryFeePoisha` from the same
  `quoteFare` checkout uses, `minOrderPoisha`, and `opensInMinutes` for a closed
  kitchen.

#### Four bugs this response found, three of them shipped

1. **The category filter never worked.** `listStores` built `id=in.(select …)`.
   PostgREST's `in` takes a literal list; it parsed the subquery as one uuid and answered
   400, so every category page was broken. `undal.store_ids_in_category()` (0159) fixes it.
2. **Closed stores disappeared from the home screen.** `rankStores` filters to
   `availabilityStage > 0` and `listStores` returned that set as the catalogue: a customer
   at 23:00 got a blank page. Closed kitchens are now listed after the open ones, marked
   `isOpenNow: false`. The existing test **asserted the bug** and was rewritten.
3. **`undal.current_uid()` threw on an empty claim.** The `nullif` guarded the arrow's
   result, not the cast, so `''::jsonb` raised `22P02`. Every "is a signed-in user driving
   this?" trigger therefore failed *closed with an error* on a claims-less connection.
   0160 introduces `undal.jwt_claims()`, which treats absent, empty and malformed alike.
4. **The canonical `hreflang` pair was malformed** — `https:/en//…` from string-replacing
   one URL out of the other. Nothing validates a canonical tag, so this would have shipped
   as an SEO fault. Both alternates are built from origin + path, and a test parses every
   absolute URL with `new URL()`.

`prove-store.sql` also asserts the RPC's contract (approved only, capped, rating-ordered,
empty array not NULL), and two of its assertions weakened from fixed counts to membership —
earlier fixtures legitimately shared a category, which is what a fixed count hides.

### Response 5 — Categories & stores

- **Files:** migrations `0157`, `0158`; `prove-store.sql`; `store`, `menu`,
  `categories`, `kyc`, `upload` services; `routes/vendor.ts`; vendor store and
  KYC pages + controller; i18n bn+en; tests.
- **Commit:** `3e5818b`.
- **Undal CI ✅** — run `47332749286`. All four jobs green, including the new
  `prove-store.sql` step against a database built from nothing in that job.
- **Tests:** 394 passing across the workspace (was 319). `npm run verify` green.
- **What shipped:** 146 categories (20 top-level) seeded in `0157` in both languages;
  `/admin/categories` where a slug is immutable and a category with vendors or children is
  **hidden, not deleted**. Store onboarding for restaurant / home kitchen / cloud kitchen;
  KYC via Cloudinary with URLs only, and the 4-hour / 5-day rule evaluated in the browser,
  the service and again at approval.
- **Five defects the proofs caught**, all the same shape — a guard asking the wrong
  question. A vendor could approve their own store because `guard_store_status` keyed on
  `jwt_role() <> 'service_role'` and the claim is NULL on a direct session, so the AND chain
  collapsed; it now asks `current_uid() is not null`. The fixed guard then blocked the
  migration runner, because a superuser is also "not service_role". The `0158` cycle guard
  rejected my own seed. The four proofs were not order-independent. And the vendor page's
  KYC kinds were store types, not `KycKindSchema`.

### Response 4 — `8f5a39a`, `e612683` on `arena/df599c3e-bsdc`

- **Files:** 23 changed (3,697 insertions).
- **Undal CI ✅** — runs `47329781599` (code) and `47330071896` (this doc). All
  four jobs green, including the new `prove-identity.sql` step.

#### The vulnerability this response closed

`undal_profiles.role` was **writable by its owner**. The 0155 policy was
`uid = current_uid()`, and the role column carried a check constraint rather
than a policy — so any signed-in customer could `PATCH` their own row to
`role = 'admin'`, and every `undal.is_admin()` in the database would agree.
The admin panel, the audit log, the invoice decisions and the COD remittance
lock would all have been open.

0156 closes it with a `BEFORE UPDATE` trigger, not a column grant: a grant would
also block the two legitimate writers (the identity Worker as `service_role`,
and a real admin changing someone else's role). `prove-identity.sql` asserts
four cases — customer→admin denied, customer→vendor denied, `service_role`
allowed, admin allowed and audited.

| Guarantee | How it is proven |
|---|---|
| A customer cannot escalate their own role | trigger raises `42501` |
| A customer cannot reverse their own onboarding | trigger raises `42501` |
| Only one default address per account | partial unique index |
| The 26th address is refused | `BEFORE INSERT` trigger |
| A customer cannot write an address onto another account | RLS `42501` |
| A customer can read delivery polygons | widened select policy |
| A client cannot invent a sign-in method | no insert policy |

#### Shipped

`0156_undal_identity.sql` (role guard, `undal_addresses`, onboarding integer→enum in
place, `undal_sign_in_methods`, geofence read for customers), `services/profile.ts`,
`services/address.ts`, `routes/identity.ts`, and `RouteOptions.roles` in the kernel.
Applies, replays, and passes all three proofs on a clean PostgreSQL 16.

### Response 3 — `6f1277d`, `05562ff` on `arena/df599c3e-bsdc`

- **Files:** 66. `undal/packages/*`, `undal/workers/core/`, `undal/apps/site/`,
  `undal/scripts/lint-tokens.mjs`, and the gate fixes below. **Undal CI** ✅
  `47323102183` / `47323359194`: schema proof, gates and typecheck green, **229 tests**.
- **New gate:** `lint-tokens.mjs` fails on a hex colour, an `rgb()`/`hsl()`, or a
  hard-coded `px` font-size outside `tokens.css`.
- **Four defects caught by the new tests, all of the "would have shipped" kind** — the
  full account of each is in `06` §1c/§1d, which is the authority:
  1. **Store hours were read against a UTC weekday.** For six hours every day — most of
     the dinner rush — Dhaka's "today" was yesterday's. `dhakaWeekday()` fixes it.
  2. **The English page's canonical URL and footer pointed at Bengali.** All site copy
     now comes from the string table, so a missing translation fails a test.
  3. **Both structural gates scanned zero files** via `npm run lint` from `undal/`,
     printing "0 inspected"; they are now anchored to the script's own path.
  4. **The deploy workflow ran `npm ci` per package**, which a workspace cannot satisfy.
