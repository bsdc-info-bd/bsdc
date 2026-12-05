# 10 — As built: the four Workers that carry the platform's moving parts

> Appendix to `03-api-contracts.md`. The tables there say what each route *promises*;
> these are the parts a table cannot hold — the retry policy, the shape that changed
> while being built, the refusal that exists because a test caught it.

| Section | Worker | Response |
|---|---|---|
| 1 | `realtime.api` — presence and the watchdog | 10 |
| 2 | `dispatch.api` — assignment, offers, pickup, delivery | 11 |
| 3 | `notifications.api` — FCM v1, data-only | 12 |
| 4 | `tracking.api` — D1, the 100 m delta, purge | 13 |
| 5 | `hybrid-core.api` — the bridge and the fan-out table | 14 |
| 6 | `undal/android` — the rider app, and the `/assign` wire | 15 |
| 7 | `customer` — order detail, reviews, the inbox | 17 |
| 8 | The operations panel and the four defects it found | 18 |
| 9 | The command map: one polygon rule, two implementations | 19 |
| 10 | The operator's desk: pricing, KYC, disputes, cash | 20 |
| 11 | Brain v2: surge had a formula and no inputs | 21 |
| 12 | COD: a lock with no key | 22 |
| 13 | Invoices: the document was missing | 23 |

---

## 1. `realtime.api.undal.bsdc.info.bd` (Response 10)

`03` §4 is the contract; these are the parts a table cannot hold.

**The heartbeat response is the whole contract a client needs:** `{ state,
lastHeartbeatAt, serverTime, graceMs, heartbeatIntervalMs, recovered }`. `serverTime` is
the Worker's clock, not the handset's: a phone two hours fast would otherwise believe it
has been beating for two hours while the sweep has had it `offline` for five. `recovered`
drops the "still there?" banner without the client diffing states.

**A heartbeat always writes `online`.** Recomputing from the timestamp would let a 2.1 s
stall mark a *live* vendor disconnected on the beat that proves otherwise; the sweep finds
them a minute later if it was real.

**One prompt per disconnect.** `undal_presence` gained `prompted_at` and
`disconnected_at` in `0164`; the prompt is raised when a sweep *first* sees
`online → disconnected` and stamped so the next tick does not repeat it. A vendor
prompted every minute for five minutes learns to mute the platform, and a muted vendor
has effectively cancelled every future order.

**`POST /watchdog/tick`.**

| Field | Meaning |
|---|---|
| `{ now? }` | ISO timestamp or epoch ms, bounded by `REALTIME_MAX_TICK_SKEW_MINUTES` (60): an unbounded `now` is the ability to cancel any order by claiming it is two minutes away. |
| `{ explain? }` | adds `explain: { decisions, disagreements, agree }` — the database's verdict and `shared-math`'s side by side. |
| `disconnected` / `offline` | uids this tick moved; an `offline` uid's D1 row was purged via `TRACKING`. |
| `prompted` | uids asked to check in. At most one per disconnect. |
| `cancelled` / `pinged` | orders cancelled; orders whose vendor is silent but not yet late. |
| `counts` | `presenceChanges`, `purgeFailures`, `promptFailures`, `awaitingVendor` — always present, so a quiet minute differs from a broken one. |

The secret is `X-Cron-Secret` or `Authorization: Bearer <secret>`, compared without a
timing side channel. A Worker with no `CRON_SECRET` **refuses the route** rather than
falling open.

**Order matters inside a tick.** Presence is swept *before* the watchdog reads, so a
vendor who reconnected between ticks is `online` when asked. The proof and the unit test
both assert the ordering: it is the difference between the 1:59 save and the 2:00 kill.

**The watchdog recomputes; nothing is scheduled.** `undal.vendor_watchdog(now)` re-derives
every decision from `undal_presence` and the order's last history entry. A store with **no
presence row** is `offline`, not `online`: a vendor who never opened the board has
certainly not seen the order.

**Presence reads are derived, not stored.** `GET /presence/:uid` answers as of the
caller's clock; a uid that has never checked in is `offline` to itself and an admin, and
`404` to anyone else — otherwise it enumerates which uids exist. A customer reading a
*rider's* presence is a `403`: "where is my rider" is `tracking`'s question.



---

## 2. `dispatch.api.undal.bsdc.info.bd` (Response 11)

**Rider scoring is a pure function, and its inputs are evidence.**

`shared-math/src/dispatch.ts` — `rankRiders()`, weights `proximity 0.45 ·
availability 0.35 · quality 0.12 · experience 0.08`:

* The score is *minutes to the vendor*, not kilometres to the vendor. A rider 2 km
  away finishing a drop is worse than one 3 km away standing still, and the
  customer pays for minutes. `pickupEtaMinutes = km×3 + activeOrders×12 + 3`.
* A rider outside their vehicle's radius (motorbike 10 km, bicycle 4 km) is
  **excluded**, not scored low: a bicycle 9 km away is not a worse option, it is
  not an option.
