# 06 — Execution Roadmap: Responses 3–30 (28 Build Responses)

> Response 1 = this blueprint. Response 2 = deep architecture addendum
> (UX/screenshot analysis, OpenAPI, diagrams, Actions detail). Responses 3–30
> = 28 production builds. Every build response ends with: Response Number ·
> Files Delivered (count + paths) · Commit / Merge & CI-CD Status.
> No response ships mock/seed/placeholder code. No file >700 lines.

---

## 1. Response 2 — Deep architecture addendum (planning, no production code)

- Screenshot/UX analysis of `brand/undal/` references (customer, partner,
  rider) → design tokens, color, type, empty-state copy (bn + en).
- OpenAPI 3.1 for all 10 Workers (generated from `shared-types` Zod schemas).
- State-machine diagrams (Mermaid) for §4 machines in `04-ai-math-statemachines.md`.
- Exact Actions workflow YAML (full, not summary) + secrets setup screenshots (text).
- Acceptance: blueprint amended, no app/worker source yet.

## 1a. Response 3 — Foundation, as delivered

Status: **complete** (`6f1277d`, `05562ff`). Deviations from the table below,
all deliberate:

| Planned | Delivered | Why |
|---|---|---|
| `undal/apps/web` + `admin` skeletons | `undal/apps/site` (public, prerendered) | Both app skeletons are React and need auth and routing to be more than empty shells; Response 4 delivers auth. The public site needs neither, so it could ship as a real page now rather than a placeholder — and the zero-mock rule forbids a placeholder. |
| `undal/packages/auth` | folded into `shared-edge` (`auth.ts`, `firebase.ts`, `jwt.ts`) | A separate package would hold three files that only Workers import. It lives with the kernel that already owns token verification. |
| `undal/workers/*` skeletons | `undal/workers/core` only | "Skeletons" for nine Workers that do nothing would be nine empty deployables. `core` is real: catalog routes on the shared kernel. Each later Worker lands when its Response does. |
| first deploy (health only) | `/health` + `/v1/health` + four catalog routes, wired in `undal-deploy.yml` | Same first-deploy goal, with the deploy path actually exercised against a Worker that does something. |

The D1 binding is deferred to Response 13 with the `tracking` Worker that owns
it; a binding with no writer is configuration that cannot be tested.

## 1b. Response 4 — Auth & onboarding, as delivered

Status: **complete** (`8f5a39a`, `e612683`).

| Planned | Delivered | Why |
|---|---|---|
| Firebase providers | Email/Password, Phone+Password, Google, GitHub, Yahoo | as specified. Phone is a *password* account with a phone identifier: an OTP would need paid SMS, which the brief forbids |
| Multi-step location | search text, GPS fix, saved-pin | the third path is the address row itself; an interactive map (Leaflet, 150 KB) is deferred to the customer app where it can be lazy-loaded |
| `undal_profiles` | extended: email, `last_seen_at`, `location_source`, `location_set_at` | plus the role guard, which was a live privilege-escalation hole |
| empty states | `empty.vendors.*`, `empty.outsideArea`, `account.noAddresses` | every one renders a designed state, never a fake row |

**Added beyond the plan, because the schema demanded it:** `undal_addresses` (a
single lat/lng on the profile is a data-loss bug for anyone with two addresses),
`undal_sign_in_methods` (support needs to know which method to suggest),
`undal.jwt_role()` (the individual claim GUC is shadowed by `SET ROLE`), and the
geofence select widened to signed-in customers so checkout can refuse an
unserved address *before* payment.

## 1c. Response 5 — Categories & stores, as delivered

Status: **complete**.

| Planned | Delivered | Why |
|---|---|---|
| 100+ categories | 146 (20 top-level) in `0157_undal_categories_seed.sql` | the brief asks for 100+; the tree covers food, groceries, pharmacy, stationery and personal care because a Sylhet kitchen sells household goods too |
| Categories as a table an admin edits | `undal_categories` + admin CRUD + a cycle guard | a market grows new cuisines; waiting for a deploy to add "Fuchka" makes the catalogue the slowest part of the business |
| Hard delete of a category | deactivate when it has children or vendors | `on delete cascade` on `parent_id` would remove a whole subtree, and `undal_store_categories` links with it |
| Slug editable | immutable | the slug is the identifier stored in order history, saved searches and analytics; renaming it is a data migration, not a form field |
| Store types | restaurant, home kitchen, cloud kitchen | as specified |
| Schedule rule | `validateSchedule` in `shared-math`, applied in the browser, the service and at approval | one rule, three places it is consulted; a trigger backs it up so the API is not the only defence |
| KYC documents | Cloudinary signed uploads, URLs only | document bytes never enter a Worker request — a 10 MB licence through an edge request would blow the budget and log a copy |
| Menu photos | imgbb, key in the multipart body | a key in a query string lands in `Referer` headers and Cloudflare logs |
| `DELETE` a menu item | archive (`available = false`) | past orders name the item; a delete would break an invoice or cascade a business record |
| One uploads endpoint | `POST /me/uploads/sign`, purpose-scoped | a browser asks for exactly the credential it needs, and a 40 MB "KYC document" is refused before a signature exists |

Deviations from the plan worth recording: the store draft returns a
`scheduleVerdict` **on a 201** rather than failing. A vendor who has typed an
address, picked five categories and uploaded two photos should not lose all of
it because Friday's hours are ten minutes short; the store is created as
`pending`, and the verdict tells the same screen what to fix.

## 1d. Response 6 — Menus & catalog, as delivered

Status: **complete**.

| Planned | Delivered | Why |
|---|---|---|
| Menu CRUD (imgbb) | done in Response 5; this response added `all=1`, so a vendor's own edit screen sees sold-out items | the public menu hides them; the edit screen cannot |
| Store detail | `GET /stores/:id/page` — detail + grouped menu + sold-out count in one call | a store page without its menu is a bounce, and one kitchen's whole menu is one indexed read |
| Geo search | haversine in the Worker + `undal.km_between` in Postgres, distance and a representative fee on every card | the fee comes from `quoteFare`, the same function checkout calls — one answer to "how much is delivery" |
| `core.api` catalog endpoints | `/categories?counts=1`, `/stores` with `type`/`offset`/`total`, `/stores/:id/page` | the browse surface needs paging and counts; both were missing |
| Prerendered category pages | 12 top-level categories × 2 locales, in the sitemap, with the store list hydrated by `/browse.js` | the build cannot reach Postgres, so the *categories* are the crawlable surface and the stores are the live part |
| Store pages | a single prerendered shell reached by `_redirects` for `/store/:id`, id read from the URL | a store approved a minute ago must work without a rebuild |

