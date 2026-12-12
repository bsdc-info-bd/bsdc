# 09 — Response log: Commit / CI-CD Status

> Per-response record for Responses 3–30: what shipped, what the commit was, which
> Undal CI run proved it, and — where it matters more than the hash — what was
> wrong and had to be reverted. Response 1 and 2's entries remain in
> `README.md` §7 because they are the origin story rather than a build log.
>
> This file exists because §7 of the README crossed the 700-line budget. The rule
> is absolute and it applies to the documentation that states it.

## Responses

### Response 47 — The run sheet: a batch becomes a sequence of stops

- **Files:** `supabase/migrations/0210_undal_batch_run_sheet.sql` (`undal_batch_legs`, three
  writers, three readers), `0211_undal_batch_one_kitchen.sql`, `supabase/checks/prove-batch-run-sheet.sql`
  (13 sections), `packages/shared-math/src/run-sheet.ts` + its 39 tests, `undal/test/run-sheet-parity.test.ts`
  (27), `workers/dispatch/src/services/run-sheet.ts`, `src/routes/run-sheet.ts` (6 routes),
  `test/run-sheet.test.ts` (31) + `test/run-sheet-repair.test.ts` (6) + `test/run-sheet-harness.ts`,
  `android/…/rider/data/RunSheetApi.kt`, `…/rider/sheet/RunSheetViewModel.kt`, `…/rider/sheet/RunSheetScreen.kt`,
  `testRider/…/RunSheetFixtures.kt` + `RunSheetViewModelTest.kt` (13) + `RunSheetPresenterTest.kt` (9),
  `net/Api.kt` (`ApiError.Refused.reason`), `AppContainer.kt`, `MainActivity.kt` (a fifth tab),
  `scripts/audit-rate-limits.mjs`, `.github/workflows/undal-ci.yml` (one step, two proofs),
  `docs/undal/13-feature-registry.md`, `14-handover.md`, `11-release-runbook.md`, `04-ai-math-statemachines.md`,
  `18-rider-app.md`.
  **306 routes across 8 Workers**, **132 files / 2639 tests**, **15 gates**, **30 database steps over 25 proof files**.
- **The gap was not the one the plan named.** `22-r45-plan.md` §3 lists R47 as batch planning,
  offering, accepting, rejecting and expiring — and all five shipped in R36. Re-derived from the
  tree, what was actually missing was everything *after* accept: `accept_batch` answered with three
  order ids and a `position` each, and nothing recorded which stop the rider had reached, how far
  the next leg was, or when a customer should expect a knock. "Where is the second leg?" had no
  answer anywhere in the product.
- **The sequence is derived, never stored.** One pickup stop for the whole batch (the bags are in
  one kitchen — see `0211`), then nearest door first measured from the store, ties by `position`
  then bytewise id. `legMinutes(km) = round((km × 3 + 3) × 10) / 10`, the same `TOWN_MINUTES_PER_KM`
  and `STOP_OVERHEAD_MINUTES` R36 priced the offer with, so the ETA a customer is given and the
  sequence a rider is given cannot disagree. Progress is computed from the legs on every read; a
  stored `stops_done` column would be a second copy of a fact that a crash could leave stale.
- **A cancelled door leaves the `seq` space and the legs after it are re-measured.** `seq` is
  nullable, `planned_seq` is written once and never updated, and the row is *kept*: deleting it
  would lose the fact that the rider was asked to carry that bag, which is what a payout dispute
  turns on. Renumbering is one `update … row_number() over (order by seq)`, because moving 4→3
  while the cancelled 3 still holds 3 trips the `(batch_id, seq)` unique constraint mid-pass. And
  `stop_lat`/`stop_lng` are stored on every leg so the legs after a cancellation can be re-measured
  from the stop that now precedes them: keeping the old leg quotes 2.442 km and 10.3 minutes for a
  drive that is now 3.663 km and 14.0, i.e. an ETA for a trip nobody makes.
- **`0211` fixes a guard `0181` wrote that could never fire.** Its one-kitchen check did
  `select … store_id into v_store … for update` inside the loop, overwriting `v_store` every pass,
  so the `elsif` compared a value with itself. A second variable written once (`v_batch_store`) is
  the fix. It matters because `0210` opens exactly one pickup stop and the fare was priced for one
  trip. It survived eleven responses because the planner never builds a two-kitchen batch — and it
  was found only by *executing* an orphan proof, which is the argument for the backlog below.
- **`GET /me/sheet` can write, and that is the point.** Accepting a batch should have produced its
  sheet and, until now, nothing did. A rider whose batch has no legs is not a rider with no batch,
  so the read repairs it: `open_run_sheet` is idempotent and is only ever called for a batch this
  rider has accepted. The alternative is a flag on the phone saying "I already opened it" — a second
  copy of a fact, false again after a reinstall, and one missed POST away from a batch with no
  sequence at all.
- **A refusal travels as a name, not only as a sentence.** Every one of `0210`'s eleven refusals is
  `P0001`, so a status code cannot distinguish them; the Worker puts the SQL's own name in
  `fields[{path:'reason'}]` and `ApiClient` now lifts it onto `ApiError.Refused.reason`, so the
  phone switches on `RUN_SHEET_OUT_OF_SEQUENCE` rather than on English prose that somebody will
  eventually improve. `RUN_SHEET_NOT_YOURS` is the one that leaks nothing: its hint names stop
  numbers belonging to a batch the caller does not have.
- **On the phone, three refusals are not failures.** "Already done" means the stop *is* closed — a
  double tap, or a retry after a timeout — so it reloads and says so in green rather than teaching
  a rider to distrust the button. "Skipped" means the door was cancelled, which the rider needs to
  know before knocking. And a tap made with no signal is *kept and shown*, then sent on the next
  read, because losing it means the rider arrives, taps, sees nothing happen, and drives on with an
  open stop that a payout is later read from.
