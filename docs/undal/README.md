# UNDAL — Master Architecture & Execution Blueprint (Response 1 of 30)

> **Undal** — standalone, real-time, on-demand multi-vendor food, home-kitchen
> and grocery delivery & pickup platform. Primarily **Cash on Delivery (COD)**,
> **bKash / Nagad / Bank** payout & remittance workflows, **100% free-tier
> serverless** (`PASVL-1.0`: https://github.com/bsdc-info-bd/PASVL_LOSDA).
>
> Ecosystem: **BSDC** (`https://github.com/bsdc-info-bd/bsdc`).
> Public site: `undal.bsdc.info.bd` · Admin: `admin.undal.bsdc.info.bd`.

This folder is the **single source of truth** for Undal architecture. Every
implementation response (3–30) must conform to it. If a response contradicts
this blueprint, the blueprint wins — file an amendment here first, then code.

---

## 1. How to read this blueprint

| File | What it locks | Read when |
|---|---|---|
| `01-monorepo-layout.md` | Directory tree, per-file 700-line budget, module ownership, naming | Starting any build response |
| `02-data-architecture.md` | Supabase `undal_` schema + RLS, Cloudflare D1 ephemeral schema + purge lifecycle, media routing | Touching any table, policy, or location write |
| `03-api-contracts.md` | Exact contracts for 10 Workers + 2 Pages apps, edge budgets, auth, errors | Writing any endpoint or client call |
| `04-ai-math-statemachines.md` | 10-stage ranking, fare/SDR/weather/traffic/batching math, all state machines, invoice math | Writing any pricing, ranking, dispatch, or status logic |
| `05-cicd-secrets.md` | GitHub Actions matrix, signing, zero-CLI runbook, secrets checklist | Configuring CI, deploying, signing APK/AAB |
| `06-execution-roadmap.md` | Responses 3–30 scope, dependencies, acceptance gates | Planning the next build response |

Implementation artifacts that ship with this blueprint (not docs):

| Path | What it is |
|---|---|
| `supabase/migrations/0154_undal_schema.sql` | `undal` schema DDL — tables, enums, indexes, constraints |
| `supabase/migrations/0155_undal_rls.sql` | RLS policies + helper functions for every `undal_` table |
| `undal/workers/tracking/schema.sql` | Cloudflare D1 DDL for ephemeral rider tracking |
| `undal/README.md` | Undal monorepo root readme + quick-start (zero-CLI) |
| `.github/workflows/undal-ci.yml` | Undal CI — typecheck, lint, test, file-size gate, math tests |
| `.github/workflows/undal-deploy.yml` | Undal deploy — 10 Workers + 2 Pages via Wrangler |
| `.github/workflows/undal-android.yml` | Undal Android — debug APK always, signed APK/AAB on tag |
| `.github/workflows/undal-database.yml` | Undal DB — prove schema from nothing, then migrate production |

---

## 2. Non-negotiable constraints (from the master prompt)

1. **Zero local CLI.** The developer operates from an Android tablet via
   browser + GitHub Actions. No required local setup. All builds, tests,
   migrations, signed APKs/AABs, Worker and Pages deploys run in Actions.
2. **No CockroachDB, no TiDB/MySQL, no paid AI APIs, no paid SaaS add-ons.**
   Primary DB: shared BSDC **Supabase** (PostgreSQL + RLS + Edge Functions)
   with isolated `undal` schema. Ephemeral tracking: **Cloudflare D1** (free).
   Auth + push: shared BSDC **Firebase** (FCM v1 Service Account, data-only).
3. **Media:** public images → **imgbb** (`POST https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`,
   `key` in query, `base64` in body, persist returned URL to Supabase).
   Sensitive/private docs + Friday/Saturday PDF invoices (<1 MB) → **Cloudinary**
   unsigned preset via Actions Secrets.
4. **Zero mock/demo/seed/placeholder.** Empty states are first-class:
   "No vendors available in your area" — never fake arrays or fake math.
5. **≤700 lines per source file.** Every domain split into cohesive modules.
   CI enforces it (`undal-ci.yml` → `file-size` job). Docs in this folder are
   also held to ≤700 lines each.
6. **30-response cadence.** Responses 1–2 = planning (this blueprint + deep
   architecture). Responses 3–30 = 28 build responses. Every build response
   ends with Response Number, Files Delivered, Commit/CI-CD Status.

---

## 3. Topology at a glance

```
Clients
  ├─ Customer Web + Android (undal.bsdc.info.bd, Pages: undal-mn-bsdc)
  ├─ Vendor Web + Android (undal.bsdc.info.bd/vendor, Pages: undal-mn-bsdc)
  ├─ Rider Android-only (iOS → Web) (Pages: undal-mn-bsdc/rider)
  └─ Super Admin Web (admin.undal.bsdc.info.bd, Pages: undal-admin-bsdc)
        │  HTTPS + Firebase ID token (Bearer) + FCM data-only push
        ▼
10 Cloudflare Workers (free tier, <10 ms CPU, subrequest-conscious)
  1 core.api            catalog / stores / menus / carts / orders / checkout
  2 brain.api           AI Engine v1 — 10-stage ranking, ETA, interaction analyzer
  3 realtime.api        presence, 2 s offline detector, 2 min auto-cancel
  4 notifications.api   FCM v1 signer + data-only dispatcher
  5 dispatch.api        rider assignment, batching, accept/reject, QR verify
  6 tracking.api        100 m delta → D1, fan-out, instant purge
  7 hybrid-core.api     Supabase ↔ D1 ↔ Firebase bridge
  8 admin.api           RBAC, audit, geofence, pricing, KYC, invoices, disputes
  9 advanced-brain-ai   AI Engine v2 — fare optimizer, surge/weather, routing, nudges
 10 hybrid.api          edge routing & BSDC cross-domain gateway
        │
        ├─ Supabase Postgres (undal schema, RLS) — transactional truth
        ├─ Cloudflare D1 (undal-tracking) — ephemeral rider coordinates only
        ├─ Firebase Auth + FCM — identity + wake-up push
        ├─ imgbb (public images) · Cloudinary (private docs + PDF invoices)
        └─ OSRM/OSM — routing, distance, ETA (free, self-hosted-compatible)
```

Brand assets: `brand/undal/` (customer, partner/vendor, rider references).
Existing BSDC apps (`main-site/`, `admin-site/`, …) are **untouched** by Undal;
Undal lives under `undal/` + `docs/undal/` + `supabase/migrations/0154+` +
`.github/workflows/undal-*.yml` so the two systems can never collide.

---

## 4. Business rules locked by this blueprint

| Rule | Value |
|---|---|
| Small order fee (orders > 100 BDT) | Fixed **25 BDT**; rider 5 BDT + vendor 5 BDT + platform 15 BDT |
| Vendor commission | **15%** per order |
| Tax (vendor-side) | **5%** per order |
| Monthly listing fee | **0 BDT** |
| Customer ads / CPC | **None** — 10-stage organic performance ranking only |
| Rider bonus from tax share | **3%** on every order, funded from the 5% vendor tax (never from customer), split across motorbike (12 BDT/km) / bicycle (8 BDT/km) tiers |
| Motorbike | 12 BDT/km base, 4–10+ km radius, higher batching throughput |
| Bicycle | 8 BDT/km base, 3–4 km radius (food temperature) |
| SDR surge | `SDR = riders / max(1, orders)`; <0.5 → 1.5–2.2×; 0.5–1.0 → 1.2–1.4×; >1.0 → 1.0× |
| Weather premium | rain +20%, storm +40% (rider payout) |
| Traffic compensation | per-hour safeguard per 5 min of `traffic_delay_minutes` |
| Vendor prep time | smart default, `+`/`−` adjustable to **200 min** max |
| Offline detection | **2 s** without heartbeat → offline/disconnected + check-in prompt |
| Vendor unreachable | **2 min** → auto-cancel `VENDOR_DEVICE_UNREACHABLE` |
| COD shift lock | selfie (imgbb) + bKash TxID + screenshot(s) + sender number/name → Admin approval before resuming |
| Rider invoice | **Friday** — orders + bonuses − penalties → PDF (<1 MB) → Cloudinary → `PENDING`/`VERIFIED`/`PAID` |
| Vendor invoice | **Saturday** — gross − 15% commission − 5% tax − discounts/flash (e.g. 25%) → PDF → Cloudinary → same lifecycle |
| Onboarding | Customer: multi-step (Email/Pass, Phone+Pass, Google/GitHub/Yahoo OAuth) + location. Vendor: license/NID/TIN/BIN/bank proof + menu + 100+ categories + photos + OSM pin + ≥4 h/day, ≥5 days/week. Rider (Android-only): 18+, front camera selfie, bank/bKash/Nagad, OSM zone, vehicle docs. |

Full math, worked examples, and state machines: `04-ai-math-statemachines.md`.

---

## 5. Response cadence

- **Response 1 (this response):** Master Architecture & Execution Blueprint.
- **Response 2:** Deep architecture addendum — UX/screenshot analysis, exact
  Worker contracts (OpenAPI), state-machine diagrams, Actions workflows.
- **Responses 3–30:** 28 build responses (see `06-execution-roadmap.md`).
  Each ends with: Response Number · Files Delivered (count + paths) ·
  Commit / Merge & CI-CD Status.

---

## 6. What "done" means for Response 1

- [x] This blueprint + 5 companion docs (all ≤700 lines, CI-enforced).
- [x] `0154`/`0155` migrations + D1 schema committed (idempotent, RLS-on-every-table).
- [x] 4 Undal Actions workflows committed (CI, deploy, Android, database).
- [x] `undal/README.md` committed (zero-CLI quick-start).
- [x] CI green on `arena/df599c3e-bsdc` (see §7 for the runs).
- [x] Merged to `main` (fast-forward at the end of this response).

---

## 7. Commit / CI-CD Status

### Response 10 — Realtime & presence

- **Commit:** `7af0ff5`. **Undal CI ✅** (`47355964198`) — all four jobs, including
  the new `prove-realtime.sql` step. BSDC suites deferred to Response 30 per the
  operator's instruction.
- **Files:** new Worker `workers/realtime/` (env, deps, `services/presence.ts`,
  `services/watchdog.ts`, `routes/presence.ts`, `index.ts`, `wrangler.toml` with
  the platform's only `[triggers]` block); migration `0164`; `prove-realtime.sql`;
  `workers/realtime/test/realtime.test.ts` (42); both CI workflows; `shared-edge`
  gained an optional `scheduled()`, `CronContext`.
- **The clock is now real.** `shared-math/lifecycle.ts` has held `advancePresence()`
  and `watchVendor()` since Response 2 with 100% of their branches tested, and
  until this response no code called either. Every promise the platform makes about
  a quiet phone — 2 s, 5 min, 120 s — was arithmetic in a library.
- **Three decisions the brief does not spell out, taken and stated:**
  1. **A heartbeat is a write, not a ping, and it always wins.** The state is
     written as `online` unconditionally on a beat, not recomputed from the
     timestamp. Recomputing would let a 2.1 s network stall mark a *live* vendor
     disconnected on the very beat that proves otherwise.
  2. **The check-in prompt is raised once per disconnect, not once per tick.**
     `prompted_at` tracks it. A prompt every minute for five minutes is four
     notifications a vendor learns to ignore — and a vendor who mutes the platform
     has, in effect, cancelled every order they will ever receive.
  3. **The watchdog recomputes; it does not schedule.** Nothing queues a
     cancellation. Every tick re-derives the decision from the clock and the
     vendor's `undal_presence` row, so **a vendor who checks in at 1:59 saves the
     order** — an order that a timer set at 0:00 would kill at 2:00 with no way to
     un-kill it. This is asserted three ways: a unit test, a SQL proof
     (`prove-realtime.sql` §5, at 119 s vs 121 s), and
     `POST /watchdog/tick?explain=1`, which returns the database's decision and
     `shared-math`'s side by side and lists any disagreement.
- **The cron and the HTTP route are one function.** `scheduled()` calls
  `runTick()`, the same function `POST /watchdog/tick` calls. A second
  implementation would be a sweep that can cancel an order the other path would
  have saved.
- **Two things happen outside Postgres, and the tick owns them.** Going offline
  purges the rider's D1 row through the `TRACKING` binding; the first disconnect
  raises a **data-only** `checkin_prompt` through `NOTIFICATIONS`. Both are
  attempted and individually caught, so an unreachable binding cannot stop the
  cancels later in the same tick — and the report counts the failures instead of
  hiding them.
- **`POST /watchdog/tick` accepts a `now`, and bounds it.** Replaying a tick at a
  chosen instant is how the 119/121 boundary is demonstrated in production. The
  bound (60 min, configurable) exists because an unbounded `now` is the ability to
  cancel any order on the platform by claiming it is two minutes in the future.
- **Presence is read as of *now*, not as of the last sweep.** `GET /presence/:uid`
  derives the state from `last_heartbeat_at` and the caller's clock; answering from
  the stored row would be up to a minute stale, which is the difference between
  "they are coming" and "they left ten minutes ago".
- **Carried forward:** `expire_unaccepted_orders()` (Response 8's 2-minute accept
  window) still has no caller; this tick is where it belongs, and it lands with the
  dispatch Worker in Response 11 rather than being half-wired here. Response 12's
  notifications Worker replaces the `NOTIFICATIONS` binding's stub contract with
  the real FCM signer; this response only requires `POST /send`.

### Response 9 — Brain v1

- **Commit:** `9931d43`. **Undal CI ✅** (`47354155175`) — all four jobs, including
  the new `prove-brain.sql` step. BSDC suites deferred to Response 30.
- **Files:** migration `0163`; `prove-brain.sql`; `services/brain.ts`,
  `services/ranking.ts`; `routes/brain.ts`; `shared-math/src/eta.ts` (+20 tests);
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

#### What shipped

- **146 categories (20 top-level)**, seeded in `0157` and replay-safe. Bengali
  and English names are inserted together so they cannot drift. Admin CRUD in
  `/admin/categories` — with two rules the API enforces rather than trusting a
  form: a *slug* is immutable (it is the identifier that order history and
  analytics point at), and a category with vendors or children is **hidden, not
  deleted**.
- **Store onboarding** for restaurant, home kitchen and cloud kitchen:
  `POST /vendor/stores`, with the schedule verdict returned on the draft so a
  vendor sees what is wrong without losing what they typed.
- **KYC via Cloudinary, URLs only.** The browser posts the file straight to
  storage; the Worker mints a five-minute signature and later checks the URL's
  origin. Document bytes never enter a Worker request.
- **The 4 hour / 5 day rule**, evaluated in the browser, in the store service,
  and again at approval — and backed by a trigger so the API is not the only
  thing standing between a vendor and an approved store.

#### Defects the proofs caught

1. **A vendor could approve their own store.** The first version of
   `guard_store_status` keyed on `jwt_role() <> 'service_role'`. The claim is
   NULL on a direct psql session, so `NULL <> ...` is NULL, the AND chain
   collapsed, and the guard was skipped (as a 42883 from a missing function
   signature, which is what made it visible at all). Now the trigger asks
   `current_uid() is not null` — "is a signed-in user driving this?" — and
   `prove-store.sql` asserts the refusal.
2. **The guard then blocked the migration runner too**, because a superuser's
   role is also "not service_role". Same fix: the question is who signed in,
   not which role is absent.
3. **The category seed contained a cycle.** `dairy-egg` was both a top-level
   category and its own child. `0158`'s cycle guard rejected the seed on the
   first replay — the guard working, on data I had written by hand.
4. **The four proofs were not order-independent.** `prove-identity` and
   `prove-store` left fixtures behind, so `prove.sql`'s "empty on a fresh
   database" and `prove-rls`'s exact row counts failed depending on run order.
   Every proof now removes what it created; the suite passes three times in a
   row in any order.
5. **The vendor controller's KYC kinds were the store types**, not
   `KycKindSchema` — `restaurant` where the Worker expects
   `vendor_restaurant`. A test now reads `REQUIRED_DOCS` out of the Worker's
   source and compares it with the page's field map.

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

| Area | Delivered |
|---|---|
| Schema | `0156_undal_identity.sql` — role guard, `undal_addresses`, onboarding integer→enum in place, `undal_sign_in_methods`, geofence read for customers. Applies, replays, and passes all three proofs on a clean PostgreSQL 16. |
| Workers | `services/profile.ts`, `services/address.ts`, `routes/identity.ts` in `worker-core` |
| Kernel | `RouteOptions.roles` / `profile`; `AuthContext.role` is now the `Role` union, and a role the schema rejects becomes no role |
| Pages | `signin`, `signup`, `onboarding`, `account` in both locales, plus a 5 KB hand-written auth controller |

#### Four decisions worth naming

1. **Onboarding completeness is derived from data, not from the counter.** The
   stored `onboarding_step` is what a client last reported. A customer who fills
   in their name, phone and address and then closes the app has all the data and
   a stale counter — and judging by the counter would leave them unable to check
   out, with no button to press. `summarise()` computes the step from what is
   missing; the stored step may only ever be *ahead*.
2. **The auth pages carry no inline script.** The first version inlined the
   controller, and the page's own `script-src 'self'` CSP refused it — correctly.
   Rather than weaken the policy, the controller moved to `/auth.js` and receives
   its strings as JSON. A test fails if any script tag is inline.
3. **Role changes happen in the kernel, not the handler.** `RouteOptions.roles`
   authorises before the handler runs, so a new route cannot forget the check.
   `AuthContext.role` was `string`; it is now the `Role` union, which turned the
   escalation surface into a compile error in three places.
4. **A CI build and a deploy need different guarantees.** The build refuses to
   emit placeholder Firebase config *only* when `UNDAL_REQUIRE_FIREBASE=1`, which
   is set for the site in the deploy workflow. CI builds the same pages to prove
   the builder works and has no secrets to give it. (This was the one CI failure
   of the response: the gate was written for publishing and applied to CI.)

#### Still open

The FCM data-only dispatcher, the JWT→role cache and the identity Worker's own
deploy are not here — the first arrives with Response 11, and the identity
routes ship inside `worker-core`, which Response 3 already wired to
`undal-deploy.yml`.

### Response 3 — `6f1277d`, `05562ff` on `arena/df599c3e-bsdc`

- **Files:** 66. `undal/packages/{shared-config,shared-types,shared-edge,shared-ui}/`,
  `undal/workers/core/`, `undal/apps/site/`, `undal/scripts/lint-tokens.mjs`,
  and the gate/CI fixes listed below.
- **Undal CI ✅** — runs `47323102183` (code) and `47323359194` (this doc):
  schema proof, structural gates, and `Typecheck · lint · unit tests` all green
  with **229 tests** across seven packages. **BSDC CI** was cancelled by its own
  `concurrency` group on each intermediate push (by design, it is re-triggered on
  the tip); the platform-wide quality job is deferred to the end of the build per
  the operator's instruction.
- **Shipped and tested:**
  | Package | Tests | What it now guarantees |
  |---|---|---|
  | `shared-config` | 15 | Business constants live once; a test scans the tree and fails on a duplicate |
  | `shared-types` | 18 | zod contracts; money is integer poisha; client prices are stripped; KYC differs per vendor kind |
  | `shared-edge` | 51 | Router, auth, rate limit, Supabase client, health — the kernel every Worker reuses |
  | `shared-math` | 77 | Fare, order split, ranking, invoices, lifecycle |
  | `shared-ui` | 17 | Tokens sampled from `brand/undal/`, complete bn/en string table |
  | `worker-core` | 24 | Catalog routes over PostgREST, store schedules |
  | `apps/site` | 27 | Prerendered public page: landmarks, alt text, locale, pricing copy |
- **Four defects caught by the new tests, all of the "would have shipped" kind:**
  1. **Store hours were read against a UTC weekday.** Bangladesh is UTC+6, so for
     six hours every day — most of the dinner rush — Dhaka's "today" was
     yesterday's, and a store open Friday 09:00–22:00 was judged against
     Thursday. `dhakaWeekday()` fixes it; two tests pin the boundary.
  2. **The English page's canonical URL pointed at the Bengali page**, and
     **its footer rendered Bengali links**. Both were literal ternaries scattered
     through the template; all site copy now comes from the string table, so a
     missing translation is a test failure rather than a mixed-language page.
  3. **The file-size and zero-mock gates scanned zero files** when invoked via
     `npm run lint` from `undal/`, printing a cheerful "0 inspected". They are
     now anchored to the script's own location and scan 79 files either way.
  4. **The deploy workflow installed with `npm ci` per package**, which an npm
     workspace cannot satisfy; the first real deploy would have failed before
     Wrangler ran. Workers and Pages now install once at `undal/`.
- **New gate:** `undal/scripts/lint-tokens.mjs` fails the build on a hex colour,
  an `rgb()`/`hsl()`, or a hard-coded `px` font-size anywhere outside
  `tokens.css` (and the one `THEME` mirror, which a test proves matches the CSS).

### Response 2 — `10550cb` on `arena/df599c3e-bsdc`

- **Files:** `docs/undal/07-ux-screenshot-analysis.md`,
  `docs/undal/08-state-machine-diagrams.md`, `undal/package.json`,
  `undal/packages/shared-math/` (6 modules + 6 test files + tsconfig + package).
- **Undal CI ✅** — `Install`, `Typecheck`, `Lint`, `Unit, math, pricing and
  state-machine tests` all ran for real (not skipped): 77/77 tests, strict
  `tsc` clean. Structural + database-proof jobs also green.
- **BSDC CI ✅**, **Android ✅**, **Undal Android ✅**.
- **Blueprint corrected in three places** because the tests disagreed with it,
  and the arithmetic won:
  1. Example C platform net is **5750**, not 5250 — the draft dropped the
     vendor's 5 BDT small-order share, so the allocation did not sum to the
     total. The test now asserts both 5750 and a zero residual.
  2. **SDR 0.5 is in the moderate band** by the brief's own inequality
     (`0.5 ≤ SDR ≤ 1.0`), so the multiplier there is 1.4×; 1.5× is the severe
     band's *limit*, not a value.
  3. **An empty zone must not surge.** With 0 orders the ratio is 0, which read
     as "severe shortage" and would have surged a marketplace that is closed.
- **Open item:** the platform-wide `Quality (main-site)` database proof took
  ~12 minutes and failed once on a timeout, then passed on re-run. Per the
  operator's instruction it is watched at the end of the build, not chased now;
  nothing in Undal is implicated (the same 96/96 harnesses pass locally and the
  Undal migrations are independent of it).

### Response 1 — `852ad86`, `0fe41d5`, `3c66565`

- **Undal CI ✅** · **Undal Database ✅** · **Undal Android ✅** · BSDC `CI` ✅ ·
  BSDC `Android` ✅. `Undal Deploy` is not triggered on a feature branch.
- **Proven locally** on PostgreSQL 16 from an empty database: `0154`/`0155`
  apply, apply again unchanged, and both `prove.sql` and `prove-rls.sql` pass —
  and were shown to fail when a policy is deliberately weakened.
- **Defects caught and fixed with regression tests:**
  1. `undal.current_role()` re-entered the profiles policy → infinite RLS
     recursion. Now `SECURITY DEFINER` with a pinned `search_path`.
  2. Clients could `UPDATE undal_orders` directly, bypassing the state machine
     and rewriting money. `UPDATE` revoked; every change goes through
     `undal.transition_order()`.
  3. Grants are cumulative, so a replay kept the old `UPDATE` grant — `0155`
     now revokes before granting.
  4. `0154` silently depended on `bsdc.touch_updated_at()` and `pgcrypto`; it
     is now dependency-free.

---

*Response 2 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
