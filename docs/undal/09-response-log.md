# 09 — Response log: Commit / CI-CD Status

> Per-response record for Responses 40 onward: what shipped, what the commit was,
> which Undal CI run proved it, and — where it matters more than the hash — what
> was wrong and had to be reverted. Responses 3–39 are in
> `24-response-log-archive.md`; Response 1 and 2's entries remain in `README.md`
> §7 because they are the origin story rather than a build log.
>
> This file exists because §7 of the README crossed the 700-line budget. The rule
> is absolute and it applies to the documentation that states it.

## Responses

### Response 57 — Payout reservation and verification sweep (partial)

- The hosted checks for Response 56 passed, including Undal PostgreSQL and Android;
  production database and Worker deployments were skipped.
- `0214` creates a unique ledger reservation for pending, approved and paid payouts.
  Rejection releases it; paid payouts cannot be altered or deleted. Backfill fails
  transactionally on overlapping, malformed or missing historical references. The
  migration requires a write lock and a review of existing data before deployment.
- New scratch PostgreSQL proofs, registered in CI and run locally, exercise conflicting
  and clean backfills and two
  concurrent transactions with a repeatable-read snapshot. Tests prove uniqueness, not
  bank payment, session-bound MFA, authorized actor binding, or a complete net balance.
- The payout preview now includes pending claims, checks exact result counts and refuses
  truncated or unsafe numeric results. It is still a gross eligible-row preview, not a
  reconciled net amount; its two queries do not share a snapshot. The authoritative
  reservation rejects concurrent reuse. The separate database workflow is not protected
  by the Worker hold. Do not deploy admin or enable payouts on this basis.
- Local verification: PostgreSQL 16 rebuilt with 214 migrations replayed twice,
  26 registered SQL proofs, the backfill and concurrency proofs, 145 Vitest files /
  2779 tests, workspace tests, typecheck, lint, build and 14 deploy tests passed.
  The new commit’s hosted CI remains pending; no production database was changed.

### Response 56 — PostgreSQL launch repair and governance audit (partial)

- Response 55's scratch PostgreSQL CI failed at the launch proof: a URI in `PGDATABASE`
  is interpreted as a database name by libpq. Both scripts now parse supported single-host
  PostgreSQL URLs into libpq environment fields, reject unknown options and avoid passing
  passwords to `psql` in argv. The launch CLI is exercised in the database CI job.
- PostgreSQL 16 was rebuilt from scratch with CI-style roles and auth, all 213 migrations
  replayed twice, grants checked, and 26 registered SQL proofs passed. Both launch proofs
  also passed with SCRAM authentication and an encoded password. Post-fix hosted CI passed; the broader, unregistered governance proof still fails on
  an error-code mismatch.
- `0213` repairs the MFA confirmation audit entity, the read-audit role lookup, and removes
  payout request permission from the read-only compliance role. A transactional SQL proof
  and an HTTP route test cover those specific changes. They do not enforce session-bound MFA
  or establish safe payout reservation and actor binding. Service calls still lack the staff
  JWT context that audit and scope SQL expect. Do not release admin or payouts on this basis.
- Local tests: 145 Vitest files / 2773 tests, workspace tests, typecheck, lint, build and
  14 deployment-script tests passed. No production database or live service was tested;
  pricing quote-integrity, exports, webhooks, reconciliation and the deployment hold remain.

### Response 55 — Release holds and launch-check hardening (partial)

- The edge deployment script now refuses Worker targets containing core or admin before
  credentials, Cloudflare calls or D1 writes, and the Worker workflow checks the same
  source-controlled hold. Pages-only and hybrid-only remain allowed. Direct Wrangler/API
  operations, other workflows and database migrations are outside this guard.
- The launch report now stops consistently in JSON and exit status on missing, invalid,
  duplicate or inconsistent signals, including a missing push denominator. It uses a
  read-only repeatable-read transaction and passes the connection string to the child in
  the environment rather than its arguments; child errors are not echoed.
- Fixed the ledger signal to catch delivered orders with no ledger and clamped future
  outbox retries to zero waiting time. A scratch-only proof runs the actual SQL against
  missing, balanced and unbalanced ledger fixtures and future/overdue retries; it rolled
  back under PGlite after replaying 212 migrations with 84 shims. PostgreSQL 16 CI is
  configured to run that proof but subsequently failed; see Response 56.