- **The screen is a fifth tab, and Deliver is still not one.** Deliver stays a state of the Offer
  tab because a rider with *one* order is on that order until it is delivered. The sheet is a tab
  because a rider with a *batch* is on a sequence of three and has to leave the proof screen to
  drive between doors; bound to the Offer tab it would vanish at exactly the moment it is needed.
  The button is 56dp and every tone carries a leading word — Done, Refused, Waiting — because
  colour alone fails for a colour-blind rider and for any rider in direct sun.
- **Standing lesson, paid for again: a proof beside a migration is worthless unless a workflow runs
  it.** Registering `prove-batch-run-sheet.sql` was one step in `undal-ci.yml`. Executing the rest
  of `supabase/checks/` found **18 proofs that fail and are registered nowhere** — plus one
  (`prove-batch-offers.sql`) that `0211` moved from failing to passing. Registering any of the 18
  today would turn CI red, so they are a backlog with their exact errors, not a claim that they
  pass:

  | Proof | What it says when executed |
  | --- | --- |
  | `prove-capacity.sql` | enum `undal_order_status` has no "accepted" |
  | `prove-cart-selections.sql` | the line does not store the summed price |
  | `prove-courier.sql` | the PIN was readable before the food left the shop (wanted P0001, got no error) |
  | `prove-customer-surface.sql` | enum `undal_store_type` has no "restaurants" |
  | `prove-demand-forecast.sql` | a cancelled order still counts as demand |
  | `prove-discovery.sql` | no correction offered for a misspelling with no results |
  | `prove-fare-matrix.sql` | missing FROM-clause entry for table "undal" |
  | `prove-fleet-map.sql` | `undal_riders` has no "lat" column |
  | `prove-governance.sql` | `undal_audit_log.entity_id` left null |
  | `prove-menu-variants.sql` | "this option is in 1 open cart(s); take it off the menu instead" |
  | `prove-onboarding.sql` | "role changes require an admin" |
  | `prove-order-lifecycle.sql` | violates `undal_orders_refund_within_total` |
  | `prove-penalties.sql` | column reference "amount_poisha" is ambiguous |
  | `prove-referral-and-clock.sql` | column "p_uid" does not exist |
  | `prove-reliability.sql` | a released lease is not immediately available |
  | `prove-substitutions.sql` | "only the kitchen may substitute a dish" |
  | `prove-support-threads.sql` | column reference "id" is ambiguous |
  | `prove-vendor-console.sql` | a pause with no return time was accepted (wanted 23514, got 22023) |

  `undal/test/run-sheet-parity.test.ts` carries the same list as `NOT_YET_REGISTERED` and fails if
  a proof exists in `supabase/checks/` that no workflow step names — including `prove.sql`, which a
  `startsWith('prove-')` filter silently drops.
- **And the second half of that lesson, learned the expensive way an hour later: a proof that
  passes leaves rows behind.** `psql --single-transaction` rolls back on *failure* and commits on
  *success*, so "CI's database is ephemeral" is true of the job and false of the step. The first
  push of this response registered both batch proofs in one step and the step went red on real
  Postgres — while both passed in isolation. `prove-batch-run-sheet.sql` accepts three batches;
  `accept_batch` writes one `batch.accepted` event per order; `undal_dispatch_events.order_id` is
  `on delete set null`, so the proof's cleanup deleted its orders and *orphaned* the events.
  `prove-batch-offers.sql` then counted `where event = 'batch.accepted'` across the whole table,
  expected two, and found more: "each order in the batch must get its own accepted event". Green
  alone, red in sequence, and the file that went red was somebody else's — the signature of a
  proof that pollutes. The fix is a delete scoped by `order_id` *and* by the payload's `batchId`,
  placed before the orders go, with three closing assertions that the proof left nothing of its
  own behind. `run-sheet-parity.test.ts` now ratchets the invariant: eight registered proofs
  already leak a table they never delete from, that set is pinned, and a new proof may not join
  it. All 25 registered proofs pass in CI order locally, in a bootstrap that copies the workflow's
  own role and `auth.uid()` setup exactly, runs each proof with a fresh `pg_temp` (dropping the
  temp *objects*, not the schema — PGlite stays bound to it) and lets the tables persist, which is
  what one `psql --single-transaction` per proof actually produces.
- **What CI has now proven, and what it still has not.** `0210`, `0211` and both batch proofs have
  run against a real `postgres:16` service container: the `database` job is green at `96e19e7`, so
  the run sheet's SQL — the ordering rule, the eleven refusals, the ledger, the re-measurement — is
  proven on a real server and not only under PGlite's shims. The rider source set compiles under
  kotlinc 2.0.21 (`162f88f`); the test source set needed two more fixes (`7741f77`), which is the
  honest cost of having no JDK here: `scripts/lint-kotlin.mjs` checks brackets, strings and
  packages, and a missing receiver on `TestScope.runCurrent()` is not any of those. Still not done
  and not claimed: nothing has run against the real Supabase database, the six new dispatch routes
  have never been called — no HTTP request has reached `advance_leg` in any environment, and no
  Worker has ever been deployed at all. And the rider app still cannot *accept* a batch: `RiderApi`
  has no `/batch/` call, so the sheet tab is reachable but stays empty until R54's rider kit or a
  batch accepted elsewhere gives it one.
- **The tool the sequence bug made necessary:** `undal/scripts/prove-sequence.mjs` runs the
  migrations and a *sequence* of proofs in one PGlite session, bootstrapped the way the workflow's
  `database` job bootstraps its service container — three roles, its exact `auth.uid()`, no
  `storage`, no `auth.jwt()` — with 84 shims standing in for the four contrib extensions PGlite
  does not have. `--proofs all` reads the registered order straight out of `undal-ci.yml`, so it
  cannot drift from what CI runs. It is deliberately *not* `main-site/scripts/db-prove/lib.mjs`,
  whose `makeDb()` installs those extensions rather than approximating them; a bootstrap richer
  than CI's hides the failures worth seeing. It proves sequencing and counts. PGlite is Postgres 19
  compiled to wasm, so it cannot prove a hash, and it does not claim to.

