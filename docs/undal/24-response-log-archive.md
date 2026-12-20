# 24 — Response log archive: Responses 3–39

> The older half of `09-response-log.md`, moved here whole and unedited when the log
> crossed the 700-line budget that `09` itself exists to explain. Nothing was
> summarised on the way out: a response log whose old entries have been rewritten is
> a log that can no longer be checked against the commits it names.
>
> Responses 40 onward are in **`09-response-log.md`**. The split is by response number
> and not by date, so an entry is in exactly one of the two files.

## Responses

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