* A rider with fewer than 5 ratings scores the neutral `4/5`, not their literal
  average. A new rider at 0.0 would never be offered work, and one scored at 5.0
  would win every offer on their first day.
* Ties break by pickup time then uid, so two dispatchers in the same second choose
  the same rider.

**Two different facts, two different consequences.** An *expired* offer has had its 60
seconds, so `alreadyOffered` skips them — re-offering wastes the customer's next minute. A
*declined* offer is available and merely a preference: penalised 0.05 by `rankRiders()` and
still in the pool. Conflating the two bounces an order between the same riders until it
dies.

**The routes as built.**

| Method | Path | Guard | Notes |
|---|---|---|---|
| POST | `/assign` | `X-Dispatch-Secret` | 201 with `{ riderId, score, etaMinutes, assignmentId, expiresAt, ranking, excluded }`. `ranking` and `excluded` are for the dispatcher's audit, never a rider's screen. |
| POST | `/offers/:id/accept` | rider token | uid comes from the token, never the body. |
| POST | `/offers/:id/reject` | rider token | `422 BUSINESS_RULE` for the guard (not 409: it is a rule, not a state). |
| GET | `/offers/current` | rider token | the live offer, so a backgrounded app can resume. |
| POST | `/batch/plan` | `X-Dispatch-Secret` | `{ batches, rejected, skipped, fallbackToSingles }`. |
| POST | `/pickup/verify` | rider token | 409 with `code ∈ verified/already_verified/expired/mismatch`. |
| POST | `/dropoff/verify` | rider token | returns `codCollectedPoisha`, `riderPaidPoisha`, `vendorNetPoisha`. |
| POST | `/offers/sweep` | `X-Dispatch-Secret` | called by realtime's minute tick; returns `needsRedispatch`. |

**The QR never leaves in the clear.** `/pickup/verify` hashes the scanned token with
SHA-256 before the RPC, so a compromised Postgres log cannot be replayed at a counter.

**Batching has a marginal rule, not a total one.** §2.5's "detour ≤ 15%" is *marginal*
cost: adding an order may cost at most 15% more than delivering that one alone. The
total-cost reading can never exceed 1 — batching always saves the repeated trip to the
kitchen — so it would reject nothing. Two drop-offs in opposite directions are refused.

**A full vehicle is not a rejection.** `planBatches()` plans the leftovers as a *second*
batch. Recording it as rejected would tell a dispatcher an order was refused when it is
waiting its turn.

**Two other deadlines ride the same minute:** `expire_unaccepted_orders()` — Response 8's
accept window, which had no caller until this response — and `POST /offers/sweep`. Both are
counted and neither is fatal: an unreachable dispatch means an offer lives a minute longer.



---

## 3. `notifications.api.undal.bsdc.info.bd` (Response 12)

Two routes were added and two responses were widened, all for reasons the table
above cannot express.

| Method | Path | Auth | Contract |
|---|---|---|---|
| GET | `/tokens` | any authed | `{ devices: [{ token, platform, registeredAt, lastSeenAt }], empty }` |
| GET | `/types` | — | `{ types: string[] }` — the thirteen, so a client cannot invent a fourteenth |

* **`{ messageId }` is a lie the platform cannot keep.** An account has more than
  one device; `/send` answers `{ delivered, unregistered, failed, messageIds, ok }`.
  `ok` is true when **at least one** device accepted the message, because a wiped
  tablet must not make a live phone delivery look like a failure. `delivered: 0`
  is a **200**, not a 500: the platform did its job and the user has no reachable
  device — the caller decides whether that matters.
* **`{ ok: true }` from `POST /tokens` also reports `revoked`.** A device token
  belongs to the handset, not the account, so re-registering moves it off whoever
  had it. `revoked: 1` is a normal family-shop sign-in, not an anomaly.
* **`/send` requires `X-Internal-Secret`** even though every intended caller holds a
  service binding. A route that can put arbitrary data on any user's phone is worth
  more than the binding's convenience. The header is the same
  `UNDAL_INTERNAL_SECRET` that `dispatch` and `realtime` use — one name, matching
  the Actions secret, with no renaming step in between (the R11 indirection is gone;
  see 05 §4.6).
* **`GET /tokens` truncates tokens** to `abcdefgh…wxyz`. A settings screen needs to
  recognise a device, not to hold a credential it could be tricked into posting back.
* **`/broadcast` caps at 500 accounts** and answers `{ sent, failed, users, skipped,
  truncated, limit }`. A broadcast to 40,000 customers cannot finish inside one
  invocation — Cloudflare caps subrequests — so the response says how many were
  **not** reached instead of letting an admin believe everyone was told.