### Response 46 — The operator gets a Worker of its own

- **Files:** `packages/shared-ops/` (28 services and 12 route factories, 8,620 lines out of
  `workers/core/src`), `workers/admin/` (`wrangler.toml`, `env.ts`, `deps.ts`, `index.ts` —
  78 routes on `admin.api.undal.bsdc.info.bd`), `scripts/audit-ops-exports.mjs` (the fifteenth
  gate), `audit-rate-limits.mjs` (a guard may live in a dependency), `deploy-edge.py`
  (`SECRETS['admin']`), `feature-registry.mjs` (the eighth Worker), `undal-deploy.yml` (Pages
  after Workers), the three admin page modules repointed at `WORKER_ORIGINS.admin`, and 16
  test files relocated with the code they test.
  **300 routes across 8 Workers**, **128 files / 2531 tests**, **15 gates**.
- **No Worker imports another, so the services moved instead.** The obvious split — an `admin`
  Worker importing `core`'s services — would bundle another deployment's code and couple two
  release schedules. What made the alternative safe was measured first, not assumed: these
  services take `db: SupabaseClient` from `shared-edge`, never a Worker's `Deps`, and their
  sibling-import closure is exactly 28 files, so nothing moved that reaches back into `core`.
- **The acceptance test is a set difference, not a count.** Both routers are read through
  `describe()` and compared with the pre-split registry: **284 distinct `(method, path)` pairs
  before and after, zero gone, zero added, zero auth-or-roles drift**, 78 rows reattributed
  from `core` to `admin`. A count would have passed with a route silently changed from
  `role` to `optional`; the diff cannot.
- **A dead handler turned up, and was deleted rather than moved.** `/admin/kyc/queue` was
  registered twice in `core`, against `onboarding.queue` and `panel.kycQueue`. The router
  stores an array and `match()` returns the first hit, so the second had been unreachable
  since the day it was added. `handover-scripts.test.ts` now asserts `core` serves no
  `/admin/*` path at all and that `admin` serves nothing else, so a route creeping back into
  the wrong Worker fails a test instead of waiting to be noticed.
- **The rate-limit gate had to widen, and the widening is tested in both directions.** Its
  rule is that an unauthenticated write must have its guard visible in the same Worker; the
  guard for the three cron routes is `X-Internal-Secret`, compared in a handler that now lives
  in a package. The corpus a guard is searched in became the Worker's dependency closure,
  which is what the gate's own docstring already described. Two tests pin it: the real tree
  passes, and the same files with an undeclared dependency report all three — so the closure
  is demonstrably what satisfies the rule, not a wave-through.
- **Pages now deploys after Workers, because the site's admin panels moved.** `core` no longer
  serves `/admin/*`, so `admin-pages.ts`, `command-map-pages.ts` and `insight-pages.ts` had to
  point at the new hostname in the same change; both jobs used to `needs: plan` alone and ran
  in parallel, so a Pages job that won the race would publish a panel calling a hostname
  nothing answered. `skipped` is accepted alongside `success` because a pages-only dispatch
  runs no Workers job at all, and GitHub skips a job whose dependency was skipped.
- **Not done, and not claimed:** the `admin` Worker has never been deployed. `Undal Deploy`
  is red at the Cloudflare edge for all seven existing Workers, so the eighth will be red the
  same way until that is answered, and until it is deployed the site's admin panels point at a
  hostname that does not resolve. The registry extension to emit a capability per route
  (`22` §2.2) is also still open; this response added the Worker, not the third unit.

### Response 43 — The kitchen console: a switch that tells the truth

- **Files:** `0190` (`undal_store_state` with its pause-has-an-end constraint,
  `undal_menu_blackouts` with one-live-episode enforcement, reply columns on `undal_reviews`,
  `undal_promos.code` with a backfill and a per-store unique index, `set_store_state`,
  `store_state_of`, `prep_promise`, `blackout_menu_item`, `clear_menu_blackout`,
  `store_menu_status`, `reply_to_review`, `vendor_reviews`, `vendor_ledger`, `vendor_item_sales`,
  `set_promo_code`), `prove-vendor-console.sql` (8 sections), `core/services/vendor-console.ts`
  (11 functions), `core/routes/vendor-console.ts` (11 routes), `:core` `VendorConsole.kt`,
  vendor `ConsoleViewModel` + `ConsoleScreen` + `ConsoleSheets` + `VendorConsoleDtos`,
  `vendor-console.test.ts` (23 cases) and `vendor-console-core.test.ts` (35 cases).
  **222 routes**, **111 files / 2158 tests**, **32 proofs**.
- **A pause lifts without a cron.** The whole console rests on one property: a shop that pauses
  for twenty minutes must be taking orders again in twenty minutes even if nobody touches the
  app. `store_state_of` resolves an expired pause on read, so the truth is a function of the row
  and the clock; the row keeps the *intent*. This is also why the function is `stable` and does
  not write back — a read inside a customer's checkout must not serialise every other reader.
  The proof asserts the asymmetry in both directions: read twice, same answer; row unchanged.
- **A rush with no minutes is refused, and the number is shared.** `set_store_state` refuses
  `busy` under five extra minutes and `paused` with no return time, with sentences the phone
  shows verbatim. `prep_promise` is the one arithmetic — base, plus two minutes a dish capped at
  90, plus rush, capped at 180 — and `VendorConsole.promiseMinutes` mirrors it with its constants
  *read out of the Kotlin*. A board that promised 31 while the store card promised 25 was the
  defect this pair exists to make impossible.
- **Sold out is an episode, not a flag.** `undal_menu_blackouts` records when a dish went and
  when it comes back, because "how often does the hilsa run out on a Friday" is a question a flag
  cannot answer. Re-86ing updates the live episode instead of stacking a second one (proved), and
  `sellable` is computed in `store_menu_status` from three facts at once — available, not blacked
  out, store accepting — so the vendor menu and the customer menu cannot disagree.
