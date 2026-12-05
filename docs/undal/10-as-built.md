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
| 14 | The gateway, and three ways a redirect can be wrong | 24 |
| 15 | SEO and App Links: a promise in two formats | 25 |
| 16 | Hardening: the rules nobody should have to remember | 26 |

---

## 1. `realtime.api.undal.bsdc.info.bd` (Response 10)

`03` §4 is the contract; these are the parts a table cannot hold.

**The heartbeat response is the whole contract:** `{ state, lastHeartbeatAt, serverTime,
graceMs, heartbeatIntervalMs, recovered }`. `serverTime` is the Worker's clock, not the
handset's: a phone two hours fast would believe it has been beating for two hours while the
sweep has had it `offline` for five. `recovered` drops the "still there?" banner.

**A heartbeat always writes `online`.** Recomputing from the timestamp would let a 2.1 s
stall mark a *live* vendor disconnected on the beat that proves otherwise; the sweep finds
them a minute later if it was real.

**One prompt per disconnect.** `0164` added `prompted_at` and `disconnected_at`: the
prompt is raised when a sweep *first* sees `online → disconnected`, and stamped so the
next tick is silent. A vendor prompted every minute learns to mute the platform.

**`POST /watchdog/tick`.**

| Field | Meaning |
|---|---|
| `{ now?, explain? }` | ISO/epoch `now`, bounded by `REALTIME_MAX_TICK_SKEW_MINUTES` (60): unbounded, it could cancel any order by claiming to be two minutes away. `explain` adds both verdicts. |
| `disconnected` / `offline` | uids this tick moved; an `offline` uid's D1 row was purged via `TRACKING`. |
| `prompted` | uids asked to check in. At most one per disconnect. |
| `cancelled` / `pinged` | orders cancelled; orders whose vendor is silent but not yet late. |
| `counts` | `presenceChanges`, `purgeFailures`, `promptFailures`, `awaitingVendor` |

The secret is `X-Cron-Secret` or `Authorization: Bearer <secret>`, compared without a timing
side channel. A Worker with no `CRON_SECRET` **refuses the route** rather than falling open.

**Order matters inside a tick.** Presence is swept *before* the watchdog reads, so a vendor
who reconnected between ticks is `online` when asked — the 1:59 save, not the 2:00 kill.

**The watchdog recomputes; nothing is scheduled.** `undal.vendor_watchdog(now)` re-derives
every decision from `undal_presence` and the last history entry. A store with **no presence
row** is `offline`: a vendor who never opened the board has not seen the order.

**Presence reads are derived, not stored.** `GET /presence/:uid` answers as of the
caller's clock; an unknown uid is `offline` to itself and an admin, `404` to anyone else —
otherwise it enumerates uids. A customer reading a *rider's* presence is a `403`.



---

## 2. `dispatch.api.undal.bsdc.info.bd` (Response 11)

**Rider scoring is a pure function, and its inputs are evidence.**

`shared-math/src/dispatch.ts` — `rankRiders()`, weights `proximity 0.45 ·
availability 0.35 · quality 0.12 · experience 0.08`:

* The score is *minutes to the vendor*, not kilometres: a rider 2 km away finishing a drop
  is worse than one 3 km away standing still, and the customer pays for minutes.
  `pickupEtaMinutes = km×3 + activeOrders×12 + 3`.
* A rider outside their vehicle's radius (motorbike 10 km, bicycle 4 km) is **excluded**,
  not scored low: a bicycle 9 km away is not a worse option, it is not an option.
* Fewer than 5 ratings scores the neutral `4/5`. A new rider at 0.0 would never be
  offered work; one at 5.0 would win every offer on their first day.
* Ties break by pickup time then uid, so two dispatchers choose the same rider.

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

* **`{ messageId }` is a lie the platform cannot keep.** An account has more than one
  device; `/send` answers `{ delivered, unregistered, failed, messageIds, ok }`, where `ok`
  means **at least one** device accepted it — a wiped tablet must not make a live phone look
  broken. `delivered: 0` is a **200**: the platform did its job.
* **`{ ok: true }` from `POST /tokens` also reports `revoked`.** A token belongs to the
  handset, not the account, so re-registering moves it off whoever had it — `revoked: 1` is
  a normal family-shop sign-in, not an anomaly.
