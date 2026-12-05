# 09 — Response log: Commit / CI-CD Status

> Per-response record for Responses 3–30: what shipped, what the commit was, which
> Undal CI run proved it, and — where it matters more than the hash — what was
> wrong and had to be reverted. Response 1 and 2's entries remain in
> `README.md` §7 because they are the origin story rather than a build log.
>
> This file exists because §7 of the README crossed the 700-line budget. The rule
> is absolute and it applies to the documentation that states it.

## Responses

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
- **The loop this round closed:** `0167` locks a shift holding cash, `0172` lets an
  operator approve a remittance — and no rider could file one. The lock screen had a
  button with no route behind it, and the only way back on the road was an operator
  writing a row by hand.
- **A shortfall is accepted, not refused.** Refusing leaves the shift locked and the
  money unreportable, so `submit_remittance` records the amount, the database computes
  `max(0, collected − sent)`, and the route answers 200 with `shortfallPoisha`. A 4xx
  would read as a broken form.
- **A shortfall cannot be approved.** Approving ৳1,200 of ৳1,850 writes off a
  customer's money inside a status change nobody can audit. Forgiving one goes through
  `adjust_remittance`, which writes both sides and the reason.
- **Two defects the proof found.** A unique index on `shift_id` made a rejection
  terminal — the rejected row held the slot forever — so it is partial on
  `status <> 'rejected'`. And `cod_outstanding` counted a rejected claim as cash still
  claimed; `cod_account` separates cash in hand from a shortfall, and is a new name
  because widening an OUT row in place breaks the replay of `0172`.
- **Tests:** 27 service, 12 route. 1255 total, 60 files. **18/18 proofs** on a pristine
  database, and `db-push --verify` clean.

### Response 21 — Brain v2 (surge with real inputs, weather with an age)

- **Files:** `0173_undal_brain_v2.sql`, `prove-brain-v2.sql`,
  `shared-math/{src,test}/brain-v2.ts`, `services/brain-v2.ts` + 4 routes + 66 tests,
  and `services/checkout.ts` for the zone read the quote was missing.
- **The defect the round exists for:** surge had a formula and no inputs. `quoteFare`
  implemented `04` §2.2 correctly, `quoteDelivery` accepted `activeOrdersInZone`, and
  every real caller left it at zero — so no fare ever surged, and a client that did send
  counts could talk its own price down. Every formula test passed, because the formulas
  were right.
- **Supply is rider-equivalents.** A rider holding two of three orders is worth `1/3`.
  The case that matters is every rider online and every rider full, where a headcount
  says "plenty" and the weight says severe shortage. `quoteFare` now accepts a
  fractional count; the integer assertion was right for v1 and wrong for v2, and
  rounding either invents supply or refuses to surge.
- **Weather is a reading with an age**, and the ETA now reads the same sky as the fare —
  the item carried forward from Response 9. Classification (`classifySky`) has no clock
  in it; staleness belongs to the read, because rewriting a late storm to `clear` on the
  way in falsifies what happened.
- **Two defects the proof found:** `weather_now()` never filtered on `expires_at` (the
  column existed and nothing read it), and `nudge_candidates` joined reviews on
  `comment` where the table says `text` — a call-time failure, because PL/pgSQL bodies
  are not type-checked at `CREATE`.
- **Tests:** 31 math (including `04` §7 Examples A and B through the new inputs), 19
  service, 16 route. 1215 total, 57 files. **17/17 proofs** on a pristine database.

### Response 20 — Operator desk (A4–A7: pricing, moderation, cash, cases)

- **Commit:** `87265a7` + docs `b28f7f1`. **Undal CI** ✅ `47498325380` / `47499981727`
  (172 migrations, **16/16** proofs, 1148 tests · 4/4 jobs) · **CI** ✅ `47499981719` —
  all 21 · **Android** ✅ `47498325374` / `47499981680`.
- **Files:** `0172_undal_admin_ops.sql`, `prove-admin-ops.sql`, `services/{admin-ops-desk,
  admin-cash,admin-desk-shared,admin-desk-types}.ts` + 16 routes + 38 tests, the page in
  three scripts + 15 tests, and `services/checkout.ts` for the fare read.