- **The ledger bug that this response had to fix to exist.** `undal_ledger` is keyed by
  `owner_uid`, and `order_id` is `set null` on delete. A ledger screen filtered by owner would
  show a two-branch owner both branches' money under one shop's heading. `vendor_ledger` scopes
  by the *order's* store where the row still names one, and deliberately keeps orderless rows
  (payouts) visible to every branch of that owner — the proof inserts a ৳1,200 payout and asserts
  it survives in both, and a ৳2,500 sale that must not.
- **A review is answered once.** `reply_to_review` refuses a body under four characters, a review
  belonging to another shop, and a second answer — a shop may not rewrite history; a correction
  is a moderation act. The queue sorts unanswered first, which the proof checks by making the
  answered review *newer* and asserting it still sorts below.
- **A voucher gained the code R42's receipt could not name.** `undal_promos` had no code column
  and R42 shipped a receipt that could report a discount but not its cause. `0190` adds the
  column, backfills deterministically (`PROMO-<6 hex>`), constrains the shape, makes it unique
  per store, and gives it a writer that says *"this shop already has a promotion called X"*
  rather than surfacing a `23505`.
- **No mocks, one gap named.** The Android screens are built and mirrored, not run: no JDK or
  Gradle in this environment, so `ConsoleViewModel`'s behaviour is pinned by a Kotlin test that
  has never executed and by 35 mirrored cases in `vendor-console-core.test.ts` that read the
  Kotlin's own constants. That remains the documented gap of `14-handover.md` §5.

### Response 42 — Courier: the delivery is provable, the shift is booked

- **Files:** `0189` (`undal_delivery_proofs`, `undal_delivery_secrets` with RLS and no policy,
  `undal_shift_slots`/`undal_shift_bookings`, `undal_support_messages`, `delivery_pin_threshold`,
  `delivery_proof_rules`, `record_delivery_proof`, `check_delivery_pin`, `customer_delivery_pin`,
  `guard_delivery_proof` trigger, `book_shift_slot`, `shift_slots_for`, `rider_reliability`,
  `post_support_message`, `support_thread`), `prove-courier.sql` (5 claims),
  `dispatch/routes/courier.ts` (5 routes) + the widened `/dropoff/verify`,
  `core/services/tokens.ts` (`mintDeliveryPin`), `order-place.ts` + `order-detail.ts`
  (`discount_poisha`, `kitchen_note`, `delivery_pin_hash`), `:core` `DeliveryProof`/`ShiftSlots`/
  `WallClock`, rider `DropoffViewModel` + `DropoffScreen`, `ShiftsViewModel` + `ShiftsScreen`,
  customer `TrackState.pinToReadOut`/`discountLabel`.
  **211 routes**, **109 files / 2100 tests**, **31 proofs** (at R42).
- **A delivery cannot be completed without evidence, and the rule is a trigger.** `delivered` is
  reachable from `complete_delivery`, from an admin intervention and from a manual update; a
  check inside any one of them is a check the other two bypass. `guard_delivery_proof` refuses the
  edge for every writer, and asks for the PIN above ৳2,000 and a photo when the address or the note
  says "leave it". The threshold is one number in SQL and one in `:core`, compared by test.
- **A PIN is a conversation, not a row.** `check_delivery_pin` returns a boolean and counts the
  misses; five and a human finishes the delivery. Filing a *failed* check as a proof would have
  been idempotent-per-order and permanently un-completable, which is why the check and the proof
  are two calls.
- **The digits live in a table with RLS and no policy.** A hash alone verifies but can never show
  the customer their own PIN after a reinstall, so the plaintext exists in a table no query can
  select; the only reader is `customer_delivery_pin`, which checks identity and refuses before
  pickup. Same arrangement as `undal_staff.totp_secret`.
- **A receipt now carries its discount.** `getOrderDetail` hard-coded `discountPoisha: 0` while
  the number lived only on the quote, so every promo'd receipt omitted the saving. `0189`
  snapshots it at placement; a promo edited next month cannot rewrite last month's receipt. The
  voucher's *code* is a named gap: `undal_promos` has no code column and inventing one with no
  writer would be a placeholder.
- **A shift slot is a capacity, locked before it is counted.** `book_shift_slot` takes the slot
  row `for update`, so two riders tapping the last place cannot both get it; a repeated tap
  returns the same booking. `shift_slots_for` counts places in SQL, because an app that counts
  its own will offer a full shift.

### Response 41 — Reliability and insight: the platform keeps its promises

- **Files:** `0188` (`undal_outbox` + `enqueue`/`claim_outbox`/`settle_outbox`/`outbox_health`/
  `reap_stale_outbox`, `undal_job_leases` + `claim_job_lease`/`finish_job_lease`/`job_leases`,
  `undal_settlement_runs`/`_lines` + `settle`/`settle_yesterday`, `revenue_report`,
  `store_report`, `retention`, two enqueue triggers), `prove-reliability.sql`,
  `realtime/services/outbox.ts` (breaker + drain), `realtime/services/tick-outbox.ts`,
  `core/services/analytics.ts` + `routes/analytics.ts`, the `/admin/insight/` screen (page + two
  controllers), `reconciliation.read` on the compliance role in `0186` *and* `roles.ts`.
  **206 routes**, **106 files / 2046 tests**, **30 proofs** (at the time).
- **A delivery intent is written by a trigger, in the fact's own transaction.** `placeOrder`
  called the notifications Worker *after* the insert; a restart in between left an order no
  kitchen ever heard about and nothing recorded that it should have. The trigger writes the
  intent; the cron drains it. The vendor's ping and the customer's confirmation carry different
  dedupe keys, because one key for both would drop one of them.
- **The backoff lives in SQL.** `settle_outbox` computes `2^attempts` capped at ten minutes; the
  Worker reports an *outcome* (`sent`/`retry`/`dead`) and never a time. Two clocks are two
  schedules, and the one in the row is the one a restart cannot forget.
