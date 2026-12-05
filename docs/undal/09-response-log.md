# 09 — Response log: Commit / CI-CD Status

> Per-response record for Responses 3–30: what shipped, what the commit was, which
> Undal CI run proved it, and — where it matters more than the hash — what was
> wrong and had to be reverted. Response 1 and 2's entries remain in
> `README.md` §7 because they are the origin story rather than a build log.
>
> This file exists because §7 of the README crossed the 700-line budget. The rule
> is absolute and it applies to the documentation that states it.

## Responses

### Response 27 — Release: every step has its undo on the same page

- **Files:** `scripts/{release-check,publish-play,preflight}.mjs` + 3 `.d.mts`;
  `apps/site/test/release-scripts.test.ts` (22); `11-release-runbook.md`;
  `release-notes.md`; both workflows.
- **The gap:** `03` §13 described a release and nothing checked one. Three numbers can
  disagree — `package.json`, Gradle's `versionName`, the tag — and only Play notices, after
  the upload.
- **`release-check` is the cheapest gate here:** version = tag = Gradle, `versionCode` a
  positive integer that only rises. It runs in the `code` job, so a mistyped tag fails in
  ninety seconds rather than at the upload.
- **The Play plan refuses three real accidents:** a first production push above 10% (no
  rollback exists for an APK, so the staged rollout *is* the rollback), empty notes (Play
  would show the previous release's), a zero-byte AAB (a cancelled Gradle task).
- **Preflight counts names, never prints values**, treats `undefined`/`changeme` as unset,
  and splits seven fatal from four degraded — a missing tile URL is a grey map, not a
  failed launch. Here it reports 7 fatal / 5 degraded with nothing set, which is correct.
- **`--upload` exits 2 on purpose.** There is no JDK in this sandbox and no OAuth dance I
  can test; the runbook hands that step to `fastlane supply` rather than shipping a
  signer I could not run.

### Response 26 — Hardening: six gates for rules nobody should have to remember

- **Files:** `scripts/audit-{grants,licence,rate-limits,bundle}.mjs` + 3 `.d.mts`;
  `app-check.ts`; `legal-pages.ts`; `assets/brand/*.jpg`; `app.ts`, `http.ts`, `router.ts`.
- **The gap:** every rule here was a review-checklist paragraph, and a checklist cannot fail
  a build. `audit-bundle` immediately found three brand images 404 on the home page since R6
  and a footer linking to four documents the build never wrote.
- **`readJson` threw a plain `Error`**, so `text/plain` was a `500` quoting a character of a
  body that can hold a token. It is a `400` with `fields` now.
- **The body ceiling is counted, not just declared:** a chunked request has no
  `Content-Length`, so the body is wrapped and counted as it streams — 256 KB by default,
  `2 MB` for KYC, per route.
- **App Check is a divisor, not a refusal:** `VERIFIED` ×1, `UNKNOWN` ×3, absent ×2, on one
  bucket — a first launch is `UNKNOWN` for an hour, and a stolen token gets a third.
- **The inventory is the point.** Thirteen unauthenticated writes, each with its guard, and
  the gate asserts the guard still exists — deleting the secret check fails CI.

### Response 25 — SEO and App Links: a promise in two formats

- **Files:** `apps/site/src/{app-links,seo}.ts` + 18 tests; `APP_LINK_PATHS`;
  `src/customer/AndroidManifest.xml` (new); `build.ts`; `undal-deploy.yml`.
- **The gap:** `03` §12 promised both App Link files and the build wrote neither, so a
  shared link opened the browser on a phone with the app installed — silently.
- **One table, three consumers:** Android gets a statement per package, Apple a
  `pathPrefix` per app, and a test reads all three manifests to prove the XML agrees.
  **Both signing keys, or none** — Play App Signing re-signs an upload, so an upload-only
  file verifies on a debug build and fails on every store install.
- **`sitemap.xml` carries `hreflang` alternates** — a crawler that has not fetched the page
  cannot see the head — and store pages stay out, because they close.
- **Two defects found by reading the output:** the customer launcher lived in the *vendor*
  manifest every build merges, and the `.well-known` block split the CSP in `_headers`.

### Response 24 — Gateway: a redirector with no opinion

- **Files:** `undal/workers/hybrid/` (gateway + compat services, routes, 68 tests);
  `RouteOptions.anonymous` in `shared-edge`; `GATEWAY_ROUTES` in `shared-config`.
- **The gap:** `hybrid.api` was a row in `03` §11 with no Worker behind it — nine
  Workers, nine domains, and no path from a legacy BSDC client to any of them.
- **The kernel change:** a public route still resolves a token when present. A gateway
  that did is a second auth implementation, and its `401` is indistinguishable from
  expiry — `anonymous` skips the lookup.
- **307, not 301:** a permanent redirect is cached by every proxy between, and a cached
  route is a domain move nobody can undo.
- **The fail-safe is only where it is observable:** `/route/*` never calls the target,
  so it cannot claim a `503`; `/compat/*` holds the response and answers `UPSTREAM_DOWN`
  with `Retry-After: 5`. The body is streamed, never buffered.
- **Two bugs the tests found:** the domain switch counted host labels, and the legacy
  token strip list compared camel-case names against lower-cased iteration — forwarding
  the token twice.

### Response 23 — Invoices: the week was arithmetic, the document was missing

- **Files:** `0175_undal_invoices.sql`, `prove-invoices.sql`, `invoice-documents.ts`,
  `routes/invoices.ts`, 41 tests. **The gap:** `04` §5 defined both invoices in R3 and
  `shared-math` implemented them, but `undal_invoices` had no writer.
- **The total is summed in SQL with no parameter** — a Worker posting its own number is a
  second implementation of what a vendor is owed. **A definition settled:** the first draft
  ended a rider week on a Friday; `invoicePeriodFor` ends it the day before issue.
- **Refusals, not conventions:** seven days; one store per vendor invoice; `paid` only from
  `verified`; no negative net; a rejection leaves its week re-issuable.
- **A re-run is a no-op.** `invoices_due` reports `already_issued`; the run answers
  `{ issued, skipped }`. **Tests:** 26 service, 15 route; 1296 total. **19/19 proofs**.

### Response 22 — COD: a lock with no key

- **Files:** `0174_undal_cod_remittance.sql`, `prove-cod-remittance.sql`,
  `services/cod-rider.ts`, `routes/cod.ts`, + 39 tests, and the admin queue rewritten
  onto `admin_remittances`.
- **The loop this round closed:** `0167` locks a shift holding cash and `0172` lets an
  operator approve a remittance — and no rider could file one, so the only way back on the
  road was an operator writing a row by hand.
- **A shortfall is accepted, not refused.** Refusing leaves the shift locked and the money
  unreportable, so the database computes `max(0, collected − sent)` and the route answers 200
  with `shortfallPoisha`; a 4xx reads as a broken form.
- **A shortfall cannot be approved.** Approving ৳1,200 of ৳1,850 writes off a customer's
  money inside a status change nobody can audit; `adjust_remittance` writes both figures.
- **Two defects the proof found:** a unique index on `shift_id` made a rejection terminal
  (now partial on `status <> 'rejected'`), and `cod_outstanding` counted a rejected claim as
  cash still claimed — `cod_account` separates them, under a new name, because widening an
  OUT row in place breaks the replay of `0172`.
- **Tests:** 27 service, 12 route. **18/18 proofs** and `db-push --verify` clean.

### Response 21 — Brain v2 (surge with real inputs, weather with an age)

- **Files:** `0173_undal_brain_v2.sql`, `prove-brain-v2.sql`, `shared-math/brain-v2.ts`,
  `services/brain-v2.ts` + 4 routes + 66 tests, `services/checkout.ts` for the zone read.
- **The defect the round exists for:** surge had a formula and no inputs. `quoteDelivery`
  accepted `activeOrdersInZone` and every caller left it at zero, so no fare ever surged —
  and a client that did send counts could talk its own price down. Every formula test passed,
  because the formulas were right.
- **Supply is rider-equivalents.** A rider holding two of three orders is worth `1/3`;
  headcount says "plenty" exactly when every rider is full. Rounding either invents supply
  or refuses to surge, so `quoteFare` takes a fractional count.
- **Weather is a reading with an age**, and the ETA reads the same sky as the fare.
  `classifySky` has no clock in it: rewriting a late storm to `clear` on the way in falsifies
  what happened.
- **Two defects the proof found:** `weather_now()` never filtered on `expires_at`, and
  `nudge_candidates` joined reviews on `comment` where the table says `text` — a call-time
  failure, because PL/pgSQL is not type-checked at `CREATE`.
- **Tests:** 31 math (incl. `04` §7 A and B), 19 service, 16 route. **17/17 proofs**.

### Response 20 — Operator desk (A4–A7: pricing, moderation, cash, cases)

- **Commit:** `87265a7` + docs `b28f7f1`. **Undal CI** ✅ (16/16 proofs, 1148 tests) ·
  **CI** ✅ all 21 · **Android** ✅.
- **Files:** `0172_undal_admin_ops.sql`, `prove-admin-ops.sql`, four `admin-*` services,
  16 routes + 38 tests, the page in three scripts + 15 tests.
- **A5's screen was decoration until the checkout read it.** `priceCheckout` had
  `baseFareBdt ?? 20` compiled in, so a rule saved from the panel changed nothing a customer
  paid.
- **The compiled surge cap never binds.** 2.2 is exactly `surgeMultiplierFor`'s maximum, so
  raising it is a no-op and only tightening moves a fare. Found by writing the test for the
  read above; recorded in `10` §10 and pinned.
- **`is_admin()` cannot answer "is this the Worker".** The Worker arrives as `service_role`
  with no `sub` claim, so the obvious check refuses it. `undal.actor_role()` names the
  distinction; three finance functions exempt a service caller and still refuse a customer.
- **Two older proofs caught the change, which is the point of them:** `prove-admin`
  wanted 23514 for a second refund (a moved guard returned 23505), and `prove-tracking`
  wanted to restart a rider's shift, which R20 refuses while cash is unremitted.
- **The client split had a load-order trap:** `admin-ops-cash.js` wrapped
  `window.UndalAdminOps.load`, so a reordered `<script>` list dropped the pricing tab
  silently. A registry in `admin-ops-common.js` makes that impossible.

### Response 19 — Admin command map (A2: fences, stale fleet, 60 s)

- **Commit:** `4b8f03a`. **Undal CI** ✅ `47494384873` (171 migrations including 0171,
  **15/15** proofs, 1085 tests) · **CI** ✅ `47494384797` — all 20 jobs, so the
  `Quality (main-site)` item deferred since R18 is closed · **Android** ✅ `47494384768`.
- **Files:** `0171_undal_command_map.sql`, `prove-map.sql`, `shared-math/geofence.ts`,
  `services/command-map.ts`, `routes/admin.ts` (4 routes) + 21 tests, the page in five
  files so projection and money load with no DOM (52 tests).
- **One rule, two implementations.** The polygon rule lives in Postgres and in the browser
  (no bundler, so no import). A square, a reversed winding, a concave "C" and a cross go
  through both: divergence is a red build, not a fence in the wrong place.
- **The projection was wrong the first time.** It fitted a 10:7 box in *degrees* then
  projected `y` through Mercator, stretching x by `1/cos 24.9°` — a fence 10% wider than the
  stored one. Both axes are fitted in Mercator now.
- **The split found a real bug.** Splitting a 1237-line controller exposed that geometry
  exported its internals from the top of an IIFE, so every projection returned `NaN`.
- **Nested fences are allowed, crossing ones are not** — tagging picks the *smallest*
  containing polygon; a partial overlap has no smallest container and would resolve by row
  order.
- **My proof loop was wrong before the code was.** Running them without
  `--single-transaction` (as CI does) committed a mid-proof failure's fixtures and turned the
  next thirteen red. Replayed properly: 15/15.

### Response 18 — Admin panel core (A1 overview, A3 tower, A7 audit)

- **Commit:** `cff2bfc`. **Undal CI** ✅ (14/14 proofs, 980 tests) · **Android** ✅ ·
  `CI` 20/20 with main-site deferred; Undal Android skipped, its filter untouched.
- **Files:** `0170_undal_admin.sql`, `prove-admin.sql`, `admin-ops.ts` +
  `admin-actions.ts` + 42 tests, `admin-{pages.ts,client.js}`.
- **Four defects older than the panel, found by building it:** the audit log granted
  `insert/update/delete` to `authenticated` (no policy, so unexploited — a loaded gun);
  `undal_disputes` had no writer since 0154; `transition_order` was a second road to
  `refunded`; `grant execute` to `authenticated` granted nothing, because Postgres already
  grants to `PUBLIC` — `anon` could read every stuck order.
- **A zero is a measurement.** A1's rule is enforced in code (no truthiness test near a
  number) and in the proof (queue asserted at 119/121 s and 2× prep + 10 min, pinned `now`).