Deviation worth recording: closed stores are now **listed**, after the open ones.
The ranking stage that filters unavailable stores is correct for ordering and
wrong for membership, and the first version used it for both. The sitemap still
omits store pages — they are user-generated and a stale entry is a broken search
result.

## 2. Responses 3–30 — build sequence (dependencies in order)

| Resp | Module | Delivers (summary) | Depends on |
|---|---|---|---|
| 3 | Foundation | `undal/packages/*` (types/math/config/ui/auth), `undal/apps/web` + `admin` skeletons, `undal/workers/*` skeletons, D1 binding, first deploy (health only) | 1–2 |
| 4 | Auth & onboarding | Firebase providers (Email/Pass, Phone+Pass, Google/GitHub/Yahoo), multi-step location (search/GPS/OSM pin), `undal_profiles`, empty states | 3 |
| 5 | Categories & stores | 100+ categories/subcategories (admin CRUD), store onboarding (restaurant/home/cloud), KYC docs (Cloudinary), schedule ≥4 h/day ≥5 d/week | 4 |
| 6 | Menus & catalog | Menu CRUD (imgbb images), store detail, geo search, `core.api` catalog endpoints | 5 |
| 7 | Cart & checkout | Cart, checkout (COD-first), QR mint, small-fee math, order placement | 6 |
| 8 | Vendor order ops | Vendor confirm/prep/ready, prep-time `+`/`−` (≤200 min), smart defaults | 7 |
| 9 | Brain v1 | 10-stage ranking, recommendations, ETA, interaction analyzer (`brain.api`) | 6–7 |
| 10 | Realtime & presence | 2 s detector, check-in prompt, 2 min auto-cancel (`realtime.api`) | 8 |
| 11 | Notifications | FCM v1 signer, data-only dispatcher, looping sound (Vendor/Rider), token mgmt | 10 |
| 12 | Dispatch | Assignment, batching, accept/reject guard, QR verify, Google Maps handoff | 9–11 |
| 13 | Tracking ✅ | 100 m delta → D1, fan-out, instant purge, command-map feed (`tracking.api`) — §1k | 12 |
| 14 | Hybrid-core ✅ | Supabase ↔ D1 ↔ Firebase bridge, sync/purge (`hybrid-core.api`) — §1l | 13 |
| 15 | Rider app (Android) ✅ | Rider flavor: shift, offers, QR scan, tracking, Maps nav, COD lock screen — §1m | 12–14 |
| 16 | Vendor app (Android) ✅ | Vendor flavor: orders, prep controls, menu, KYC, statement — §1n | 8, 11 |
| 17 | Customer app (Android) ✅ | Customer flavor: browse, cart, checkout, tracking, reviews, nudges | 7, 9, 13 |
| 18 | Admin panel core ✅ | RBAC, overview, live order tower, slide-over inspection, audit log | 14 |
| 19 | Admin command map ✅ | Full-screen OSM map, vehicle SVGs, polygon geofence + templates | 13, 18 |
| 20 | Admin ops | Pricing rules, KYC/menu moderation, disputes, promos/flash deals | 18 |
| 21 | Brain v2 | Fare optimizer, surge/weather/traffic, batch routing, nudges (`advanced-brain-ai`) | 9, 12 |
| 22 | COD remittance | Shift-end lock, selfie (imgbb), bKash TxID/screenshots, Admin approval | 15, 20 |
| 23 | Invoices | Friday rider + Saturday vendor PDFs (<1 MB, Cloudinary), PENDING/VERIFIED/PAID | 20, 22 |
| 24 | Hybrid gateway | Edge routing, BSDC compat, fail-safe (`hybrid.api`) | 3, 14 |
| 25 | SEO & App Links | Prerender, dynamic head, sitemap/robots/rss, assetlinks, domain switch | 3, 6 |
| 26 | Hardening | Rate limits, abuse, RLS audit, gitleaks, licence, perf (50px→ultrawide) | 3–25 |
| 27 | Release | Signed APK/AAB (tag), Play tracks, Pages/Workers prod, runbooks | 15–17, 26 |
| 28 | Verification | Full acceptance: math tests, state-machine tests, empty-state tests, browser tests | 27 |
| 29 | Launch | LOSDA check, production cutover, monitoring, rollback plan | 28 |
| 30 | Handover | Final audit, docs, feature registry, launch report | 29 |

Each response: max-depth code + tests, commit/push to `arena/df599c3e-bsdc`
(or successor branch), CI green, merge to `main` only when green. Any
deviation from `01`–`05` requires a blueprint amendment first.

---

### 1e. Response 7 delivered — cart & checkout

| Item | Where | Note |
|---|---|---|
| Cart guards | `undal.guard_cart_item()` | price from the menu on insert *and* update; one store per cart; sold-out refused |
| Cart store change | `undal.guard_cart_store()` | allowed only while the cart is empty |
| One cart per customer | `undal_carts_one_per_customer_idx` | unique |
| Quotes | `undal.undal_order_quotes` + RLS | 10-minute TTL, own-row only |
| Order idempotency | `undal_orders_client_token_idx` | partial unique `(customer_uid, client_token)` |
| Line snapshots | `undal_order_items.name`, `undal.guard_order_item_store()` | history survives a deleted dish; lines must belong to the order's store |
| Menu write ceiling | `undal.guard_menu_item_price()` + grants | closes the Response 5 42501 gap |
| Cart housekeeping | `undal.purge_stale_carts(interval)` | service role only, default 7 days |
| API | `GET/PUT/DELETE /cart*`, `POST /checkout/quote`, `POST/GET /orders`, `GET /orders/:id`, `POST /orders/:id/pickup` | |
| Site | `/checkout/`, `/orders/` × 2 locales | `noindex`; no money arithmetic in the browser |