- **`dead` is the point.** A retry loop with no dead letter is a message that is either delivered
  or silently forgotten. A permanent failure (a 4xx that is not 429, a push with no recipient, a
  webhook with no partner) is dead on the first attempt; `reap_stale_outbox` counts the attempt
  for a row whose drain died, so a message that kills its sender still ends somewhere visible.
- **An open circuit leaves rows pending, not retried.** The breaker is per instance, per channel,
  in memory: threshold 3, 30-second cooldown, one half-open probe. Settling skipped rows as
  `retry` would spend every queued message's budget on an outage the platform already knows about.
- **One sweep, many instances.** `undal_job_leases` is a named lock with an expiry: a live lease
  refuses a second holder, an expired one is taken over, and finishing releases early. The drain
  takes `outbox.drain` for 45 seconds.
- **A settlement is a statement; a second one for the same window is refused.** Overlap is a SQL
  refusal translated to `created: false` in TS — the second click after a click that did not seem
  to land is the correct thing to do, not an error. `settle_yesterday()` settles one Dhaka day and
  is idempotent, so a doubled cron is one statement.
- **The reports are computed from the facts.** Revenue by day and zone, the kitchen league table
  with a *median* accept time, weekly cohorts, all live queries — no summary table to drift. Take
  rate is (commission + tax) over *subtotal*, never averaged across days; delivery is shown apart
  from order value, because a ride is not a purchase.
- **The screen says which of the two refusals it refused.** `/admin/insight/` validates its own
  window (92-day cap, inclusive Dhaka days), prints a footer from the Worker's totals rather than
  summing its own cells, and calls a queue calm or paged using the same three rules as the alert:
  `dead > 0`, oldest pending > 300 s, or pending > 500.
- **Delta:** ~3,450 lines — 2,105 source, 1,344 tests, 1,349 SQL (migration + proof); ~128,000
  total, measured, against the 300,000 floor.

### Response 40 — The customer surface: search, a wallet, a friend, and a tip

- **Files:** `0187` (`store_search`, `undal_favourites` + `toggle_favourite`, `undal_credit_entries`
  + `credit_balance`/`spend_credit`, `undal_referrals` + `redeem_referral`/`qualify_referral`,
  `tip_rider`, `customer_tier`, `promo_quote`, `customer_home`, `reorder`),
  `prove-customer-surface.sql`, `shared-math/customer.ts`, `customer.ts` service + routes, the
  `/search/` screen (page + controller), the home-page search entry. **199 routes**, **102 files /
  1974 tests**, **29 proofs**.
- **A wallet is entries, never a number.** `undal_credit_entries` with a `sum` for a balance: a
  stored balance drifts from its history, cannot be audited, and a double-spend has no row to
  point at. One spend per order is a unique index, not a service check.
- **A referral pays nothing at sign-up.** Both sides are credited when the invitee's *first
  delivery* lands, because paying on sign-up is how twenty accounts become twenty credits and no
  food. Self-referral is a column constraint; one invitee, one invitation, is a unique index.
- **A tip is not a fare.** It is a `bonus` ledger row tagged `tip`, bounded at ৳500 in SQL *and*
  in `shared-math`, measured from the delivery rather than `updated_at`, and once per order.
- **A tier is history, with the numbers that produced it.** Two legs (orders or spend), never a
  stored label, and the same thresholds in SQL and in `shared-math` — asserted equal, because a
  badge that says silver beside a support tool that says bronze is a trust failure.
- **A search is two sections, ranked in Postgres.** Stores (a destination) above dishes (a
  choice), exact name beats mention, `pg_trgm` is a tie-break only, and the query is the URL so
  a shared link *is* the search. The one-character threshold is shared with the Worker, so a
  short query costs no request.
- **A reorder is today's prices and a report, not a refusal.** Sold-out lines come back as
  `skipped` with a reason; the cart is replaced rather than merged.

### Response 39 — Governance: who may do which thing, and the money

- **Files:** `0186` (staff roles, `staff_totp_secret`, `confirm_totp`, `staff_mfa_ticket`,
  `touch_staff_session`, `undal_read_audit` + `log_read`, `undal_payouts`, `raise_payout`,
  `move_payout`), `prove-governance.sql`, `governance.ts` + `payouts.ts` services, 9 routes,
  the payouts tab and `admin-ops-payouts.js`. **189 routes**, **98 files / 1904 tests**, **28
  proofs**.
- **`Role` and `StaffRole` are different questions.** An operator still signs in as an `admin`
  account, so `roles: ['admin']` and `is_admin()` are unchanged; the narrow layer is
  `has_scope()`, and it is what names a refusal. Finance, dispatch, onboarding and compliance
  hold *lists*, owner and admin hold a wildcard — and a test asserts the SQL table and the
  TypeScript table agree row for row, because a button the database refuses teaches an
  operator to distrust both.
- **Compliance reads everything and changes nothing.** It is the role that must exist for a
  regulator and must never be able to approve a payout or a store; `is_staff()` (read the
  board) is deliberately a weaker predicate than `is_admin()` (change it).
- **The HMAC is the Worker's, the eligibility is the database's.** `staff_totp_secret` is
  `security definer`, granted to `service_role` only, returns one column, and is never reachable
  from a read path; `confirm_totp` takes `p_verified` and decides whether that caller *was
  allowed to have a factor at all*. No second implementation of RFC 6238, and the ±1 step window
  is tested against the RFC's own vectors.
- **A session that idle-timed out is refused on touch, not silently extended.** A timeout
  checked only at sign-in is a timeout that never fires; the refuser is `touch_staff_session`,
  and the Worker re-reads the ticket to turn "supabase request failed (403)" into a sentence.
- **The read audit is appended and immutable, and a read that could not be audited fails.**
  Handing over personal data with no record that it was handed over is the exact failure the
  table exists to prevent, so `auditRead` refuses rather than logging to console.