Data payload rules, as built: values are coerced to strings (`"18500"`, `"true"`);
objects and arrays are `JSON.stringify`-ed rather than dropped, because `{}` on the
client is a failure nobody reports; `null`/`undefined` keys are omitted rather than
sent as `"null"`. `type` inside `data` is written by the Worker and never trusted
from the caller.

The delivery record is `undal.undal_notifications` (0166): one row per send, one per
user for a broadcast, carrying `status ∈ sent|unregistered|failed`, `attempts`, and a
300-character `detail`. It is append-only and has no client insert/update grant —
a client that could write it could claim a push happened, which is exactly the
evidence support reads.



---

## 4. `tracking.api.undal.bsdc.info.bd` (Response 13)

The five decisions a client or reviewer needs — the delta rule's five reasons, why
`stored:false` is a 200, the 45 m/s refusal, the ten-minute mirror, and why a
position is not availability — now live in **`10-tracking.md`**, together with the
other per-Worker "as built" notes from Responses 10–13. This file had reached the
700-line budget (§6: docs count too), and the notes had grown past the point where
they belonged inside a contract table's shadow.

---

## 5. `hybrid-core.api.undal.bsdc.info.bd` (Response 14)

**A sync derives its fan-out from the record, never from the request.**
`POST /sync/order` takes an `orderId` and nothing else. It re-reads the order from
Postgres and fans out whatever status the database says *at that moment*. That is
what makes the call safe to replay: a retry sends the same push twice rather than
inventing a transition that never happened. `prove`-by-test: the test calls it twice
and asserts the two plans are identical.

**A duplicate push is a nuisance; a missing one is a ruined evening.** There is no
"last notified" column and no suppression. Suppression needs state that can be wrong
after a crash, and the failure it introduces — a cancelled order whose cancellation
nobody heard — is the worst outcome the platform has.

**The policy lives in `shared-config/src/fanout.ts`.** It is a `Record<OrderStatus,
FanOut[]>`, so adding a status to the state machine without deciding who hears about
it is a **compile error**, not a silent no-op. Three rules shape it: nobody is told
more than they need (a vendor does not need "rider 500 m away"); a push is for
something you must do or must know now (`preparing` and `ready` produce **nothing**);
and `cancelled` goes to everyone still holding a piece of it.

**`planned` is in the response as well as `fanOut`.** `planned` is what the policy
said before anybody was contacted — length zero is a legitimate answer — and
`fanOut` is what actually reached a phone. When a vendor says "I never got a push",
one of those two is empty and it says which.

**A push that nobody received is not a failed sync.** A vendor with no registered
device gets `delivered: 0`, and the order's state is already true. Failing the sync
would show an error to a customer because a vendor's phone was off.

**Purge reports its two halves separately.** There is no transaction spanning D1 and
Postgres, so "never partial success" has to mean the caller can tell *which half*
failed. Each half converges on its own clock: `tracking`'s hourly sweep collects a
D1 row this call could not delete, and presence is re-derived from heartbeats.

**`order_number` did not exist until 0168.** The payload that lands on a lock screen
carried `orderNumber`, and `undal_orders` had only a uuid — a locked phone cannot
fetch one, and nobody says "the order ending f3a2" out loud. 0168 adds
`UND-YYYY-NNNNNN`, a per-year counter table (not a sequence: a sequence cannot
restart on 1 January without a `setval` dance that fails exactly once a year), one
statement that is atomic under concurrent placement, and a backfill that keeps
old numbers chronological.

**The 2 s cadence is the client's, not the cron's.** Cloudflare's minimum cron on the
free plan is one minute. The client polls `GET /tracking/order/:id` at 2 s directly
(04 §5.2, and it costs this Worker nothing); `POST /sync/tick` is the minute-scale
sweep that keeps maps warm and reports the poll's cost — `polled`, `withFix`,
`stale` — so a heavy minute is visible in a log rather than on an invoice.

---

## 6. `undal/android` — the rider app, and the wire Response 7 left dangling (Response 15)

**The gap this response closes.** Response 7 built `POST /assign` on `dispatch.api`,
guarded by `X-Internal-Secret`, and nothing ever called it: a vendor marking an order
`ready` produced a `ready` order and no offer, and the only thing that would eventually
hand it to a rider was the 60 s sweep. `core`'s `ready` route now calls
`assignOrder()` (`workers/core/src/services/dispatch.ts`) and answers
`{ order, dispatched }`.

**A dispatch failure must not fail the kitchen's action.** The transition is committed
before the call; returning 500 would make a cook tap again, and the second tap is a
no-op transition — a minute lost for nothing, and a screen that looks broken. So the
service classifies instead of throwing, and the four answers are the four things a
support agent needs: `dispatched: true` with the rider, `no_rider` (dispatch looked and
found nobody — a quiet afternoon, not an outage), `unavailable` (binding missing, a
5xx, a 2xx with a body we cannot read, or a thrown connection), and `no_secret` (the
Worker was deployed without `UNDAL_INTERNAL_SECRET`). Both of the last two are covered
by the sweep a minute later; both are told to the caller rather than swallowed.