Gate: `prove-cart.sql` asserts nine behaviours including the two that would cost
real money — a client-set price and a retried checkout.

**Carried forward:** configurable pricing rules and promo codes with redemption
counters land in Response 8, which is also where the small-order fee and
commission stop being constants.

### 1f. Response 8 delivered — vendor order ops

| Item | Where | Note |
|---|---|---|
| Accept window | `accept_by` + `undal_stamp_accept_by()` | 2 minutes, stamped on insert |
| Late order sweep | `undal.expire_unaccepted_orders()` | service-role only; cancels as `vendor_device_unreachable` |
| Prep latch | `undal.guard_prep_minutes()` | no prep time before acceptance; downward corrections only while cooking |
| Recorded correction | `undal.record_prep_change()` | writes `prep X -> Y min: reason` to history |
| Vendor moves | `undal.vendor_transition_order()` | re-checks store ownership and the accept deadline |
| Prep reliability | `undal.vendor_prep_stats()` | on-time ÷ total, measured from `confirmed`; null under 5 preps |
| API | `GET /vendor/orders`, `…/:id`, `…/:id/prep`, `POST …/accept|start|ready`, `PATCH …/prep`, `POST /vendor/orders/prep/step`, `GET /vendor/stores/:id/prep-stats` | |
| Site | `/vendor/orders/` × 2 locales | the V3 countdown: 7.36:1 warning pair, tabular digits, no transition, one timer |

Gate: `prove-vendor-ops.sql` asserts fourteen database behaviours, and two of
them caught defects in this response's own migration.

**Carried forward:** Response 9's ranker reads `vendor_prep_stats()` as stage 3
(prep reliability, weight 0.15). The function is defined here, deliberately,
because a ranker that back-fills it would get the definition wrong.

### 1g. Response 9 delivered — Brain v1

| Item | Where | Note |
|---|---|---|
| Ten-stage evidence | `undal.brain_store_signals()` | every stage input in one round trip |
| Category medians | `undal.brain_category_stats()` | `percentile_cont`, so an even count does not pick a side |
| Interaction ledger | `undal.undal_interactions` + `RLS` | own rows only; eight event kinds |
| Affinity | `undal.brain_interaction_scores()` | brief's weights, 30-day linear decay, saturate at 5, clamp at 0 |
| Zone detection | `undal.point_in_ring()`, `undal.zone_for_point()` | ray casting over `undal_geofence_zones`; platform-wide fallback |
| Tunable weights | `undal.brain_weights()` + `undal_pricing_rules` | an invalid stored table is ignored, not half-applied |
| ETA | `shared-math/src/eta.ts` | confidence → range; a vendor promise replaces the estimate |
| Explanations | `GET /brain/explain/:id` | the same scoring function the list uses |
| API | `POST /brain/interactions`, `GET /brain/eta`, `GET /brain/explain/:id` | |
| Catalogue | `listStores` now feeds real evidence | `rankScore` is no longer always 0 |

Gate: `prove-brain.sql` asserts nineteen database behaviours. The ranker's
formulas stay in `shared-math` (112 tests) so a weight change is a reviewed diff,
not a SQL edit.

**Deliberately unchanged:** the geo stage still decays over 10 km, because the
brief's table and its worked Example D both say so. The 8 km fare-quoting horizon
is a delivery rule, not a ranking rule; the apparent disagreement is recorded in
`README.md` §7 rather than resolved by editing the spec.

### 1h. Response 10 delivered — Realtime & presence

| Item | Where | Note |
|---|---|---|
| 2 s detector | `shared-math/advancePresence` (**called for the first time**) | the rule has existed since Response 2; nothing called it |
| Presence write path | `workers/realtime/services/presence.ts` | a heartbeat *writes* `online`; recomputing from the stamp would mark a live vendor dead on the beat that proves otherwise |
| 2 s sweep | `undal.sweep_presence(now)` | returns only rows that *change*, so a quiet minute is an empty result |
| Sweep + write in one | `undal.apply_presence_sweep(now)` | separate so the decision is inspectable without the write |
| Prompt bookkeeping | `undal_presence.prompted_at`, `disconnected_at` | one prompt per disconnect, not one per tick |
| 5 min → offline | same sweep | `purge_location = true` |
| D1 purge | `TRACKING` binding → `POST /tracking/offline` | a failed purge is reported, never silent; tracking's own 1 h sweep is the backstop |
| Check-in prompt | `NOTIFICATIONS` binding → `POST /send` | **data-only**, no `notification` field |
| 2 min watchdog | `undal.vendor_watchdog(now)` | recomputed from evidence each tick, so a check-in at 1:59 saves the order |
| Auto-cancel | `undal.run_vendor_watchdog(now)` | `vendor_device_unreachable` + an audit row carrying the evidence |
| Cron | `workers/realtime` `[triggers] crons = ["* * * * *"]` | the only `[triggers]` block in the platform |
| Manual tick | `POST /watchdog/tick` | `X-Cron-Secret`, bounded `now`, optional `?explain=1` |
| API | 4 presence routes + `/watchdog/tick` + `/health` | `03-api-contracts` §4.1 |

Gate: `prove-realtime.sql` asserts twelve database behaviours, including the two
that matter most — **119 s pings where 121 s cancels**, and a second tick is a
no-op with no duplicate history row. `workers/realtime/test/realtime.test.ts` (42)
asserts the seam: the sweep runs *before* the watchdog reads, so a vendor who
reconnected this tick is `online` by the time the order is judged.

**Two numbers, one source.** The deadlines live in `shared-math/lifecycle.ts`
*and* are transcribed into `0164`'s SQL, because the cron path must not need a
TypeScript deployment to enforce them. Two implementations of one rule is a
smell; `crossCheck()` (exposed via `?explain=1`) and `prove-realtime.sql` §5 make
them a contract, and the tick names any disagreement instead of hiding it.

