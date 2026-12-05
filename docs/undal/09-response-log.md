# 09 — Response log: Commit / CI-CD Status

> Per-response record for Responses 3–30: what shipped, what the commit was, which
> Undal CI run proved it, and — where it matters more than the hash — what was
> wrong and had to be reverted. Response 1 and 2's entries remain in
> `README.md` §7 because they are the origin story rather than a build log.
>
> This file exists because §7 of the README crossed the 700-line budget. The rule
> is absolute and it applies to the documentation that states it.

## Responses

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
  **211 routes**, **109 files / 2100 tests**, **31 proofs**.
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

### Response 28 — Verification: the pages nobody had ever loaded

- **Files:** `browse-behaviour` (8), `empty-states` (9), `spec-agreement` (10) tests;
  `empty-states.ts`; `0176`; `prove-verification.sql`; `billing-{pages,client}`; `04` §7.
- **The defect:** every category page is prerendered per **slug**, sent
  `?categoryId=<slug>`, and the route validated a **uuid** — all twenty-four answered `400`.
  Every gate was green: the tests read the source, and `prove-store.sql` passed a uuid.
- **So the page is executed, not read.** `linkedom` parses the real HTML and the real
  controller runs against it with one scripted `fetch`; assertions are on the DOM.
- **Empty states are data now.** Two invoice sentences were written in R3 and rendered
  by nothing — which is why R28 also built `/earnings/`: a route, a PDF, no screen.
- **§7 Example D was wrong by 1.8 points.** Its ten stages weigh to `0.8049` under §1.2's
  own weights — 80.49, not the 82.29 it printed. Every test restated the number; now one
  parses the document and computes it.
- **The proof left fixtures behind** and `prove-rls.sql` caught it (expected 1 visible
  store, got 2). Proofs commit, so one that writes rows must delete them.

### Response 27 — Release: every step has its undo on the same page

- **Files:** `scripts/{release-check,publish-play,preflight}.mjs` + 3 `.d.mts`;
  `release-scripts.test.ts` (22); `11-release-runbook.md`; `release-notes.md`; both
  workflows.
- **The gap:** `03` §13 described a release and nothing checked one. Three numbers can
  disagree — `package.json`, Gradle's `versionName`, the tag — and only Play notices, after
  the upload.
- **`release-check` is the cheapest gate here:** version = tag = Gradle, `versionCode` a
  positive integer that only rises. It runs in the `code` job, so a mistyped tag fails in
  ninety seconds rather than at the upload.
- **The Play plan refuses three real accidents:** a first production push above 10% (no
  rollback exists for an APK, so the staged rollout *is* the rollback), empty notes, a
  zero-byte AAB (a cancelled Gradle task).
- **Preflight counts names, never prints values**, treats `undefined`/`changeme` as unset,
  and splits seven fatal from four degraded — a missing tile URL is a grey map, not a
  failed launch. Here it reports 7 fatal / 5 degraded with nothing set, which is correct.
- **`--upload` exits 2 on purpose.** No JDK here and no OAuth dance to test; the runbook
  hands that step to `fastlane supply` rather than shipping a signer I could not run.

### Response 26 — Hardening: six gates for rules nobody should have to remember

- **Files:** `audit-{grants,licence,rate-limits,bundle}.mjs` + 3 `.d.mts`; `app-check.ts`;
  `legal-pages.ts`; `assets/brand/*.jpg`; `app.ts`, `http.ts`, `router.ts`.
- **The gap:** every rule here was a review-checklist paragraph, and a checklist cannot fail
  a build. `audit-bundle` immediately found three brand images 404 on the home page since R6
  and a footer linking to four documents the build never wrote.
- **`readJson` threw a plain `Error`**, so `text/plain` was a `500` quoting a character of a
  body that can hold a token. Now a `400` with `fields`.
- **The body ceiling is counted, not just declared:** a chunked request has no
  `Content-Length`, so the body is wrapped and counted as it streams — 256 KB by default,
  `2 MB` for KYC, per route.
- **App Check is a divisor, not a refusal:** `VERIFIED` ×1, `UNKNOWN` ×3, absent ×2, on one
  bucket — a first launch is `UNKNOWN` for an hour, and a stolen token gets a third.
- **The inventory is the point.** Thirteen unauthenticated writes, each with its guard; the
  gate asserts the guard still exists, so deleting the secret check fails CI.

### Response 25 — SEO and App Links: a promise in two formats

- **Files:** `app-links.ts`, `seo.ts` + 18 tests; `APP_LINK_PATHS`; the customer
  `AndroidManifest.xml`; `build.ts`; `undal-deploy.yml`.
- **The gap:** `03` §12 promised both App Link files and the build wrote neither, so a
  shared link opened the browser on a phone with the app installed — silently.