* **`/send` requires `X-Internal-Secret`** even though every caller holds a service
  binding: a route that can put data on any user's phone is worth more than the binding's
  convenience. It is the same `UNDAL_INTERNAL_SECRET` `dispatch` and `realtime` use (05
  §4.6), and R26's `audit-rate-limits` asserts the check is still there.
* **`GET /tokens` truncates to `abcdefgh…wxyz`.** A settings screen needs to recognise a
  device, not to hold a credential it could be tricked into posting back.
* **`/broadcast` caps at 500 accounts** and answers `{ sent, failed, users, skipped,
  truncated, limit }`. A broadcast to 40,000 customers cannot finish inside one invocation —
  Cloudflare caps subrequests — so the response says how many were **not** reached rather
  than letting an admin believe everyone was told.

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

**A sync derives its fan-out from the record, never the request.** `POST /sync/order`
takes an `orderId` and nothing else; it re-reads the order and fans out the status the
database reports *now*, which is what makes a replay safe — a retry sends the same push
twice rather than inventing a transition. The test calls it twice and diffs the plans.

**A duplicate push is a nuisance; a missing one is a ruined evening.** No "last
notified" column, no suppression: suppression needs state that can be wrong after a
crash, and the failure it introduces is a cancellation nobody heard.

**The policy lives in `shared-config/src/fanout.ts`** as a `Record<OrderStatus, FanOut[]>`,
so adding a status without deciding who hears about it is a **compile error**. Nobody is
told more than they need (a vendor does not need "rider 500 m away"); a push is for
something you must do now (`preparing`/`ready` produce **nothing**); `cancelled` reaches
everyone still holding a piece of it.

**`planned` is in the response as well as `fanOut`:** what the policy said before anyone
was contacted, and what actually reached a phone. When a vendor says "I never got a
push", one of the two is empty and it says which.

**A push nobody received is not a failed sync.** A vendor with no registered device gets
`delivered: 0` and the state is already true; failing the sync would show an error to a
customer because a vendor's phone was off.

**Purge reports its two halves separately.** No transaction spans D1 and Postgres, so
"never partial success" means the caller can tell *which half* failed; each converges on
its own clock — `tracking`'s hourly sweep, and presence re-derived from heartbeats.

**`order_number` did not exist until 0168.** The payload carried `orderNumber` and the
table had only a uuid — nobody says "the order ending f3a2" out loud. 0168 adds
`UND-YYYY-NNNNNN` via a per-year counter table (a sequence cannot restart on 1 January)
and one statement atomic under concurrent placement.

**The 2 s cadence is the client's, not the cron's.** The free plan's minimum cron is one
minute; the client polls `GET /tracking/order/:id` at 2 s (04 §5.2) and `POST /sync/tick`
is the minute sweep that reports the poll's cost — `polled`, `withFix`, `stale`.

---

## 6. `undal/android` — the rider app, and the wire Response 7 left dangling (Response 15)

**The gap this response closes.** Response 7 built `POST /assign` on `dispatch.api`,
guarded by `X-Internal-Secret`, and nothing ever called it: a vendor marking an order
`ready` produced a `ready` order and no offer, and the only thing that would eventually
hand it to a rider was the 60 s sweep. `core`'s `ready` route now calls
`assignOrder()` (`workers/core/src/services/dispatch.ts`) and answers
`{ order, dispatched }`.

**A dispatch failure must not fail the kitchen's action.** The transition commits before the
call; a 500 would make a cook tap again, and the second tap is a no-op. So the service
classifies instead of throwing, and the four answers are what a support agent needs:
`dispatched: true` with the rider, `no_rider` (a quiet afternoon, not an outage),
`unavailable` (missing binding, 5xx, unreadable body, thrown connection), and `no_secret`
(deployed without `UNDAL_INTERNAL_SECRET`). The last two are covered by the sweep a minute
later, and both are told to the caller.

**`orderNumber` reached the vendor board too.** Response 14 added `UND-YYYY-NNNNNN` to
the customer's lock-screen payload, but the vendor board's `VendorOrderRow` still had
only the uuid. Support reading a vendor's screen and a rider's screen saw two names for
one order — so `decorate()` now emits `orderNumber` alongside `order_number`, and the
type makes a fixture that forgets it a compile error (it caught one).