**Carried forward:** `undal.expire_unaccepted_orders()` (Response 8) still has no
caller. It belongs on this tick, but adding it here would put Response 11's
dispatch accept-window on a Worker that does not own the accept window. It lands
with dispatch in Response 11. Response 12 replaces the `NOTIFICATIONS` stub
contract with the real FCM signer; this response only requires `POST /send`.

### 1i. Response 11 delivered — Dispatch

| Item | Where | Note |
|---|---|---|
| Rider scoring | `shared-math/src/dispatch.ts` `rankRiders()` | minutes, not kilometres; radius excludes, never depresses |
| Reject guard | `hasAlternativeRider()` + `undal.reject_offer()` | zone count **or** another rider ≥ 0.5 |
| Offer hand-off | `nextOfferCandidate()` | expired moves to the *next* rider, not back to the top |
| Assignment | `undal.offer_order_to_rider()` / `accept_offer()` / `reject_offer()` | one live offer per order, by partial unique index |
| Offer sweep | `undal.expire_stale_offers()` + `POST /offers/sweep` | on realtime's minute tick; returns `needsRedispatch` |
| Batching | `planBatches()` | marginal ≤15% detour; capacity breaks to a second batch |
| Supply | `undal.zone_dispatch_supply()` | one query; `locked` riders excluded, no-position riders excluded |
| QR pickup | `undal.verify_pickup()` | single-use, hash never leaves the Worker, four distinct codes |
| Delivery | `undal.complete_delivery()` | 7 ledger rows, COD purse, rider released |
| Accept window wired | `expire_unaccepted_orders()` on the tick | Response 8's promise, kept |
| API | 8 routes, `03-api-contracts` §6.1 | |

Gate: `prove-dispatch.sql` asserts 9 groups of behaviours. Two of them found real
defects in the schema while being written:

1. **`undal_ledger_sale_once` was one column too strict.** It was
   `(order_id, kind)`, which rejects the second `small_fee_share` row that §2.4
   *requires* — the 25 BDT fee is split vendor/rider/platform. Widened to
   `(order_id, kind, owner_uid)`: the double-tap guard survives, the split is
   admitted.
2. **`undal_dispatch_events` had no `rider_uid`.** It was named for orders and
   indexed on `order_id`; the coarse position mirror has no order. Added, with a
   partial index, because dispatch needs one query for forty riders and D1 is not
   reachable from Postgres.

**A third finding was mine, not the schema's:** `picked_up → delivered` is not an
edge in §4.1's machine. `complete_delivery()` walks the rider through `on_the_way`
first, through `transition_order()`, rather than refusing a legitimate delivery
over a step nobody watched.

**Deliberately unchanged:** `VEHICLE_RADIUS_KM` and `VEHICLE_BATCH_CAPACITY` come
from `fare.ts` (Response 2) and were not re-declared here; a second copy of
"motorbike carries 3" is how a platform ends up with two answers.

**Carried forward:** `POST /assign` is called by `core` when a vendor marks an
order `ready` — that wiring lands with the rider app in Response 14, because until
a rider can see an offer there is nothing to accept. Response 13's tracking Worker
starts writing the `rider_position` mirror this response reads.

### 1j. Response 12 delivered — Notifications

| Item | Where | Note |
|---|---|---|
| Service-account signer | `shared-edge/src/fcm.ts` | RS256 JWT → OAuth2 token, cached, one in-flight renewal |
| Message shape | `shared-edge/src/fcm-send.ts` `buildMessage()` | **data-only**, 13 types, per-type TTL/priority |
| Retry policy | `classifyError()` + `sendMessage()` | 3 attempts, 250/500 ms; 404 → delete with **no** retry |
| One phone, one account | `0166` partial unique index + `undal.register_push_token()` | 0154's `(uid, token)` key allowed a shared handset to double-deliver |
| Sign-out | `undal.forget_push_token()` | own token for a user, any token for the platform |
| Delivery record | `undal.undal_notifications` + `undal.record_notification()` | append-only, `status ∈ sent/unregistered/failed`, no client write grant |
| Targets | `undal.push_targets()` / `undal.broadcast_targets()` | 60-day freshness cutoff; broadcast is service-role only |
| Worker | `workers/notifications/` | 8 routes, `03-api-contracts` §5.1 |
| Secret naming | `UNDAL_INTERNAL_SECRET` everywhere | the R11 rename indirection is gone |

Three findings, all of them about the *delivery* half rather than the crypto:

1. **`(uid, token)` was the wrong key.** A device token belongs to the installation,
   not the account. The same phone signing in as A then B produced two rows, and
   every push for A still landed on B's pocket. 0166 adds a partial unique index on
   `token` alone and `register_push_token()` moves it. The proof's first group is
   this exact sequence, because it is the kind of bug that reads fine in review.
2. **`{ messageId }` cannot answer the question it appears to answer.** §5's
   contract implied one device per user. An account has a phone and a tablet; the
   result is a tally with `ok = delivered > 0`, so a wiped tablet cannot make a live
   phone look broken. `delivered: 0` stays a **200**.
3. **A route guarded only by a service binding is guarded by nothing.** `/send` now
   requires `UNDAL_INTERNAL_SECRET`, and — the part that would have shipped broken —
   both existing callers (`dispatch`'s offer push, `realtime`'s check-in prompt) had
   to start *sending* it. They were calling `/send` without a header, which would
   have been a silent 403 on every offer notification.

**Deliberately not done:** no idempotency key on `/send`. A duplicate push is a
nuisance; suppressing a genuine one is a lost order, and the delivery record makes a
duplicate visible afterwards. No client-side dedupe either — that is the app's job
in Response 14, where it can see the `orderId` it already rendered.

**Carried forward:** `core` sends `order_placed`/`cancelled` and `dispatch` sends
`dispatch_offer`/`rider_assigned` only where the plumbing exists; the Android FCM
client that receives these lands in Response 14. `GET /tokens` exists for the
settings screen in Response 13's web app.

### 1k. Response 13 delivered — Tracking

