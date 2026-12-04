# Undal Platform — Plan 1 of 2 (Part 1): System Blueprint & 12-Worker Edge Topology

- **Platform:** Undal (`undal.bsdc.info.bd`) — Standalone Multi-Vendor Real-Time Cash-on-Delivery (COD) Food & Grocery Delivery & Pickup Platform
- **Organization:** Bangladesh Software Development Community (`bsdc-info-bd`)
- **License:** PASVL_LOSDA (`https://github.com/bsdc-info-bd/PASVL_LOSDA`)
- **Brand Assets:** `brand/undal/undal-customer-reference.jpg`, `brand/undal/undal-customer-burgundy-reference.jpg`, `brand/undal/undal-partner-reference.jpg`, `brand/undal/undal-rider-reference.jpg`
- **Execution Law:** 100% Browser + GitHub Actions CI/CD (Zero local CLI), Zero Placeholders/Demo Data, Strict <= 700 lines per source file.

---

## 1. High-Level Standalone Architecture

Undal is a completely standalone platform housed under `/undal` in the `bsdc-info-bd/bsdc` monorepo. It shares BSDC's free-tier cloud accounts (Supabase project, Firebase project, Cloudinary account, Cloudflare account, GitHub organization) while maintaining strict namespace isolation (`undal_*` tables/schemas, dedicated `undal-*` Cloudflare Workers/Pages, and independent Android application IDs).

```
+-----------------------------------------------------------------------------------+
|                              CLIENT LAYER (ZERO DEMO DATA)                        |
+-----------------------+-----------------------+-----------------+-----------------+
| Customer Web & iOS    | Super Admin Web       | Android Apps (Kotlin + Compose) |
| undal.bsdc.info.bd    | admin.undal.bsdc...   | 1. bd.info.bsdc.undal.customer  |
| (Cloudflare Pages #1) | (Cloudflare Pages #2) | 2. bd.info.bsdc.undal.partner   |
| SEO + JSON-LD + App   | TOTP 2FA + RBAC +     | 3. bd.info.bsdc.undal.rider     |
| Links + Leaflet/OSM   | 2,000+ Controls       | Cronet HTTP/3 + Room + MapLibre |
+-----------+-----------+-----------+-----------+--------+--------+--------+--------+
            |                       |                    |
            v                       v                    v
+-----------------------------------------------------------------------------------+
|               BSDC EDGE ACCELERATION LAYER (2 INFRASTRUCTURE WORKERS)             |
|  [11] edge-router.api.bsdc.info.bd   |   [12] auth-bridge.api.bsdc.info.bd        |
|  Smart routing, rate-limit, failover |   Firebase JWKS -> Supabase JWT + Cache    |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                  UNDAL SERVERLESS MICROSERVICES (10 EDGE WORKERS)                 |
| [1] core.api.undal...      : Auth, KYC, Menus, PostGIS Discovery                  |
| [2] brain.api.undal...     : 10-Stage AI Ranking, Recommendations, ETA/Prep-Time  |
| [3] realtime.api.undal...  : WebSocket/SSE Hub, 2s Heartbeat, 2m Unreachable Guard|
| [4] notifications.api...   : FCM HTTP v1 Data-Only High-Priority Alarm Dispatch   |
| [5] dispatch.api.undal...  : Autonomous Rider Assignment & Multi-Order Bundling   |
| [6] tracking.api.undal...  : D1 >=100m GPS Delta Ingestion, OSRM Proxy, Cleanup   |
| [7] hybrid-core.api...     : Order State Machine, Paisa Ledger, QR Pickup Verify  |
| [8] admin.api.undal...     : RBAC, TOTP 2FA, WORM Audit, Geofence, Interventions  |
| [9] advanced-brain-ai...   : Python/Pyodide Dynamic Surge, Fare & Heatmap Engine  |
| [10] hybrid.api.undal...   : Idempotent Fri/Sat PDF Invoices & COD Settlement     |
+------------------+------------------------+-------------------+-------------------+
                   |                        |                   |
                   v                        v                   v
+--------------------------+  +-------------------------+  +------------------------+
| Supabase (PostgreSQL 15  |  | Cloudflare D1 (SQLite)  |  | External Free Services |
| + PostGIS, Port 6543)    |  | Ephemeral Active Rider  |  | - Firebase Auth & FCM  |
| Persistent Relational +  |  | Telemetry ONLY          |  | - ImgBB (Public Media) |
| Geospatial + WORM Audit  |  | (Hard-delete on offline)|  | - Cloudinary (KYC/PDF) |
| (4-day heartbeat cron)   |  |                         |  | - OSM / Nominatim/OSRM |
+--------------------------+  +-------------------------+  +------------------------+
```

---

## 2. Monorepo Directory Topology (`/undal`)

Every module is decomposed so that no source file ever exceeds 700 lines.