- **A payout is summed from ledger rows and can never be typed in.** The RPC's signature has no
  amount parameter; the same ledger row cannot enter two live payouts; the requester cannot
  approve and the approver cannot pay — enforced by four column constraints *and* stated first
  by `mayDecidePayout`, so the screen refuses with a sentence before Postgres refuses with a
  constraint name. The payouts page has no amount field, and a test asserts it never grows one.
- **The page draws the server's buttons.** Each row arrives with the actions *this* reader may
  take; `admin-ops-payouts.js` renders `row.actions` and never re-derives four eyes locally.

### Response 38 — The fleet map: what is wrong, not just where everybody is

- **Files:** `0185` (`fleet_anomalies`, `fleet_zone_supply`, `reassign_order`, the widened
  assignment vocabulary), `prove-fleet-map.sql`, `fleet.ts` routes, `command-map-exceptions.js`
  (new page module) and the strip + panel wiring in the controller and the page. **180
  routes**, **94 files / 1828 tests**, **27 proofs**.
- **The map answered "where is everybody" and never "who is not working".** A2 shipped the
  dots; `fleet_anomalies` adds the three exceptions an operator actually acts on: a rider
  still for 20 minutes **while carrying food**, a vendor open by its hours with no orders, and
  a customer waiting past prep + grace. Each escalates to `page` at twice its threshold.
- **The rules live in SQL, not in the page.** They are the same thresholds the launch check
  judges and the alert table pages on; a second copy in JavaScript drifts on the first quiet
  refactor, and the map then rings a different set of dots than the pager does — which is how
  an operator learns to ignore both.
- **A failed read is not a clean board.** The strip has four states, and `unknown` is a
  different sentence from `none`: a monitoring screen that says "nothing is wrong" when its
  own request failed is the one wrong answer it can give. The map keeps polling when the
  exception read fails, because the operator is still using it.
- **A fence with nothing waiting has no ratio.** `null`, never `Infinity` — an infinite ratio
  would paint the calmest fence on the map during a total outage. The health word
  (`ok` / `short` / `stranded` / `empty`) is the server's, so the legend and the strip agree.
- **The map can now do something.** `reassign_order` is the one write: it refuses an order
  already in the bag, demands a sentence when the rider may be at the kitchen, closes the old
  assignment as `reassigned` (a fifth outcome, which `0185` adds to the vocabulary), releases
  the old rider **only if they are carrying nothing else**, and audits both riders. "Why did
  my order change hands" arrives a day later, and the row answers it.
- **`command-map-client.js` crossed 700 lines again and was split by concern**, not by count:
  the strip is a unit that fetches, formats and focuses, and it is what crossed the line.

### Response 37 — The order a customer changes after placing it

- **Files:** `0183` (columns, `reprice_order`, `modification_window`, `add_order_item`,
  `cancel_order_item`), `0184` (`schedule_order`, `release_scheduled_orders`,
  `delivery_expectation`, `substitute_order_item`, `undal_dispute_evidence`, `file_dispute_evidence`,
  `dispute_file`), `prove-order-lifecycle.sql`, `lifecycle.ts` + `arbitration.ts` + `evidence.ts`
  services, 7 routes, the dispatch tick's two new sweeps. **177 routes**, **92 files / 1792
  tests**, **26 proofs**.
- **Money is re-derived from the lines, never adjusted by a delta.** `reprice_order` is the only
  place an order's money changes after placement, and it sums `(qty - cancelled_qty) × price`
  — a cancelled quantity's money was refunded, and charging it again is the bug that makes a
  refund look like a discount. Commission and tax come through `setting_number`, so a *paused*
  rule stops applying; delivery, the small fee and the rider bonus are untouched, because the
  rider's trip did not change.
- **The window is a function of status, not five `if`s in the Worker.** `modification_window`
  says customer before prep, vendor until pickup, nobody after — and the proof drives all
  three, including the case where a customer tries to add to a cooking order.
- **An add-on is priced by the menu.** The RPC's signature has no price parameter, which is the
  strongest form of that rule. A dish with required choices is refused: adding the base dish
  without its options is charging for something nobody chose.
- **A partial cancel refunds that line's share and nothing else**, records it in
  `refunded_poisha`, and cancels the order when nothing is left to deliver. Both bounds —
  `cancelled_qty <= qty` and `refunded_poisha <= total_poisha` — are column checks, because a
  service-role write bypasses RLS and a function is optional.
- **Scheduling releases at prep time, not at the delivery time.** Releasing on `scheduled_for`
  puts a rider at a kitchen that has not begun cooking; releasing twice dispatches the same
  order twice. The release clears the slot in the same statement that returns the ids, and the
  proof asserts the second call returns nothing.
- **Substitution is cancel-and-add, not a price edit.** The receipt shows both dishes, the
  difference is arithmetic, and the customer is told in one sentence whether the swap costs
  them more, less, or nothing.
- **Dispute evidence is append-only, and its party is derived from the order.** A vendor who
  could file "as the customer" could construct a dispute in which the customer appears to
  agree; the kitchen ticket is the kitchen's to file. The table stores an R2 object *key*, not
  a signed URL, because a dispute is read six weeks later.
- **The minute tick now runs three sweeps.** Batch offers expire, scheduled orders release,
  and stale offers expire — all in `dispatch`'s `/offers/sweep`, because `realtime` is the
  platform's only clock and a second cron is a second clock.

### Response 36 — The fare a customer is shown, and the batch a rider is offered

- **Files:** `0180` (fare matrix, `fare_rules`, `save_fare_matrix`, `fare_matrix_preview`),
  `0181` (batch offers, `order_has_live_offer`, `offer_batch`, `accept_batch`,
  `reject_batch`, `expire_batch_offers`), `prove-fare-matrix.sql`,
  `prove-batch-offers.sql`, `fare-matrix.ts` and `batch-offers.ts` services, 6 new routes,
  `FareInput`/`surge` in `shared-math`, the surge block in `OrderQuoteSchema`. **169 routes**,
  **24 files / 1,700+ tests**, **23 proofs**.