- **The path decides the verb:** one draft had `/cancel` read `action` from the body, so
  `POST /cancel {"action":"advance"}` would have advanced an order.
- **`prove-realtime`'s cleanup had never worked** — it deleted audit rows *after* the
  orders they named. It and `prove-identity` now purge through the retention function.

### Response 17 — Customer app (Android) + order detail + reviews

- **Commit:** `c162acf`. **Undal CI** ✅, **Undal Android** ✅ (three flavours built,
  tested, linted) and the repo **CI** ✅; `Quality (main-site)` still deferred to R30.
- **Files:** `android/app/src/customer/` (six screens), `main/core/{Loyalty,Address}.kt`,
  three services + 29 tests, `0169`, `prove-reviews.sql`. **Two older holes:** `GET
  /orders/:id` answered a raw `OrderRow`, so R3's `OrderDetailSchema` was unreachable;
  `undal_reviews` had no route, so every ranked list sorted by a constant.
- **The rating is recomputed, never incremented.** `+1` drifts permanently after one
  deletion; the trigger recounts, and `security definer` lets a customer move a rating 0158
  forbids a vendor to write. A guard rewrites `store_id` from the order, so a customer cannot
  shift a rival's average.
- **The rider's number is not read until pickup**; the ETA answers `null` from `ready` on.
- **The inbox is not the notification log.** `undal_notifications` has no title or body;
  `GET /inbox` reads the history, so read state is derived, not stored.