| Item | Where | Note |
|---|---|---|
| Delta rule | `shared-edge/src/geo.ts` `shouldStore()` | five reasons; 100 m, 120 s heartbeat, assignment change, `force`, first fix |
| Plausibility | `checkPlausibility()` | 45 m/s ceiling; a GPS→cell handover cannot move the dot 4 km |
| Statements | `workers/tracking/src/d1.ts` | **SQL as a value**; the same strings run against D1 in production and `node:sqlite` in CI |
| Worker | `workers/tracking/` | 8 routes + `scheduled()`, `03` §7.1, `10-as-built.md` §4 |
| Shift lifecycle | `0167` `start_rider_shift()` / `end_rider_shift()` | three rows move together: shift, rider, presence |
| The mirror | `0167` `mirror_rider_position()` / `clear_rider_position()` | ten-minute throttle; dispatch cannot query D1 |
| Instant purge | `purge()` | D1 → Postgres mirror → session, in that order |
| Hourly sweep | `sweep()` on `[triggers] crons = ["0 * * * *"]` | stale locations, ghost sessions, seven-day event prune |

Three findings. The first is the reason the proof file exists in the shape it does.

1. **A plpgsql body is not validated when it is created.** `end_rider_shift()` wrote
   `undal_presence.updated_at`, which is not a column — the table has
   `last_heartbeat_at`. The migration applied green, and would have failed on the
   first real Offline tap, in production, at night. `prove-tracking.sql` now
   *executes* every function rather than asserting it exists.
2. **The sweep cleared the wrong mirror.** It cleared Postgres positions only for
   *ghost* sessions — sessions with no location — which is precisely the set that
   has no position to clear. A rider parked with the app open for an hour kept a
   live-looking pin in `undal_dispatch_events` after their D1 row was deleted, so
   dispatch would offer them an order against a position nothing was updating. The
   stale-location set is now named before the delete and cleared too.
3. **A position is not availability.** `zone_dispatch_supply()` joins the mirror to
   `undal_riders.status`, so an offline rider with a fresh mirror fix is still
   invisible to dispatch. The proof asserts both halves, because the naive version
   of the mirror would have made the second half false.

**Deliberately not done:** no WebSocket. The free tier has no Durable Object budget
for it and the brief's contract is a 2 s poll (`04` §5.2), which is what Response 14
implements. No per-rider sharding either — one row per rider is the whole reason a
fleet fits in 100,000 writes a day.

**Carried forward:** `hybrid-core` (Response 14) polls `GET /tracking/order/:id`
every 2 s and fans out to Customer/Vendor/Admin. `dispatch`'s "order delivered"
path should call `clear_rider_position()`; today it relies on the rider's next
Offline tap, which is correct but leaves a pin for at most one shift.

### 1l. Response 14 delivered — Hybrid-core

| Item | Where | Note |
|---|---|---|
| Fan-out policy | `shared-config/src/fanout.ts` | `Record<OrderStatus, …>` — a new status with no decision is a compile error |
| Bridge | `workers/hybrid-core/src/services/bridge.ts` | the plan, the delivery loop, the order read, the purge |
| Routes | `routes/sync.ts` | `/sync/order`, `/sync/presence`, `/sync/purge`, `/sync/tick` |
| Vocabulary | `shared-types/src/notification.ts` | moved out of `shared-edge`; `shared-config` must not depend on the Worker kernel |
| Order number | `0168` `next_order_number()` + `undal_order_counters` counter | `UND-YYYY-NNNNNN`; a sequence cannot restart on 1 January |
| Platform purge | `tracking`'s `POST /tracking/purge` | the bridge acts on somebody else, and the rider route takes its uid from a token |

Four findings.

1. **The payload addressed a column that did not exist.** `orderNumber` is in the
   fan-out data because a locked phone cannot fetch one, and `undal_orders` had only
   a uuid. Nobody says "the order ending f3a2" at a counter. 0168 adds the number,
   the per-year counter, and a backfill that keeps old rows chronological.
2. **`shared-config` cannot import `shared-edge`.** The notification vocabulary was
   re-exported from the Worker kernel, so the product-policy package would have had
   to depend on the kernel to see it. It moved to `shared-types`, which both already
   depend on — the dependency graph was the reviewer.
3. **`purgeRider` was written against a route that cannot be called.** The rider-facing
   `/tracking/offline` derives the uid from a verified token, so a Worker presenting
   a secret cannot use it. `tracking` gained `POST /tracking/purge` rather than the
   rider route being weakened to trust a body.
4. **A cron of two seconds is not expressible.** Cloudflare's free-plan minimum is
   one minute. The 2 s cadence the customer's map promises is the *client's* poll of
   `GET /tracking/order/:id`, which costs this Worker nothing; the cron is the
   minute-scale sweep that keeps maps warm and reports its own cost.

5. **CI found what my sandbox did not.** I ran three proofs locally and pushed;
   the run failed in `prove-rls.sql` because **four existing proofs insert orders
   with no number at all**, and 0168's first draft left the column defaulted to `''`
   — so every one of them collided on the unique index. The schema was the bug: a
   column where "give this order a number" is *optional* produces exactly that, and
   it would have surfaced in production the first time any path other than checkout
   inserted an order. A `before insert` trigger now numbers every order that arrives
   without one, and keeps a number that a caller supplied (a restore must not be
   renumbered). `prove-bridge.sql` asserts both.

   The lesson is the smaller one: run **all** the proofs, not the new one. The
   per-file proofs are fast precisely because they are independent, which makes it
   easy to check the one you touched.

**Deliberately not done:** no "last notified" column. Suppression needs state that can
be wrong after a crash, and the failure it introduces — a cancelled order whose
cancellation nobody heard — is the worst outcome the platform has.

**Carried forward:** `POST /assign` wiring lands with Response 15's rider app, per
R11's note. (`next_order_number()` turned out not to need a caller: 0168's
`before insert` trigger numbers every order, which is the fix that survived — see
finding 5.)

### 1m. Response 15 delivered — Rider app (Android) + the `/assign` wire