```text
undal/
├── .env.example                          # Complete secrets & environment contract
├── package.json                          # Workspace scripts for CI verification
├── docs/
│   ├── plan-1/                           # Plan Response 1 of 2 (this blueprint)
│   └── plan-2/                           # Plan Response 2 of 2 (algorithms, UI, tests)
├── database/
│   ├── supabase/
│   │   ├── migrations/                   # Idempotent numbered SQL migrations (001..010)
│   │   ├── rls/                          # Row-Level Security & WORM trigger policies
│   │   └── functions/                    # PostGIS RPCs & atomic ledger stored procedures
│   └── d1/
│       └── migrations/                   # Ephemeral D1 SQLite telemetry schema
├── packages/
│   ├── shared-types/                     # TypeScript domain contracts, enums, API DTOs
│   ├── shared-math/                      # Exact BIGINT paisa financial & surge engine
│   └── shared-auth/                      # Web Crypto Firebase JWKS + TOTP + RBAC utils
├── workers/
│   ├── 01-core-api/                      # core.api.undal.bsdc.info.bd
│   ├── 02-brain-api/                     # brain.api.undal.bsdc.info.bd
│   ├── 03-realtime-api/                  # realtime.api.undal.bsdc.info.bd
│   ├── 04-notifications-api/             # notifications.api.undal.bsdc.info.bd
│   ├── 05-dispatch-api/                  # dispatch.api.undal.bsdc.info.bd
│   ├── 06-tracking-api/                  # tracking.api.undal.bsdc.info.bd
│   ├── 07-hybrid-core-api/               # hybrid-core.api.undal.bsdc.info.bd
│   ├── 08-admin-api/                     # admin.api.undal.bsdc.info.bd
│   ├── 09-advanced-brain-ai/             # advanced-brain-ai.api.bsdc.info.bd (Python)
│   ├── 10-hybrid-api/                    # hybrid.api.undal.bsdc.info.bd
│   ├── 11-edge-router/                   # edge-router.api.bsdc.info.bd
│   └── 12-auth-bridge/                   # auth-bridge.api.bsdc.info.bd
├── web/
│   ├── public-app/                       # Cloudflare Pages #1: undal-mn-bsdc
│   └── admin-app/                        # Cloudflare Pages #2: undal-admin-bsdc
├── android/
│   ├── settings.gradle.kts               # Multi-module Gradle project
│   ├── build.gradle.kts                  # Shared Kotlin/Compose/Cronet/Room config
│   ├── core-network/                     # Cronet HTTP/3 + OkHttp + WebSocket client
│   ├── core-database/                    # Room offline-first persistence & replay queue
│   ├── core-ui/                          # Undal Crimson-Coral design system (50-5000px)
│   ├── core-alarm/                       # FCM v1 Data-Only ForegroundService + Alarm
│   ├── core-maps/                        # MapLibre Native + OSRM + 100m GPS filter
│   ├── app-customer/                     # Undal Customer Android App
│   ├── app-partner/                      # Undal Vendor/Partner Android App
│   └── app-rider/                        # Undal Rider Android App
└── tests/
    ├── ts-financial/                     # Vitest exact paisa & state-machine tests
    └── py-ai-engine/                     # Pytest surge, SDR, weather, batching tests
```

---

## 3. 12-Worker Cloudflare Edge Routing Matrix

All hostnames are injected via environment variables (`UNDAL_BASE_DOMAIN`, `BSDC_BASE_DOMAIN`) so custom domain migrations require zero code edits.