- **Six defects, four found only by CI:** two wrong expectations, a `search_path` leak in
  0169, fixtures that broke the next proof, "opens in 11 h" at 9 pm, and "Mirpur" saving as
  a delivery address.

### Response 16 — Vendor app (Android) + the statement

- **Commit:** `bc7b68a`. **Undal CI** ✅ · **Undal Android** ✅ · **Android** ✅. **Files:**
  `android/app/src/vendor/` (four screens), `invoices.ts`, `0166`.
- **The statement is Friday-to-Friday** with the same arithmetic the invoice run uses: one
  a vendor cannot reconcile is a support ticket every Saturday.

### Response 15 — Rider app (Android) + the `/assign` wire

- **Commit:** `ef59896`…`baeffa8`. **Undal CI** ✅, **Undal Android** ✅, repo **CI** ✅.
  No JDK in the sandbox, so CI was Kotlin's only compiler — six commits followed.
- **Files:** `undal/android/`; `dispatch.ts` + 13 tests; `orderNumber` on the board.
- **Closed the gap Response 7 left:** `POST /assign` had no caller, so a `ready` order
  waited for the sweep. `ready` answers `{ order, dispatched }` and commits the transition
  *before* dispatch, so a failure cannot turn a cook's tap into a no-op.
- **The vendor board lacked R14's order number:** two names for one order.
- **Its push turned two other gates red, both really:** gitleaks flagged three
  credential-shaped *fixtures*, and two catalog suites assumed a store open at 23:06 —
  fixed with a sentinel, a scoped allowlist, an all-hours schedule.