- **A5's screen was decoration until the checkout read it.** `priceCheckout` had
  `baseFareBdt ?? 20` compiled in, so a rule saved from the panel changed nothing a
  customer paid. It now asks `undal.setting_number` for both fare keys on every quote.
- **The compiled surge cap never binds.** 2.2 is exactly `surgeMultiplierFor`'s maximum,
  so raising the cap is a no-op and only tightening it moves a fare. Found by writing the
  test for the read above; recorded in `10` §10 and pinned.
- **`is_admin()` cannot answer "is this the Worker".** The Worker arrives as
  `service_role` with no `sub` claim, so the obvious check refuses the Worker and passes
  nothing. `undal.actor_role()` names the distinction; three finance functions exempt a
  service caller and still refuse a customer — proven both ways.
- **Two older proofs caught the change, which is the point of them.** `prove-admin`
  wanted 23514 for a second refund (my first draft moved that guard and returned 23505);
  `prove-tracking` wanted to restart a rider's shift, which R20 now refuses while cash is
  unremitted. The second is the feature working, so the fixture settles the shift first.
- **The client split had a load-order trap.** `admin-ops-cash.js` originally wrapped
  `window.UndalAdminOps.load`; a reordered `<script>` list then dropped the pricing tab
  silently. A registry in `admin-ops-common.js` means neither file can overwrite the
  other, and a test loads all three in tag order against a bare `window`.

### Response 19 — Admin command map (A2: fences, stale fleet, 60 s)

- **Commit:** `4b8f03a`. **Undal CI** ✅ `47494384873` (171 migrations including 0171,
  **15/15** proofs, 1085 tests) · **CI** ✅ `47494384797` — all 20 jobs, so the
  `Quality (main-site)` item deferred since R18 is closed · **Android** ✅ `47494384768`.
- **Files:** `0171_undal_command_map.sql`, `prove-map.sql`, `shared-math/geofence.ts`,
  `services/command-map.ts` + `routes/admin.ts` (4 routes) + 21 tests, and the page in five
  files so the pure ones — projection, money — load with no DOM (52 tests).
- **One rule, two implementations.** The polygon rule lives in Postgres and in the browser
  (no bundler, so no import). The test runs a square, a reversed winding, a concave "C" and
  a cross through both: divergence is a red build, not a fence in the wrong place.
- **The projection was wrong the first time.** It fitted a 10:7 box in *degrees* and
  then projected `y` through Mercator, stretching x by `1/cos 24.9°` = 1.104. Caught as
  a centre at 350.01 instead of 350; on screen it is a fence 10% wider than the stored
  one. Both axes are fitted in Mercator now.
- **The split found a real bug.** At 1237 lines the controller was over budget; splitting
  it exposed that geometry exported its internals from the top of the IIFE, so `VIEW`,
  `MIN_SPAN` and `PADDING` were `undefined` and every projection returned `NaN`.
- **Nested fences are allowed, crossing ones are not** — tagging picks the *smallest*
  containing polygon, so Sylhet → Zindabazar → Amberkhana is legitimate; a partial
  overlap has no smallest container and would resolve by row order.
- **My proof loop was wrong before the code was.** Running them without
  `--single-transaction` (as CI does) committed a mid-proof failure's fixtures and turned
  the next thirteen red. Replayed properly: 15/15.

### Response 18 — Admin panel core (A1 overview, A3 tower, A7 audit)

- **Commit:** `cff2bfc`. **Undal CI** ✅ `47492581786` (170 migrations, 14/14 proofs,
  980 tests) · **Android** ✅ `47492581726` · `CI` `47492581718` (20/20, main-site
  deferred). Undal Android skipped — its filter is `undal/android/**`, untouched.
- **Files:** `0170_undal_admin.sql`, `prove-admin.sql`, `services/admin-ops.ts` +
  `admin-actions.ts` + `routes/admin.ts` + 42 tests, `admin-{pages.ts,client.js}`.