**One module, three flavours, the rider tree under `src/rider`.** One module means the API
client, the money formatter and the design system cannot drift between apps; the flavour
sets keep the rider's `CAMERA` permission out of the customer manifest. `kotlin.srcDir`
is not cosmetic: AGP compiles `src/main/java`, so without it the tests pass against
nothing.

**Money is an integer, always.** `Money(poisha: Long)` reproduces §6.5 exactly — `৳105`,
`৳108.21`, never `৳105.00`, and **no thousands separator**, because `৳1,08,500` (lakh)
reads as a different number to someone expecting the western form.
`FareBreakdown.checkSums()` gates the card: lines that do not add up are never shown.

**The 60 s window is the server's, the parser hand-rolled.** `expires_at` comes from
Postgres, so the countdown is two absolute times. It *rounds up* — 0.4 s reads `1s` — and
tightens to 250 ms in the last five seconds. `java.time` is deliberately absent:
`parseIsoMillis` runs under a plain JVM test, and `TimestampTest` covers leap days.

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

- **`riderPhone` is `null` until `picked_up`, and not read before then.** The number lives
  on `undal_profiles`; reading it eagerly puts a stranger's number in memory for an order
  nobody has collected, and before pickup there is nothing to ask the rider.
- **`etaMinutes` counts down while cooking, then answers `null`.** From `ready` the
  remaining time is the road, which only `tracking` can measure; an estimate from here
  would contradict the map two seconds later. An overrun kitchen floors at `0`.
- **`vendor_device_unreachable` says the kitchen could not be reached.** "Why was I
  cancelled" is the commonest call; blaming a shop that never saw the order is worse than
  saying nothing. `timelineNote` and `cancelNote` live in the Worker, so support's audit
  view and the customer's screen cannot describe one event two ways.

**Reviews: the rating is recomputed, never incremented.** `undal_reviews` existed since
0154 with no route, so `undal_stores.avg_rating` was `0.00` for every shop and the Brain
ranked by a constant — which looks fine, because a constant sorts consistently. `+1` on an
average drifts permanently the first time a review is deleted; the trigger recounts, so
deletion is self-healing. `security definer` is not a shortcut: 0158 forbids a vendor
writing their own rating, and a customer's review must still move it.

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

**The audit log was not append-only.** `undal_audit_log` settles disputes, and 0155
granted `insert`, `update` and `delete` to `authenticated` — no policy used the grant, but a
grant with no policy is a loaded gun for the next migration. 0170 revokes all three, adds a
trigger raising `42501` for everyone, and routes cleanup through `undal.purge_audit_log()`,
gated on a GUC only its own body sets. Two proofs were deleting audit rows; `prove-realtime`
did it *after* deleting the orders they named, so its cleanup matched nothing.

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

Eight routes, all `/v1/admin/*`, all re-checked in the service and not only in the router.
`/admin/overview` returns KPIs **and** the window they cover (`windowStart` in `Asia/Dhaka`:
a dashboard that rolls over at 6 am is one nobody trusts). `/admin/tower` sorts by
minutes-still, computed in the service because it is not a column. `/admin/audit` is
keyset-paginated on `(created_at, id)`, since an offset page skips rows while the log grows.
`/admin/rbac` is the one route a non-admin may call, and answers an empty capability list
rather than a 403 that looks like a broken sign-in.

### The page

One document, three views, one `<dialog>`, no inline handlers. The controller asks
`/admin/rbac` **before** drawing anything, so a control whose capability is absent is never
rendered — hiding a button is not authorization, but drawing one that will 403 is a lie told
to whoever is on the phone. Every KPI is written from the response with no truthiness test
near a number: A1's "explicit zero, not blank", in code.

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

**Overlap is a deliberate definition.** `undal.rings_overlap` is true if any vertex of one
ring is inside the other or two edges *strictly* cross — containment counts, and `save_zone`
is asymmetric with it: a fence inside another is **allowed**, one that crosses is refused.
`admin_map_fleet` assigns a rider to the *smallest* containing polygon, so Sylhet →
Zindabazar → Amberkhana is a hierarchy; a partial overlap has no smallest container and
would resolve by row order.

