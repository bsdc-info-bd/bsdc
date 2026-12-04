# 02 — Data Architecture: Supabase + RLS + D1 Ephemeral Tracking

> Primary DB: shared BSDC **Supabase** (PostgreSQL + RLS + Edge Functions),
> isolated `undal` schema. Ephemeral store: **Cloudflare D1** (`undal-tracking`).
> Auth: shared BSDC **Firebase** (ID token `sub` = caller, via `bsdc.current_uid()`).
> Money: **poisha (integer)** everywhere. No floats for money. No seed data.

---

## 1. Supabase `undal` schema — design principles

1. **Isolation:** all Undal tables live in the `undal` schema (`undal_stores`,
   `undal_orders`, …). BSDC marketplace tables (`public.shops`, `public.orders`,
   …) are **never** joined or mutated by Undal code. Shared infra only:
   `bsdc.current_uid()`, `public.profiles` (read-only link), Firebase Auth.
2. **Identity:** `uid text` = Firebase `sub` (same as `public.profiles.uid`).
   No Supabase Auth users. Workers verify the Firebase ID token, then call
   PostgREST with the user's token so RLS sees `undal.current_uid()` — the same
   JWT claim `bsdc.current_uid()` reads, defined inside `undal` so the Undal
   schema still applies on a database where BSDC's `0001` has not run.
3. **Append-only money:** `undal_ledger` has **no UPDATE/DELETE policy** for
   anyone. Every taka movement is a row written by a `SECURITY DEFINER`
   function under lock. Balances are **summed from the ledger**, never stored
   as a mutable counter (avoids drift; matches BSDC `shop_ledger` pattern).
4. **State machines in Postgres:** order/rider/invoice transitions are enforced
   by `CHECK` constraints + transition functions, not by screen logic.
5. **Idempotency:** every migration uses `IF NOT EXISTS` / `DO $$` guards.
   CI proves replay-safety by applying the full chain twice on empty Postgres.
6. **RLS on every table.** No table without `ENABLE ROW LEVEL SECURITY`.
   `SECURITY DEFINER` functions pin `search_path = public, undal, pg_temp`
   and are never mutable-search-path (CI asserts this, as in `database.yml`).

### 1.1 Enums (exact values — clients and Workers must match)

```sql
undal_store_type       ('restaurant','home_kitchen','cloud_kitchen')
undal_store_status     ('pending','approved','suspended','closed')
undal_order_status     ('placed','confirmed','preparing','ready',
                        'rider_assigned','picked_up','on_the_way',
                        'delivered','cancelled','refunded')
undal_cancel_reason    ('customer','vendor','rider','vendor_device_unreachable',
                        'rider_unavailable','payment_failed','admin','timeout')
undal_vehicle_mode     ('motorbike','bicycle')
undal_rider_status     ('offline','online','on_delivery','paused','locked')
undal_shift_status     ('active','ended','locked_pending_remittance','approved')
undal_invoice_status   ('pending','verified','paid','rejected')
undal_invoice_kind     ('rider_friday','vendor_saturday')
undal_kyc_status       ('pending','approved','rejected')
undal_dispute_status   ('open','investigating','resolved','closed')
undal_payout_method    ('bkash','nagad','bank')
undal_presence_state   ('online','disconnected','offline')
```

### 1.2 Table inventory (all in `undal` schema)