- **Four defects older than the panel, all found by building it.** The audit log granted
  `insert/update/delete` to `authenticated` (no policy, so unexploited — a loaded gun);
  `undal_disputes` had no writer since 0154, so "refund requires a dispute record" was
  unenforceable; `transition_order` was a second road to `refunded`, gated on `is_admin()`
  which the service-role worker bypasses; and `grant execute` to `authenticated` granted
  nothing because Postgres already grants to `PUBLIC` — `anon` could read every stuck order.
- **A zero is a measurement.** A1's rule is enforced in code (no truthiness test near a
  number) and in the proof (queue asserted at 119/121 s and 2x prep + 10 min, pinned `now`).
- **The path decides the verb:** one draft had `/cancel` read `action` from the body, so
  `POST /cancel {"action":"advance"}` would have advanced an order.
- **`prove-realtime`'s cleanup had never worked** — it deleted audit rows *after* the
  orders they named. It and `prove-identity` now purge through the retention function.

### Response 17 — Customer app (Android) + order detail + reviews

- **Commit:** `c162acf`. **Undal CI** ✅, **Undal Android** ✅ (three flavours built,
  tested, linted) and the repo **CI** ✅; `Quality (main-site)` still deferred to R30.
- **Files:** `android/app/src/customer/` (six screens), `main/core/{Loyalty,Address}.kt`,
  three services + 29 tests, `0169`, `prove-reviews.sql`.
- **Two holes older than this response.** `GET /orders/:id` answered a raw `OrderRow`, so
  R3's `OrderDetailSchema` was unreachable; and `undal_reviews` had no route, so
  `avg_rating` was 0.00 everywhere and every ranked list sorted by a constant.
- **The rating is recomputed, never incremented.** `+1` drifts permanently after one
  deletion; the trigger recounts, and `security definer` lets a customer move a rating 0158
  forbids a vendor to write. A guard rewrites `store_id` from the order, so a customer
  cannot shift a rival's average.
- **The rider's number is not read until pickup**; the ETA answers `null` from `ready` on.
- **The inbox is not the notification log.** `undal_notifications` has no title or body;
  `GET /inbox` reads the history, so read state is derived, not stored.
- **Six defects, four found only by CI:** two wrong expectations, a `search_path` leak in
  0169, fixtures that broke the next proof, "opens in 11 h" at 9 pm, and "Mirpur" saving as
  a delivery address.

### Response 16 — Vendor app (Android) + the statement

- **Commit:** `bc7b68a`. **Undal CI** ✅ `47393228516` · **Undal Android** ✅ `47393228670`
  · **Android** ✅ `47393228806`. **Files:** `android/app/src/vendor/` (four screens),
  `invoices.ts`, `0166`, `prove-tracking.sql`.
- **The statement is Friday-to-Friday** with the same arithmetic the invoice run uses: one
  a vendor cannot reconcile is a support ticket every Saturday.

### Response 15 — Rider app (Android) + the `/assign` wire

- **Commit:** `ef59896`…`baeffa8`. **Undal CI** ✅, **Undal Android** ✅, repo **CI** ✅.
  No JDK in the sandbox, so CI was Kotlin's only compiler — six commits followed.
- **Files:** `undal/android/`; `dispatch.ts` + 13 tests; `orderNumber` on the board; `10` §6.
- **Closed the gap Response 7 left:** `POST /assign` had no caller, so a `ready` order
  waited for the sweep. `ready` answers `{ order, dispatched }`, and the transition commits
  *before* dispatch is called, so a failure cannot make a cook tap into a no-op.
- **The vendor board lacked R14's order number:** two names for one order.
- **Its push turned two other gates red, both really:** gitleaks flagged three
  credential-shaped *fixtures*, and two catalog suites assumed a store open at 23:06. Fixed
  at the cause: a sentinel, a scoped allowlist with its reason, an all-hours schedule.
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
  fails once a year — with an atomic `insert … on conflict … returning` and a backfill.
- **`shared-config` cannot import `shared-edge`** — the vocabulary moved to
  `shared-types`, which both depend on.
- **`purgeRider` was written against a route that cannot be called:** `/tracking/offline`
  derives the uid from a token, so `tracking` gained `POST /tracking/purge`. **A 2 s cron
  is not expressible**, so 2 s is the client's poll and the cron is the minute sweep.