- Local proof: 145 Vitest files / 2769 tests, workspace tests, typecheck, lint, build,
  and 14 Python deployment tests passed. Build lacked Firebase and mobile-link settings.
  Alert YAML does not deploy monitors or page anyone. No live release, real alert delivery,
  full browser/device audit, or rollback drill was performed. Checkout and backend MFA
  remain release blockers, not fixes delivered by this increment.

### Response 54 — Zone pricing and forecast honesty (partial)

- Resolve the store zone before reading its fare-matrix cell, preserve that zone and its
  supply during a weather outage, flag missing evidence, and accept configured zero values.
  Fare math rejects invalid caps, weather rates and traffic amounts. Tests use mocked RPCs;
  no production billing or live database integration has been proven.
- The existing forecast desk now merges the legacy demand and staffing aggregates, applies
  the observed-day threshold, exposes formerly missing demand fields and divides weekly
  slot totals by seven. It does not claim an uncovered week is fully staffed. The legacy
  data still excludes zero-order days, uses session timezone and today's geofences, and
  counts shift starts rather than concurrent riders; it must not drive automated pricing.
- Critical discovery: order placement does not bind or compare the saved quote, despite
  old comments saying it did. A customer can receive a different price at placement without
  reconfirmation. Quotes permit direct authenticated inserts, so merely trusting a quote ID
  is unsafe. Quote integrity, expiry, atomic placement and customer confirmation are release
  blockers, as are the admin MFA and zone-redraw/settlement issues. See `04` §2.6b.
- Local verification: 145 Vitest files / 2763 tests, workspace tests, typecheck, lint and
  workspace build passed. Build warns Firebase and mobile-link settings are absent. No
  versioned weather-based model, forecast-driven surge, database proof or deployment was
  added; this does not complete R49's acceptance criteria.

### Response 53 — Ranking correctness and evaluation foundation

- Fixed category slugs passed to UUID-only signal/median RPCs; failed resolution now
  reports degraded ranking rather than substituting a whole-catalogue signal query.
  The client interaction RPC now receives the verified caller token. This is proven at
  the mocked PostgREST boundary, not against a live Firebase/PostgREST integration.
- The catalogue and explanation share signal assembly and the same Dhaka schedule logic,
  including overnight windows; malformed hours fail closed. Explanation can take category
  and coordinates, returns ten weighted stage rows, suppresses a fabricated nearby reason
  when location is absent, and reports recomputed/page-local and evidence status. It is not
  a stored impression or proof of an actual position. Numeric stages reject non-finite input.
- Added an offline NDCG/MRR/hit-rate evaluation library and a SHA-256-bound baseline CLI.
  Synthetic test fixtures exercise the mechanics and a failing regression; no real labelled
  data or approved baseline was supplied, so **no ranking-quality result or production
  regression threshold has been established**. Details and exclusions: `04` §1.5.
- Local verification: 145 Vitest files / 2750 tests, workspace tests, typecheck, lint,
  workspace build and 11 deployment-script tests passed. Build warnings include absent
  Firebase settings and mobile-link configuration. No live deployment is proven.
- R52's admin backend MFA session-enforcement gap and the two disabled web deployments
  remain unchanged. Catalogue pagination is still selected by rating before page-local
  ranking; its result is not a global ranking. Authenticated direct interaction-table
  inserts bypass RPC validation; database hardening and a proof remain outstanding.

### Response 52 — Gated operator read preview

- Added `apps/admin`, a React overview and 200-order tower using existing admin APIs, with
  manual refresh, validated responses, bounded error/empty states, and in-memory sessions.
  Browser sign-in verifies a TOTP through the existing Worker before showing the dashboard;
  the private proxy forwards only those reads and the authentication verification POST.
  Customer, rider and address fields are stripped from the tower at the proxy boundary.
- The plan and direct deploy command both refuse the new admin package unless it explicitly
  opts in; it does not. The existing site remains the active fallback. See `23-web-stack.md`
  §8 for the critical server-side MFA gap, expired-session/reset caveat and other limits.
- Prior commit `98731c8` completed its PR checks successfully, including Undal CI, database,
  Android and general CI. That does not prove a live Undal deployment or this new increment.
- Local proof: 142 Vitest files / 2723 tests, workspace tests, typecheck, lint, the admin
  build, and 11 deployment-script tests passed. Wrangler compiled the proxy locally; Vite
  refused unknown routes, unauthenticated reads, operational writes and cross-origin MFA.
  No live auth, browser/device audit or production request has been proven. No operational
  write controls were added. The local preview has no Firebase API key and blocks entry.