| Table | Purpose | Key columns (see `0154` for full DDL) |
|---|---|---|
| `undal_profiles` | Undal role + onboarding per Firebase uid | `uid PK`, `role` (customer/vendor/rider/admin), `onboarding_step`, `location_*`, `push_token` |
| `undal_categories` | 100+ categories + subcategories (hierarchical) | `id`, `parent_id FK`, `slug`, `name_bn`, `name_en`, `sort` |
| `undal_stores` | Restaurants / home kitchens / cloud kitchens | `id`, `owner_uid`, `type`, `status`, `name`, `lat/lng`, `schedule`, `prep_base_min` |
| `undal_store_categories` | M:N store ↔ category | `(store_id, category_id)` PK |
| `undal_menu_items` | Menu (digital menu, no seed) | `id`, `store_id`, `name`, `price_poisha`, `image_url` (imgbb), `available` |
| `undal_menu_item_categories` | M:N item ↔ category | `(item_id, category_id)` PK |
| `undal_carts` / `undal_cart_items` | Per-customer cart (one active per uid) | `id`, `customer_uid`, `store_id`, `qty`, `unit_price_poisha` |
| `undal_orders` | Order header (COD-first) | `id`, `customer_uid`, `store_id`, `rider_id`, `status`, `subtotal_poisha`, `small_fee_poisha`, `delivery_fee_poisha`, `total_poisha`, `payment_method`, `qr_token` |
| `undal_order_items` | Order lines (price snapshot) | `id`, `order_id`, `item_id`, `qty`, `unit_price_poisha`, `line_total_poisha` |
| `undal_order_status_history` | Immutable transition log | `id`, `order_id`, `from_status`, `to_status`, `actor_uid`, `reason`, `created_at` |
| `undal_riders` | Rider profile + vehicle + zone | `uid PK`, `vehicle_mode`, `radius_km`, `status`, `zone_id`, `rating` |
| `undal_rider_shifts` | Shift sessions (COD lock at end) | `id`, `rider_uid`, `started_at`, `ended_at`, `status`, `cod_collected_poisha` |
| `undal_rider_assignments` | Dispatch offers + accept/reject | `id`, `order_id`, `rider_uid`, `status`, `reason`, `offered_at`, `responded_at` |
| `undal_payout_accounts` | bKash/Nagad/Bank (write-only full ref) | `id`, `owner_uid`, `method`, `account_name`, `account_ref`, `bank_name`, `branch` |
| `undal_ledger` | Append-only money (poisha) | `id`, `owner_uid`, `order_id`, `invoice_id`, `kind`, `amount_poisha`, `memo` |
| `undal_invoices` | Friday/Saturday PDF invoices | `id`, `owner_uid`, `kind`, `period_start/end`, `pdf_url` (Cloudinary), `status`, `totals JSONB` |
| `undal_cod_remittances` | Shift-end lock submissions | `id`, `shift_id`, `selfie_url` (imgbb), `bkash_txid`, `screenshot_urls[]`, `sender_number/name`, `status` |
| `undal_reviews` | Ratings + reviews (post-delivery) | `id`, `order_id`, `customer_uid`, `store_id`, `rider_id`, `stars`, `text` |
| `undal_geofence_zones` | Polygon zones (admin-drawn + templates) | `id`, `name`, `polygon JSONB`, `active` |
| `undal_pricing_rules` | Admin pricing (surge caps, fees) | `id`, `key`, `value JSONB`, `active`, `updated_by` |
| `undal_audit_log` | Immutable admin action log | `id`, `actor_uid`, `action`, `entity`, `before/after JSONB`, `created_at` |
| `undal_push_tokens` | FCM tokens per device | `(uid, token)` PK, `platform`, `updated_at` |
| `undal_presence` | Vendor/rider online metadata (no coords) | `uid PK`, `state`, `last_heartbeat_at`, `device_id` |
| `undal_dispatch_events` | Dispatch audit (batching, rejects) | `id`, `order_id`, `event`, `payload JSONB`, `created_at` |
| `undal_disputes` | Order disputes | `id`, `order_id`, `opened_by`, `status`, `resolution` |
| `undal_promos` | Vendor-funded flash deals (e.g. 25%) | `id`, `store_id`, `discount_pct`, `starts_at`, `ends_at`, `active` |
| `undal_kyc_submissions` | Vendor/rider verification docs | `id`, `uid`, `kind`, `doc_urls[]` (Cloudinary), `status` |

Full DDL: `supabase/migrations/0154_undal_schema.sql` (Response 1).
Policies: `supabase/migrations/0155_undal_rls.sql` (Response 1).

### 1.3 RLS policy matrix (summary — exact SQL in `0155`)

> Privileges are cumulative in Postgres, so `0155` **revokes before it grants**.
> A replay must converge to the state the file describes, never to the union of
> every version that ever ran.

| Table | Customer | Vendor (owner) | Rider (assigned) | Admin | Service role (Workers) |
|---|---|---|---|---|---|
| `undal_profiles` | own row RW | own row RW | own row RW | all RW | all RW |
| `undal_categories` | read all | read all | read all | RW | RW |
| `undal_stores` | read approved | own RW, others read approved | read approved | all RW | RW |
| `undal_menu_items` | read available (approved stores) | own store RW | read available | all RW | RW |
| `undal_carts/items` | own RW | — | — | — | RW |
| `undal_orders` | own R, insert (create) | own store's orders R | assigned R | all RW | RW |
| `undal_order_items` | own order R | own store's R | assigned order R | all R | RW |
| `undal_status_history` | own order R | own store's R | assigned R | all R | RW (insert via fn) |
| `undal_riders` | — (rating only via fn) | — | own row RW | all RW | RW |
| `undal_shifts` | — | — | own RW | all R | RW |
| `undal_assignments` | — | — | own RW | all R | RW |
| `undal_payout_accounts` | — | own RW (ref write-only) | own RW | R (masked) | RW |
| `undal_ledger` | own R | own R | own R | all R | RW (insert via fn) |
| `undal_invoices` | — | own R | own R | all RW | RW |
| `undal_cod_remittances` | — | — | own RW | all RW | RW |
| `undal_reviews` | own RW (post-delivery) | store's R | rider's R | all R | RW |
| `undal_geofence_zones` | — | — | read active | RW | RW |
| `undal_pricing_rules` | — | — | — | RW | R |
| `undal_audit_log` | — | — | — | R (append via fn) | RW |
| `undal_push_tokens` | own RW | own RW | own RW | — | RW |
| `undal_presence` | — | own RW | own RW | all R | RW |
| `undal_dispatch_events` | — | — | own R | all R | RW |
| `undal_disputes` | own RW | own store's RW | assigned R | all RW | RW |
| `undal_promos` | read active | own RW | — | all RW | RW |
| `undal_kyc_submissions` | — | own RW | own RW | all RW | RW |