- **A status with no audience is a real answer** (`preparing`/`ready` fan out to nobody),
  and `Record<OrderStatus, …>` makes an undecided status a compile error.
- **CI found what three green local proofs did not.** The run failed in `prove-rls.sql`:
  **four existing proofs insert orders with no number**, and 0168's first draft defaulted
  the column to `''`, so all collided at once. The column was the bug — a schema where
  "give this order a number" is *optional* produces exactly that. A `before insert` trigger
  now numbers every order arriving without one and preserves a supplied one.
- **The lesson is the smaller one:** run *all* the proofs, not the new one. They are fast
  because they are independent, which is what makes checking only the touched one tempting.
### Response 13 — Tracking

- **Commit:** `59a2282`. **Undal CI:** watched once; BSDC suites deferred to R30 per the
  operator's instruction.
- **Files:** new Worker `undal/workers/tracking/` (`d1.ts` — SQL as values, 23 tests
  against real SQLite); `shared-edge/src/geo.ts`; `0167`; `prove-tracking.sql`; the D1
  gate in `undal-database.yml`; **new `10-as-built.md`**; `03` §4–§7 trimmed to pointers.
- **A plpgsql body is not validated when it is created.** `end_rider_shift()` wrote
  `undal_presence.updated_at` where the table has `last_heartbeat_at`: green migration,
  a failure on the first real Offline tap, at night.
- **The sweep cleared the wrong mirror.** Postgres positions were cleared for *ghost*
  sessions — the set with nothing to clear — so a rider parked with the app open kept a
  live-looking pin after their D1 row was gone.
- **A position is not availability.** `zone_dispatch_supply()` joins the mirror to
  `undal_riders.status`: a rider who ended their shift vanishes despite a good fix.
- **SQL is a value, not a side effect.** The first `d1.ts` took an executor and ran
  statements, forcing a sync API over an async database. The functions return SQL text:
  production runs it on D1, CI on `node:sqlite`.
- **The heartbeat is the rule easy to omit.** Without it a rider at a red light stops
  writing and "last seen 4 minutes ago" reads as a crash. 120 s is the compromise.
- **`stored:false` is a 200, an impossible fix a 400.** The first is a fix not worth a row
  — a 4xx makes a correct client log a failure at every red light. The second is a GPS→cell
  handover that moves the dot 4 km, which a customer reads as teleporting.
- **`03` reached 726/700 lines** (docs count too), so the four "as built" notes for
  Responses 10–13 moved to `10-as-built.md` and `03` keeps four one-line pointers. The
  contract tables never moved; only the prose that had grown in their shadow.
- **Carried forward:** `hybrid-core` polls `GET /tracking/order/:id` every 2 s;
  `dispatch`'s delivery path should call `clear_rider_position()` rather than wait for the
  rider's next Offline tap.

### Response 12 — Notifications

- **Commit:** `6095398`. **Undal CI:** watched once; BSDC suites deferred to R30.
- **Files:** new Worker `undal/workers/notifications/` (`env`, `deps`,
  `services/{dispatch,tokens}.ts`, `routes/notifications.ts`, 27 tests);
  `shared-edge/src/{fcm.ts,fcm-send.ts}` (29 tests, a real 2048-bit key generated
  in-test); `0166`; `prove-notifications.sql` (7 groups); both CI workflows;
  `03-api-contracts.md` §5.1; `05-cicd-secrets.md` §4.3 + §4.6; `06` §1j.
- **`(uid, token)` was the wrong primary key, and it reads fine.** A token belongs to the
  *installation*, not the account. One phone signing in as two vendors produced two rows
  holding one token, so a push for the first landed in the second's pocket: on a shared
  handset in a family shop, one shop reading another's orders. 0166 adds a **partial
  unique index on `token` alone** and `register_push_token()` moves the row instead of
  duplicating it. The proof's first group is that sequence, because it is the bug a
  reviewer's eyes slide past.
- **`{ messageId }` could not answer what it looks like it answers.** An account has a
  phone and a tablet, so `/send` returns `{ delivered, unregistered, failed, messageIds,
  ok }` with `ok = delivered > 0` — a wiped tablet must not make a live phone look
  broken. `delivered: 0` stays a **200**.
