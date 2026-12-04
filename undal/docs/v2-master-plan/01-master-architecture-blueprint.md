# UNDAL v2 — Master Architecture & Execution Blueprint (Response 1 of 30)

- **Platform:** Undal (`undal.bsdc.info.bd` / `admin.undal.bsdc.info.bd`) — Standalone Real-Time Multi-Vendor Food, Home-Kitchen & Grocery Delivery & Pickup Platform (BSDC Ecosystem)
- **License:** `PASVL-1.0` (`https://github.com/bsdc-info-bd/PASVL_LOSDA`)
- **Execution Law:** 100% Browser + GitHub Actions CI/CD (Zero Local CLI) · Zero Mock/Demo/Seed Data · Strict `<= 700` lines/file · No CockroachDB / No TiDB / No Paid AI APIs.

---

## 1. Monorepo Directory Layout (Strict <= 700 Lines/File)

```text
undal/
├── .env.example                          # All GitHub Actions Secrets & dynamic domain vars
├── package.json                          # Workspace scripts (quality gates, vitest, typecheck)
├── docs/v2-master-plan/                  # Responses 1–2 architectural blueprints
├── database/
│   ├── supabase/                         # Shared BSDC Supabase (undal schema, PostGIS, RLS, RPCs)
│   └── d1/                               # Cloudflare D1 ephemeral active-rider telemetry ONLY
├── packages/
│   ├── shared-types/                     # Strict TS domain types, FSM transitions, FCM v1 DTOs
│   ├── shared-math/                      # Exact BIGINT paisa accounting, SDR surge, 100m Haversine
│   └── shared-auth/                      # Web Crypto Firebase JWKS, RFC-6238 TOTP, 5-role RBAC
├── workers/                              # 10 Undal Edge Workers (<10ms CPU, free-tier optimized)
│   ├── 01-core-api/                      # core.api.undal.bsdc.info.bd
│   ├── 02-brain-api/                     # brain.api.undal.bsdc.info.bd (AI v1: 10-stage ranking)
│   ├── 03-realtime-api/                  # realtime.api.undal.bsdc.info.bd (2s offline / 2m cancel)
│   ├── 04-notifications-api/             # notifications.api.undal.bsdc.info.bd (FCM v1 data-only)
│   ├── 05-dispatch-api/                  # dispatch.api.undal.bsdc.info.bd (bundling & QR pickup)
│   ├── 06-tracking-api/                  # tracking.api.undal.bsdc.info.bd (100m D1 & instant purge)
│   ├── 07-hybrid-core-api/               # hybrid-core.api.undal.bsdc.info.bd (Supabase<->D1<->FCM)
│   ├── 08-admin-api/                     # admin.api.undal.bsdc.info.bd (RBAC, WORM, geofence, KYC)
│   ├── 09-advanced-brain-ai/             # advanced-brain-ai.api.undal.bsdc.info.bd (AI v2 fare/surge)
│   └── 10-hybrid-api/                    # hybrid.api.undal.badc.info.bd (cross-domain gateway + PDF)
├── web/
│   ├── public-app/                       # Cloudflare Pages: undal-mn-bsdc (SEO + App Links + PWA)
│   └── admin-app/                        # Cloudflare Pages: undal-admin-bsdc (Full-Screen Super Map)
├── android/                              # Kotlin + Jetpack Compose + Cronet HTTP/3 + Room + MapLibre
│   ├── gradlew + gradle/wrapper/         # Zero-CLI CI Gradle wrapper for signed APK & AAB builds
│   ├── core-network/ | core-database/ | core-ui/ | core-alarm/ | core-maps/
│   └── app-customer/ | app-partner/ | app-rider/
└── tests/                                # Vitest (TS financial/contracts), Pytest (AI v2), JUnit (Kotlin)
```

---

## 2. Database Architecture & Ephemeral Purge Lifecycle

### 2.1 Shared BSDC Supabase (PostgreSQL 15 + PostGIS + RLS, `undal` schema)
- **Isolation:** All tables live in the dedicated `undal` schema (`undal.users`, `undal.admin_security`, `undal.delivery_zones`, `undal.cuisines`, `undal.vendors`, `undal.vendor_cuisines`, `undal.vendor_schedules`, `undal.vendor_kyc_documents`, `undal.menu_categories`, `undal.menu_items`, `undal.riders`, `undal.rider_kyc_documents`, `undal.orders`, `undal.order_items`, `undal.order_status_logs`, `undal.weekly_invoices`, `undal.cod_settlements`, `undal.reviews`, `undal.dispute_tickets`, `undal.worm_audit_logs`).
- **Exact Paisa Precision:** Every monetary column is `BIGINT` (`100 paisa = 1.00 BDT`).
- **Spatial Indexing:** `GEOGRAPHY(Polygon, 4326)` for delivery zones and `GEOGRAPHY(Point, 4326)` for users/vendors/orders with GiST indexes.
- **Database Invariants:** `chk_min_4_hours` (daily open window >= 4h), `chk_home_kitchen_policy`, `chk_rider_age_18`, and `trg_worm_immutable` (rejects `UPDATE`/`DELETE` on `worm_audit_logs`).

### 2.2 Cloudflare D1 Ephemeral Real-Time Store (`0001_ephemeral_telemetry.sql`)
- **Tables:** `rider_live_channels`, `presence_heartbeats`, `order_reachability_watchdogs`.
- **Purge Lifecycle:**
  1. Row inserted **only** when a verified Rider passes shift-start selfie (ImgBB) and goes Online.
  2. Updated **only** when client-side + server-side Haversine displacement `>= 100 meters`.
  3. **Immediately hard-deleted (`DELETE FROM rider_live_channels WHERE rider_id = ?`)** when the Rider clicks **Offline** or **End Shift** (or drops heartbeat > 2s).