Helpers in `0155`: `undal.current_uid()`, `undal.current_role()` (SECURITY
DEFINER with a pinned `search_path`, because the profiles policy calls
`is_admin()`, which would otherwise recurse), `undal.is_admin()`,
`undal.owns_store(store_id)`, `undal.is_assigned_rider(order_id)`, and
`undal.transition_order(order_id, to_status, reason)`.

**Orders are never updated directly by clients.** `UPDATE` on `undal_orders` is
revoked from `anon`/`authenticated`; every change is a state-machine step
through `undal.transition_order()`, which validates the move, requires a cancel
reason, and writes status history in the same transaction. Without that, a
vendor or rider could rewrite a total or a commission around the machine — and
the RLS proof (`undal/supabase/checks/prove-rls.sql`) fails if the grant ever
returns.

### 1.4 Indexes & performance

- `undal_stores (status, lat, lng)` — bounding-box prefilter, exact distance via
  `undal.km_between()` (haversine). **No PostGIS:** BSDC proves the whole chain
  on a bare Postgres image, and a PostGIS dependency would break that proof.
- `undal_orders (customer_uid, created_at DESC)`, `(store_id, status)`,
  `(rider_id, status)`, partial index on active statuses.
- `undal_ledger (owner_uid, created_at DESC)`, unique
  `(order_id, kind)` where `order_id IS NOT NULL` (sale-once invariant,
  mirrors BSDC `shop_ledger_sale_once`).
- `undal_presence (state, last_heartbeat_at)` for the 2 s detector sweep.
- `undal_push_tokens (uid)`; `undal_audit_log (actor_uid, created_at DESC)`.
- All FKs indexed. All `updated_at` columns get `bsdc.touch_updated_at()`
  triggers (see `0153` pattern).

### 1.5 Money invariants (enforced in Postgres, not in screens)

1. `undal_ledger.amount_poisha <> 0`. Sale credits positive; commission/tax/
   payout debits negative (mirrors BSDC `shop_ledger_direction`).
2. An order can produce **at most one** `sale` ledger row per `kind`
   (unique index). Double-delivery cannot double-credit.
3. Payout request (`undal_ledger` `payout` debit) is validated under lock:
   `SUM(ledger) >= requested` at insert time (function, not app check).
4. Small order fee (25 BDT = 2500 poisha) is split at order creation:
   rider 500 + vendor 500 + platform 1500 (see `04-ai-math-statemachines.md` §3).
5. Commission 15% + tax 5% are computed in poisha with `ROUND()` and stored
   on the order + ledger rows — never recomputed differently by clients.

---

## 2. Cloudflare D1 — ephemeral rider tracking (`undal-tracking`)

D1 holds **only** live coordinates for riders who are online/on-shift or
actively assigned. It is **not** a history store. Purge is aggressive by design
to respect free-tier read/write/storage limits.

### 2.1 D1 schema (exact — `undal/workers/tracking/schema.sql`)

```sql
-- D1: undal-tracking (free tier). Ephemeral only.
CREATE TABLE IF NOT EXISTS rider_locations (
  rider_id    TEXT PRIMARY KEY,          -- Firebase uid
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  accuracy_m  REAL NOT NULL DEFAULT 0,
  speed_mps   REAL NOT NULL DEFAULT 0,
  heading_deg REAL NOT NULL DEFAULT 0,
  order_id    TEXT,                      -- active order or NULL
  shift_id    TEXT,                      -- active shift or NULL
  updated_at  INTEGER NOT NULL           -- unix seconds
);
CREATE INDEX IF NOT EXISTS idx_rider_locations_updated
  ON rider_locations (updated_at);
CREATE INDEX IF NOT EXISTS idx_rider_locations_order
  ON rider_locations (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS rider_sessions (
  rider_id    TEXT PRIMARY KEY,
  state       TEXT NOT NULL,             -- 'online' | 'disconnected' | 'offline'
  device_id   TEXT NOT NULL DEFAULT '',
  started_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tracking_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  rider_id    TEXT NOT NULL,
  event       TEXT NOT NULL,             -- 'online','offline','purge','delta_skip'
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tracking_events_created
  ON tracking_events (created_at);
```