**A shared edge collides.** Two fences meeting on a line are refused: `point_in_ring` is
undefined on the boundary, so a rider there is in zero zones or two depending on
floating-point noise.

**`save_zone` refuses zero-area with a shoelace test.** Three collinear taps produce a
polygon that contains nothing and would silently take a name in the zone list; the
threshold is `1e-9`, about 1 m² in Sylhet, which is a mis-tap.

**The shoelace loop's `generate_series` cannot be aliased `i`** — it shadows the plpgsql
variable, and the ambiguity arrives at runtime, not at `CREATE`.

### The 60-second boundary

`STALE_POSITION_MS = 60_000` in `shared-math/geofence.ts` and `STALE_AFTER_SECONDS = 60`
in the Worker are one promise stated twice, and `admin_map_fleet` takes `now` as a
parameter so the proof pins it: **59 s is live, 61 s is stale**, asserted at both sides.
A boundary that drifts with the wall clock is a map that flickers.

A rider who has **never** reported is not absent: `admin_map_fleet` returns them with
`stale = true` and `observed_at = null`. They are the state an operator rings about, and
dropping them makes the count wrong in the direction that looks fine.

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

**No map library.** Leaflet is 150 kB and a network dependency on a screen kept open all
day. Tiles are CSS `background-image`s and riders are SVG placed by a Web Mercator
projection, so **every feature works with no tiles at all**. The notice when tiles fail
says what is still true.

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

**The list is half the product, not a fallback.** The inspector renders from the same
payload, sorting riders carrying an order first, then stale, then freshest. No
`setInterval`: a slow response must not stack a second request, so the poll is a chained
`setTimeout`.

**Deactivate before delete, enforced by the database.** `delete_zone` refuses while riders
reference the fence (`23503`), because a rider whose only zone vanished is undispatchable;
the page offers "deactivate" and turns the code into that sentence.

**Deletion writes an audit row; you cannot delete the audit row.** Deleting a zone writes
`zone.deleted` with `after = '{}'::jsonb` and creation writes `before = '{}'::jsonb`,
because `before` and `entity_id` are `NOT NULL` — a `null` on creation is rejected, and
that was the first version.

### The split, and the defect it exposed

Splitting a 1237-line `command-map-client.js` by concern exposed a real bug: the geometry
exported its internals from the top of the IIFE, so `VIEW` and `PADDING` were `undefined`
and every projection returned `NaN`. The formatter's tests pin the BD-specific parts:
Bengali digits, **integer poisha to lakh-grouped taka** (`১,২৪,০৫০`) and a missing total
shown as `—`, not `৳০`.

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

`admin_kyc_queue` sorts oldest-first: a document pending since Friday is a rider who
cannot earn, and a newest-first queue hides them. `kyc_decide` refuses a second decision
(`23505`) rather than overwriting the first; `kyc_bulk_decide` runs each id in its own
sub-transaction so one bad id cannot roll back forty good ones.

`cod_outstanding()` and the redefined `start_rider_shift` are the whole COD feature: a
rider holding cash cannot start a new shift. A reconciliation screen that shows a
balance while the rider keeps collecting is a report, not a control.

### The split, and a load order that would have broken silently

Both `admin-ops-desk.ts` (728) and `admin-ops-client.js` (747) split on the same seam:
*what the platform allows next* against *money already moved* (`admin-cash`). The browser
half had the worse failure mode — no bundler, and the cash file wrapped
`window.UndalAdminOps.load`, so a `<script>` reorder made the pricing tab silently never
load. It is a registry in `admin-ops-common.js` now, loaded in tag order by a test.

## 11. Brain v2: surge had a formula and no inputs (Response 21)

`04` §2.2 has defined surge as the zone's Supply-Demand Ratio since Response 1, and
`quoteFare` implemented it. Nothing produced the SDR: every real caller left
`activeOrdersInZone` at `0`, so **no fare ever surged**, and the one client that did send
counts could talk its own price down. The kind of defect that survives a test suite,
because every formula test passed.

### Supply is rider-equivalents, not a headcount

An idle rider is `1.0`; a motorbike holding one of three orders is `2/3`. Friday evening
with every rider online and full and twelve customers waiting: a headcount says "fifteen
riders, plenty", the weighted figure says `5.0` over `12`.