| Item | Where | Note |
|---|---|---|
| Module | `undal/android/` | one module, three flavours; Kotlin 2.0.21, AGP 8.7.3, Compose BOM 2024.12.01 |
| Money | `core/Money.kt` | `Money(Long poisha)`, `FareBreakdown.checkSums()`, `৳` with no separator |
| Countdown | `core/Countdown.kt` | server expiry, rounds **up**, urgent at one third, 250 ms frames |
| Reasons | `core/RejectReason.kt` | the four codes dispatch accepts; both languages |
| Client | `net/Api.kt` | suspend token provider, one forced refresh on 401, envelope `code` |
| Rider API | `rider/data/RiderApi.kt` | `RiderApiContract` so the ViewModels are testable without OkHttp |
| R2 shift | `rider/shift/` | online/offline/end-shift; a failed offline renders **online** |
| R3 offer | `rider/offer/` | 60 s card, reason sheet, "another rider must be available" card |
| Dispatch wire | `workers/core/src/services/dispatch.ts` | `ready` → `POST /assign`, four classified outcomes |
| Vendor board | `vendor-orders.ts` `decorate()` | now carries `orderNumber` |
| Tests | `app/src/test`, `app/src/testRider` | money, countdown, timestamp, theme tokens, both ViewModels; 8 + 5 TS tests |

Five findings.

1. **A transition that succeeds must not be undone by its consequence.** `ready`
   commits, then dispatch may be down, have no riders, or be deployed without a
   secret. All four outcomes are reported in the body as `dispatched`, and the request
   still returns 200 — because a 500 makes a cook tap again, and the second tap is a
   no-op transition.
2. **AGP compiles `src/main/java`, not `src/main/kotlin`.** Without an explicit
   `kotlin.srcDir`, the whole package tree is outside the compilation and the test run
   is green against nothing. It is one line, and its absence is invisible.
3. **Kotlin 2.0 needs the Compose compiler plugin, pinned to the Kotlin version.**
   Without it the build fails outright; with a mismatched version it fails on a hash.
   The version is declared once, in the root `plugins {}`, next to Kotlin's.
4. **`java.time` is the wrong dependency for code that must also run in a JVM test.**
   `parseIsoMillis` is hand-rolled and `TimestampTest` covers leap days, the 1900
   century rule, `.5` as 500 ms and nanosecond truncation — the cases a naive parser
   gets wrong once and silently.
5. **A duplicated constant is only acceptable when a test compares it.** The rider's
   `#1F3C31` exists in CSS and in Kotlin; `ThemeTokensTest` parses
   `packages/shared-ui/src/tokens.css` and fails if the two disagree, then recomputes
   the 12.01:1 contrast rather than quoting it.

6. **There is no JDK in this sandbox, so CI *is* the compiler — and that changes the
   shape of the work.** The first push went red six times, each for one real reason:
   `remember` called from `onCreate`; eight components destructured out of a `List`
   (which has five); a trailing lambda binding to the *last* parameter, so
   `api { offer }` was silently supplying the reject callback; a `RejectResponse`
   fixture naming a field that had been renamed; a test clock that was a *constant*,
   so the ticker never terminated and every offer test timed out after a minute; and
   `advanceTimeBy`'s exclusive boundary, which leaves the frame due at 41 s pending.

   Two of those are the kind a compiler catches in a second and a review cannot catch
   at all. The response is not "be more careful": GitHub's job logs and artifacts both
   redirect to a blob host this environment cannot reach, so the job now *annotates*
   its own `e:` diagnostics and lint errors, and uploads its reports — a red build that
   cannot be read is a gate that gets disabled. Every fix after the first round came
   from an annotation, not from a guess.

**Deliberately not done:** no active-delivery screen (R4), no COD lock (R6), no earnings
(R5). Each reads an endpoint that does not exist yet — `POST /pickup/verify` is there,
but the slide-to-deliver flow around it is Response 16's, and a tab showing a mock of
it is the one thing the brief forbids.

**Carried forward:** `dispatch`'s delivered path should call `clear_rider_position()`
(still open from R14); the Android release keystore and the Play tracks land in
Response 27.

### 1n. Response 16 delivered — Vendor app (Android) + the statement

| Item | Where | Note |
|---|---|---|
| Flavour | `android/app/src/vendor/` | own `MainActivity`, `AppContainer`, manifest; one core origin |
| V3 board | `vendor/board/BoardViewModel.kt` | countdown from the server's `secondsToAccept`; expired rows stay |
| V4 prep | `vendor/board/PrepViewModel.kt` | `POST /prep/step` for the arithmetic, bounds from the server |
| V2 menu | `vendor/menu/MenuViewModel.kt` | sold-out switch is optimistic **and reverted** on refusal |
| V6 hours | `main/core/Hours.kt`, `vendor/profile/` | verdict while typing, pinned to `validateSchedule()` |
| Statement | `workers/core/src/services/invoices.ts` | sums `undal_ledger`, hands it to `buildVendorInvoice` |
| API | `vendor/data/VendorApi.kt` | every field name read from the Worker, not guessed |
| Tests | `src/test`, `src/testVendor` | `Duration`, `Hours`, board, prep, menu, profile, statement; 30 TS |
| Proof | `Undal Android` `47393228670` | both flavours built, tested, linted, and each report's classes asserted |

**The countdown is the server's.** `decorate()` already computed `secondsToAccept` from
`accept_by` in Response 8; the app decrements a local copy once a second and never
consults the device clock. A phone four minutes fast would otherwise lose an order it
could still take, and one four minutes slow would tap *Accept* into a 409. The bar is
ink on warning (7.36:1), tabular and unanimated, repeated in the app bar because a cook
looks at the top of the phone. At `0:00` the row **stays**, greyed, and states
`cancelled / VENDOR_DEVICE_UNREACHABLE` — a row that vanished is a cook who cannot tell
whether the customer or the network was at fault.

**Two backend gaps the screens exposed, both closed here.**

1. `PATCH /vendor/stores/:id` *replaces* `categoryIds`, and nothing returned them. The
   Shop screen would have shown an empty field and wiped the taxonomy on the first save
   of a phone number. `GET /vendor/stores/:id` now carries `categories`, in the vendor's
   chosen order, skipping links whose category was deleted.