**`orderNumber` reached the vendor board too.** Response 14 added `UND-YYYY-NNNNNN` to
the customer's lock-screen payload, but the vendor board's `VendorOrderRow` still had
only the uuid. Support reading a vendor's screen and a rider's screen saw two names for
one order — so `decorate()` now emits `orderNumber` alongside `order_number`, and the
type makes a fixture that forgets it a compile error (it caught one).

**One module, three flavours, and the rider tree lives in `src/rider`.** A single
module means the API client, the money formatter and the design system cannot drift
between the three apps; the flavour source sets are what keeps the rider's `CAMERA`
permission out of the customer's manifest. Declaring `kotlin.srcDir("src/main/kotlin")`
is not cosmetic: AGP compiles `src/main/java`, so without it every file in the tree is
silently outside the compilation and the tests pass against nothing.

**Money is an integer, always.** `Money(poisha: Long)` and `MoneyFormat` reproduce §6.5
exactly — `৳105`, `৳108.21`, never `৳105.00`, and **no thousands separator at all**,
because `৳1,08,500` (lakh) and `৳108,500` (western) differ by two orders of magnitude
to a reader who expects the other convention. `FareBreakdown.checkSums()` is asserted
by a test and gates the card: lines that do not add up are never rendered.

**The 60 s window is the server's, and the parser is hand-rolled.** `expires_at` comes
from Postgres, so the countdown is two absolute times and the handset's clock is never
consulted. It *rounds up* — 0.4 s reads `1s`, because a card saying zero is a card a
rider closes while the offer is live — and the frame tightens to 250 ms in the last five
seconds so no digit is shown twice. `java.time` is deliberately absent: `parseIsoMillis`
runs under a plain JVM test, and `TimestampTest` covers leap days, the 1900 century rule,
`.5` as 500 ms, nanosecond truncation and `+06:00`.

**A decline is a rule, not an error.** `422 BUSINESS_RULE` renders the full "Another
rider must be available before you can decline" card (never a toast, never a disabled
button with no reason), `409`/`GONE` becomes the expired state, and a successful
decline returns to *waiting* rather than guessing what is next. `POST /assign`'s own
`409` is likewise a normal answer.

**A failed "go offline" renders as online, with a message.** The platform still holds
the rider's dot; a screen that showed "offline" because the request failed would be a
lie the rider acts on. Ending a shift with cash in hand shows the amount, not "done" —
`codDuePoisha` is the number R6's lock is built on.

## 7. `customer` — order detail, reviews and the inbox (Response 17)

**`GET /orders/:id` now answers `OrderDetail`.** It answered the raw `OrderRow` that
`ORDER_COLUMNS` selects for the vendor board — a kitchen's column list, which withholds
`commission_poisha` (correctly) and also happens to omit `order_number`, `rider_id` and
`prep_minutes`, so the customer had no receipt number and no rider. The customer's read
uses `ORDER_DETAIL_COLUMNS`: still no commission — the customer pays `total_poisha` and
nothing else — plus the three columns a tracking screen cannot be built without.

Three decisions, each of which would otherwise be wrong on a phone:

- **`riderPhone` is `null` until `picked_up`, and is not even read before then.** The
  number lives on `undal_profiles`, so reading it eagerly would put a stranger's number in
  memory for an order nobody has collected. Before pickup the customer has nothing to ask
  the rider anyway.
- **`etaMinutes` counts down while cooking and answers `null` from `ready` on.** The
  remaining time is then the road, which only `tracking` can measure — an estimate from
  here would contradict the map two seconds later. A kitchen that overran floors at `0`,
  never negative.
- **`vendor_device_unreachable` says the kitchen could not be reached.** The most common
  support call in this market is "why was I cancelled"; blaming a shop that never saw the
  order is worse than saying nothing. `timelineNote` and `cancelNote` live in the Worker
  so support's audit view and the customer's screen cannot describe one event two ways.

**Reviews: the rating is recomputed, never incremented.** `undal_reviews` existed since
0154 with no route, so `undal_stores.avg_rating` was `0.00` for every shop and the Brain
had been ranking by a constant — which looks fine, because a constant sorts consistently.
`+1` on an average drifts permanently the first time a review is deleted, and nobody can
say afterwards which one is missing; the trigger recounts, so deletion is self-healing.
`security definer` is not a shortcut: 0158 forbids a vendor writing their own rating, and
a customer reviewing a shop must still move it.

The guard trigger refuses a review for an order that is not `delivered` or `refunded`
(`23514`), for an order that is not yours (`42501`), and **rewrites** `store_id`,
`rider_id` and `customer_uid` from the order — so a crafted insert cannot aim a five-star
review at a rival. `GET /reviews/reviewable` makes "have I reviewed this yet" answerable
before the form is shown, and `POST /reviews` turns the guard's SQLSTATE into a `409` with
a sentence rather than a unique violation the client has to decode.