`quoteFare` therefore accepts a **fractional** `activeRidersInZone`: the integer assertion
was right for v1 and wrong for v2, and rounding either invents supply or refuses to surge.

`zone_supply()` returns the weighted figure *and* `riders_present` / `riders_busy`:
"nine online, all full" is a staffing problem, "nobody online" is an outage, and one
number cannot say which. The pricing screen shows the band per fence, including a row for
orders outside every fence — a store whose pin drifted out of its own polygon.

### The quote reads the zone; the client does not supply it

`priceCheckout` resolves the fence from the **store's** coordinates before pricing: the
rider must reach the shop first, so pricing on the customer's location would surge a quiet
area because a busy one is across the river. A client sending `activeOrdersInZone: 0` to
dodge surge gets the live zone anyway; the override survives only for a re-price from
stored evidence (`skipLiveZone`).

The zone is carried on the price, not returned beside it, so a screen showing a delivery
fee can say *why* — and an operator reading a complaint has the zone, the queue and the
sky in front of them.

### Weather is a reading with an age

`undal_weather_readings` stores what a provider observed; `weather_now()` resolves
zone → citywide → `clear`. Three decisions:

* **Classification has no clock in it.** `classifySky` turns numbers into a condition
  (≥0.1 mm/h rain, ≥15 mm/h storm, ≥38 °C heat). The provider's label is not trusted: a
  "storm" at 2 mm/h prices as rain, because the two are 20% against 40%.
* **Staleness is a property of the read.** An expired reading is excluded, and so is one
  more than a minute in the future. An earlier version rewrote a late reading to `clear` on
  the way *in*, which falsifies what happened.
* **The ETA reads the same sky**, closing a R9 carry-forward: prep was inflated for rain
  while the delivery fee priced it clear, so two screens described different weather.

### Two defects the proof found

`weather_now()` never filtered on `expires_at` — written and never read, so an afternoon
storm was charged at midnight. `nudge_candidates` joined reviews on `comment`, but the table
calls it `text`: a call-time failure, because PL/pgSQL is not type-checked at `CREATE`.

### Nudges are facts, or they do not exist

Five kinds, at most three cards, one per kind, each a fact from the customer's own history
or an active promotion: no `promoted` kind and no column a paid placement could live in.
Ties break on kind order, so a refresh does not reshuffle a list someone is reading.

## 12. COD: a lock with no key (Response 22)

`0167` locks a shift when a rider ends it holding cash; `0172` lets an operator approve a
remittance to release it. Between them sat nothing — **no rider could file a declaration**,
so the lock screen had a button with no route behind it.

**A shortfall is accepted, not refused.** A rider who sent ৳1,200 of ৳1,850 must be able to
say so: refusing leaves the shift locked and the money unreportable. The database computes
`max(0, collected − sent)` and the route answers **200** — a 4xx reads as "something went
wrong", inviting a retry that files nothing. Sending *more* than you collected is refused:
cash that does not exist.

**A shortfall cannot be approved.** Approving ৳1,200 of ৳1,850 settles a customer's money
inside a status change nobody can audit; forgiving the difference goes through
`adjust_remittance`, which writes both figures and the reason. A rejection needs a sentence
and leaves the shift locked.

**Proof is checked against our own uploads.** A screenshot outside `undal/cod_proof/` is
refused, including a KYC document pasted in as a receipt: the TxID check requires a letter,
because `01710000009` is a phone number.

A unique index on `shift_id` reads as correct — one declaration per shift — and made a
rejection **terminal**: the rejected row held the slot, so the rider could neither file again
nor start a shift. It is partial now.

`cod_outstanding` counted every unapproved declaration as claimed cash — but a rejected one
means the money never arrived. `cod_account` answers in the three states the machine has,
under a new name: `create or replace` cannot widen an OUT row.

## 13. Invoices: the week was arithmetic, the document was missing (Response 23)

`04` §5 defined both invoices in R3 and `shared-math` implemented them then.
`undal_invoices` had a status column since `0154` and **no writer**: the formulas were
right, the app showed a live statement, and no invoice was ever issued.

**The total is summed in SQL, with no parameter for it.** `issue_invoice` has no
`p_totals` — a Worker posting its own number is a second implementation of what a vendor
is owed.