- **Five build-critical lines** (`06` §1m), `kotlin.srcDir` among them: AGP does not
  compile `src/main/kotlin`, so tests were green against nothing. **No `java.time`**.

### Response 14 — Hybrid-core

- **Commit:** `7d6dccd`. **Undal CI:** watched once; BSDC suites deferred to R30.
- **Files:** `undal/workers/hybrid-core/` (`services/bridge.ts`, `routes/sync.ts`, 34
  tests); `shared-config/src/fanout.ts`; `shared-types/src/notification.ts`; `0168`;
  `prove-bridge.sql`; `tracking` gained `POST /tracking/purge`; `10` §5.
- **The payload addressed a column that did not exist.** `orderNumber` is in the fan-out
  because a locked phone cannot fetch anything. 0168 adds `UND-YYYY-NNNNNN` via a per-year
  counter **table** — a sequence cannot restart on 1 January without a `setval` dance that
  fails once a year — with an atomic `insert … on conflict … returning`, plus a backfill.
- **`shared-config` cannot import `shared-edge`** — the vocabulary moved to
  `shared-types`, which both depend on.
- **`purgeRider` was written against a route that cannot be called:** `/tracking/offline`
  derives the uid from a token, so `tracking` gained `POST /tracking/purge`. **A 2 s cron is
  not expressible**; 2 s is the client's poll and the cron is the minute sweep.
