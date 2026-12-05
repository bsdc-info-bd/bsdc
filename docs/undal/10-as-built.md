# 10 — As built: the four Workers that carry the platform's moving parts

> Appendix to `03-api-contracts.md`. The contract tables there say what each route
> *promises*; these are the parts a client or a reviewer needs that a table cannot
> hold — the retry policy, the shape that changed while being built, the refusal
> that exists because a test caught it. They lived under the tables until §6's
> 700-line budget (docs count too) made the split necessary; the contract itself
> never moved.

| Section | Worker | Response |
|---|---|---|
| 1 | `realtime.api` — presence and the watchdog | 10 |
| 2 | `dispatch.api` — assignment, offers, pickup, delivery | 11 |
| 3 | `notifications.api` — FCM v1, data-only | 12 |
| 4 | `tracking.api` — D1, the 100 m delta, purge | 13 |
| 5 | `hybrid-core.api` — the bridge and the fan-out table | 14 |
| 6 | `undal/android` — the rider app, and the `/assign` wire | 15 |

---

## 1. `realtime.api.undal.bsdc.info.bd` (Response 10)

`03` §4 is the contract; these are the parts a client needs that a table cannot
fit, plus the four claims the implementation adds.

**The heartbeat response is the whole contract a client needs.**

```json
{
  "state": "online",
  "lastHeartbeatAt": "2026-12-04T12:00:00.000Z",
  "serverTime": "2026-12-04T12:00:00.000Z",
  "graceMs": 2000,
  "heartbeatIntervalMs": 1000,
  "recovered": true
}
```

`serverTime` is the Worker's clock, not the handset's, and the client must use it:
a phone whose clock is two hours fast would otherwise believe it has been beating
for two hours when the platform has been sweeping it `offline` since 5 minutes.
`recovered` is true when this beat cleared a `disconnected` or `offline` state —
it is what drops the "still there?" banner, so the client does not have to diff
states itself.

**A heartbeat always writes `online`.** The state is not recomputed from the
timestamp on the beat path. Recomputing would let a 2.1 s stall mark a *live*
vendor disconnected on the very beat that proves otherwise; the sweep will find
them `disconnected` a minute later if the stall was real, and the sweep is the
only place that decision belongs.

**One prompt per disconnect.** `undal_presence` gained `prompted_at` and
`disconnected_at` in `0164`. The prompt is raised when a sweep *first* sees
`online → disconnected`, and `prompted_at` is stamped so the next tick does not
repeat it. A heartbeat or a check-in clears it, so the next disconnect earns its
own prompt. Rationale: a vendor prompted every minute for five minutes learns to
mute the platform, and a muted vendor has effectively cancelled every future
order.

**`POST /watchdog/tick` — request and response as built.**

| Field | Meaning |
|---|---|
| `{ now? }` | Optional ISO timestamp or epoch ms. Bounded by `REALTIME_MAX_TICK_SKEW_MINUTES` (default 60); an unbounded `now` is the ability to cancel any order by claiming it is two minutes in the future. |
| `{ explain? }` | `true` adds `explain: { decisions, disagreements, agree }` — the database's verdict and `shared-math`'s side by side. |
| `disconnected` | uids the sweep moved to `disconnected` this tick. |
| `offline` | uids that crossed into `offline`; their D1 row was purged via the `TRACKING` binding. |
| `prompted` | uids asked to check in. At most one per disconnect. |
| `cancelled` | order ids the watchdog cancelled this tick. |
| `pinged` | order ids whose vendor is silent but not yet late. |
| `counts` | `presenceChanges`, `purgeFailures`, `promptFailures`, `awaitingVendor`. Always present, so a quiet minute is distinguishable from a broken one. |

The secret is `X-Cron-Secret` or `Authorization: Bearer <secret>`, compared
without a timing side channel. A Worker with no `CRON_SECRET` **refuses the
route** rather than falling open.

