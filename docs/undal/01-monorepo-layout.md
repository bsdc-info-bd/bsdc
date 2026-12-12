# 01 — Monorepo Layout, File Budgets & Module Ownership

> Constraint: **no single source file > 700 lines.** CI enforces it.
> Undal is a **namespace inside the BSDC monorepo** so BSDC apps and Undal
> can never collide. BSDC's flat convention (`main-site/`, `admin-site/`, …)
> is preserved; Undal adds one subtree: `undal/`.

---

## 1. Top-level tree (Undal additions only)

```
bsdc/                                    # existing BSDC monorepo (untouched)
├── brand/undal/                         # EXISTING brand references (do not move)
│   ├── undal-customer-reference.jpg
│   ├── undal-customer-burgundy-reference.jpg
│   ├── undal-partner-reference.jpg
│   └── undal-rider-reference.jpg
├── docs/undal/                          # THIS BLUEPRINT (≤700 lines/file)
│   ├── README.md                        # index + constraints + topology
│   ├── 01-monorepo-layout.md            # this file
│   ├── 02-data-architecture.md
│   ├── 03-api-contracts.md
│   ├── 04-ai-math-statemachines.md
│   ├── 05-cicd-secrets.md
│   ├── 06-execution-roadmap.md
│   ├── 07-ux-screenshot-analysis.md
│   ├── 08-state-machine-diagrams.md
│   ├── 09-response-log.md               # per-response commit / CI record, R3–R30
│   └── 10-as-built.md                   # "as built" notes for Workers 3–7 and the rider app (R10–R15)
├── supabase/migrations/
│   ├── 0154_undal_schema.sql            # undal schema DDL (Response 1)
│   └── 0155_undal_rls.sql               # RLS policies (Response 1)
├── .github/workflows/
│   ├── undal-ci.yml                      # quality gates (Response 1)
│   ├── undal-deploy.yml                 # Workers + Pages deploy (Response 1)
│   ├── undal-android.yml                # signed APK/AAB (Response 1)
│   └── undal-database.yml               # DB prove + migrate (Response 1)
└── undal/                               # UNDAL MONOREPO ROOT (new)
    ├── README.md                        # zero-CLI quick-start
    ├── package.json                     # workspace root (npm workspaces)
    ├── tsconfig.base.json               # shared strict TS config
    ├── .env.example                     # public VITE_* only, documented
    ├── apps/
    │   ├── web/                         # undal-mn-bsdc (Pages)
    │   └── admin/                       # undal-admin-bsdc (Pages)
    ├── workers/
    │   ├── core/                        # core.api.undal.bsdc.info.bd
    │   ├── brain/                       # brain.api.undal.bsdc.info.bd
    │   ├── realtime/                    # realtime.api.undal.bsdc.info.bd
    │   ├── notifications/               # notifications.api.undal.bsdc.info.bd
    │   ├── dispatch/                    # dispatch.api.undal.bsdc.info.bd
    │   ├── tracking/                    # tracking.api.undal.bsdc.info.bd (+ D1 schema)
    │   ├── hybrid-core/                 # hybrid-core.api.undal.bsdc.info.bd
    │   ├── admin/                       # admin.api.undal.bsdc.info.bd
    │   ├── advanced-brain/              # advanced-brain-ai.api.undal.bsdc.info.bd
    │   └── hybrid/                      # hybrid.api.undal.bsdc.info.bd (gateway)
    ├── packages/
    │   ├── shared-types/                # Zod schemas + TS types (single source)
    │   ├── shared-math/                 # fare/ranking/invoice math (tested)
    │   ├── shared-config/               # env, constants, business rules
    │   ├── shared-ui/                   # design tokens, OSM map, empty states
    │   ├── shared-edge/                 # the Worker kernel: router, auth, errors, health
    │   └── shared-ops/                  # operations services shared by `core` and `admin`
    ├── android/                         # Kotlin + Compose (3 flavors)
    │   ├── app/                         # customer + vendor + rider flavors
    │   ├── core/                        # auth, network, push, media, database
    │   └── feature/                     # onboarding, catalog, orders, dispatch, tracking
    ├── supabase/                        # Undal-local SQL mirrors + seed-free checks
    │   ├── README.md
    │   └── checks/                      # SQL assertions run in CI (no seed data)
    └── scripts/                         # Node scripts (audit, count, verify)
```

### Why `undal/` instead of top-level `apps/` + `workers/`?

