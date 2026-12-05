# 03 — API Contracts: 10 Workers + 2 Pages Apps

> Every contract is a **Zod schema in `undal/packages/shared-types`** (single
> source). Workers validate with it; apps import it. No contract exists only
> in prose. Auth: `Authorization: Bearer <Firebase ID token>` on every
> authenticated route. Errors: `{ error: { code, message, requestId } }`.
> Money: poisha integers. Time: ISO-8601 UTC. IDs: UUID (orders/stores) or
> Firebase uid (users).

---

## 1. Global contract rules

### 1.1 Auth & roles

| Header | Value |
|---|---|
| `Authorization` | `Bearer <Firebase ID token>` (verified via cached JWKS, `jose`) |
| `X-Request-Id` | Client-generated UUID (echoed in errors/logs) |
| `X-Undal-Role` | **Never trusted** — role comes from the verified token + `undal_profiles` |

Roles: `customer`, `vendor`, `rider`, `admin`. A token with no `undal_profiles` row gets
`403 PROFILE_REQUIRED`; admin routes also require `undal.is_admin()`.

### 1.2 Pagination, filtering, sorting

- `GET` lists: `?limit=20&cursor=<opaque>` → `{ data: [], nextCursor: string|null }`.
  Cursor = base64(`{createdAt, id}`). Default limit 20, max 100.
- Filters: explicit query params only (no free-form JSON). Unknown params → `400`.
- Sorting: `?sort=createdAt:desc` (allowlisted fields per endpoint).

### 1.3 Errors (exact codes)

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Zod/schema failure (includes field errors) |
| 401 | `UNAUTHENTICATED` | Missing/invalid/expired token |
| 403 | `PROFILE_REQUIRED` / `FORBIDDEN` | No Undal profile / role mismatch |
| 404 | `NOT_FOUND` | Resource missing or not visible to caller (no existence leak) |
| 409 | `STATE_CONFLICT` | Illegal state-machine move (see `04` §5) |
| 422 | `BUSINESS_RULE` | Legal state, illegal business rule (e.g. reject without reason) |
| 429 | `RATE_LIMITED` | Per-uid/per-IP limit (see §4) |
| 500 | `INTERNAL` | Unexpected (logged with `requestId`, never leaks internals) |

### 1.4 Edge budgets (free-tier, <10 ms CPU)

| Budget | Limit | Enforced by |
|---|---|---|
| CPU time per request | **<10 ms** (target), 50 ms hard cap | Worker code (no heavy loops; math in `shared-math`) |
| Subrequests per request | **≤20** (Supabase REST + D1 + service bindings) | Code review + contract tests |
| Request body | **≤256 KB** (JSON); media via proxy, never direct to Worker | Middleware |
| Response body | **≤1 MB** (PDFs are URLs, never inline) | Middleware |
| Cache | `GET` catalog: `Cache-Control: public, max-age=60` (edge); orders/tracking: `no-store` | Route handlers |
| Rate limit | 120 req/min/uid (reads), 30/min/uid (writes), 10/min/IP (auth-adjacent) | Middleware (KV-free: in-memory per isolate + Supabase counter for abuse) |

Service bindings (Worker→Worker) count as 1 subrequest, ~0 ms, against ~30–80 ms for a
public `fetch()`. All inter-Worker calls use bindings.

---

## 2. Worker 1 — `core.api.undal.bsdc.info.bd` (`undal-core`)