- **A route guarded only by a service binding is guarded by nothing.** `/send` requires
  `X-Internal-Secret`, and **both existing callers** — `dispatch`'s offer push and
  `realtime`'s check-in prompt — were sending no header, which the new guard turns into a
  silent 403 on every offer push.
- **The secret's name stopped moving.** Through R11 it was `DISPATCH_SECRET` with an
  empty placeholder var in each Worker. Three Workers now share it, which made the
  indirection three chances to mistype a name whose only symptom is an unexplained 403;
  it is `UNDAL_INTERNAL_SECRET` end to end.
- **FCM v1 has no server key.** Every send is `Bearer <OAuth2 token>`, bought with a JWT
  signed by `FIREBASE_PRIVATE_KEY`. The signer caches with a 5-minute margin and a single
  in-flight renewal, so two pushes in one tick do not open two token requests; a 401
  invalidates and retries **once** — a second 401 is a credential problem pretending to
  be a transient one.
- **Data-only, and strings only.** No `notification` field, ever — the OS would
  render a banner the app cannot act on. Numbers and booleans are stringified
  because FCM v1 rejects a number with a 400 whose silence is indistinguishable from
  a working system; objects are `JSON.stringify`-ed rather than dropped, because
  `{}` on the client is a failure nobody reports.
- **A dead token is deleted; the fact is kept.** `undal_notifications` records `status`,
  `attempts` and a 300-char `detail` for every send, including `unregistered` — the only
  way to answer "when did this rider stop receiving pushes". Append-only, no client
  insert grant: a client that could write it could claim a push happened, which is
  exactly the evidence support reads.
- **Deliberately not done:** no idempotency key on `/send`. A duplicate push is a nuisance;
  suppressing a genuine one is a lost order, and the delivery record makes a duplicate
  visible afterwards.
- **Carried forward:** `core` sends `order_placed`/`cancelled`, `dispatch` sends
  `dispatch_offer`/`rider_assigned`. `GET /tokens` exists for R13's settings screen.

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
- **The cron and the HTTP route are one function.** `scheduled()` calls `runTick()`, the
  same function `POST /watchdog/tick` calls — a second implementation would be a sweep
  that can cancel an order the other path would have saved.
- **Two things happen outside Postgres, and the tick owns them.** Going offline purges
  the rider's D1 row; the first disconnect raises a **data-only** `checkin_prompt`. Both
  are individually caught, so an unreachable binding cannot stop the cancels later in the
  same tick — and the report counts the failures rather than hiding them.
- **`POST /watchdog/tick` accepts a `now`, and bounds it.** Replaying a tick at a chosen
  instant is how the 119/121 boundary is demonstrated in production. The bound (60 min,
  configurable) exists because an unbounded `now` is the ability to cancel any order on
  the platform by claiming it is two minutes in the future.
- **Presence is read as of *now*.** `GET /presence/:uid` derives the state from
  `last_heartbeat_at` and the caller's clock; the stored row is up to a minute stale, the
  difference between "they are coming" and "they left ten minutes ago".
- **Carried forward:** `expire_unaccepted_orders()` still had no caller (landed in R11);
  R12 replaced the `NOTIFICATIONS` stub with the real FCM signer.

### Response 9 — Brain v1

- **Commit:** `9931d43`. **Undal CI ✅** (`47354155175`) — all four jobs including the
  new `prove-brain.sql`; BSDC suites deferred to R30.
- **Files:** `0163`; `prove-brain.sql`; `services/{brain,ranking}.ts`; `routes/brain.ts`;
  `shared-math/src/eta.ts` (+20 tests);
  `workers/core/test/brain.test.ts` (19); catalogue wiring; `http.ts` `private`.
- **The ranker was a facade, and this response is the fix.** `rankStores` has had
  ten stages since Response 3 and `listStores` has called it since Response 6 —
  with eight of the ten inputs hard-zeroed (`onTimePreps: 0`, `pastOrders: 0`,
  `interactionScore: 0`, …). It was distance and rating wearing a ten-stage name.
  Worse, `prep_base_min` stood in for *both* the store's measured prep time and the
  category median, so stage 4 scored a constant 0.5 for every kitchen on the
  platform. `undal.brain_store_signals()` now supplies all ten in one round trip.
