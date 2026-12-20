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
| `11-release-runbook.md` | Tag → deploy → verify → rollback, per layer; the 02:00 page | Any release, any incident |
| `12-launch.md` | Cutover steps with their undo, the read-only launch check, seven alerts | Launch night, and every hour after it |
| `13-feature-registry.md` | Every route, page module and permission — generated from the routers | Reviewing what the product does, by machine |
| `14-handover.md` | The final audit: what is proven, what is not, and what a successor must not assume | Day one of whoever is next |
| `15-master-plan.md` | The ten-response upgrade R31–R40, and what is measured vs. scheduled | Before R31; re-read at R40 |
| `16-android-foundation.md` | The four-module split, the transport seam, the outbox rules | Working on any Android surface |
| `09a-response-log-archive.md` | Responses 3–13, split out to keep the log inside the budget | Reading the early history |
| `09b-response-log-archive.md` | Responses 14–28, split out for the same reason | Reading the middle history |
| `17-fcm-doze-matrix.md` | Data-only FCM across ten device states: four proved, six named as claims | Notification or push work |
| `18-rider-app.md` | Earnings parity, the QR refusals, maps handoff, remittance | Rider-facing work |
| `19-menu-variants.md` | Sizes and portions: the delta model, the guard rewrite, the replace path | Menu, cart or pricing work |
| `20-customer-app.md` | A line's whole choice: selections, derived headline, per-line notes, the receipt snapshot, the picker sheet | Cart, order or customer-app work |
| `21-platform-audit-r45.md` | The tree as measured at R45, what already meets the brief and must not be rebuilt, the gap against the brief's numbers, and the decisions the next plan needs | Before planning any upgrade response |
| `22-r45-plan.md` | The ten responses R46–R55: the four settled decisions, the volume arithmetic, per-response scope and acceptance gates, the invariants, and what no response can close | Planning or starting any R46+ response |
| `23-web-stack.md` | Adopting the BSDC platform's React stack for `apps/web` and `apps/admin` with the prerender kept: exact versions, the two new Pages projects, the route-JSON contract, the layout, the gates it adds | Any web-platform work from R51 |
| `24-response-log-archive.md` | Responses 3–39 of the build log, moved out of `09` whole and unedited when the log crossed the 700-line budget | Checking what an older response actually shipped |
| `25-customer-money.md` | R49: the wallet and the reorder on the customer phone, the cross-language parity test that holds them, and the tip route that is served but cannot be called correctly yet | Customer money, wallet, reorder or tip work |
| `release-notes.md` | The text Play and the release page publish | Cutting a version |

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

The per-response record — commit hash, Undal CI run id, files delivered, and the
deviations worth remembering — lives in **`09-response-log.md`** (Responses 40 onward) and
**`24-response-log-archive.md`** (Responses 3–39), and the per-Worker implementation notes
for Responses 10–13 in **`10-as-built.md`**.
Responses 1 and 2 are recorded below.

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