The master prompt asks for `apps/`, `workers/`, `packages/`, `android/`,
`supabase/`, `.github/workflows/`, `docs/`. BSDC already uses top-level
`main-site/`, `admin-site/`, `android-app/`, `supabase/`, `docs/`. Creating a
second top-level `apps/`/`workers/` would fork the convention and risk name
collisions with future BSDC apps. Nesting under `undal/` satisfies the
prompt's structure **and** BSDC's one-folder-per-deployable rule:

| Prompt asks | Undal path | BSDC Pages/Worker name |
|---|---|---|
| `apps/` | `undal/apps/web`, `undal/apps/admin` | `undal-mn-bsdc`, `undal-admin-bsdc` |
| `workers/` | `undal/workers/<name>` (×10) | `undal-<name>` (see §3) |
| `packages/` | `undal/packages/*` (×5) | — (not deployed) |
| `android/` | `undal/android/` | `bd.info.undal.*` (3 flavors) |
| `supabase/` | `supabase/migrations/0154+` + `undal/supabase/checks/` | shared BSDC Supabase project |
| `.github/workflows/` | `.github/workflows/undal-*.yml` (×4) | — |
| `docs/` | `docs/undal/` | — |

---

## 2. Per-app layout (every Pages app + every Worker)

Each deployable follows the **same skeleton** so a tablet developer can find
anything without reading docs. No app may invent its own structure.

### 2.1 Pages app (`undal/apps/web`, `undal/apps/admin`)

```
apps/web/
├── package.json                 # own deps, own scripts (typecheck/lint/test/build)
├── vite.config.ts               # host 0.0.0.0, preview origin allowlist
├── tsconfig.json                # extends ../../tsconfig.base.json, strict
├── index.html                   # prerendered head (SEO, App Links, OG)
├── public/
│   ├── _headers                 # security + cache headers
│   ├── _redirects               # SPA fallback + custom-domain switch
│   ├── manifest.webmanifest     # PWA (customer/vendor/rider installs)
│   ├── assetlinks.json          # Android App Links (verified by Play)
│   └── .well-known/
│       └── apple-app-site-association
├── src/
│   ├── main.tsx                 # bootstrap (error boundary, i18n, router)
│   ├── App.tsx                  # route table (≤700 lines, split if needed)
│   ├── routes/                  # one folder per route group (lazy)
│   ├── components/              # presentational only (no data fetching)
│   ├── hooks/                   # data hooks (React Query)
│   ├── lib/                     # api client, auth, geo, media, money
│   ├── store/                   # zustand slices (cart, session, shift)
│   ├── i18n/                    # bn + en (default bn)
│   ├── styles/                  # design tokens, responsive (50px → ultrawide)
│   └── test/                    # vitest (unit + component)
├── functions/                   # Pages Functions (SEO, media proxy, health)
│   ├── api/health.ts
│   ├── api/media/upload.ts      # imgbb proxy (key stays server-side)
│   ├── api/media/cloudinary.ts  # unsigned preset proxy (private docs)
│   ├── sitemap.xml.ts
│   ├── robots.txt.ts
│   └── rss.xml.ts
└── scripts/
    ├── prerender.mjs            # build-time prerender (no empty SPA shell)
    └── brand.mjs                # favicons, PWA icons, OG images
```

### 2.2 Worker (`undal/workers/<name>`)

```
workers/core/
├── wrangler.toml                # name, route, bindings, vars (no secrets)
├── package.json                 # own deps (hono, zod, shared packages)
├── tsconfig.json                # extends ../../tsconfig.base.json
├── src/
│   ├── index.ts                 # router mount (≤200 lines, delegates)
│   ├── env.ts                   # typed Env (bindings + vars)
│   ├── auth.ts                  # Firebase ID token verify (cached JWKS)
│   ├── routes/                  # one file per resource (≤700 lines)
│   ├── services/                # business logic (no HTTP)
│   ├── db/                      # Supabase / D1 clients (typed)
│   ├── middleware/              # cors, rate-limit, request-id, errors
│   └── lib/                     # money, geo, time, crypto helpers
└── test/                        # vitest (unit + contract + math)
```

Rules: `index.ts` only wires routes. No business logic in route files beyond
validation + service call. No `any`. No `console.log` of secrets/tokens.

### 2.3 Shared package (`undal/packages/<name>`)