2. `undal_invoices` existed since 0154 with no route. The Money tab reads
   `GET /vendor/stores/:id/statement?date=<Saturday>`: the service sums four ledger kinds
   (`sale`, `commission`, `tax`, `small_fee_share`, plus `adjustment`), ignores the
   rider's and the platform's, and passes the totals to `buildVendorInvoice` — so there
   is still exactly **one** implementation of what a vendor is owed. The response carries
   `residualPoisha`, and the app refuses to render a statement whose residual is not
   zero: a wrong payout figure is money, not a layout bug.

**Runs:** `Undal CI` `47393228516` ✅ · `Undal Android` `47393228670` ✅ · repo-wide
`CI` `47393228806` ✅ — secret scan and all nineteen quality jobs; the deferred
`Quality (main-site)` job was not waited on, per the standing instruction.

**Four bugs the Kotlin tests found on their first execution**, which is why they exist:

1. `Hours.openMinutes` dropped the `+ to` term, so a kitchen open 22:00–02:00 was
   credited two hours instead of four and told its evening was too short to go live.
   It now ports `dayWindow()` exactly.
2. `Hours.verdict` added `&& broken.isEmpty()` to the server's rule. A vendor with six
   good days and one typo would have been told to stay offline while the Worker would
   have approved them. Validity now tracks the server's count alone.
3. The board's ticker decremented *before* its first delay, so a fresh 2:00 window
   rendered as 1:59 in the frame it arrived.
4. An order arriving with `localSeconds == 0` kept `expired = false` and offered Accept
   on an order already cancelled.

**Three findings.**

1. **`mostRecentSaturday()` was wrong in a way only a timezone test catches.** It
   truncated the instant to the UTC date *before* adding the +6 offset, so a statement
   opened at 02:00 Saturday in Dhaka was dated the previous week. The fix applies the
   offset to the instant; the test asserts the Dhaka-midnight rollover by name.
2. **The file-size gate was not scanning the Android tree.** 3,300 lines of Kotlin —
   the largest hand-written part of the repository — sat outside a budget that claims to
   cover it. `SCAN_ROOTS` now includes `android`, and 41 Kotlin files are checked.
3. **The Android workflow was rider-hardcoded** through six steps. Test, lint, debug,
   signed release, signing verification, upload and the proof step now loop the shipped
   flavours, and each flavour's report must name its own classes: the failure mode this
   step exists for is a job that goes green having compiled nothing.

**Deliberately not done:** no QR pickup screen (V5) — the rider's slide-to-deliver
is Response 17's counterpart and a vendor-side camera pointed at nothing is the mock the
brief forbids. No `customer` APK: it has no launcher yet.

**Carried forward:** `dispatch`'s delivered path should call `clear_rider_position()`
(open since R14); the release keystore and Play tracks land in Response 27; the statement
PDF (`pdf_url`, `pdf_public_id`) is Response 12's admin tooling, not this screen.

### 1o. Response 17 delivered — Customer app (Android) + order detail + reviews

| Item | Where | Note |
|---|---|---|
| Flavour | `android/app/src/customer/` | own `MainActivity`, `AppContainer`; **two** origins (`core`, `tracking`) |
| C1–C3 browse | `customer/browse/BrowseRules.kt` | ranked list, closed shops dimmed not hidden, two empty states |
| C4/C6 cart | `customer/cart/CartState.kt` | optimistic quantity, server's blocker, stale banner keeps the total |
| C7 checkout | `customer/cart/CheckoutState.kt` | COD default; address, closed shop and expired quote are three sentences |
| C8 tracking | `customer/orders/TrackView.kt` | 2 s rider silence, 2 min vendor silence, cancellation names the cause |
| C9/C10 history | `customer/orders/HistoryView.kt` | live pinned above past; review prompt on the card |
| C11/C12 you | `customer/AddressScreen.kt`, `GET /inbox` | pin mandatory; inbox grouped server-side |
| Detail | `workers/core/src/services/order-detail.ts` | `OrderDetailSchema`, finally produced |
| Reviews | `0169_undal_reviews.sql`, `services/reviews.ts` | recomputed rating, guard trigger, `security definer` |
| Inbox | `workers/core/src/services/inbox.ts` | order history, **not** the FCM delivery log |
| Tests | `src/testCustomer`, 29 TS | six classes named in `undal-android.yml` |
| Proof | `prove-reviews.sql` | guard, ownership, roll-up, rounding, rider, vendor guard |

**`OrderDetailSchema` was unreachable for fourteen responses.** `GET /orders/:id` answered
the raw `OrderRow` that `ORDER_COLUMNS` selects — a vendor's column list, which
deliberately withholds commission and also happens to omit the order number, the rider and
the promise. `ORDER_DETAIL_COLUMNS` is the customer's own order and carries all three.
Three decisions are worth the space: the rider's phone is `null` until `picked_up` and is
not even **read** before then; the ETA counts down while cooking and answers `null` from
`ready` on, because the road belongs to the tracking Worker; and a
`vendor_device_unreachable` cancellation says the kitchen could not be reached, rather
than blaming a shop that never saw the order.

**The rating is recomputed, never incremented.** `avg_rating` had been 0.00 for every shop
since 0154 — the table existed, no route wrote to it, and every Brain ranking sorted by a
constant that nobody noticed because a constant sorts *consistently*. `+1` on an average
drifts permanently the first time a review is deleted, and there is no way afterwards to
say which review is missing; the trigger recounts instead, so deletion is self-healing.
`security definer` is not a shortcut here: 0158 forbids a vendor writing their own rating,
and a customer reviewing a shop must still move it. The guard trigger rewrites
`store_id`/`rider_id` from the order, so a customer cannot aim a review at a rival.

**The inbox is not the notification log.** `undal_notifications` is an FCM delivery record
— a message id, an attempt count, a 300-character error body. It has no title and no body,
because it was built to answer "is this phone reachable", so a screen rendered from it
would have invented its words — the one thing this platform does not do. `GET /inbox`
reads `undal_order_status_history`, which is the same events with a timestamp and a
cause, and composes the sentence server-side so the inbox and the tracking screen cannot
describe one event two ways.

### 1p. Response 20 delivered — the operator's desk (A4–A7)