### Response 51 — Customer web catalog preview

- Added a Bengali/English React browse-and-menu preview backed by the real public catalog,
  with shared-schema validation, category filtering, pagination, loading/error/empty/retry
  states and a narrowly scoped same-origin Pages Function. No ordering is implemented.
- Build-time rendering emits four localized home/store shells; dynamic menu content is
  fetched after hydration. `noindex` and robots disallow all indexing. Both deployment
  planning and direct deploy script calls require an explicit opt-in that remains false;
  `apps/site` remains the fallback. Details and limits: `23-web-stack.md` §7.
- Local verification is recorded with the delivery; Wrangler locally compiled the function
  with `/api/*`, but no Pages deployment, live catalog, visual browser/device, accessibility,
  real authentication or full SEO replacement has been proven. The upstream category
  filter's 200-ID limit and the maximum offset still constrain the browsing results.
- A local request through the Vite proxy returned HTTP 500 after the upstream TLS connection
  failed in this sandbox. The preview therefore cannot demonstrate live catalog data here;
  it must show its real error/retry state rather than substitute inventory.

### Response 50 — Vendor board and RPC safety

- The Start cooking button now opens the prep sheet; a failed suggestion cannot reuse another
  order's old promise. Stale suggestion responses are ignored. The board rejects duplicate
  writes, measures the accept deadline using monotonic elapsed time, and holds uncertain outcomes
  pending refresh and explicit acknowledgement rather than reporting a failure as certain.
- Migration `0212_undal_vendor_rpc_guards.sql` enforces ownership on direct prep-change calls,
  disallows direct prep extensions, and limits vendor transitions to confirm/start/ready. The
  Worker uses its service client for checked reads and forwards the verified caller token for
  these identity-checking RPC writes. The registered vendor-ops proof exercises the denials and
  successful correction under the authenticated role; route tests check authorization headers.
- Local PGlite replay: 212 migrations, 84 shims, all 25 registered proofs passed in sequence.
  PGlite does not replace the PostgreSQL 16 CI job. No device, production Firebase/PostgREST
  token path, or deployed Worker has been verified. Uncertain-write holds are in memory, not
  durable idempotency; the displayed board is not a substitute for a device/field test.
- Vendor menu editing, full kitchen console and refunds have not been completed by this increment.
  Customer tipping, wallet accounting beyond 200 entries, and production deployment remain open.

### Response 49 — Customer wallet and reorder

- Added customer wallet and reorder API DTOs, a state/presentation layer, wallet UI and You-tab
  entry, Kotlin tests, and `undal/test/android-wallet-parity.test.ts` (15 source-parity tests).
  `25-customer-money.md` documents scope and limits. The current TypeScript baseline is **134 files /
  2659 tests**; no Worker route or migration was added. Undal CI now explicitly runs the seven
  root-level parity/integration files, which workspace `npm test` did not include.
- Reorder now forwards the caller token to the owner-checking RPC rather than the service-role
  token. A route test verifies the outgoing header; real Firebase/PostgREST integration is unproven.
- Reorder replaces an existing basket at today's prices and does not restore all previous choices
  or notes. The phone asks for confirmation. An unknown write outcome holds further reorders until
  explicit acknowledgement; this hold is in-memory only, not durable idempotency.
- The server calculates a wallet summary over at most 200 newest entries. At the cap the phone
  warns the total may be incomplete; it does not fix the underlying server-side accounting.
- Local checks: `npx vitest run` passed 134 files / 2659 tests; workspace `npm test`,
  typecheck and all 15 lint gates passed. Android CI run `49104538952` completed its unit-test and
  Android Lint step successfully for `b561e89`; the later Worker-only change has its own CI run.
  No phone request, UI rendering, real sign-in, or deployed Worker has been verified for this
  change. Tip, checkout credit, refund progress and other customer features remain outstanding.

### Response 48 — The rider can take a batch, which is what made the run sheet reachable