```
packages/shared-math/
├── package.json                 # "name": "@undal/shared-math"
├── src/
│   ├── index.ts                 # barrel (re-exports only)
│   ├── fare.ts                  # SDR/weather/traffic fare engine
│   ├── ranking.ts               # 10-stage ranking
│   ├── invoice.ts               # Friday/Saturday invoice math
│   ├── prep-time.ts             # smart prep-time defaults
│   └── money.ts                 # poisha helpers (no floats for money)
└── test/                        # vitest — every formula has a test
```

`shared-types` holds **every** request/response Zod schema. Workers and apps
import from it — there is exactly one definition of every contract.

### 2.4 Android (`undal/android/`)

```
android/
├── settings.gradle.kts          # :app, :core:*, :feature:* (mirrors BSDC android-app)
├── build.gradle.kts             # AGP + Kotlin + Compose + Hilt + KSP
├── gradle/libs.versions.toml    # version catalog (single source)
├── app/
│   ├── build.gradle.kts         # 3 flavors: customer / vendor / rider
│   └── src/main/                # manifest, DI, shell, flavors' entry points
├── core/                        # auth, common, designsystem, network,
│                                # permissions, media, database, sync, push
└── feature/                     # onboarding, catalog, cart, orders, dispatch,
                                 # tracking, cod-lock, invoices, profile
```

Package: `bd.info.undal.app` (customer), `bd.info.undal.vendor`,
`bd.info.undal.rider`. Rider flavor is **Android-only** (iOS uses Web).

---

## 3. Worker + Pages inventory (names, routes, bindings)

**This table is the topology the blueprint specifies, not a list of what is deployed.** As of
R46, **8 of the 10 Workers exist** and one Pages app does:

| Row | Status at R46 |
|---|---|
| 1 `core` | exists — 140 routes, having given 77 to row 8 |
| 2 `brain` | **does not exist and will not.** The ranker runs inside `core`, in
  `src/services/brain.ts`, where `GET /stores` builds the list it also describes. A binding to
  a service named `undal-brain` existed in `core/wrangler.toml` while no such Worker was ever
  written, so `env.BRAIN` was typed and never read — and `wrangler deploy` refused the Worker
  outright, because Cloudflare will not accept a service binding whose target does not exist. |
| 3–7, 10 | exist |
| 8 `admin` | **exists as of R46**, on the hostname this table already specified, with 78 routes |
| 9 `advanced-brain` | does not exist; no response has been scheduled for it |
| `apps/web`, `apps/admin` | directories do not exist yet. `deploy-edge.py` already names both
  Pages projects and includes one only when `apps/<dir>/package.json` is present, so creating
  the directory is what publishes it — see `23-web-stack.md` §2. |

`deploy-edge.py` is the authority on what deploys: it globs `workers/*/wrangler.toml`, refuses
a Worker whose directory has no entry in its `SECRETS` table, and refuses a hostname outside
`[a-z0-9.-]+\.api\.undal\.bsdc\.info\.bd`. `node scripts/feature-registry.mjs` is the
authority on what each one serves.

| # | Folder | Worker / Pages name | Custom domain | Bindings |
|---|---|---|---|---|
| 1 | `workers/core` | `undal-core` | `core.api.undal.bsdc.info.bd` | Supabase (REST), `BRAIN` (service binding) |
| 2 | `workers/brain` | `undal-brain` | `brain.api.undal.bsdc.info.bd` | Supabase, `ADVANCED_BRAIN` |
| 3 | `workers/realtime` | `undal-realtime` | `realtime.api.undal.bsdc.info.bd` | Supabase, D1 (`TRACKING`), `NOTIFICATIONS` |
| 4 | `workers/notifications` | `undal-notifications` | `notifications.api.undal.bsdc.info.bd` | Supabase, Firebase SA (secret), `REALTIME` |
| 5 | `workers/dispatch` | `undal-dispatch` | `dispatch.api.undal.bsdc.info.bd` | Supabase, D1, `TRACKING`, `NOTIFICATIONS`, `ADVANCED_BRAIN` |
| 6 | `workers/tracking` | `undal-tracking` | `tracking.api.undal.bsdc.info.bd` | D1 (`undal-tracking`), Supabase (presence mirror) |
| 7 | `workers/hybrid-core` | `undal-hybrid-core` | `hybrid-core.api.undal.bsdc.info.bd` | Supabase, D1, Firebase, all workers (fan-out) |
| 8 | `workers/admin` | `undal-admin` | `admin.api.undal.bsdc.info.bd` | Supabase (service role), D1 (read), Cloudinary |
| 9 | `workers/advanced-brain` | `undal-advanced-brain` | `advanced-brain-ai.api.undal.bsdc.info.bd` | Supabase, OSRM (fetch), `BRAIN` |
| 10 | `workers/hybrid` | `undal-hybrid` | `hybrid.api.undal.bsdc.info.bd` | Router only (no DB) |
| — | `apps/web` | `undal-mn-bsdc` (Pages) | `undal.bsdc.info.bd` | Pages Functions (media proxy, SEO) |
| — | `apps/admin` | `undal-admin-bsdc` (Pages) | `admin.undal.bsdc.info.bd` | Pages Functions (admin proxy, SEO) |