**The inbox is not the notification log.** `undal_notifications` is an FCM delivery
record — message id, attempt count, an error body — with no title and no body, because it
answers "is this phone reachable". `GET /inbox` reads `undal_order_status_history`, the
same events with a timestamp and a cause, and **derives** read state from the order's
liveness rather than storing a flag: no write on open, and no flag to drift.

**Two Android consequences worth recording.** The customer flavour is the first with two
origins (`core` for the shop, `tracking` for the rider's position: a stream of megabytes
beside a stream of bytes, with separate roles and rate limits). And `testCustomer` had to
be declared in `app/build.gradle.kts` — without it the source set compiles nothing and six
test classes pass against an empty classpath, which is exactly the failure R15 recorded one
layer up.

## 8. The operations panel, and the four defects it found (Response 18)

Response 18 was a reading feature and it turned up four write-path bugs, all older than
the panel — which is the useful part of building a dashboard: a screen that shows what
actually happened is also a test of whether the record can be trusted.

**The audit log was not append-only.** `undal_audit_log` is the table a dispute is
settled with, and 0155 granted `insert`, `update` and `delete` to `authenticated` — no
policy existed to use the grant, but a grant with no policy is a loaded gun waiting for
the next migration. 0170 revokes all three, adds a trigger that raises `42501` for
everyone, and routes fixture cleanup through `undal.purge_audit_log()`, gated on a GUC
only its own body sets. Two proofs were deleting audit rows; `prove-realtime` also did
it *after* deleting the orders they named, so its cleanup had been matching nothing.

**A refund could exist without a case.** `07` §4.4 A3 requires a dispute record, and
`undal_disputes` had no writer since 0154 — the rule described a workflow the database
could not express. `undal.refund_order()` now opens the dispute, writes the ledger row
and moves the status in one transaction, and refuses a second refund, which the ledger
index does **not** do alone: R11 widened it to `(order_id, kind, owner_uid)` and a
different `owner_uid` slips past. The proof asserts that gap.

**`transition_order` was a second road to `refunded`.** Its `delivered → refunded` edge
was gated on `is_admin()`, which reads correctly and is not enough: the Worker calls as
the service role, bypasses RLS, and would have taken that path with no dispute and no
ledger row. 0170 refuses `p_to = 'refunded'` unconditionally and names the right call.

**Postgres grants `EXECUTE` to `PUBLIC`.** `grant execute ... to authenticated` on
`admin_exception_queue` granted nothing and revoked nothing, so `anon` could read every
stuck order on the platform. All three new functions `revoke ... from public` first.

### The API

Eight routes, all `/v1/admin/*`, all re-checked in the service rather than only in the
router. `/admin/overview` returns KPIs **and** the window they were measured over
(`windowStart` in `Asia/Dhaka`, not UTC: a dashboard that rolls over at 6 am is a
dashboard nobody trusts). `/admin/tower` sorts by minutes-still, computed in the service
because "how long has this been stuck" is not a column. `/admin/audit` is keyset-paginated
on `(created_at, id)`, since an offset page skips rows when the log grows while being
read. `/admin/rbac` is the one route a non-admin may call, and answers an empty capability
list rather than a 403 that looks like a broken sign-in.

### The page

One document, three views, one `<dialog>` slide-over, and no inline handlers. The
controller asks `/admin/rbac` **before** drawing anything, so a control whose
capability is absent is never rendered — hiding a button is not authorization, but
drawing one that will 403 is a lie told to whoever is on the phone. Every KPI is
written from the response object with no truthiness test anywhere near a number,
which is the code-level meaning of A1's "explicit zero, not blank".

The intervention route is `/cancel` or `/advance` decided **by the path**: an earlier
draft had one handler reading `action` from the body, so `POST /cancel` with
`{"action":"advance"}` would have advanced.

---

## 9. The command map: one polygon rule, two implementations (Response 19)

`07` §4.4 A2 asks for a full-screen map with vehicle SVGs, polygon geofencing and zone
templates. The hard part is not the map: **the same polygon rule exists twice** — in
Postgres (`0171`) and in the browser (`command-map-geo.js`, because the site has no
bundler) — and two implementations diverge silently in the direction that loses money,
with a fence drawn on screen that the database stores differently.

`apps/site/test/command-map.test.ts` pins both to the same fixtures: a square, a reversed
winding, a concave "C" and a cross with no vertex inside. A divergence is a red build
instead of a fence in the wrong place.

### What `0171` adds, and why each piece exists

**`undal.orientation` must be defined before `undal.segments_cross`.** Defined after,
the migration failed with `function undal.orientation(double precision ×6) does not
exist` — Postgres resolves SQL function bodies at `CREATE`, not lazily. Same class as
R13's plpgsql bodies that compile green and fail on first call, opposite mechanism.