---

## 3. 10-Worker Edge API Contracts & Free-Tier Budgets (<10ms CPU)

| # | Worker Domain | Key Endpoints | Backing Store |
|---|---|---|---|
| 1 | `core.api.undal.bsdc.info.bd` | `GET /v1/cuisines`, `GET /v1/discovery/vendors`, `POST /v1/auth/sync-profile`, `POST /v1/vendors/onboard`, `POST /v1/riders/onboard`, `POST /v1/media/imgbb` | Supabase + ImgBB |
| 2 | `brain.api.undal.bsdc.info.bd` | `GET /v1/rank/feed` (10-stage ranking + Order Again / Try New), `POST /v1/predict/prep-time` (cap 200m) | Supabase |
| 3 | `realtime.api.undal.bsdc.info.bd` | `POST /v1/presence/heartbeat`, `POST /v1/presence/sweep` (2s offline), `POST /v1/watchdog/register`, `POST /v1/watchdog/sweep` (2m `VENDOR_DEVICE_UNREACHABLE`) | D1 + Supabase |
| 4 | `notifications.api.undal.bsdc.info.bd` | `POST /v1/fcm/alarm` (Service Account RS256 OAuth2 -> FCM HTTP v1 **data-only**, `priority: HIGH`, zero `notification` block) | Firebase FCM v1 |
| 5 | `dispatch.api.undal.bsdc.info.bd` | `POST /v1/dispatch/assign` (vehicle radius + bundling), `POST /v1/dispatch/reject` (reason + zero-backup guard) | D1 + Supabase |
| 6 | `tracking.api.undal.bsdc.info.bd` | `POST /v1/tracking/online`, `POST /v1/tracking/ping` (`>= 100m`), `POST /v1/tracking/offline` (hard-delete), `GET /v1/tracking/zone/:id`, `GET /v1/tracking/osrm-route` | D1 + OSRM |
| 7 | `hybrid-core.api.undal.bsdc.info.bd` | `POST /v1/orders` (exact paisa ledger), `POST /v1/orders/transition`, `POST /v1/orders/verify-qr` | Supabase |
| 8 | `admin.api.undal.bsdc.info.bd` | `POST /v1/admin/totp/verify`, `POST /v1/admin/kyc/vendor`, `POST /v1/admin/cod/approve`, `GET /v1/admin/worm-logs`, geofence & pricing CRUD | Supabase + WORM |
| 9 | `advanced-brain-ai.api.undal.bsdc.info.bd` | `POST /v1/ai/fare` (SDR surge + weather + traffic + batching), `POST /v1/ai/heatmap` | Python/Pyodide |
| 10 | `hybrid.api.undal.badc.info.bd` | Cross-domain `badc`/BSDC edge gateway + `POST /v1/invoices/generate` (Fri Rider / Sat Vendor `< 1 MB` PDF -> Cloudinary) + `POST /v1/cod/submit` | Supabase + Cloudinary |

---

## 4. Exact Mathematical & State-Machine Specifications

1. **Small Order Fee (`subtotal > 100.00 BDT`):** Fixed `25.00 BDT` (`2500` paisa) -> `+5.00 BDT` Rider, `+5.00 BDT` Vendor, `+15.00 BDT` Platform.
2. **Commission, Tax & 3% Rider Bonus:** `15%` Vendor Commission, `5%` Tax, `0 BDT` listing fee, zero CPC ads; **3% Rider Order Bonus** funded strictly out of the `5%` Vendor Tax pool (never charged to customer).
3. **Dynamic Rider Fare & SDR Surge:**
   - `SDR = active_riders / max(1, active_orders)` (`2.0` if `active_orders == 0`).
   - `SDR < 0.5`: `clamp(1.5 + (0.5 - SDR) * 1.4, 1.5, 2.2)`; `0.5 <= SDR <= 1.0`: `1.2 + (1.0 - SDR) * 0.4`; `SDR > 1.0`: `1.0`.
   - Motorbike: `12 BDT/km` (>2 km, 4–10+ km radius); Bicycle: `8 BDT/km` (>2 km, max 3–4 km radius).
   - Weather: `rain` `+20%`, `storm` `+40%`, `extreme_heat` `+10%`; Traffic: step per 5 min delay; Batching: `0.75x` base + `+10 BDT` bundle bonus.
4. **State Machines:** 2s heartbeat drop -> `OFFLINE`; 2m unacknowledged order -> `CANCELLED (VENDOR_DEVICE_UNREACHABLE)`; shift-end COD lock with ticking alert (`tik tik`) until live selfie (ImgBB) + bKash `TrxID` + screenshot + sender details are approved by Admin.

---

## 5. Zero-CLI GitHub Actions CI/CD & Secrets Matrix

- **Workflows:** `undal-ci-tests.yml`, `undal-deploy-databases.yml`, `undal-deploy-cloudflare.yml`, `undal-build-android-releases.yml`, `undal-generate-keystore.yml`, `undal-supabase-heartbeat.yml`, `undal-weekly-invoices.yml`.
- **Required GitHub Actions Secrets:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `UNDAL_D1_DATABASE_ID`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `IMGBB_API_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_UPLOAD_PRESET`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `UNDAL_OFFICIAL_BKASH_NUMBER`, `UNDAL_JWT_SIGNING_SECRET`, `UNDAL_ANDROID_KEYSTORE_BASE64`, `UNDAL_KEYSTORE_PASSWORD`, `UNDAL_KEY_ALIAS`, `UNDAL_KEY_PASSWORD`.