| # | Worker Name | Default Domain | Runtime | Primary Responsibilities | Backing Stores |
|---|---|---|---|---|---|
| 1 | `undal-core-api` | `core.api.undal.bsdc.info.bd` | TypeScript | Firebase ID token verification, user/vendor/rider onboarding, 100+ cuisines, menu CRUD, PostGIS zone & storefront discovery, ImgBB/Cloudinary upload signing | Supabase + PostGIS |
| 2 | `undal-brain-api` | `brain.api.undal.bsdc.info.bd` | TypeScript | 10-stage geo-personalized ranking, behavioral rails ("Order Again", "Try New", review reminders), AI prep-time & ETA prediction (up to 200m cap) | Supabase + PostGIS |
| 3 | `undal-realtime-api` | `realtime.api.undal.bsdc.info.bd` | TypeScript | WebSocket & SSE live order channels, 2-second online presence heartbeat, instant `OFFLINE` flip, 2-minute vendor-unreachable auto-cancel watchdog | Supabase + D1 |
| 4 | `undal-notifications-api` | `notifications.api.undal.bsdc.info.bd` | TypeScript | Google OAuth2 RS256 JWT minting via Web Crypto, FCM HTTP v1 **data-only** (`priority: HIGH`, `ttl: 60s`, zero `notification` block) alarm push | Firebase FCM v1 + Supabase |
| 5 | `undal-dispatch-api` | `dispatch.api.undal.bsdc.info.bd` | TypeScript | Autonomous rider assignment, vehicle radius enforcement (bicycle 3–4 km, motorbike 4–10+ km), multi-order bundling, zero-backup rejection guard | Supabase + D1 |
| 6 | `undal-tracking-api` | `tracking.api.undal.bsdc.info.bd` | TypeScript | Ephemeral D1 rider GPS ingestion (>=100m delta check), live customer/vendor/admin telemetry feed, OSRM polyline proxy, instant D1 hard-delete on offline | Cloudflare D1 + OSRM |
| 7 | `undal-hybrid-core-api` | `hybrid-core.api.undal.bsdc.info.bd` | TypeScript | Order lifecycle FSM, BIGINT paisa ledger, >100 BDT small-order 25 BDT split (+5/+5/+15), 15% commission, 5% tax, 3% rider bonus, 25% Flash Box, QR pickup token verification | Supabase |
| 8 | `undal-admin-api` | `admin.api.undal.bsdc.info.bd` | TypeScript | 5-role RBAC enforcement, TOTP 2FA verification, immutable WORM audit logs, PostGIS polygon geofence CRUD, manual order interventions, KYC & payout approval | Supabase + D1 |
| 9 | `bsdc-advanced-brain-ai` | `advanced-brain-ai.api.bsdc.info.bd` | Python (Pyodide) | Dynamic Rider Fare & Surge Engine (SDR curve, distance tiers, traffic delay steps, weather premiums, batching discount + 10 BDT bonus), demand heatmap forecasting | Supabase (read) |
| 10 | `undal-hybrid-api` | `hybrid.api.undal.bsdc.info.bd` | TypeScript | Idempotent weekly invoice generator (Friday Riders / Saturday Vendors), `< 1 MB` vector PDF synthesis uploaded to Cloudinary, COD shift-end settlement verification | Supabase + Cloudinary |
| 11 | `bsdc-edge-router` | `edge-router.api.bsdc.info.bd` | TypeScript | BSDC infra upgrade: ultra-low-latency smart routing, circuit-breaker health failover, sliding-window edge rate limiting | Edge Cache |
| 12 | `bsdc-auth-bridge` | `auth-bridge.api.bsdc.info.bd` | TypeScript | BSDC infra upgrade: unified Firebase-to-Supabase custom-claim JWT injector, JWKS edge caching, CORS & security header normalization | Edge Cache + Firebase |

---

## 4. Cloudflare Pages Applications

1. **`undal-mn-bsdc` (`undal.bsdc.info.bd`) — Public Customer Web & iOS PWA:**
   - Serves desktop, mobile web, and iOS users (native apps are Android-only).
   - Dynamic `<head>` SEO per vendor/cuisine/zone, OpenGraph & Twitter Cards, JSON-LD (`Restaurant`, `FoodEstablishment`, `MenuItem`, `BreadcrumbList`).
   - Serves `/.well-known/assetlinks.json` for Android App Links deep-linking directly into `bd.info.bsdc.undal.customer`.
   - Clean empty-state UX when no verified vendors exist in the user's PostGIS delivery zone.
2. **`undal-admin-bsdc` (`admin.undal.bsdc.info.bd`) — Enterprise Super Admin Command Center:**
   - 9 enterprise domains with 2,000+ functional controls across Live Super Map, RBAC/TOTP/WORM Forensics, Geofencing/Pricing Matrix, Fleet SLA & Dispatch, Vendor/Menu Moderation, Financial/Invoice/COD Desk, Live Order Tower, Growth/Loyalty/Disputes, and Executive BI.

---

## 5. Free-Tier Resource Budgeting & Safeguards

- **Supabase Free Plan:**
  - All Worker-to-Postgres calls route through Supabase PostgREST / RPC endpoints or Transaction Pooler (`port 6543`) to prevent connection exhaustion.
  - Scheduled GitHub Actions workflow (`supabase-heartbeat.yml`) pings `/rest/v1/` every 4 days so the free project never pauses from 7-day inactivity.
- **Cloudflare D1 Free Plan (5M reads/day, 100K writes/day, 5 GB storage):**
  - Strictly ephemeral: only active online riders have a row.
  - Client-side Haversine filter suppresses GPS uploads below 100m displacement, cutting write volume by >90%.
  - Immediate `DELETE FROM rider_live_channels WHERE rider_id = ?` on Go Offline or End Shift guarantees zero storage bloat.
- **Media Storage Split:**
  - Public images (menu photos, store exteriors, rider shift selfies, COD handover selfies, bKash screenshots) -> **ImgBB API**.
  - Confidential KYC documents & weekly PDF invoices (`< 1 MB`) -> **Cloudinary** (BSDC unsigned preset / signed secrets).