- **Affinity is real.** `undal_interactions` + `undal.record_interaction()` record
  the brief's eight events with the brief's weights, linearly decayed to zero at 30
  days. Two definitions the brief leaves open are stated rather than buried:
  saturation at **5 units** (roughly one repeat order plus a favourite), and
  negatives **clamp to zero** — a store a customer keeps abandoning is not evidence
  *for* it, and stage 7 has no way to express dislike, so inventing one would bury
  a kitchen for a single mis-tap.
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
- **"Why am I seeing this"** — `GET /brain/explain/:id` scores the store with the
  same function the list uses, so the explanation cannot describe a ranking that
  did not happen. It names only the stages doing something, and states reasons that
  *lower* a position rather than hiding them. There is no paid placement anywhere,
  so the honest companion to that claim is showing the working.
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
- **The accept window is a deadline, not a convention.** Every placed order gets
  `accept_by = created_at + 2 minutes` from a trigger, `undal.vendor_transition_order()`
  refuses a confirm after it, and `undal.expire_unaccepted_orders()` cancels the
  stragglers as `vendor_device_unreachable` — the reason the customer's screen
  already had copy for. A vendor cannot run that function: it is service-role
  only, because a vendor who could would be able to clear a rival's board.
- **A promise cannot be moved upward.** `undal.guard_prep_minutes()` allows a prep
  time only after acceptance, and during `preparing` only a *downward* correction,
  only through `undal.record_prep_change()`. A kitchen that is running late has one
  honest move — tell the platform, which tells the customer — and the row is
  written to `undal_order_status_history` so the question "we said 20, it became
  30, why?" is answerable months later.
- **Prep reliability exists before the ranker that needs it.**
  `undal.vendor_prep_stats()` measures on-time against `prep_minutes` counted from
  `confirmed`, not from `created_at`: a kitchen should not be charged for the two
  minutes it was allowed to think. It returns a **null** ratio under five preps
  rather than zero, because response 9's ranker treats a thin record as neutral
  (0.5) and a zero would bury a kitchen that has simply not cooked yet.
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
- **Files:** migration `0161`; `prove-cart.sql`; services `cart`, `checkout`;
  `routes/checkout.ts`; `checkout-pages.ts`, `checkout-client.js`; i18n (`en`/`bn`
  checkout keys); `apps/site/test/checkout-pages.test.ts`;
  `workers/core/test/cart.test.ts`, `workers/core/test/checkout.test.ts` (33 + 2
  tests, split from one 739-line file when the size gate refused it — the gate was
  right, the two halves have nothing to say to each other).
- **The cart is priced by the database, not the client.** `undal.guard_cart_item()`
  overwrites `unit_price_poisha` from `undal_menu_items` on every insert *and*
  every update. Before this, a POST with `"unit_price_poisha": 1` bought a
  22,000-poisha tehari for one taka — the Worker would have recomputed it on
  checkout, but the cart screen would have shown the lie in the meantime, and the
  customer would have believed it.
- **One cart holds one kitchen.** Adding an item from another store is refused
  (23514) rather than silently swapping the store or emptying the basket; the
  store can only be changed once the cart is empty, which is what "clear and start
  again" actually needs.
- **One order per double-tap.** `clientToken` is minted once per checkout screen
  and guarded by a partial unique index on `(customer_uid, client_token)`. The
  same token from a *different* customer is a different order: the index is not
  global, because two phones can pick the same string and neither should lose.
- **Quote, then place.** `POST /checkout/quote` returns the priced cart and a
  10-minute TTL; `POST /orders` re-prices from the same `priceCheckout()` function
  and answers 409 with the new numbers if anything moved. There is one pricing
  implementation, so the quote and the charge cannot disagree.
- **The QR token is shown once.** 20 characters from a CSPRNG over an alphabet
  without `0/1/l/o/i`, stored only as `sha256`, rejected if consumed, expired
  (30 min) or mismatched. A retried `clientToken` deliberately returns
  `qrToken: ''`: the token is not recoverable, and handing it out again would make
  the pickup handshake replayable.