- **One table, three consumers:** Android gets a statement per package, Apple a
  `pathPrefix` per app, and a test reads all three manifests to prove the XML agrees.
  **Both signing keys, or none** — Play App Signing re-signs an upload, so an upload-only
  file verifies on a debug build and fails on every store install.
- **`sitemap.xml` carries `hreflang` alternates** — a crawler that has not fetched the page
  cannot see the head — and store pages stay out, because they close.
- **Two defects found by reading the output:** the customer launcher lived in the *vendor*
  manifest every build merges, and `.well-known` split the CSP in `_headers`.

### Response 24 — Gateway: a redirector with no opinion

- **Files:** `workers/hybrid/` (gateway and compat services, 68 tests);
  `RouteOptions.anonymous`; `GATEWAY_ROUTES`.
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
- **Two bugs the tests found:** the domain switch counted host labels, and the legacy token
  strip list compared camel-case names against lower-cased iteration, forwarding it twice.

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
  `{ issued, skipped }`. **Tests:** 26 service, 15 route. **19/19 proofs**.

### Response 22 — COD: a lock with no key

- **Files:** `0174`, `prove-cod-remittance.sql`, `cod-rider.ts`, `routes/cod.ts` + 39 tests,
  and the admin queue rewritten onto `admin_remittances`.
- **The loop this round closed:** `0167` locks a shift holding cash and `0172` approves a
  remittance, but no rider could file one — the only way back on the road was an operator
  writing a row by hand.
- **A shortfall is accepted, not refused.** Refusing leaves the shift locked and the money
  unreportable, so the database computes `max(0, collected − sent)` and the route answers 200
  with `shortfallPoisha`; a 4xx reads as a broken form.
- **A shortfall cannot be approved.** Approving ৳1,200 of ৳1,850 writes off a customer's
  money inside a status change nobody can audit; `adjust_remittance` writes both.
- **Two defects the proof found:** a unique index on `shift_id` made a rejection terminal
  (now partial), and `cod_outstanding` counted a rejected claim as cash — `cod_account`
  separates them, because widening an OUT row in place breaks `0172`'s replay.
- **Tests:** 27 service, 12 route. **18/18 proofs** and `db-push --verify` clean.

### Response 21 — Brain v2 (surge with real inputs, weather with an age)

- **Files:** `0173`, `prove-brain-v2.sql`, `brain-v2.ts` (math and service), 4 routes + 66
  tests, `checkout.ts` for the zone read.
- **The defect the round exists for:** surge had a formula and no inputs. Every caller left
  `activeOrdersInZone` at zero, so no fare ever surged — and a client that did send counts
  could talk its own price down. Every formula test passed.
- **Supply is rider-equivalents.** A rider holding two of three orders is worth `1/3`, and a
  headcount says "plenty" exactly when everyone is full. `quoteFare` takes a fraction.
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
- **Files:** `0172`, `prove-admin-ops.sql`, four `admin-*` services, 16 routes + 38 tests,
  the page in three scripts + 15 tests.
- **A5's screen was decoration until the checkout read it.** `priceCheckout` had
  `baseFareBdt ?? 20` compiled in, so a rule saved from the panel changed nothing a customer
  paid.
- **The compiled surge cap never binds.** 2.2 is exactly `surgeMultiplierFor`'s maximum, so
  raising it is a no-op and only tightening moves a fare. Recorded and pinned.
- **`is_admin()` cannot answer "is this the Worker".** The Worker arrives as `service_role`
  with no `sub` claim, so the obvious check refuses it. `actor_role()` names the distinction;
  three finance functions exempt a service caller and still refuse a customer.
- **Two older proofs caught the change, which is the point of them:** `prove-admin` wanted
  23514 for a second refund (a moved guard returned 23505), and `prove-tracking` wanted to
  restart a shift R20 refuses while cash is unremitted.
- **A load-order trap in the split:** `admin-ops-cash.js` wrapped `UndalAdminOps.load`, so a
  reordered `<script>` list dropped a tab silently. A registry in `admin-ops-common.js`
  makes that impossible.

### Response 19 — Admin command map (A2: fences, stale fleet, 60 s)

- **Commit:** `4b8f03a`. **Undal CI** ✅ `47494384873` (171 migrations including 0171,
  **15/15** proofs, 1085 tests) · **CI** ✅ `47494384797` — all 20 jobs, so the
  `Quality (main-site)` item deferred since R18 is closed · **Android** ✅ `47494384768`.
- **Files:** `0171`, `prove-map.sql`, `shared-math/geofence.ts`, `services/command-map.ts`,
  `routes/admin.ts` + 21 tests, the page in five files so projection and money load with no
  DOM (52 tests).
- **One rule, two implementations.** The polygon rule lives in Postgres and in the browser
  (no bundler, so no import). A square, a reversed winding, a concave "C" and a cross go
  through both, so divergence is a red build.