Service bindings (Worker → Worker, zero public hop, zero extra latency) are
preferred over public `fetch()` between Undal workers. Public URLs exist for
clients (apps) and for the hybrid gateway only.

---

## 4. File-size & cohesion rules (CI-enforced)

1. **≤700 lines per file** (source, SQL, docs, workflows). CI fails the build
   if any tracked file exceeds it (allowlist: generated files only, e.g.
   `routes.generated.ts`, with a header comment + size cap).
2. **One responsibility per file.** If a file needs a second `// ──` section
   header to explain itself, split it. Route files: one resource. Service
   files: one use-case. Math files: one formula family.
3. **Barrels re-export only.** `index.ts` files contain no logic.
4. **No circular imports.** `shared-*` packages depend on nothing inside
   `undal/` except other `shared-*` packages (DAG: types → math → config).
5. **Tests live next to code** (`test/` folder per package/app/worker).
   Every math function has a unit test with worked examples from
   `04-ai-math-statemachines.md`. Every endpoint has a contract test.
6. **SQL:** one migration per concern (`0154` schema, `0155` RLS, later
   `0156+` per feature). Migrations are **idempotent** (`IF NOT EXISTS`,
   `DO $$` guards) and **replay-safe** (CI applies twice).
7. **Naming:** `kebab-case` files, `PascalCase` components, `camelCase`
   functions, `UPPER_SNAKE` constants, `undal_` table prefix, `undal-`
   Worker names, `undal_` D1 database name.
8. **Six audit scripts** (R26), each a rule no reviewer should have to remember:
   `file-size`, `no-mock`, `lint-tokens`, `lint-search-path`, `audit-grants`
   (anon reads only on the storefront list; no ledger is mutable),
   `audit-licence` (no AGPL/SSPL/unlicensed), `audit-rate-limits` (every write
   needs a session or an inventoried guard), `audit-bundle` (every local
   `href`/`src` resolves; per-file and total weight). The first four run from
   `npm run lint`; grants needs Postgres and runs in the database job.

---

## 5. Dependency rules (free-tier only)

| Layer | Allowed | Forbidden |
|---|---|---|
| Web/Admin | React 18, Vite, TS strict, Tailwind, Leaflet/MapLibre + OSM, Firebase JS SDK, Supabase JS, Zod, Zustand, React Query | Paid UI kits, paid map tiles, paid analytics |
| Workers | Hono (or native `Request`/`Response`), Zod, `jose` (JWT), Supabase REST via `fetch`, D1 binding | Express, paid edge middleware, paid AI APIs |
| Android | Kotlin + Compose, Hilt, Retrofit/OkHttp, Room, Firebase Android SDK, ML Kit (QR) | Paid SDKs, paid SMS/OTP |
| CI/CD | GitHub Actions, Wrangler, Gradle, Node 20, JDK 21 | Paid CI minutes beyond free tier, paid deploy tools |
| Media | imgbb (public), Cloudinary free tier (private/PDF) | Paid storage, S3 without need |

Licence gate (inherited from BSDC `ci.yml`): every runtime dependency must be
PASVL-permitted; `node main-site/scripts/licence-report.mjs --check` stays
green. Undal adds `undal/scripts/licence-check.mjs` with the same policy.

---

## 6. What Response 1 creates vs. what later responses create

**Response 1 (this response):** `docs/undal/` (6 docs), `supabase/migrations/
0154+0155`, `undal/workers/tracking/schema.sql`, `undal/README.md`,
`.github/workflows/undal-*.yml` (×4). No app/worker source yet — the
skeletons above are **contracts** that Responses 3+ must instantiate exactly.

**Responses 3–30:** instantiate `undal/apps/*`, `undal/workers/*`,
`undal/packages/*`, `undal/android/*` per `06-execution-roadmap.md`. Any
deviation from §2–§5 requires a blueprint amendment in `docs/undal/` first.

---

*Response 1 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