- **Checkout page:** `/checkout/` and `/orders/`, both languages, `noindex`, two
  same-origin scripts, zero money arithmetic in the browser — every number is
  formatted from a poisha value the quote returned, and the test asserts the only
  division in the controller is `taka()`'s `/ 100`.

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

1. **The category filter never worked.** `listStores` built
   `id=in.(select store_id from …)`. PostgREST's `in` takes a literal list; it
   parsed the subquery as a single uuid and answered 400. Every category page —
   the main way a customer browses — was broken, and the seeded 146 categories
   were reachable only from the admin tree. Fixed with
   `undal.store_ids_in_category()` (0159), which is what a database is for.
2. **Closed stores disappeared from the home screen.** `rankStores` filters to
   `availabilityStage > 0`, which excludes anything not open and not opening
   within 30 minutes; `listStores` returned that filtered set as if it were the
   catalogue. A customer at 23:00 got a blank page with no explanation. A closed
   kitchen is not an absent one: they are now listed after the open ones, marked
   `isOpenNow: false` with `opensInMinutes`. The existing test **asserted the
   bug** — it expected `data === []` — and was rewritten to assert the fix.
3. **`undal.current_uid()` threw on an empty claim.** It read
   `nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')`:
   the `nullif` guards the result of the arrow, not the cast, so `''::jsonb`
   raised `22P02` instead of returning NULL. Every trigger that asks "is a
   signed-in user driving this?" therefore failed *closed with an error* on a
   connection with no claims — the migration runner, `prove-*.sql`, service-role
   writes. 0160 introduces `undal.jwt_claims()`, which treats absent, empty and
   malformed alike, and rebuilds both readers on it.
4. **The canonical `hreflang` pair was malformed**: `https:/en//undal.bsdc.info.bd/…`
   from string-replacing one URL out of the other. Nothing validates a canonical
   tag, so this would have shipped as an SEO fault rather than an error. Both
   alternates are now built from the origin and the path, and a test parses every
   absolute URL on the page with `new URL()`.

Two more things worth noting: `prove-store.sql` now asserts the RPC's contract
(approved only, capped, rating-ordered, empty array not NULL), and two of its own
assertions had to be weakened from fixed counts to membership — earlier fixtures
legitimately shared a category, which is exactly the fragility a fixed count
hides.

### Response 5 — Categories & stores

- **Files:** migrations `0157`, `0158`; `prove-store.sql`; `store`, `menu`,
  `categories`, `kyc`, `upload` services; `routes/vendor.ts`; vendor store and
  KYC pages + controller; i18n bn+en; tests.
- **Commit:** `3e5818b`.
- **Undal CI ✅** — run `47332749286`. All four jobs green, including the new
  `prove-store.sql` step against a database built from nothing in that job.
- **Tests:** 394 passing across the workspace (was 319). `npm run verify` green.
- **What shipped:** 146 categories (20 top-level) seeded in `0157`, Bengali and English
  inserted together; `/admin/categories` with two rules the API enforces — a slug is
  immutable, and a category with vendors or children is **hidden, not deleted**. Store
  onboarding for restaurant / home kitchen / cloud kitchen; KYC via Cloudinary with URLs
  only (the browser posts the file, the Worker mints the signature), and the 4-hour /
  5-day rule evaluated in the browser, the service and again at approval.
- **Five defects the proofs caught**, all the same shape — a guard asking the wrong
  question. A vendor could approve their own store because `guard_store_status` keyed on
  `jwt_role() <> 'service_role'` and the claim is NULL on a direct session, so the AND
  chain collapsed (it surfaced as a 42883 from a missing signature); it now asks
  `current_uid() is not null`. The fixed guard then blocked the migration runner, because
  a superuser's role is also "not service_role". The `0158` cycle guard rejected my own
  hand-written seed (`dairy-egg` was its own child). The four proofs were not
  order-independent, so each now removes what it created. And the vendor page's KYC kinds
  were store types, not `KycKindSchema` — tested now by reading `REQUIRED_DOCS` out of
  the Worker's source.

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