- **A status with no audience is a real answer** (`preparing`/`ready` fan out to nobody),
  and `Record<OrderStatus, …>` makes an undecided status a compile error.
- **CI found what three green local proofs did not.** `prove-rls.sql` failed: **four
  existing proofs insert orders with no number**, and 0168's first draft defaulted the column
  to `''`, so all collided at once. The column was the bug — a schema where "give this order
  a number" is *optional* produces exactly that. A `before insert` trigger now numbers every
  order arriving without one and keeps a supplied one. **The lesson is the smaller one:** run
  *all* the proofs. They are fast because they are independent, which is what makes checking
  only the touched one tempting.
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
- **The heartbeat is the rule easy to omit:** without it a rider at a red light stops
  writing and "last seen 4 minutes ago" reads as a crash. 120 s is the compromise.
- **`stored:false` is a 200, an impossible fix a 400:** the first is a fix not worth a row
  (a 4xx makes a correct client log a failure at every red light), the second a GPS→cell
  handover that teleports the dot 4 km.
- **`03` reached 726/700 lines**, so the four "as built" notes for R10–13 moved to
  `10-as-built.md`; the contract tables never moved, only the prose in their shadow.
- **Carried forward:** `dispatch`'s delivery path should call `clear_rider_position()`
  rather than wait for the rider's next Offline tap.

### Response 12 — Notifications

- **Commit:** `6095398`. **Undal CI:** watched once; BSDC suites deferred to R30.
- **Files:** new Worker `undal/workers/notifications/` (`dispatch`/`tokens` services,
  `routes/notifications.ts`, 27 tests); `shared-edge/src/{fcm,fcm-send}.ts` (29 tests, a
  real 2048-bit key generated in-test); `0166`; `prove-notifications.sql`; both workflows.
- **`(uid, token)` was the wrong primary key, and it reads fine.** A token belongs to the
  *installation*, not the account. One phone signing in as two vendors produced two rows
  holding one token, so a push for the first landed in the second's pocket: on a shared
  handset in a family shop, one shop reading another's orders. 0166 adds a **partial
  unique index on `token` alone** and `register_push_token()` moves the row instead of
  duplicating it. The proof's first group is that sequence, because it is the bug a
  reviewer's eyes slide past.
- **`{ messageId }` could not answer what it looks like it answers.** An account has a
  phone and a tablet, so `/send` returns `{ delivered, unregistered, failed, messageIds,
  ok }` with `ok = delivered > 0`; a wiped tablet must not make a live phone look broken.
- **A route guarded only by a service binding is guarded by nothing.** `/send` requires
  `X-Internal-Secret`, and **both existing callers** — `dispatch`'s offer push and
  `realtime`'s check-in prompt — were sending no header, which the new guard turns into a
  silent 403 on every offer push.
- **The secret's name stopped moving.** Through R11 it was `DISPATCH_SECRET` with an
  empty placeholder var in each Worker. Three Workers now share it, which made the
  indirection three chances to mistype a name whose only symptom is an unexplained 403;
  it is `UNDAL_INTERNAL_SECRET` end to end.
- **FCM v1 has no server key:** every send carries an `OAuth2` bearer bought with a JWT.
  The signer caches with a 5-minute margin and one in-flight renewal; a 401 invalidates and
  retries **once** — a second 401 is a credential problem pretending to be transient.
- **Data-only, and strings only.** No `notification` field, ever — the OS would render a
  banner the app cannot act on. Numbers are stringified, because FCM v1 rejects one with a
  400 that is indistinguishable from a working system; objects are stringified, not
  dropped.
- **A dead token is deleted; the fact is kept.** `undal_notifications` records `status`,
  `attempts` and a `detail` for every send, including `unregistered` — the only way to
  answer "when did this rider stop receiving pushes". A client that could write it could
  claim a push happened.
- **Deliberately not done:** no idempotency key on `/send` — a duplicate push is a
  nuisance, suppressing a genuine one is a lost order.
- **Carried forward:** `core` sends `order_placed`/`cancelled`, `dispatch`
  `dispatch_offer`/`rider_assigned`; `GET /tokens` is R13's settings screen.

### Response 11 — Dispatch

- **Commit:** `264d205`. **Undal CI ✅** (`47358595126`) — all four jobs including the
  new `prove-dispatch.sql`; BSDC suites deferred to R30.