- **The matrix is read in one call, always one row.** `fare_rules(p_zone, p_vehicle)` never
  returns zero rows and never two; its `source` says `zone`, `default` or `constant`, so A5
  can show *overridden* rather than pretending every number is local. The default row is
  unique per vehicle because the index is `nulls not distinct` — without that, `(null,
  'motorbike')` is distinct every time and two saves leave a shadow row the engine reads at
  random.
- **The checkout reads the matrix, and the tests pin the read.** One `fare_rules` RPC replaces
  the two `setting_number` reads R20 introduced; the delta between a 1,200 and a 1,400
  poisha/km zone is asserted as **487 poisha**, an exact number, because a bound hid a
  kilometre error for a whole response.
- **The surge is now arithmetic the customer can read.** `FareQuote.surge` carries
  `preSurgePoisha + appliedPoisha = afterSurgePoisha`, the band, the SDR, the cap that
  applied, and a sentence: `more orders than riders right now … so 1.60× applies` or
  `, capped at 2.20× by the pricing rules`. It is kept at 1.0× as well — a customer who was
  *not* surcharged is owed the sentence too. `fareLines()` writes the stored quote and the
  response from one function, so a field cannot exist in one and not the other.
- **A batch is a promise about two people's food, so the refusals are the feature.** One live
  batch offer per rider (partial unique index), one live offer per order **across both offer
  tables** (`order_has_live_offer`), one store per batch, capacity counted against what the
  rider already holds, and an accept that takes the whole batch or raises. The status change
  goes through `undal.transition_order`, because a bare `set status` would skip the history
  row every other path writes.
- **Room is a filter, not a penalty.** A rider carrying two orders is not ranked last for a
  two-order batch; they are excluded, and the refusal says `no motorbike has room for 2
  orders (2 too full)` so an operator sees staffing rather than an outage.
- **The payout is frozen on the offer.** Summed from the orders' own fee + bonus at offer
  time, so a surge band that moves while the offer is on screen cannot change what the
  receipt says.
- **What is not done, and is not claimed:** the demand forecast from order history. It is the
  one piece of §36 that needs history the platform now has; §37 starts it.

### Response 35 — A line's whole choice: the second group, the note, the receipt (summary)

Full account in `20-customer-app.md`: `0178`/`0179`, the cart/checkout split into
`cart-write.ts` / `order-place.ts` / `tokens.ts`, the per-line note, and the immutable receipt
snapshot. **162 routes**, **83 files / 1616 tests**, **22 proofs**.

### Response 34 — Menu variants: one level deep, priced by the database

- **Files:** `0177` (two tables, the guard rewritten, two functions, RLS), `prove-menu-variants.sql`,
  `menu-variants.ts` service, two vendor routes, `VariantsViewModel` + `Screen`, 5 test
  files. **161 routes**, **83 files / 1616 tests**, **22 proofs**. Full account in
  `19-menu-variants.md`.
- **A size is a delta from the base, never an absolute price.** Raising the base by ৳10
  raises every size with one edit; a negative delta is a `CHECK`, because it is an option
  cheaper than the item, which is a discount the pricing engine never sees.
- **`guard_cart_item()` was replaced, not shadowed** — a second function with another
  signature would leave 0161's version live and unused. The rewrite keeps all five of its
  sentences and adds three: the option must exist, belong to *this* item, and be for sale.
- **The completeness rule is a function, not a trigger**, because "the cart is complete" is
  a property of the whole cart. The cart screen calls the same function, so it cannot show
  `canCheckout: true` and then get a 422.
- **A held option cannot be archived out from under a cart**, and the refusal counts the
  carts: "3 open cart(s); take it off the menu instead" is actionable.
- **The editor is a whole-set replace.** Merge semantics make "remove Full" inexpressible
  and leave a dish with three sizes of which two saved.
- **A stale price check compares base + delta.** Comparing to the base alone marked every
  priced line stale on every read — a permanent banner that teaches customers to ignore it.
  A test pins it.

: earnings, QR pickup, maps, remittance

- **Files:** `Earnings.kt` + `EarningsTest`, `EarningsParityTest`; `MapsHandoff.kt` +
  test; `EarningsViewModel`/`Screen`, `PickupViewModel`, `RemitViewModel`; `RiderApi`
  grew a third client and seven DTOs; `gen-earnings-parity.mjs` + fixture.
  **78 files / 1550 tests**; fourteen lint gates. Full account in `18-rider-app.md`.
- **The money rules now exist twice, with a proof.** The phone must compute the running
  total because a Worker cannot run offline; the fixture is generated from `shared-math`
  and both languages recompute every row, so a single poisha of drift is a red build.
- **The rounding is the row that matters:** 10 poisha at 5% is exactly 0.5, and
  `roundToLong` is half-even while `Math.round` is half-up. The Kotlin writes the rounding
  out longhand for that reason.
- **A negative period throws in TypeScript and renders on the phone** — the difference is
  a tested decision (`isIssueable`), not an accident of one language having exceptions.
- **The QR has three refusals and each asks for a different action.** A consumed code, an
  expired one and one for another bag are three sentences, because "invalid code" costs a
  minute at every counter with more than one bag.
- **An offline scan does not consume the token**, and the copy says so; sending a rider
  back to the vendor for a new code is the expensive mistake.
- **`0.0,0.0` is the Gulf of Guinea.** Maps handoff refuses any destination outside a loose
  Bangladesh envelope, which catches null-island defaults and swapped lat/lng pairs.
- **`GET /me/earnings` does not exist yet** — the screen renders the 404 as "no earnings
  settled", and R39 settles the route. Listed as a gap, not hidden behind a stub.

: the matrix, and a loop that stops itself