- **Files:** `android/…/rider/data/BatchApi.kt` (131 — the DTOs, `BatchVehicle`, and the three
  calls), `…/rider/batch/BatchOfferViewModel.kt` (563 — the state machine, the sentences, the
  presenter), `…/rider/batch/BatchOfferScreen.kt` (494), `testRider/…/BatchOfferFixtures.kt` (137),
  `BatchOfferViewModelTest.kt` (24 tests), `BatchOfferPresenterTest.kt` (10),
  `undal/test/android-capacity-parity.test.ts` (5), `AppContainer.kt`, `MainActivity.kt`,
  `docs/undal/18-rider-app.md`, `14-handover.md`.
  **2,053 new lines**, **133 files / 2644 tests**, **183 Kotlin files**, **no new Worker routes**.
- **The gap was one sentence in the last response's own disclosure:** "the rider app still cannot
  *accept* a batch (`RiderApi` has no `/batch/` call), so the sheet tab is reachable and correctly
  empty." The Worker had served `GET /batch/current`, `POST /batch/:id/accept` and
  `POST /batch/:id/reject` since R36, and nothing on a phone had ever called any of them. R47
  built the sheet a rider drives *after* accepting a batch, and left the accepting to a future
  response. This is that response, and it adds no route: it consumes three that were already
  proven.
- **The design decision worth recording is the lost accept.** A rider taps Accept in a lift; the
  request lands and the response does not. Retrying is wrong — `accept_batch` would answer "too
  late" on a batch the rider already owns, and the screen would report a failure for a success.
  Saying "no batch" is wrong the other way: the rider walks out of a kitchen with three bags and
  an app that claims they have none. So the tap is *held*, and the next refresh resolves it by
  reading the run sheet, which R47's `myRunSheet` opens on read for an accepted batch. The sheet
  is the only authority on whether the batch is the rider's, and asking it is a read the app was
  going to make anyway. Three tests cover the three outcomes: landed, not landed, still offline.
- **Capacity is refused before the phone sends anything.** `BatchVehicle` carries motorbike 3 and
  bicycle 2, and an unknown vehicle has capacity 0 — it refuses rather than guesses, because
  guessing high puts three bags on a bicycle and guessing low loses a batch the platform already
  planned. The refusal is local and pre-emptive: a rider told "this does not fit your vehicle"
  *after* the platform assigned them the batch has been told too late to matter.
- **And capacity is now pinned in all three languages at once.** It was already written twice —
  `0181`'s `v_capacity := case p_vehicle when 'bicycle' then 2 when 'motorbike' then 3 else 0 end`
  and `shared-math/src/brain-v2.ts`'s `CAPACITY` — and this response added a third copy on the
  phone, which is exactly the moment a number stops being one number. `android-capacity-parity.test.ts`
  reads all three back out of their own sources (the plpgsql `case`, the TS record, the Kotlin enum)
  and compares them, plus the `else 0` / `Unknown.capacity = 0` agreement and the two check
  constraints that admit the vehicles. `14-handover.md` §4 says that if two files must agree,
  generate one of them; there is nothing to generate here, because a plpgsql `case`, a TS record
  and a Kotlin enum are three kinds of thing and collapsing them would mean shipping a code
  generator to a phone. So the numbers are compared instead, the way `run-sheet-parity.test.ts`
  compares the run sheet.
- **The Offer tab now owns two kinds of offer and shows one.** A batch fills the bag, so a rider
  who has one has no capacity for a single order: the batch card takes the tab whenever there is a
  batch story to tell — live, held, accepted, expired, refused — and the single-order card is what
  a rider sees for the rest of a shift. Accepting hands over to the Sheet tab, which re-reads
  `/me/sheet`, so the flow works when the batch was accepted on another device.
- **Not proven, and not claimed:** no HTTP request has reached `/batch/current` from a phone in any
  environment, and no Worker has ever been deployed, so these three calls have never met a server.
  There is no JDK here, so the six new Kotlin files (1,522 lines) have been read by
  `scripts/lint-kotlin.mjs` — brackets, strings, packages — and by nothing that typechecks. CI is
  the compiler of record, and it found three real errors in R47's Kotlin the first time it looked.
  The batch card has never been rendered: no device, no emulator, no screenshot.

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
  **306 routes across 8 Workers**, **133 files / 2644 tests**, **15 gates**, **30 database steps over 25 proof files**.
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


## Older responses

Responses 3–39 are in **`24-response-log-archive.md`**, moved there whole when this file
crossed the 700-line budget — the same reason this file exists at all, since it was created
when the README's §7 crossed it. The archive is not a summary: an entry that has been
rewritten cannot be checked against the commit it names.