- **Files:** `undal/workers/dispatch/` (`services/{assignment,batching}.ts`, 29 tests);
  `shared-math/src/dispatch.ts` (+36); `0165`; `prove-dispatch.sql`; `realtime` gained
  `runTimedSweeps()` and the `DISPATCH` binding (+5, split into `timed-sweeps.test.ts` at
  700 lines); `05` §4.6.
- **`undal_rider_assignments` had a status column and no writer since 0154.** This is the
  writer, and where four sentences become refusals: one live offer per order (a partial
  unique index, not a `SELECT` that can race), an offer that belongs to one rider (42501),
  a pickup code that is single-use, and a delivery that pays exactly once.
- **The ranking is in minutes, not kilometres.** `rankRiders()` scores *time to the
  vendor*: a rider 2 km away finishing a drop is worse than one 3 km away standing still.
  The radius *excludes* rather than depresses — a bicycle 9 km away is not a worse
  option, it is not an option, and a 0.01 that could win a quiet afternoon is how someone
  waits forty minutes.
- **Two facts that look alike and are not.** An *expired* offer has had its minute and is
  skipped; a *declined* one is available and merely ranked 0.05 lower. Conflating them
  bounces an order between two riders until it dies — the bug the first test caught.
- **Batching's detour rule had to be re-read.** §2.5's "detour ≤ 15%" against the sum of
  separate routes can never exceed 1 — batching always saves the repeated trip to the
  kitchen — so it rejects nothing. The rule that protects the customer is *marginal*:
  adding this order may cost at most 15% more than delivering it alone.
- **The ledger index was wrong, and this is the first code that noticed.**
  `undal_ledger_sale_once` was `(order_id, kind)` and rejected the second `small_fee_share`
  row §2.4 *requires*. Widened to `(order_id, kind, owner_uid)`: the double-tap guard
  survives. `complete_delivery()` writes the seven rows, moves the COD purse and releases
  the rider.
- **Two deadlines that had no clock now have one.** `expire_unaccepted_orders()` and the
  60 s offer sweep ride `realtime`'s minute tick. Both are counted and neither is fatal:
  an unreachable dispatch means an offer lives a minute longer, not that the tick failed.
- **The QR never leaves the Worker in the clear.** `/pickup/verify` hashes the scanned
  token before the RPC, so a Postgres log cannot be replayed at a vendor's counter —
  and three failure modes get three `code` values, because "expired, rescan" and
  "check the digits" are different actions.
- **Carried forward:** `POST /assign` had no caller (landed in R15); R13's tracking
  Worker begins writing the `rider_position` mirror this reads.

### Response 10 — Realtime & presence