**Overlap is a deliberate definition.** `undal.rings_overlap` is true if any vertex of
one ring is inside the other or any two edges *strictly* cross — containment counts, and
`save_zone` is asymmetric with it: a new fence inside an existing one is **allowed**, one
that crosses is refused. `admin_map_fleet` assigns a rider to the *smallest* containing
polygon, so nested fences are a legitimate hierarchy (Sylhet → Zindabazar → Amberkhana);
two that overlap partially have no smallest container and the answer would depend on row
order.

**A shared edge collides.** Two fences meeting exactly on a line are refused, because
`point_in_ring` is undefined for a point on the boundary and a rider standing there
would be in zero zones or two depending on floating-point noise in a stored
coordinate.

**`save_zone` refuses zero-area with a shoelace test.** Three collinear taps produce a
polygon that contains nothing and would silently take a name in the zone list; the
threshold is `1e-9`, about 1 m² in Sylhet, which is a mis-tap.

**The shoelace loop's `generate_series` cannot be aliased `i`** — it shadows the plpgsql
variable, and `column reference "i" is ambiguous` arrives at runtime, not at `CREATE`.

### The 60-second boundary

`STALE_POSITION_MS = 60_000` in `shared-math/geofence.ts` and `STALE_AFTER_SECONDS = 60`
in the Worker are one promise stated twice, and `admin_map_fleet` takes `now` as a
parameter so the proof pins it: **59 s is live, 61 s is stale**, asserted at both sides.
A boundary that drifts with the wall clock is a map that flickers.

A rider who has **never** reported is not absent: `admin_map_fleet` returns them with
`stale = true` and `observed_at = null`, and the inspector says "never". They are the
state an operator rings about, and dropping them would make the count wrong in the
direction that looks fine.

**`admin_map_orders` withholds the drop address.** It returns the store, the
coordinates and the store name, and no street address: the command map is an operations
surface, not a customer database, and coordinates place a pin.

### Templates create nothing

`undal.zone_templates()` returns nine keys — `sylhet`, `dhaka-north`, `dhaka-south`,
`chattogram`, `khulna`, `rajshahi`, `barishal`, `rangpur`, `mymensingh` — as a
bounding polygon each. They are **shapes to start from, never rows**. A template that
inserted itself would have created nine "Sylhet" zones the first time an operator
opened the picker and cancelled.

### The page: the overlay is the product

**No map library.** Leaflet or Mapbox is 150 kB and a network dependency on a screen
kept open all day, in a country where the office connection drops. Instead: tiles are
CSS `background-image`s, riders are SVG positioned by a Web Mercator projection, and
**every feature works with no tiles at all** — the inspector, the clusters, the fence
editor. The notice when tiles fail says what is still true, not what is missing.

**The projection fits in Mercator space, not degrees.** Fitting a 10:7 box in degrees
and then projecting `y` through `ln(tan(π/4+φ/2))` stretches x by `1/cos φ` = **1.104 at
Sylhet's 24.9°** — a fence about 10% wider on screen than the one stored, invisible on a
square window and obvious on a 21:9 one. The tests caught a centre at 350.01 instead of
350; fitting both axes in Mercator units is the fix.

**Client coordinates undo the slice crop, not a division.** The overlay is
`preserveAspectRatio="xMidYMid slice"`, so it is scaled to *cover* the stage and
cropped. Dividing by the element's width puts the mark a few hundred metres east, and
further the wider the monitor. `clientToGeo` inverts the crop.

**The frame is frozen while a fence is drawing.** An operator can spend two minutes
placing eight corners; a 15 s poll that grew the frame when a new rider appeared would
slide those corners under the cursor and the ninth tap would land somewhere else.

**The list is half the product, not a fallback.** The inspector is a sibling of the
stage and renders from the same payload, sorting riders carrying an order first, then
stale, then freshest. No `setInterval` anywhere: a slow response must not stack a second
request, so the poll is a chained `setTimeout`.

**Deactivate before delete, and the database enforces the order.** `delete_zone` refuses
while riders reference the fence (`23503`) — a rider whose only zone vanished becomes
undispatchable. The page offers "deactivate" first and turns a `23503` into that
sentence rather than showing the code.

**Deletion writes an audit row; you cannot delete the audit row.** `undal_audit_log`
is append-only; deleting a zone writes `zone.deleted` with `after = '{}'::jsonb` and
creation writes `before = '{}'::jsonb`, because the table's `before` and `entity_id`
are `NOT NULL` — a `null` on creation is rejected, and that was the first version.

### The split, and the defect it exposed

`command-map-client.js` reached 1237 lines, and splitting it by concern (`geo`, `fmt`,
`draw`, `panel`, controller) exposed a real bug rather than a style one: the geometry
exported its internals from the top of the IIFE, so `VIEW`, `MIN_SPAN` and `PADDING`
were still `undefined` and every projection returned `NaN`. The formatter's tests pin the
BD-specific parts: Bengali digits, **integer poisha to lakh-grouped taka** (`১,২৪,০৫০`),
a signed refund, and a missing total shown as `—` rather than `৳০`.