- **Files:** `fcm-channels.ts` (channels, collapse keys, loop plans, the ten-state matrix),
  `gen-android-channels.mjs` → `:core` `NotificationChannels.kt`, `LoopController.kt`, three
  test files. **77 files / 1544 tests**; thirteen lint gates. Full account in
  `17-fcm-doze-matrix.md`.
- **Four of ten device states are proved here, six are named claims.** Force-stop cannot be
  fixed by any payload — no push starts a stopped app — so the design answer is
  reconciliation on resume, and the matrix says so in the row rather than omitting it.
- **The loop ceiling is local, 45 s, and does not extend on re-send.** The dispatch loop
  re-offers every 20 s; a ceiling that restarted would ring until the offer was withdrawn.
  45 s sits inside the 60 s offer so the tone stops before the button dies.
- **`rider_assigned` stops the tone** — the message another rider's acceptance triggers on
  the losing phone. Without it the losers ring for an order that no longer exists.
- **The channel table is generated, not written twice.** A notification sent to a channel the
  phone never created is dropped by Android with no error on either side, so the Kotlin is
  emitted from the Worker's table and `npm run lint` runs the generator in `--check` mode.
- **`lint-kotlin.mjs`'s package check had never worked** — it read the second line of a block
  comment as code, so every file with a header would have been flagged, except that no new
  Kotlin file had been added since the check was written. Rewritten as a state machine with
  three tests.

: four modules and an engine seam

- **Files:** `:core` `:data` `:ui` modules; `Transport`, `OkHttpTransport`, `Outbox`;
  `{lint-kotlin,audit-android-modules}.mjs` + 5 Kotlin test files. **75 files / 1512
  tests**; twelve lint gates (thirteen after R32). Full account in `16-android-foundation.md`.
- **The shared code was in an Android source set**, so `Money`, `Countdown` and `Hours`
  could only be tested through AGP — which is why CI was the only thing that had ever
  parsed a Kotlin file. `:core` is pure Kotlin: its tests run in a second on a plain JVM.
- **The layering is enforced by absence.** `:core` has no Android on its classpath and
  `:ui` has no OkHttp, so the compiler refuses what review would have to catch.
- **`ApiClient` holds a `Transport`, not an `OkHttpClient`** — the Okronet/Cronet swap is
  one factory. `TransportTest` pins what the refactor preserved: token after the await,
  one 401 = one refresh and one retry, a second 401 = two requests, never three.
- **The outbox is the basement case:** order within a key, an idempotency key minted at
  enqueue, a 4xx refused and a 5xx retried, a TTL so a three-day-old delivery is a support
  ticket. The server-side dedupe it needs is R37's obligation.
- **`lint-kotlin.mjs` found its own four bugs** — an interpolation brace never pushed, a hex
  colour read as a char literal, a backticked test name read as code, and a quote-in-prose
  heuristic that flagged legal Kotlin and was deleted rather than tuned.


- **Files:** `13-feature-registry.md` (generated); `14-handover.md`;
  `scripts/{feature-registry,lint-docs,audit-narrow,lint-txn}.mjs` + 4 `.d.mts`;
  `handover-scripts.test.ts` (26); `Router.describe()`; `07` §6.2 rewritten; `11` fixed.
  **73 files / 1483 tests**; 20/20 proofs; ten lint gates.
- **The registry is the routers.** `Router.describe()` returns what the kernel enforces;
  `feature-registry.mjs` builds each Worker's router behind a `Proxy` that throws on any
  dependency touched during registration — 159 routes, no database, no secrets. `--check`
  fails when the document and the code disagree.
- **It was wrong on its first run.** `describe()` reported an `authenticated: false` route
  as `public`; the kernel still *verifies a token when one is sent* there (`optional`), and
  a registry that hides that misleads the reader about what an anonymous request sees.
- **Three "verified" claims were not.** `07` §6.2 said the 50 px layout was proven by a
  Playwright test; there is no browser here or in CI, so nothing was. R30 removed the
  claim, added `audit-narrow.mjs` for the two static causes, and found one real defect:
  `min-width: 10rem` on the admin filter. `undal/android` is rider and vendor only.
- **`03` pointed at a file that never existed** (~~10-tracking.md~~). `lint-docs.mjs`
  checks every link, every `NN-*.md` reference and the README index; it caught it, a
  directory link, and a new document nobody had indexed.
- **`--single-transaction` was not true for fifteen migrations**: they carry their own
  `begin; … commit;`, and a bare `commit;` there ends psql's transaction (verified on
  PG 16 — a statement after it is durable even when psql exits 3). `lint-txn.mjs`
  grandfathers those files by count and refuses a new one; the line is drawn at `commit`,
  because `prove.sql`'s `begin; … rollback;` can only discard.


- **Files:** `12-launch.md`; `launch-check.mjs` (+23 tests); `launch-signals.sql`;
  `launch.ts`; `alerts.yml`; `audit-monitoring.mjs`; one `undal-ci.yml` step.
- **The launch check is a read.** Eleven selects against production, judged
  `go`/`watch`/`stop`. The proofs write fixtures; a launch does not get to.
- **Two files that must agree drift.** Thresholds live in TypeScript so the report, the CI
  gate and the alerts read one table, and `audit-monitoring` walks the `page: true` signals
  against the YAML. It found the sixth alert missing from the first draft: a `delivered`
  order with no `picked_up` could stop a launch with nobody paged.
- **The push rate had its denominator wrong.** `pushes_last_hour` already counts attempts,
  so adding the failures again halves the rate: a total outage read as 50%. A test pins
  1-of-1 as 100%.
- **An empty database must never be `go`.** The CI step runs the real script on a fresh
  schema and fails if it says `go`; it answers `stop` on `approved_stores_with_menu`.
- **Seven cutover steps, the undo beside each.** The irreversible one is Play's rollout, and
  it goes last — after an evening of real orders through the web.

### Earlier responses

Responses 3–13 are in `09a-response-log-archive.md`, and Responses 14–28 in
`09b-response-log-archive.md`. They were split out when this file reached 700 lines — the rule
is absolute, and it applies to the document that states it.