- **Commit:** `7af0ff5`. **Undal CI ✅** (`47355964198`); BSDC suites deferred to R30.
- **Files:** new Worker `workers/realtime/` (`services/{presence,watchdog}.ts`,
  `routes/presence.ts`, `wrangler.toml` with the platform's only `[triggers]` block);
  `0164`; `prove-realtime.sql`; 42 tests; both CI workflows; `shared-edge` gained an
  optional `scheduled()` and `CronContext`.
- **The clock is now real.** `shared-math/lifecycle.ts` has held `advancePresence()` and
  `watchVendor()` since R2 with every branch tested, and until this response no code
  called either. Every promise about a quiet phone — 2 s, 5 min, 120 s — was arithmetic
  in a library.
- **Three decisions the brief does not spell out:**
  1. **A heartbeat is a write, not a ping, and it always wins.** The state is written as
     `online` unconditionally, not recomputed from the timestamp — recomputing would let a
     2.1 s stall mark a *live* vendor disconnected on the beat that proves otherwise.
  2. **The check-in prompt is raised once per disconnect, not once per tick.**
     `prompted_at` tracks it: a vendor who mutes the platform has, in effect, cancelled
     every order they will ever receive.
  3. **The watchdog recomputes; it does not schedule.** No timer queues a cancellation, so
     **a vendor who checks in at 1:59 saves the order**. Asserted three ways: a unit test,
     `prove-realtime` §5 at 119 s vs 121 s, and `?explain=1`, which returns both answers.
- **The cron and the HTTP route are one function.** `scheduled()` calls `runTick()`, which
  `POST /watchdog/tick` also calls — a second implementation would be a sweep that can
  cancel an order the other path would have saved.
- **Two things happen outside Postgres, and the tick owns them.** Going offline purges the
  rider's D1 row; the first disconnect raises a **data-only** `checkin_prompt`. Both are
  caught individually, so an unreachable binding cannot stop the cancels later in the same
  tick — and the report counts the failures rather than hiding them.
- **`POST /watchdog/tick` accepts a `now`, and bounds it.** Replaying a tick at a chosen
  instant is how the 119/121 boundary is demonstrated in production. The bound (60 min,
  configurable) exists because an unbounded `now` is the ability to cancel any order by
  claiming it is two minutes in the future.
- **Presence reads as of *now*.** `GET /presence/:uid` derives state from
  `last_heartbeat_at` and the caller's clock; the stored row is a minute stale — the
  difference between "they are coming" and "they left ten minutes ago".
- **Carried forward:** `expire_unaccepted_orders()` still had no caller (landed in R11);
  R12 replaced the `NOTIFICATIONS` stub with the real FCM signer.

### Response 9 — Brain v1

- **Commit:** `9931d43`. **Undal CI ✅** (`47354155175`) — all four jobs including the
  new `prove-brain.sql`; BSDC suites deferred to R30.
- **Files:** `0163`; `prove-brain.sql`; `services/{brain,ranking}.ts`; `routes/brain.ts`;
  `shared-math/src/eta.ts` (+20 tests);
  `workers/core/test/brain.test.ts` (19); catalogue wiring; `http.ts` `private`.
- **The ranker was a facade, and this response is the fix.** `rankStores` had ten stages
  since R3 and `listStores` has called it since R6 — with eight of the ten inputs
  hard-zeroed. It was distance and rating wearing a ten-stage name, and `prep_base_min`
  stood in for *both* the measured prep and the category median, so stage 4 scored 0.5 for
  every kitchen. `undal.brain_store_signals()` now supplies all ten in one round trip.
- **Affinity is real.** `undal_interactions` + `undal.record_interaction()` record the
  brief's eight events with its weights, decayed linearly to zero at 30 days. Two open
  definitions are stated rather than buried: saturation at **5 units** (a repeat order plus
  a favourite), and negatives **clamp to zero** — stage 7 cannot express dislike, so
  inventing one would bury a kitchen for a single mis-tap.
- **Zones are real.** `undal_geofence_zones` has existed since 0154 with nothing
  reading it. `undal.point_in_ring()` (ray casting) and `undal.zone_for_point()`
  now give "demand balance" a meaning; a customer outside every zone falls back to
  the platform, which is the honest answer rather than an empty marketplace.
- **ETA exists.** `shared-math/eta.ts` implements §1.4 and adds the two things a
  single number cannot say: a confidence, and therefore a **range** (`25–35 min`
  when unsure, collapsing to a point when sure). A confirmed vendor promise
  replaces the estimate outright — averaging the two produces a number nobody is
  working to. The floor is 10 minutes, because arithmetic that says "5 min" is
  arithmetic no bike can honour.
- **"Why am I seeing this"** — `GET /brain/explain/:id` scores with the same function the
  list uses, so the explanation cannot describe a ranking that did not happen. It names
  only the stages doing something, including reasons that *lower* a position. There is no
  paid placement, so the honest companion to that claim is showing the working.
- **Personalised responses say so.** `json()` gained a `private` flag: a ranking
  that reads the caller's own history must not be stored by a shared cache, and
  `max-age=0` does not say that.

#### Two things I got wrong in this response and reverted

1. **I changed the geo stage's decay from 10 km to 8 km** on the theory that the
   fare engine's quoting horizon should win. The brief's table says 10 km, its
   worked Example D says `geo(2) = 0.8` — which only holds with a 10 km horizon —
   and the existing test asserted 10. Three independent statements against my
   inference: reverted, unmodified. The 8 km is a *delivery* rule, not a ranking
   rule, and the disagreement is real but not mine to resolve by editing a spec.
2. **I asserted `affinity = 0.68`** for 3 past orders and 0.5 interaction. The
   formula gives `min(1, 0.3) × 0.6 + 0.5 × 0.4 = 0.38`. The test was wrong, not
   the code.

**Carried forward:** stage 3 reads `vendor_prep_stats()`'s definition from Response
8, and stage 7's order-history half reads `undal_orders` directly. Response 10's
watchdog will want `expire_unaccepted_orders()` on a schedule; Response 21 replaces
the ETA's weather input with the real feed.

### Response 8 — Vendor order ops

- **Commit:** `973ea8e`. **Undal CI ✅** (`47352258662`, including the new
  `prove-vendor-ops.sql` step). The long BSDC suites are checked at Response 30
  per the operator's instruction.
- **Files:** migration `0162`; `prove-vendor-ops.sql`; `services/vendor-orders.ts`;
  `routes/vendor-orders.ts`; `vendor-board-pages.ts`, `vendor-orders-client.js`;
  board i18n (en/bn); `workers/core/test/vendor-ops.test.ts` (34),
  `apps/site/test/vendor-board-pages.test.ts` (27).
- **The accept window is a deadline, not a convention.** Every order gets
  `accept_by = created_at + 2 minutes` from a trigger, `undal.vendor_transition_order()`
  refuses a confirm after it, and `undal.expire_unaccepted_orders()` cancels the stragglers
  as `vendor_device_unreachable` — the reason the customer's screen already had copy for. It
  is service-role only: a vendor who could run it would clear a rival's board.
- **A promise cannot be moved upward.** `undal.guard_prep_minutes()` allows a prep time
  only after acceptance, and during `preparing` only a *downward* correction through
  `undal.record_prep_change()`. A late kitchen has one honest move — tell the platform,
  which tells the customer — and the row lands in `undal_order_status_history`, so "we said
  20, it became 30, why?" is answerable months later.
- **Prep reliability exists before the ranker that needs it.**
  `undal.vendor_prep_stats()` measures on-time from `confirmed`, not `created_at`: a kitchen
  should not be charged for the two minutes it was allowed to think. It returns a **null**
  ratio under five preps, because a zero would bury a kitchen that has not cooked yet.
- **The board** (`/vendor/orders/`, both languages) is the brief's V3 moment: a
  warning-ink bar reading "1:47 left — accept this order", digits in tabular
  numerals, no transition, one timer for the whole board, and an expired ticket
  that stays on screen saying why it went. The request paths are `/accept`,
  `/start` (with the promise), `/ready`, and `PATCH /prep` for a correction.

#### Three defects this response found in its own work

1. **`vendor_transition_order` set the prep time before moving the status.** The
   latch correctly refuses a prep time on a `placed` order, so accepting *with* a
   promise failed with `an order must be accepted before a prep time is set`. The
   guard caught my own ordering — which is the argument for putting the rule in
   the database rather than in the service. Fixed by moving first, promising second.
2. **The board linked `/vendor.css`, which no build step writes.** A 404 and an
   unstyled screen on the page a kitchen leaves open all day. It now links the
   emitted `/vendor-board.css`, and the test asserts the filename rather than the
   tag.
3. **The countdown rebuilt its own label every second.** `time.remove()` then
   re-append restarted layout on each tick, which on a cheap phone makes the line
   reflow while it is being read. Two nodes are now created once and only
   `textContent` changes; a test forbids the rebuild returning.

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

- **Files:** 66. `undal/packages/{shared-config,shared-types,shared-edge,shared-ui}/`,
  `undal/workers/core/`, `undal/apps/site/`, `undal/scripts/lint-tokens.mjs`, and the
  gate fixes below. **Undal CI** ✅ `47323102183` / `47323359194`: schema proof,
  structural gates and typecheck green, **229 tests**. **BSDC CI** was cancelled by its own
  `concurrency` group on each intermediate push; platform-wide quality is deferred to R30.
- **New gate:** `undal/scripts/lint-tokens.mjs` fails the build on a hex colour, an
  `rgb()`/`hsl()`, or a hard-coded `px` font-size outside `tokens.css` (and the one
  `THEME` mirror a test proves matches it).
- **Four defects caught by the new tests, all of the "would have shipped" kind** — the
  full account of each is in `06` §1c/§1d, which is the authority:
  1. **Store hours were read against a UTC weekday.** For six hours every day — most of
     the dinner rush — Dhaka's "today" was yesterday's. `dhakaWeekday()` fixes it.
  2. **The English page's canonical URL and footer pointed at Bengali.** All site copy
     now comes from the string table, so a missing translation fails a test.
  3. **Both structural gates scanned zero files** via `npm run lint` from `undal/`,
     printing "0 inspected"; they are now anchored to the script's own path.
  4. **The deploy workflow ran `npm ci` per package**, which an npm workspace cannot
     satisfy — it would have failed before Wrangler.