**Order matters inside a tick.** Presence is swept *before* the watchdog reads,
so a vendor who reconnected between ticks is `online` by the time the watchdog
asks and their order survives. The SQL proof and the unit test both assert this
ordering, because it is the difference between the 1:59 save and the 2:00 kill.

**The watchdog recomputes; nothing is scheduled.** `undal.vendor_watchdog(now)`
re-derives every decision from `undal_presence` and the order's last
`confirmed`/`preparing` history entry. A store with **no presence row** is treated
as `offline`, not `online`: the vendor board is a web app, and a vendor who has
never opened it has certainly not seen this order.

**Presence reads are derived, not stored.** `GET /presence/:uid` answers as of
the caller's clock. A uid that has never checked in returns `offline` to itself
and an admin, and `404` to anyone else — otherwise the endpoint is a way to
enumerate which uids exist. A customer reading a *riders'* presence is a `403`:
their screen asks "where is my rider", which `tracking` answers; whether a phone
is reachable is not their business.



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

**Two different facts, two different consequences.** A rider whose offer *expired*
has had their 60 seconds — `alreadyOffered` skips them, because re-offering wastes
the customer's next minute. A rider who *declined* is available and merely
expressed a preference — they are penalised 0.05 by `rankRiders()` and remain in
the pool. Conflating the two is how an order bounces between the same two riders
until it dies.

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

**The QR never leaves in the clear.** `/pickup/verify` hashes the scanned token
with SHA-256 before the RPC. The column holds a hash, so the comparison happens
over hashes — which means a compromised Postgres log cannot be replayed at a
vendor's counter.

**Batching has a marginal rule, not a total one.** §2.5's "detour ≤ 15%" is
implemented as *marginal* cost: adding an order to a batch may cost at most 15%
more than delivering that order alone. The total-cost reading can never exceed 1
(batching always saves the repeated trip to the kitchen), so it would never reject
anything. Two drop-offs in opposite directions are refused; two on the same road
are accepted.

**A full vehicle is not a rejection.** `planBatches()` breaks out of the group when
capacity is reached and plans the leftovers as a *second batch*. Recording it as
rejected would tell a dispatcher an order was refused when it is waiting its turn.