**A definition was settled, not duplicated.** The first draft ended a rider week on a
*Friday*; `invoicePeriodFor` — shipped in R3, read by R16's statement — ends it the day
**before** issue. The migration enforces the shipped one; the proof pins 23:59:30.

**`paid` needs a `verified` first.** A payout reachable in one step has no name on the
check; one that can be un-done can be paid twice. Both are refusals in SQL.

**A negative net cannot be paid.** Penalties can exceed payouts and the machine has no
"the rider owes us": paying zero erases the debt, a negative transfer is not a thing.

**A vendor invoice belongs to one store.** A shopkeeper with two kitchens shares only an
`owner_uid`; without `store_id` two Saturdays collapse into one row. The index is partial on
`status <> 'rejected'`, so a rejection leaves its week re-issuable.

**A re-run is a no-op.** `invoices_due` reports `already_issued`; the run answers
`{ issued, skipped }`, because a Cron that fired twice must read as "nothing to do". Each
owner is caught individually, so one bad week cannot abort a run of two hundred.

## 14. Gateway: a redirector with no opinion (R24)

Ten Workers, one domain each, and a client that had to know which — until `hybrid.api`,
which knows a routing table and nothing else: no database, no session, no cron, and **every
route `anonymous`**. That needed a kernel change, because a public route still resolves a
token when one is present, and a gateway that verified it would be a second authentication
implementation whose `401` a client cannot tell from an expired session.
`RouteOptions.anonymous` skips the lookup, refuses to combine with `authenticated`, and is
why the gateway can carry a token it never reads.

**307, not 301** — a permanent redirect is cached by every proxy between, and a cached
route is a domain move nobody can undo. **The fail-safe is only where it is observable:**
`/route/*` answers without calling the target, so it never claims a `503` it would have to
probe for; `/compat/*` holds the response, so `UPSTREAM_DOWN` with `Retry-After: 5` lives
there. **A proxy forwards the body as a stream** and parses only an error, because only an
error is rewritten: compat is per request, never a mode.

**Prefixes match on whole segments:** `startsWith` is how `/v1/orders` captures
`/v1/orders-archive`. **Two bugs the tests found, both the same shape** — the domain switch
counted labels off the host (`bsdc.info.bd` is three, `example.com` two), and the
legacy-token strip list compared camel-case names to lower-cased iteration, forwarding the
token twice.

## 15. SEO and App Links: a promise in two formats (R25)

A deep link that fails produces no error anywhere: the browser opens the page and the only
thing lost is an install nobody counted — so this round is *files that are wrong quietly*.

**One table, three consumers.** `APP_LINK_PATHS` names each path once: `assetlinks.json`
turns it into a statement per package, Apple's file into a `pathPrefix` per app, and
`test/app-links.test.ts` proves the Android manifests agree.

**Both signing certificates, or none.** Play App Signing re-signs an upload with a key the
developer never holds, so an upload-only file verifies on a debug build and fails on every
store install; the deploy refuses fewer than two. An empty array makes Android trust nobody
while every step reports success, so it is emitted and named.

**The customer flavour had no manifest** — its launcher lived in the *vendor* manifest every
build merges. **`sitemap.xml` carries the alternates**, and **a CSP split over two lines was
one header** until something was inserted between them.

## 16. Hardening: the rules nobody should have to remember (R26)

Six gates run in CI, each a rule that used to be a review-checklist paragraph:
`audit-grants` (`anon` reads only the seven storefront tables; no ledger is mutable),
`audit-licence` (no AGPL/SSPL/unlicensed package), `audit-rate-limits`, `audit-bundle`
(every local `href`/`src` resolves; weight per file and in total), a body ceiling declared
**and** counted mid-stream, and App Check, which charges an unattested caller a third of the
window rather than refusing a first launch.

**The inventory is the point.** "No unauthenticated writes" needs nine exceptions for
service calls; "these are fine" would not notice the tenth. Each is written down with its
mechanism, and the gate asserts that mechanism still exists in that Worker — delete the secret
check and CI fails, not an incident. `audit-bundle` found three images 404 since R6.

**`readJson` threw a plain `Error`**: `text/plain` was a `500` quoting a character of a body
that can hold a token. Now a `400` with `fields`.