- **The projection was wrong first time.** It fitted a 10:7 box in *degrees* then projected
  `y` through Mercator, stretching x by `1/cos 24.9°` — a fence 10% too wide. Both axes are
  fitted in Mercator.
- **The split found a real bug.** Splitting a 1237-line controller exposed that geometry
  exported its internals from the top of an IIFE, so every projection returned `NaN`.
- **Nested fences are allowed, crossing ones are not:** tagging picks the *smallest*
  containing polygon, and a partial overlap would resolve by row order.
- **My proof loop was wrong before the code was.** Running them without
  `--single-transaction` committed a failure's fixtures and turned the next thirteen red.

### Response 18 — Admin panel core (A1 overview, A3 tower, A7 audit)

- **Commit:** `cff2bfc`. **Undal CI** ✅ (14/14 proofs, 980 tests) · **Android** ✅ ·
  `CI` 20/20 with main-site deferred; Undal Android skipped, its filter untouched.
- **Files:** `0170`, `prove-admin.sql`, `admin-ops.ts` + `admin-actions.ts` + 42 tests,
  `admin-{pages,client}`.
- **Four defects older than the panel, found by building it:** the audit log granted
  `insert/update/delete` to `authenticated` (no policy — a loaded gun); `undal_disputes` had
  no writer since 0154; `transition_order` was a second road to `refunded`; `grant execute`
  to `authenticated` granted nothing, because Postgres grants to `PUBLIC` — `anon` could read
  every stuck order.
- **A zero is a measurement.** A1's rule is enforced in code (no truthiness test near a
  number) and in the proof (queue asserted at 119/121 s and 2× prep + 10 min, pinned `now`).
- **The path decides the verb:** one draft had `/cancel` read `action` from the body, so
  `POST /cancel {"action":"advance"}` would have advanced an order.
- **`prove-realtime`'s cleanup had never worked** — it deleted audit rows *after* the
  orders they named. It and `prove-identity` now purge through the retention function.

### Response 17 — Customer app (Android) + order detail + reviews

- **Commit:** `c162acf`. **Undal CI** ✅, **Undal Android** ✅ (three flavours built,
  tested, linted) and the repo **CI** ✅; `Quality (main-site)` still deferred to R30.
- **Files:** `android/app/src/customer/` (six screens), `core/{Loyalty,Address}.kt`, three
  services + 29 tests, `0169`, `prove-reviews.sql`. **Two older holes:** `GET /orders/:id`
  answered a raw `OrderRow`, so `OrderDetailSchema` was unreachable; `undal_reviews` had no
  route, so every ranked list sorted by a constant.
- **The rating is recomputed, never incremented.** `+1` drifts after one deletion; the
  trigger recounts, and `security definer` lets a customer move a rating 0158 forbids a
  vendor to write. A guard rewrites `store_id` from the order.
- **The rider's number is not read until pickup**; the ETA answers `null` from `ready` on.
- **The inbox is not the notification log.** `undal_notifications` has no title or body;
  `GET /inbox` reads the history, so read state is derived, not stored.
- **Six defects, four found only by CI:** two wrong expectations, a `search_path` leak in
  0169, fixtures that broke the next proof, "opens in 11 h" at 9 pm, and "Mirpur" saved as a
  delivery address.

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
- **Files:** `workers/hybrid-core/` (`bridge.ts`, `sync.ts`, 34 tests); `fanout.ts`;
  `shared-types/src/notification.ts`; `0168`; `prove-bridge.sql`; `POST /tracking/purge`.
- **The payload addressed a column that did not exist.** `orderNumber` is in the fan-out
  because a locked phone cannot fetch anything. 0168 adds `UND-YYYY-NNNNNN` via a per-year
  counter **table** — a sequence cannot restart on 1 January without a `setval` dance that
  fails once a year — with an atomic `insert … on conflict … returning`, plus a backfill.
- **`shared-config` cannot import `shared-edge`** — the vocabulary moved to
  `shared-types`, which both depend on.
- **`purgeRider` was written against a route that cannot be called:** `/tracking/offline`
  derives the uid from a token, so `tracking` gained `POST /tracking/purge`. **A 2 s cron is
  not expressible**; 2 s is the client's poll.
- **A status with no audience is a real answer** (`preparing`/`ready` fan out to nobody),
  and `Record<OrderStatus, …>` makes an undecided status a compile error.
- **CI found what three green local proofs did not.** `prove-rls.sql` failed: **four
  existing proofs insert orders with no number**, and 0168's first draft defaulted the column
  to `''`, so all collided at once. The column was the bug — a schema where "give this order
  a number" is *optional* produces exactly that. A `before insert` trigger numbers every order
  arriving without one. **The lesson is the smaller one:** run *all* the proofs.
### Earlier responses

Responses 3–13 are in `09a-response-log-archive.md`. They were split out when this file
reached 700 lines for the fourth time — the rule is absolute, and it applies to the
document that states it.