| Piece | Where | What it locks in |
|---|---|---|
| Pricing | `0172`, `services/admin-ops-desk.ts` | eleven keys, `source` = rule/paused/default, preview writes nothing |
| Fares | `services/checkout.ts` | the quote reads `fare.base_bdt` and `fare.surge_cap` every time |
| Moderation | `admin_kyc_queue`, `admin_menu_flags` | oldest-first KYC, zero-price and big-change items |
| Cash | `cod_outstanding`, `decide_remittance` | a rider holding cash cannot start a shift |
| Cases | `open_dispute`, `resolve_dispute` | forward-only, note required, refund settles the open case |
| Promos | `save_promo`, `promo_discount` | 1–60%, a ceiling, `least(pct, cap, subtotal)` |
| Tests | 38 desk + 10 fare + 15 page | units, load order, PostgREST string coercion |
| Proof | `prove-admin-ops.sql` | eight sections, run in `undal-ci.yml` |

**A5's screen is decoration unless the checkout reads it**, and that was the actual defect
this response found: `priceCheckout` had `baseFareBdt ?? 20` compiled into it, so a rule
saved from the panel changed nothing a customer paid. It now asks `undal.setting_number`
for both fare keys on every quote and passes the cap into `quoteFare`.

**The compiled surge cap never binds.** Writing the test for that read showed that 2.2 is
exactly `surgeMultiplierFor`'s maximum, so *raising* the cap is a no-op and only tightening
it moves a fare. Recorded in `10` §10 and pinned by a test, because a preview that shows a
raised cap costing customers more would be lying to the operator who sets it.

### 1q. Response 21 delivered — Brain v2

| Piece | Where | What it locks in |
|---|---|---|
| Supply | `0173`, `brain-v2.ts` | rider-equivalents, so a busy fleet is a shortage |
| Zones | `zone_supply(_for_point)` | the store's fence; `null` for an unfenced order |
| Weather | `undal_weather_readings`, `weather_now()` | a reading with an age; future is not evidence |
| Quotes | `services/checkout.ts` | the zone decides the surge, not the client |
| ETA | `routes/brain.ts` | prep and delivery fee describe the same sky |
| Nudges | `nudge_candidates`, `nudge_plan` | five facts, one card each, at most three |
| Tests | 31 math · 19 service · 16 routes | units, coercion, degraded paths |
| Proof | `prove-brain-v2.sql` | eight sections, in `undal-ci.yml` |

**The defect this round existed for:** surge had a formula and no inputs.
`quoteDelivery` accepted `activeOrdersInZone` and every caller left it at zero, so no
fare ever surged — and a client that *did* send counts could talk its own price down.
**Found by the proof:** `weather_now()` never filtered on `expires_at`, so an afternoon
storm was still being charged at midnight.

### 1r. Response 22 delivered — the rider's COD declaration

| Piece | Where | What it locks in |
|---|---|---|
| Declaration | `submit_remittance` | amount, proof, sender; one per shift, open ones only |
| Shortfall | `remittance_shortfall`, `cod_account` | owed − sent, computed never written |
| Correction | `adjust_remittance` | pending only; both sides in the audit log |
| Decision | `decide_remittance` | a short claim cannot be approved |
| Queue | `admin_remittances` | oldest first, `shortfallPoisha` and `waitedSeconds` on every row |
| Routes | `/me/cod*` | the session's own uid, never a body field |
| Proof | `prove-cod-remittance.sql` | eight sections, in `undal-ci.yml` |

**The loop this round closed:** `0172` could approve a COD remittance and no rider could
file one, so the lock screen had a button with nothing behind it. **Two defects the proof
found:** a unique index on `shift_id` let a rejected declaration hold the slot forever
(now partial), and `cod_outstanding` counted a *rejected* claim as cash still claimed.

### 1s. Response 23 delivered — invoices

| Piece | Where | What it locks in |
|---|---|---|
| The week | `invoicePeriodFor` (R3), enforced by `0175` | a rider week ends Thursday, a vendor Friday |
| The totals | `invoice_totals` | summed from `undal_ledger`, never supplied by the Worker |
| Issuing | `issue_invoice`, `invoices_due` | one live invoice per owner + kind + week + store |
| The run | `POST /admin/invoices/issue` | everyone with activity; a repeat reports `skipped` |
| The machine | `decide_invoice` | `paid` only from `verified`; a negative net cannot be paid |
| The document | `attach_invoice_document` | our folder only; replaceable until paid |
| Proof | `prove-invoices.sql` | eight sections, in `undal-ci.yml` |

**The defect this round exists for:** `undal_invoices` has had a status column since
`0154` and no writer. **A definition settled, not duplicated:** `invoicePeriodFor` ends a
week the day *before* issue, and the first draft enforced the opposite.


### 1t. Response 24 delivered — the gateway

| Piece | Where | What it locks in |
|---|---|---|
| The table | `GATEWAY_ROUTES` | prefix → Worker, whole segments only |
| Redirect | `ANY /route/*` | 307, no call to the target, method and body kept |
| Proxy | `ANY /compat/*` | streamed body, rewritten error, `UPSTREAM_DOWN` + `Retry-After: 5` |
| Compat | `X-BSDC-Compat: 1` | bare token → `Bearer`; only errors translated |
| Switch · kernel | `UNDAL_HYBRID_DOMAIN`, `RouteOptions.anonymous` | one secret moves every host; a token carried, never verified |

**The defect this round exists for:** nine Workers, nine domains, and no path from a
legacy BSDC client to any of them — `hybrid.api` was a row in `03` §11 with no Worker
behind it. **The fail-safe is where it can be observed:** `/route/*` answers without
calling the target, so a `503` there is a probe dressed as a redirect.

## 3. Acceptance gates (every build response)

1. `undal-ci.yml` green (file-size, typecheck, lint, tests, DB prove, licence).
2. No mock/seed/placeholder (grep gate: `mock|seed|placeholder|TODO.*fake` fails CI).
3. Empty states verified (fresh-DB queries return `[]`, UI renders copy).
4. Math/state-machine tests pass with `04` §7 worked examples.
5. No file >700 lines. No secret in client bundle. No paid dependency.
6. Footer: Response Number · Files Delivered · Commit/CI-CD Status.

---

*Response 24 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