Catalog, 100+ categories/subcategories, stores, menus, carts, orders, checkout.

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| GET | `/categories` | — | `?counts=1` → `{ data: Category[], nextCursor }`; with `counts=1` each carries a live approved-store `itemCount` |
| GET | `/stores` | — | `?lat&lng&categoryId?&type?&limit&offset` → `{ data: StoreCard[], total }` (geo + `@undal/shared-math` rank) |
| GET | `/stores/:id` | — | → `StoreDetail` (profile + categories + hours + prep base) |
| GET | `/stores/:id/page` | — | → `{ store, sections: MenuSection[], unavailableCount }` — the whole store page in one call |
| GET | `/stores/:id/menu` | — | `?categoryId?&all=1` → `{ data: MenuItem[], nextCursor }` (`all=1` includes sold-out items) |
| POST | `/vendor/stores` | vendor | `StoreDraft` → `201 { store, scheduleVerdict }` (status `pending`; invalid hours are reported, not fatal) |
| GET | `/vendor/stores` | vendor | → `{ data: Store[] }` (own stores, max 5) |
| GET | `/vendor/stores/:id` | vendor(owner)/admin | → `Store` (403 for someone else's) |
| PATCH | `/vendor/stores/:id` | vendor(owner) | `Partial<StoreDraft>` → `{ store, scheduleVerdict }` (an edit that breaks the hours of an approved store reverts it to `pending`) |
| GET | `/vendor/stores/:id/menu` | vendor(owner)/admin | → `{ data: MenuItem[] }` (includes unavailable items — this is the edit screen) |
| POST | `/vendor/stores/:id/menu` | vendor(owner)/admin | `MenuItemDraft` → `201 MenuItem` |
| PATCH | `/vendor/menu/:itemId` | vendor(owner)/admin | `Partial<MenuItemDraft>` → `MenuItem` |
| DELETE | `/vendor/menu/:itemId` | vendor(owner)/admin | → `MenuItem` with `available: false` (**archived, never deleted**: past orders name it) |
| POST | `/brain/interactions` | customer | `{ storeId, kind }` → `202 { recorded: true }` (`kind` ∈ view, cart_add, cart_remove, search, favorite, order_again, try_new, abandon) |
| GET | `/brain/eta` | — | `?storeId&lat&lng&items&weather` → the range + `basis` (`private`); weather defaults to the zone's reading (R21) |
| GET | `/brain/zone` | — | `?storeId=` or `?lat&lng` → `{ zoneId, zoneName, ordersWaiting, weather, band, degraded }` — the **band**, never the fleet (R21) |
| GET/POST | `/brain/weather`, `/brain/record-weather` | — / admin | a reading with its age; a customer is 403 (R21) |
| GET | `/brain/nudges` | signed in | ≤3 cards, one per kind, never bought (`private`) (R21) |
| GET | `/brain/explain/:id` | — | → `{ storeId, score, distanceKm, reasons[] }` — the stages that moved this store's position, scored by the same function as the list |
| GET | `/vendor/orders` | vendor(owner) | `?storeId&status=a,b&all=1` → `{ data: VendorOrderCard[], count }` (oldest first; each card carries `secondsToAccept`, `acceptExpired`, `nextAction`) |
| GET | `/vendor/orders/:id` | vendor(owner) | → `VendorOrderCard` (403 for another store's order) |
| GET | `/vendor/orders/:id/prep` | vendor(owner) | → `{ suggested, current, itemCount, min: 5, max: 200 }` |
| POST | `/vendor/orders/:id/accept` | vendor(owner) | → `VendorOrderCard` (409 once the 2-minute window has closed) |
| POST | `/vendor/orders/:id/start` | vendor(owner) | `{ prepMinutes }` → `VendorOrderCard` (the promise; 5–200, required) |
| POST | `/vendor/orders/:id/ready` | vendor(owner) | → `{ order, dispatched }` — 10 §6 |
| PATCH | `/vendor/orders/:id/prep` | vendor(owner) | `{ minutes, reason? }` → `VendorOrderCard` (shorter only, while `preparing`; 422 otherwise) |
| POST | `/vendor/orders/prep/step` | vendor | `{ from, delta: 1 | -1 }` → `{ minutes }` (the `+`/`−` control, clamped 5–200) |
| GET | `/vendor/stores/:id/prep-stats` | vendor(owner) | → `{ totalPreps, onTimePreps, onTimeRatio | null, avgPrepMinutes | null }` |
| GET | `/vendor/kyc` | vendor/rider | → `{ latest, history }` |
| POST | `/vendor/kyc` | vendor/rider | `KycSubmissionInput` → `201 KycRow` (422 while a submission is pending or approved) |
| POST | `/me/uploads/sign` | any | `{ purpose, contentType, bytes }` → `UploadTarget` (credentials for the browser; **file bytes never reach the Worker**) |
| GET | `/admin/categories` | admin | → `{ data: Category[] }` (includes inactive) |
| POST | `/admin/categories` | admin | `CategoryInput` → `201 Category` (409 on a duplicate slug) |
| PATCH | `/admin/categories/:id` | admin | `Partial<CategoryInput>` → `Category` (slug immutable; a cycle is 409) |
| DELETE | `/admin/categories/:id` | admin | → `{ deleted } \| { deactivated }` (a category with vendors or children is hidden, not removed) |
| GET | `/admin/stores` | admin | → `{ data: PendingStore[] }` |
| POST | `/admin/stores/:id/decision` | admin | `{ decision: 'approve' \| 'suspend', reason? }` → `Store` (approval re-checks hours + approved KYC + an image) |
| GET | `/admin/kyc` | admin | → `{ data: PendingKyc[] }` |
| POST | `/admin/kyc/:id/decision` | admin | `{ decision: 'approved' \| 'rejected', reason }` → `KycRow` (a rejection needs a reason of 10+ characters) |
| GET | `/admin/overview` | admin | → KPIs + exception queue + their window (`windowStart`, `Asia/Dhaka`); every key present, a quiet day is `0` |
| GET | `/admin/tower` | admin | → `{ orders, counts }`, oldest-still first, 200 max; `secondsToAccept` is server-computed |
| GET | `/admin/orders/:id` | admin | → `AdminOrderDetail` — status, history, operator actions, disputes, `refundable` |
| GET | `/admin/audit` | admin | `?q&actor&entity&action&before&limit` → `{ entries, hasMore, nextBefore }`; keyset, `limit` 1–200 |
| GET | `/admin/rbac` | signed in | → `{ uid, role, capabilities }`. A non-admin gets `[]`, not a 403 |
| GET | `/admin/map` | admin | `{ riders, clusters, orders, zones }` in one trip; `stale` is a field, never a filter |
| GET | `/admin/zones/templates` | admin | nine region shapes; **creates nothing** — a cancelled picker makes no zone |
| PUT · DELETE | `/admin/zones/:id` | admin | draw/edit (`new` creates); crossing overlap refused, contained allowed; delete `409` with riders in it |
| POST | `/admin/orders/:id/cancel` | admin | `{ reason(5+), expect? }` → `{ orderId, status, action }` (409-class refusals from 0170) |
| POST | `/admin/orders/:id/advance` | admin | same body → one legal step only; `placed→confirmed→preparing→ready` |
| POST | `/admin/orders/:id/refund` | admin | `{ amountPoisha, reason }` → `{ disputeId }`. Delivered only, once, ≤ total |
| GET | `/cart` | customer | → `Cart`; empty → `canCheckout: false` + a `blockedReason`; never 404 |
| PUT | `/cart/items` | customer | `{ itemId, qty }` → `Cart` (`qty: 0` removes; the price comes from the database, never the client) |
| DELETE | `/cart/items/:itemId` · `/cart` | customer | → `Cart`; the second empties it and releases the store |
| POST | `/checkout/quote` | customer | `{ addressId, promoId? }` → `Quote` (priced cart + `expiresAt`, 15-minute TTL) |
| POST | `/orders` | customer | `{ storeId, items[], addressId, paymentMethod, promoId?, note?, clientToken }` → `201 Order` + `qrToken`; `200` with `qrToken: ''` when `clientToken` was used; `409` + the new quote when a price moved |
| GET | `/orders` | customer/vendor/rider | `?status?&cursor` → `{ data: OrderCard[], nextCursor }` (scoped by role) |
| GET | `/orders/:id` | participant | → `OrderDetail` (header + items + history + rider/vendor) — `10` §5 |
| POST | `/orders/:id/transition` | participant | `{ toStatus, reason? }` → `Order` (state machine; `04` §5) |
| POST | `/reviews` | customer | `{ orderId, stars 1–5, text? }` → `201 Review`; `409` already reviewed, `400` before delivery |
| GET | `/reviews/reviewable`, `/inbox`, `/orders/:id/review` | customer | the R17 reads (`10` §5) |
| GET | `/health` | — | `{ ok: true, worker, version }` |

Checkout math (server-side, poisha): `subtotal = Σ(qty × unit_price)`;
`small_fee = subtotal > 10000 ? 2500 : 0` (25 BDT); `delivery_fee` from
`advanced-brain` fare engine; `total = subtotal + small_fee + delivery_fee`.
Commission 15% + tax 5% computed on `subtotal` and stored on the order.

### 2.1 Checkout: quote, then place

Two calls, deliberately, because the confirm button has to show a number the
server will honour.

```
POST /v1/checkout/quote   { addressId, promoId? }  →  { subtotalPoisha, discountPoisha,
                                                       smallOrderFeePoisha, deliveryFeePoisha,
                                                       totalPoisha, expiresAt, lines[] }
POST /v1/orders           { storeId, items[], addressId, paymentMethod,
                            promoId?, note?, clientToken }  →  201 { order, qrToken }
```

- **One pricing function.** `priceCheckout()` serves both endpoints. A second
  implementation of the total is a second answer to "what does this cost", and the
  two disagree in front of a customer.
- **409 means "look again", not "failed".** If any line moved between the quote
  and the place, the order is not written and the response carries a fresh quote.
  The page re-renders the new total and says nothing was charged.
- **`clientToken` is the idempotency key**, minted once per checkout screen. The
  partial unique index `(customer_uid, client_token)` is what actually enforces
  it — two requests can both pass the pre-check and one loses at the index, which
  is the intended outcome and not an error the customer sees.
- **`qrToken` is returned exactly once.** Only `sha256` is stored. A retried
  `clientToken` returns `qrToken: ''` on purpose: re-issuing it would make the
  pickup handshake replayable.
- **`canCheckout` / `blockedReason`** travel on the cart, so the disabled button
  and the endpoint cannot disagree about whether an order may be placed.

`POST /orders/:id/pickup` verifies the token: 200 and the order advances, 409 and
it does not — consumed (`picked_up`/`delivered`), expired (`qr_expires_at`), or
simply wrong are all the same 409 to the caller, and the audit log is where the
difference is recorded.

### 2.2 The vendor board: four moves, one clock

```
GET  /v1/vendor/orders?storeId=…      → cards, oldest first, with the accept clock
POST /v1/vendor/orders/:id/accept     → confirmed        (refused after accept_by)
POST /v1/vendor/orders/:id/start      { prepMinutes }    → preparing
POST /v1/vendor/orders/:id/ready      → ready
PATCH /v1/vendor/orders/:id/prep      { minutes, reason? } → shorter, while preparing only
```

- **`secondsToAccept` is the server's.** The client anchors it once and counts down
  locally — comparing a phone's clock to the deadline each tick produces the
  1:47 → 1:32 jump on a drifting device. It rounds *up*: a fresh order reads `2:00`.
- **Expiry is reported, not enforced, by the screen.** At 0:00 the row stays and
  says the order was cancelled for silence; the database already refused the
  accept. A row that vanishes reads as a bug.
- **The promise is made at "start", not at "accept".** Accepting is "yes";
  starting is "yes, 25 minutes". `prepMinutes` is therefore required on `/start`
  and rejected everywhere else.
- **Only three moves are exposed.** `rider_assigned` and every status after it
  belong to dispatch and the rider app. A vendor route that accepted `to:
  'delivered'` would be a way to close an order without handing it over.
- **Shorter only.** `PATCH …/prep` refuses anything not strictly below the current
  promise; the message tells the kitchen to ring the customer. The database
  enforces the same rule, so the friendly 422 is not the only line of defence.

### 2.3 The ranker: ten stages, and where the numbers come from

`GET /stores` ranks with `@undal/shared-math`, fed by
`undal.brain_store_signals()`. Every stage is 0–1, weighted, and sums to a 0–100
score — `geo 0.25 · quality 0.15 · prep_reliability 0.15 · prep_speed 0.10 ·
availability 0.10 · price 0.05 · affinity 0.10 · demand 0.05 · freshness 0.02 ·
reliability 0.03`.

- **No paid placement.** There is no `boost`, `bid` or `sponsored` column, and no
  code path that could read one.
- **A thin record is neutral, not bad.** Fewer than five preps scores 0.5 on
  stage 3; a store with no cancellation history scores 0.9 on stage 10. A new
  kitchen is not buried for being new.
- **Personalised, and marked so.** Stage 7 reads the caller's own orders and
  interactions, so a signed-in `/stores` response is `Cache-Control: private,
  no-store`. Signed out, it is shared-cacheable and affinity is neutral.
- **Ties** break on quality, then distance — never on an id, which would make the
  order stable in a way that looks like favouritism.
- **Closed stores are kept, not ranked.** They appear after the open ones with
  `rankScore` intact, so a customer can plan tomorrow's lunch without the list
  pretending nobody is closed.

### 2.4 ETA: a range, not a point

`GET /brain/eta` returns `prepMinutes + travelMinutes` with a **confidence**: a range
(`25–35`) when the roads are unpredictable, a point when not. A kitchen's confirmed
promise replaces the estimate rather than averaging with it — an average of two numbers
is a third nobody is working to. Floor: 10 minutes.

### 2.5 The four-hour, five-day rule

A store may only go live when it is open **at least 4 hours on at least 5 days
each week**. The rule lives in one place — `validateSchedule` in
`@undal/shared-math` — and is evaluated three times: in the vendor's browser as
they edit (so the problem is visible before submitting), in `createStore`/
`updateStore` (so the draft carries a `scheduleVerdict`), and in `decideStore`
at the moment of approval (so a store cannot be approved with hours that were
edited after the vendor last saw the screen).

The database enforces the parts a client must not be able to bypass: `status` is
guarded by a trigger, so a vendor cannot approve their own store, and an edit to
an approved store's hours that breaks the rule drops it back to `pending` in the
same statement. `undal/supabase/checks/prove-store.sql` asserts all of it.

### 2.6 Browsing: what the list guarantees

Three properties a customer-facing list must have, each of which was missing
before and is now asserted by a test:

1. **A category filter filters.** It used to be
   `id=in.(select store_id from undal_store_categories where …)` — a subquery in a
   filter, which PostgREST parses as a one-element literal list and then fails to
   cast to `uuid`. Every category page was a 400. `undal.store_ids_in_category`
   (0159) does the join in SQL and the filter receives a literal list, which is
   the only shape the grammar has.
2. **A closed store still exists.** `rankStores` filters out stores that are not
   open *and* not opening within 30 minutes; the list passed that output straight
   through, so a customer browsing at 23:00 saw an empty home screen. Closed
   stores are now appended after the ranked ones with `isOpenNow: false` and
   `opensInMinutes`, so a card can say "opens in 45 min" and a customer planning
   tomorrow's lunch can still find the kitchen. Ranking decides the order; it
   does not decide who exists.
3. **The page 2 exists.** `offset` is accepted and `total` comes back from the
   `Content-Range` header, so the client knows there is more.

`deliveryFeePoisha` on a card is `quoteFare` at a representative distance
(`DEFAULT_QUOTE_DISTANCE_KM`, no surge, no weather) — the same function checkout
uses, so there is one answer to "how much is delivery". A store beyond
`MAX_QUOTED_DISTANCE_KM` shows `0`, which the UI renders as "check at checkout"
rather than quoting a trip that will be refused.

### 2.7 Why uploads are split

Menu photos, logos and covers go to **imgbb** with the key in the multipart body;
KYC documents and COD proofs go to **Cloudinary** with a server-minted signature
that expires in five minutes. Both are direct browser-to-storage uploads: the
Worker only ever hands out credentials and later checks the resulting URL. A
10 MB trade licence through a Worker request would blow the request budget and
leave a copy of someone's identity document in an edge log.

The URL is the only thing the Worker sees, so the origin is the only check it
can make — `isUndalImageHost` accepts `i.ibb.co` and the configured Cloudinary
cloud, and nothing else. `prove-store.sql` and the route tests each assert that
a foreign URL is refused.

---

## 3. Worker 2 — `brain.api.undal.bsdc.info.bd` (`undal-brain`) — AI Engine v1

10-stage ranking, personalized recommendations, demand/ETA, interaction analyzer.
Zero paid AI APIs. All math in `shared-math/ranking.ts` (tested).

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| POST | `/rank/stores` | —/customer | `{ lat, lng, categoryId?, customerUid?, limit }` → `{ data: RankedStore[] }` (10-stage score + stage breakdown) |
| POST | `/recommend` | customer | `{ lat, lng, limit }` → `{ data: RecommendedItem[] }` (personalized, ad-free) |
| POST | `/eta` | — | `{ storeId, lat, lng, weather }` → `{ prepMinutes, travelMinutes, totalMinutes, confidence }` |
| POST | `/analyze/interaction` | customer | `{ event, payload }` → `{ signals: InteractionSignals }` (feeds ranking; no PII out) |
| GET | `/health` | — | `{ ok: true, worker: "brain", version }` |

`RankedStore = { storeId, score (0–100), stages }`. No CPC or paid-boost field exists;
any `boost` param is a `400`.

---

## 4. Worker 3 — `realtime.api.undal.bsdc.info.bd` (`undal-realtime`)

Presence, 2 s offline/disconnect detector, 2 min vendor-unreachable coordinator.

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| POST | `/presence/heartbeat` | vendor/rider | `{ deviceId }` → `{ state, serverTime }` (client sends every 1 s) |
| POST | `/presence/checkin`, `/presence/offline` | vendor/rider | `{ deviceId }` / `{ reason }` → `{ state }` (after a prompt / explicitly) |
| GET | `/presence/:uid` | participant/admin | → `{ state, lastHeartbeatAt }` |
| POST | `/watchdog/tick` | cron (secret) | `{ now }` → `{ disconnected: uid[], cancelled: orderId[] }` |
| GET | `/health` | — | `{ ok: true, worker: "realtime", version }` |

Detector: heartbeat every 1 s; `> 2 s` → `disconnected` + check-in prompt. `> 5 min` →
`offline` + D1 purge. Vendor `disconnected`/`offline` for 120 s on a
`confirmed`/`preparing` order → auto-cancel `VENDOR_DEVICE_UNREACHABLE` (`04` §5.3).

### 4.1 As built (Response 10)

The table above is the contract; these are the parts a client needs that the
table cannot fit, plus the four claims the implementation adds.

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

`serverTime` is the Worker's clock, not the handset's, and the client must use it: a
phone two hours fast would believe it has been beating for two hours while the
platform swept it `offline` five minutes ago. `recovered` drops the "still there?"
banner, so the client never diffs states itself.

**A heartbeat always writes `online`.** Recomputing from the timestamp would let a
2.1 s stall mark a *live* vendor disconnected on the beat that proves otherwise; the
sweep finds them a minute later, and the sweep is where that decision belongs.

**One prompt per disconnect.** `0164` added `prompted_at` and `disconnected_at`: the
prompt is raised on the sweep that *first* sees `online → disconnected`, and stamped so
the next tick is silent. A vendor prompted every minute learns to mute the platform,
and a muted vendor has cancelled every future order.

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
`confirmed`/`preparing` history entry. A store with **no presence row** is treated as
`offline`: the board is a web app, and a vendor who never opened it has not seen the
order.

**Presence reads are derived, not stored.** `GET /presence/:uid` answers as of the
caller's clock. A uid that never checked in returns `offline` to itself and an admin,
and `404` to anyone else — otherwise it enumerates which uids exist. A customer reading
a *rider's* presence is a `403`: their screen asks "where is my rider", which
`tracking` answers.

---

**As built (Response 10):** the heartbeat shape, "a heartbeat always writes
`online`", one prompt per disconnect, and the tick's ordering — `10-as-built.md` §1.

---

## 5. Worker 4 — `notifications.api.undal.bsdc.info.bd` (`undal-notifications`)

FCM v1 Service Account signer + data-only dispatcher (Customer/Vendor/Rider).

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| POST·DELETE | `/tokens` | authed | `{ token, platform }` → upsert `undal_push_tokens`; `/:token` → unregister |
| POST | `/send` | service (binding) | `{ uid, type, data }` → `{ messageId }` (data-only, high-importance) |
| POST | `/broadcast` | admin | `{ role, type, data }` → `{ sent, failed }` |
| GET | `/health` | — | `{ ok: true, worker: "notifications", version }` |

`type` ∈ `order_placed`, `order_confirmed`, `dispatch_offer`, `rider_assigned`,
`picked_up`, `on_the_way`, `delivered`, `cancelled`, `cod_lock_required`,
`invoice_ready`, `kyc_decision`, `dispute_update`, `checkin_prompt`.
Payload: `{ type, orderId?, ... }` — **no `notification` field, ever.**
Clients render + loop sound per `type`. Retry: 3× exponential backoff;
`registration-token-not-registered` → delete token.

### 5.1 As built (Response 12)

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

**As built (Response 12):** `{ delivered, unregistered, failed, ok }` instead of
`{ messageId }`, `revoked` on registration, the `X-Internal-Secret` guard, and the
broadcast cap — `10-as-built.md` §3.

---

## 6. Worker 5 — `dispatch.api.undal.bsdc.info.bd` (`undal-dispatch`)

Rider assignment, batching/bundling, accept/reject guard, QR pickup verify.

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| POST | `/assign` | service | `{ orderId }` → `{ riderId, score, etaMinutes }` (top-scoring nearby rider) |
| POST | `/offers/:id/accept` | rider | `{}` → `Assignment` (order → `rider_assigned`) |
| POST | `/offers/:id/reject` | rider | `{ reason }` → `Assignment` (only if another nearby rider exists; else `422`) |
| POST | `/batch/plan` | service | `{ orderIds[] }` → `{ batches: Batch[] }` (compatible prep + route) |
| POST | `/pickup/verify`, `/dropoff/verify` | rider | `{ orderId, qrToken? }` → `{ ok: true }` (→ `picked_up` on a camera scan / → `delivered`, ledger written) |
| GET | `/health` | — | `{ ok: true, worker: "dispatch", version }` |

Reject guard: server checks `active_riders_in_zone >= 2` (or another rider
within radius with `score >= threshold`). No reason → `422 BUSINESS_RULE`.
QR: `qr_token` (UUID, single-use, 30 min TTL) minted at checkout; verify
consumes it (replay → `409 STATE_CONFLICT`).

### 6.1 As built (Response 11)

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

**As built (Response 11):** the ranking in minutes, expired-vs-declined,
`planBatches()`'s marginal detour, and the two index defects the proof found —
`10-as-built.md` §2.

---

## 7. Worker 6 — `tracking.api.undal.bsdc.info.bd` (`undal-tracking`) + D1

100 m delta ingestion → D1, subscriber fan-out, instant purge on Offline/End Shift.

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| POST | `/tracking/point` | rider | `{ lat, lng, accuracyM, speedMps, headingDeg, orderId?, force? }` → `{ ok: true, stored: boolean }` (`stored=false` if <100 m delta) |
| POST | `/tracking/online` | rider | `{ shiftId }` → `{ ok: true }` (create session row) |
| POST | `/tracking/offline` | rider | `{}` → `{ ok: true, purged: true }` (delete location + session) |
| POST | `/tracking/end-shift` | rider | `{}` → `{ ok: true, purged: true }` (purge + close shift) |
| GET | `/tracking/rider/:id` | participant/admin | → `{ lat, lng, updatedAt } \| null` (null after purge) |
| GET | `/tracking/order/:orderId` | participant/admin | → `{ rider: { lat, lng } \| null }` |
| POST | `/tracking/sweep` | cron (secret) | `{}` → `{ purged: number }` (stale >1 h) |
| GET | `/health` | — | `{ ok: true, worker: "tracking", version }` |

Fan-out: `hybrid-core.api` polls `GET /tracking/order/:id` (2 s) while an
order is active and pushes via FCM data-only to Customer/Vendor/Admin.
No WebSocket on free tier; 2 s poll is the contract (see `04` §5.2).

### 7.1 As built (Response 13)

The five decisions a client or reviewer needs — the delta rule's five reasons, why
`stored:false` is a 200, the 45 m/s refusal, the ten-minute mirror, and why a
position is not availability — now live in **`10-tracking.md`**, together with the
other per-Worker "as built" notes from Responses 10–13. This file had reached the
700-line budget (§6: docs count too), and the notes had grown past the point where
they belonged inside a contract table's shadow.

**As built (Response 13):** the delta rule's five reasons, why `stored:false` is a
200, the 45 m/s refusal, the ten-minute mirror, and why a position is not
availability — `10-as-built.md` §4.

---

## 8. Worker 7 — `hybrid-core.api.undal.bsdc.info.bd` (`undal-hybrid-core`)

Cross-system bridge: Supabase transactional state ↔ D1 ephemeral ↔ Firebase presence/alerts.

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| POST | `/sync/order` | service | `{ orderId }` → `{ synced: true }` (Supabase order → D1 order_id + FCM fan-out) |
| POST | `/sync/presence` | service | `{ uid }` → `{ state }` (Supabase presence ↔ D1 session ↔ FCM prompt) |
| POST | `/sync/purge` | service | `{ riderId }` → `{ purged: true }` (D1 delete + presence offline) |
| GET | `/health` | — | `{ ok: true, worker: "hybrid-core", version }` |

Idempotent: every sync is safe to retry (upsert semantics). Failures log with
`requestId` and return `500 INTERNAL` — never partial success.

**As built (Response 14):** see `10-as-built.md` §5 — fan-out derived from the
record, `planned`/`fanOut` reported separately, the 2 s cadence is the client's.

---

## 9. Worker 8 — `admin.api.undal.bsdc.info.bd` (`undal-admin`)

Super Admin RBAC, audit, geofence, pricing, KYC/menu moderation, COD/payout, disputes.
**As built (R18):** lives in `core.api` under `/admin/*` (§3, `10` §8).

| Method | Path | Auth | Request → Response |
|---|---|---|---|
| GET/POST/PATCH | `/zones` | admin | Polygon CRUD — R19 |
| GET/PUT | `/pricing[/:key]`, `POST /pricing/:key/preview` | admin | 11 keys; PUT `{ value, active }`; preview → current/proposed/delta — R20 |
| GET | `/kyc/queue` | admin | `?status=` → oldest first, with `waitingSeconds` |
| POST | `/kyc/:id/decide`, `/kyc/bulk` | admin | `{ stillPending }`; bulk: `{ approved, failed }`, max 100 |
| GET/POST | `/menu/flags`, `/menu/:id/unlist` | admin | `zero_price` \| `big_change`; reason required |
| GET/POST | `/disputes[/:id/move]` | admin | newest first; forward-only, note required |
| GET/POST | `/remittances[/:id/decide]` | admin | pending COD, oldest first; a shortfall cannot be approved — R22 |
| GET | `/riders/:uid/cash` | rider | `cod_account()`: cash, owed, shortfall, blocked |
| GET | `/me/cod[/remittances]` | rider | cash in hand + shortfall; own declarations |
| POST/PATCH | `/me/cod/shifts/:id/remit`, `/me/cod/remittances/:id` | rider | proof + amount → 200 with `shortfallPoisha`; a correction is pending-only and audited |
| PUT | `/promos` | admin | 1–60%, a ceiling; a closed window is refused |
| POST | `/invoices/:id/decide` | admin | `verified` \| `paid` \| `rejected`; **R23** |
| GET/POST | `/me/invoices*`, `/admin/invoices*` | owner, admin | own weeks newest first / the unpaid queue; attach the PDF (ours only) / `{ kind, issueDate }` → `{ issued[], skipped[] }` |

`/kyc/:id/decide` is the R20 handler; mutations audit atomically (0170: append-only).

---

## 10. Worker 9 — `advanced-brain-ai.api.undal.bsdc.info.bd` (`undal-advanced-brain`)

**As built (R21):** v2 ships in `core.api` (§2) beside v1 — one `rpc` on the connection
the quote already uses, rather than a hop per checkout. The mapping:

| Planned | Shipped | Where |
|---|---|---|
| `POST /fare/quote` | `POST /checkout/quote` | zone read + `quoteFare` in one call |
| `POST /fare/settle` | `POST /orders` + ledger | the placement re-prices identically |
| `POST /route/optimize` | `planBatches` | greedy, deterministic, no OSRM needed |
| `POST /nudge/plan` | `GET /brain/nudges` | at most three, one per kind |

OSRM remains a free-tier option for distance; the engine itself needs no paid routing
API and works from the straight-line `haversineKm` every module already shares.

---

## 11. Worker 10 — `hybrid.api.undal.badc.info.bd` (`undal-hybrid`)

Edge routing & BSDC compatibility gateway. No DB, no logic. **Every route is
`anonymous`** (`shared-edge` §1.5): the gateway forwards `Authorization` verbatim and
never verifies it — a redirector with an opinion is a second auth implementation.

| Method | Path | Behaviour |
|---|---|---|
| GET | `/health`, `/version` | own answer, never redirected: a gateway that health-checks its targets reports every outage twice |
| * | `/route/*` | 307 → the Worker that owns the path; **no request to it** |
| * | `/compat/*` | same routing, proxied; a **bare** legacy token becomes `Bearer`, a modern error the legacy string |
| POST | `/compat/verify` | `{ path }` → `{ routed, worker, target, versionAdded }`; describes, never forwards (`UNDAL_PUBLIC_DIAGNOSTICS=1`) |

Routing is a **table** (`GATEWAY_ROUTES`), matched on whole segments so `/v1/orders`
cannot capture `/v1/orders-archive`; a legacy unversioned path gets the prefix **before**
the lookup, so one table serves both dialects. **307, not 301:** a permanent redirect is
cached by every intermediary, and a cached route is a domain move nobody can undo.
Fail-safe lives only where an upstream response is held (`/compat/*`): `503
UPSTREAM_DOWN` with `Retry-After: 5`. Compat is negotiated per request
(`X-BSDC-Compat: 1`), never a mode — a success body passes through untouched, and only
`.error` is rewritten, because that is the one key that changed shape.

---

## 12. Pages apps

### 12.1 `undal-mn-bsdc` — `undal.bsdc.info.bd` (Customer + Vendor + Rider Web)

- **Routes:** `/`, `/store/:id`, `/checkout`, `/orders`, `/vendor/*`, `/rider/*`,
  `/auth/*`, `/profile/*`. iOS riders use `/rider/*`.
- **SEO (R25):** prerendered, per-store head, `sitemap.xml` with `hreflang` alternates
  (category pages are the crawlable surface; store pages are user-generated and absent),
  `robots.txt` keeping `/vendor/`, `/rider/`, `/admin/` out of the index.
- **App Links (R25):** `/.well-known/assetlinks.json` +
  `apple-app-site-association`, generated from `APP_LINK_PATHS` and asserted against all
  three Android manifests by `test/app-links.test.ts`. Fingerprints arrive as
  `UNDAL_ANDROID_SHA256`; the deploy **refuses fewer than two**, because a debug build
  and a Play install verify against different keys.
- **Functions:** `/api/health`, `/api/media/upload` (imgbb proxy),
  `/api/media/cloudinary` (private docs). **Empty states:** every list renders `02` §5.

### 12.2 `undal-admin-bsdc` — `admin.undal.bsdc.info.bd` (Super Admin Panel)

- **Routes:** `/` (overview), `/map`, `/orders`, `/pricing`, `/kyc`, `/invoices`,
  `/remittances`, `/disputes`, `/audit`, `/analytics`. **R20** adds `pricing`,
  `moderation`, `disputes`, `cash` in three scripts sharing one dispatcher.
- **Command map:** `/admin/map/` (R19), **without** a map library — CSS-background tiles
  and an SVG Web Mercator projection, so it works with tiles unavailable.
- **Cash desk (R22):** `/remittances` lists oldest first with `shortfallPoisha` on
  every row; a short claim cannot be approved until its amount is adjusted.
- **Functions:** `/api/health`, `/api/admin/proxy` (forwards to `admin.api`), `/robots.txt`.

---

## 13. Contract test matrix (CI)

Every endpoint above has a test in its Worker's `test/`: schema match plus the status
codes the table implies, in `undal-ci.yml`.

*Response 25 of 30 · Commit / CI-CD status: `README.md` §7.*