### 2.2 Purge lifecycle (normative)

| Trigger | Action | Owner |
|---|---|---|
| Rider taps **Offline** | `DELETE FROM rider_locations WHERE rider_id=?` + `DELETE FROM rider_sessions` + Supabase `undal_presence.state='offline'` | `tracking.api` (`POST /tracking/offline`) |
| Rider taps **End Shift** | Same as Offline + close `undal_rider_shifts` + trigger COD lock if cash collected | `tracking.api` + `core.api` |
| 2 s heartbeat miss | Mark `disconnected` (keep row, stop fan-out); do **not** purge yet (transient drop) | `realtime.api` |
| 5 min disconnected | Purge row (treat as offline; rider must check in again) | `realtime.api` cron (1/min, free) |
| Order delivered/cancelled | `UPDATE rider_locations SET order_id=NULL` (keep session row if still online) | `dispatch.api` |
| Stale sweep (cron, hourly) | `DELETE WHERE updated_at < now-3600` + prune `tracking_events` older than 7 days | `tracking.api` cron |
| Admin "purge zone" | `DELETE WHERE rider_id IN (…)` + audit log | `admin.api` |

**Free-tier budget:** 100 m delta ingestion (see §2.3) means a rider moving
at 30 km/h writes ~1 row / 12 s. 100 concurrent riders ≈ 30k writes/hour —
well within D1 free writes (100k/day) when purge is enforced. Without purge,
the same fleet would exhaust storage in days. Purge is not optional.

### 2.3 100 m delta ingestion (client-driven, no cron storm)

- Client (Rider Android) computes Haversine distance from last-sent point.
- If `< 100 m` **and** no order-state change → **skip** (no network call).
- If `>= 100 m` or order/shift changed → `POST /tracking/point` (single row
  upsert). Server also enforces the delta (rejects spam <100 m within 5 s
  unless `force=true` for pickup/dropoff).
- No background polling cron. The 1/min cron only sweeps stale rows.

### 2.4 What D1 never stores

No names, phones, addresses, order contents, payment data, or history.
Coordinates + timestamps + session state only. Supabase `undal_presence`
holds metadata (state, last heartbeat); D1 holds the dot on the map.

---

## 3. Media routing (imgbb vs Cloudinary)

| Content | Host | Path | Notes |
|---|---|---|---|
| Store logos/covers, menu items, avatars, rider shift/COD selfies | **imgbb** | `POST https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}` (`key` in query, `base64` in body) → persist URL to Supabase | Public. Client compresses to WebP first (BSDC pipeline). Key server-side only (Pages Function proxy). |
| NID/Passport, Trade License, TIN/BIN, bank/bKash proof, utility bills, vehicle docs | **Cloudinary** (unsigned preset) | `POST https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload` (preset via Actions Secrets) → persist URL + `public_id` | Private/sensitive. Preset is unsigned; upload via Pages Function proxy so preset name is not hardcoded in client. |
| Friday/Saturday PDF invoices (<1 MB) | **Cloudinary** | Worker renders PDF → upload → persist URL + `public_id` to `undal_invoices.pdf_url` | Admin review `PENDING`/`VERIFIED`/`PAID`. PDF must be <1 MB (CI asserts in tests). |

No other image host. No video/voice/generic file uploads (mirrors BSDC policy).

---

## 4. Firebase (Auth + FCM)

- **Auth providers:** Email/Password, Phone+Password (no paid SMS OTP),
  Google OAuth, GitHub OAuth, Yahoo OAuth. Multi-step location setup after
  auth (search / GPS / OSM pin). Rider: Android-only + 18+ + front-camera
  selfie verification.
- **FCM v1 HTTP API** with **Service Account** (no legacy server keys).
  `notifications.api` signs JWT → OAuth2 token → `POST
  https://fcm.googleapis.com/v1/projects/{project}/messages:send` with
  **DATA-ONLY** payloads (no `notification` field) over high-importance
  channels. Vendor/Rider apps loop sound until acknowledged.
- **Tokens:** stored in `undal_push_tokens` (uid + token + platform).
  Pruned on `registration-token-not-registered`.

---

## 5. Empty states (zero-mock rule)

Every list query returns `[]` when there is no data. Apps render:

- No vendors in area → "No vendors available in your area yet."
- No menu items → "This store has no menu items yet."
- No orders → "No orders yet."
- No riders nearby → "No riders available right now. Try again in a moment."

Never a hardcoded array, never fake math, never seed data in production.
CI `undal/supabase/checks/` asserts empty-state queries return zero rows on
a fresh database.

---

*Response 1 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