**Two other deadlines now ride the same minute** (`realtime`'s tick, §4.1):
`expire_unaccepted_orders()` — Response 8's 2-minute vendor accept window, which had
no caller until now — and `POST /offers/sweep`. Both are counted, neither is fatal:
an unreachable dispatch means an offer lives a minute longer, not that the tick
failed.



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
consulted. The countdown *rounds up* — 0.4 s left reads `1s`, because a card that says
zero is a card a rider closes while the offer is still live — and the frame interval
tightens to 250 ms in the last five seconds so no digit is shown twice. `java.time` is
deliberately absent: the parser (`parseIsoMillis`) runs under a plain JVM test, and
`TimestampTest` covers the cases that break naive implementations (leap days, the 1900
century rule, `.5` as 500 ms, nanosecond truncation, and `+06:00`).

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
`+1` on an average drifts permanently the first time a review is deleted and nobody can
say afterwards which review is missing; the trigger recounts instead, so deletion is
self-healing. `security definer` is not a shortcut: 0158 forbids a vendor writing their own
rating, and a customer reviewing a shop must still move it.

The guard trigger refuses a review for an order that is not `delivered` or `refunded`
(`23514`), for an order that is not yours (`42501`), and **rewrites** `store_id`,
`rider_id` and `customer_uid` from the order — so a crafted insert cannot aim a five-star
review at a rival. `GET /reviews/reviewable` makes "have I reviewed this yet" answerable
before the form is shown, and `POST /reviews` turns the guard's SQLSTATE into a `409` with
a sentence rather than a unique violation the client has to decode.

**The inbox is not the notification log.** `undal_notifications` is an FCM delivery record:
message id, attempt count, a 300-character error body. It has no title and no body, because
it was built to answer "is this phone reachable". A screen rendered from it would have had
to invent its words. `GET /inbox` reads `undal_order_status_history` — the same events,
with a timestamp and a cause — and **derives** read state from the order's own liveness
rather than storing a flag, so there is no write on open and no flag to drift.

**Two Android consequences worth recording.** The customer flavour is the first with two
origins (`core` for the shop, `tracking` for the rider's position: a stream of megabytes
beside a stream of bytes, with separate roles and rate limits). And `testCustomer` had to
be declared in `app/build.gradle.kts` — without it the source set compiles nothing and six
test classes pass against an empty classpath, which is exactly the failure R15 recorded one
layer up.
## 8. The operations panel, and the four defects it found (Response 18)

Response 18 was a reading feature and it turned up four write-path bugs, all of them
older than the panel. That is the useful part of building a dashboard: a screen that
shows what actually happened is also a test of whether the record can be trusted.

**The audit log was not append-only.** `undal_audit_log` is the table a dispute is
settled with, and 0155 granted `insert`, `update` and `delete` on it to
`authenticated`. Nothing exploited that — there was no insert policy, so no client
could use the grant — but a grant with no policy is a loaded gun waiting for the next
migration, and "we never wrote a policy" is not a security model. 0170 revokes all
three, adds a `before update or delete` trigger that raises `42501` for everyone, and
routes fixture cleanup through `undal.purge_audit_log()` — the only function that may
delete, gated on a GUC nothing but its own body sets. `prove-identity` and
`prove-realtime` both deleted audit rows; both now purge. `prove-realtime` had a
second, latent bug: it deleted the audit rows *after* the orders they named, so its
subquery matched nothing and the cleanup had been silently doing nothing.

**A refund could exist without a case.** `07` §4.4 A3 says "refund requires dispute
record"; `undal_disputes` has had no writer since 0154, so the rule described a
workflow the database could not express. `undal.refund_order()` now opens the dispute,
writes the ledger row and moves the status in one transaction, and refuses a second
refund — which the ledger index does **not** do on its own, because R11 widened it to
`(order_id, kind, owner_uid)` for the small-fee split and a different `owner_uid`
slips past it. The proof asserts that gap rather than assuming the index covers it.

**`transition_order` was a second road to `refunded`.** Its `delivered → refunded`
edge was gated on `is_admin()`, which reads correctly and is not enough: the API worker
calls as the service role, which bypasses RLS and would have taken that path with no
dispute and no ledger row. 0170 refuses `p_to = 'refunded'` unconditionally and names
the function to use instead.

**Postgres grants `EXECUTE` to `PUBLIC`.** `grant execute ... to authenticated` on
`admin_exception_queue` therefore granted nothing and revoked nothing; `anon` could
have read every stuck order on the platform. The proof caught it on its first run. All
three new functions now `revoke ... from public` before granting.

### The API

Eight routes, all `/v1/admin/*`, all re-checked in the service rather than only in the
router. `GET /admin/overview` returns KPIs **and** the window they were measured over
(`windowStart` in `Asia/Dhaka`, not UTC: a dashboard that rolls over at 6 am is a
dashboard nobody trusts). `GET /admin/tower` sorts by minutes-still, computed in the
service because "how long has this been stuck" is not a column. `GET /admin/audit` is
keyset-paginated on `(created_at, id)` — an offset page skips rows when the log grows
while it is being read. `GET /admin/rbac` is the one route a non-admin may call, and it
answers with an empty capability list rather than a 403, because a 403 there looks
like a broken sign-in.

### The page

One document, three views, one `<dialog>` slide-over, and no inline handlers. The
controller asks `/admin/rbac` **before** drawing anything, so a control whose
capability is absent is never rendered — hiding a button is not authorization, but
drawing one that will 403 is a lie told to whoever is on the phone. Every KPI is
written from the response object with no truthiness test anywhere near a number,
which is the code-level meaning of A1's "explicit zero, not blank".

The intervention route is `/cancel` or `/advance` decided **by the path**: an earlier
draft had both paths hit one handler that read `action` from the body, so
`POST /cancel` with `{"action":"advance"}` would have advanced. Two URLs that differ
only by a JSON field are two ways to hit the wrong one.