## 10. The operator's desk: what the platform allows next, and money already moved (Response 20)

`07` §4.4 A4–A7 plus promotions. One thread runs through all of it: **every screen is a
number or a decision that has already been made somewhere else**, and the desk's job is
to show it back honestly.

### One migration, five surfaces

`0172` is one file because the surfaces share a shape. In the readers first —
`setting_json` / `setting_poisha` / `setting_number` honour `active` and fall back to the
**compiled default**, not zero, because `paused` and `default` are the same fare and
different states. Hence `pricing_view()` returning `source` beside `value`.

The unit split is the defect this round was written to prevent. `fare.base_bdt` is
**BDT** (the engine's input); every other money key is **poisha**. The fare key carries
`{"bdt": N}`, the rest `{"poisha": N}`, the schema refuses the wrong one, and the Worker
test reads the unit from `pricing_view()` rather than trusting the client.

### The fare an operator sets is the fare a customer is charged

A5's screen is decoration unless `checkout.ts` reads it, and it did not: `baseFareBdt ??
20` was compiled in. `priceCheckout` now asks `undal.setting_number` for both fare keys
every time and passes the cap into `quoteFare`.

That test exposed a fact worth recording: **the compiled cap of 2.2 sits exactly on
`surgeMultiplierFor`'s maximum**, so raising it is a no-op and only tightening it moves a
fare. A test pins it.

### Moderation and cash

`admin_kyc_queue` sorts oldest-first: a document submitted Friday night and still
pending Sunday is a rider who cannot earn, and a newest-first queue hides that person. `kyc_decide` refuses a second decision (`23505`) rather
than overwriting the first; `kyc_bulk_decide` runs each id in its own sub-transaction so
one bad id cannot roll back forty good ones.

`cod_outstanding()` and the redefined `start_rider_shift` are the whole COD feature: a
rider holding cash cannot start a new shift. A reconciliation screen that shows a
balance while the rider keeps collecting is a report, not a control.

### The split, and a load order that would have broken silently

`admin-ops-desk.ts` (728) and `admin-ops-client.js` (747) crossed the budget, so both
split by the same seam: *what the platform allows next* (pricing, KYC, menu) against
*money already moved* (`admin-cash`). The browser split had the worse failure mode — no
bundler, and `admin-ops-cash.js` wrapped `window.UndalAdminOps.load`, so a change in
`<script>` order made the pricing tab silently never load. It is a registry in
`admin-ops-common.js` now, and a test loads all three in tag order against a bare
`window`.

## 11. Brain v2: surge had a formula and no inputs (Response 21)

`04` §2.2 has defined surge as the zone's Supply-Demand Ratio since Response 1, and
`quoteFare` implemented it. Nothing produced the SDR: `quoteDelivery` accepted
`activeOrdersInZone` and every real caller left it at `0`, so **no fare ever surged** —
and the one client that did send counts could talk its own price down. The kind of defect
that survives a test suite, because every formula test passed. `0173` and
`shared-math/brain-v2.ts` supply the missing half.

### Supply is rider-equivalents, not a headcount

An idle rider is `1.0` whatever they ride; a motorbike holding one of three orders is
`2/3`, a bicycle holding one of two is `1/2`. Friday evening: every rider online, every
rider carrying two orders, twelve customers waiting. A headcount says "fifteen riders,
plenty"; the weighted figure says `5.0` over `12`, which is a severe shortage.

`quoteFare` therefore accepts a **fractional** `activeRidersInZone`. Rejecting it (`must
be a non-negative integer`) was right for Brain v1 and wrong for v2, and the fix is not
to round: rounding invents supply upward or refuses to surge downward, invisibly.

`zone_supply()` returns the weighted figure *and* `riders_present` / `riders_busy`:
"nine online, all full" is a staffing problem, "nobody online" is an outage, and one
number cannot say which. The pricing screen shows the band per fence, including a row for
orders outside every fence — a store whose pin drifted out of its own polygon.

### The quote reads the zone; the client does not supply it

`priceCheckout` resolves the fence from the **store's** coordinates before pricing.
Surge belongs to the kitchen's neighbourhood — the rider must reach the shop first — so
pricing on the customer's location would surge a quiet area because a busy one is across
the river. Because the read happens first, a client sending `activeOrdersInZone: 0` to
dodge surge gets the live zone anyway; the overrides survive only for a re-price from
stored evidence (`skipLiveZone`).

The zone is carried on the price, not returned beside it, so a screen showing a delivery
fee can say *why* — and an operator reading a complaint has the zone, the queue and the
sky in front of them.

### Weather is a reading with an age

`undal_weather_readings` stores what a provider observed; `weather_now()` resolves
zone → citywide → `clear`. Three decisions:

* **Classification has no clock in it.** `classifySky` turns numbers into a condition
  (≥0.1 mm/h rain, ≥15 mm/h storm, ≥38 °C heat, storm outranking heat because rain is
  what makes the road dangerous). The provider's own label is not trusted: a "storm" at
  2 mm/h prices as rain, because rain-versus-storm is 20% against 40%.
* **Staleness is a property of the read.** An expired reading is excluded, and so is one
  more than a minute in the future — a fast device clock would otherwise hold a premium
  until it caught up. An earlier version rewrote a late reading to `clear` on the way
  *in*; that falsifies what happened, and the read already handles the age.
* **The ETA reads the same sky.** This closes the item carried forward from Response 9:
  prep inflated for rain while the delivery fee was priced clear, so the two screens
  described different weather.

### Two defects the proof found

`weather_now()` never filtered on `expires_at` — the column was written and nothing read
it, so an afternoon storm was still charged at midnight. And `nudge_candidates` joined
reviews on `comment`, a column the table calls `text`; that join would have failed on its
first call in production, because PL/pgSQL bodies are not type-checked at `CREATE`.

### Nudges are facts, or they do not exist

Five kinds, at most three cards, one per kind. Every branch is the customer's own history
or an active vendor promotion: no `promoted` kind and no column a paid placement could
live in, which is the cheapest way to keep the brief's no-CPC promise. Ties break on kind
order, so a refresh does not reshuffle a list someone is reading.

## 12. COD: a lock with no key (Response 22)

`0167` locks a shift when a rider ends it holding cash; `0172` lets an operator approve a
remittance to release it. Between them sat nothing — **no rider could file a declaration**,
so the lock screen had a button with no route behind it. `0174` is that half, and requires
an `amount_poisha` it writes itself.

**A shortfall is accepted, not refused.** A rider who sent ৳1,200 of ৳1,850 has to be able
to say so: refusing leaves the shift locked and the money unreportable. The database
computes `max(0, collected − sent)` and the route answers **200** with `shortfallPoisha` — a
4xx renders as "something went wrong", inviting a retry that files nothing. Sending *more*
than you collected is refused: cash that does not exist.

**A shortfall cannot be approved.** Approving ৳1,200 of ৳1,850 marks a customer's money as
settled inside a status change nobody can audit. Forgiving the difference goes through
`adjust_remittance`, which writes both figures and the reason. A rejection needs a sentence
and leaves the shift locked.

**Proof is checked against our own uploads.** A screenshot outside `undal/cod_proof/` is
refused, including a KYC document pasted in as a receipt. The TxID check requires a letter:
`01710000009` is a phone number.

A unique index on `shift_id` reads as correct — one declaration per shift, so nobody
approves the same cash twice — and made a rejection **terminal**: the rejected row held the
slot, so the rider could neither file again nor start a shift. It is partial now.

`cod_outstanding` counted every unapproved declaration as claimed cash — but a rejected one
means the money never arrived. `cod_account` answers in the three states the machine has,
under a new name because `create or replace` cannot widen an OUT row and doing it in place
broke replaying `0172`.

## 13. Invoices: the week was arithmetic, the document was missing (Response 23)

`04` §5 has defined the Friday and Saturday invoices since Response 3, and `shared-math`
implemented them then. `undal_invoices` had a status column since `0154` and **no writer**:
the formulas were right, the app showed a live statement, and no invoice was ever issued.

**The total is summed in SQL, with no parameter for it.** `invoice_totals` reads
`undal_ledger`; `issue_invoice` has no `p_totals`. A Worker posting its own number is a
second implementation of what a vendor is owed, and the two agree until a rate changes.

**A definition was settled, not duplicated.** The first draft required a rider week to end
on a *Friday*; `invoicePeriodFor` — shipped in Response 3, already read by Response 16's
statement — ends a week the day **before** issue. The migration enforces the shipped one,
and the proof pins the 23:59:30 boundary.

**`paid` needs a `verified` first.** A payout reachable in one step has no name on the
check; one that can be un-done can be paid twice. Neither is a rule a screen can be trusted
with, so both are refusals in SQL.

**A negative net cannot be paid.** Penalties can exceed payouts and the machine has no
"the rider owes us": paying zero erases the debt, a negative transfer is not a thing. The
options are reject-with-a-reason, or adjust and re-issue.

**A vendor invoice belongs to one store.** A shopkeeper with two kitchens shares only an
`owner_uid`; without `store_id` their two Saturdays collapse into one row. The unique index
is partial on `status <> 'rejected'` — a rejection must leave its week re-issuable.

**A re-run is a no-op.** `invoices_due` reports `already_issued`; the run answers `{ issued,
skipped }` separately, because a Cron that fired twice must read as "nothing to do". Each
owner is caught individually, so one bad week cannot abort a run of two hundred.
