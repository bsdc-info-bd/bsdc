# 22 — R45 plan: the ten responses, their scope, and what proves each one

> **Plan response 2 of 2.** `21-platform-audit-r45.md` measured the tree; this schedules
> the work against it. Four decisions were taken by the platform owner and are recorded in
> §1 — they are settled and are not re-litigated in a build response. The web-stack
> decision has its own specification in `23-web-stack.md`, because adopting another
> platform's stack is a set of exact versions and a prerender contract, not a preference.
>
> Numbering continues the series: the previous upgrade was R31–R44, so these are
> **R46–R55**. `21` is R45.

---

## 1. Decisions taken

| # | Question | Decision | Consequence |
|---|---|---|---|
| 1 | Web stack for site + admin | **Adopt the BSDC platform's stack** — React 18.3.1, react-router-dom 7.18.7, Vite 6.4.6, TypeScript 5.6.2, Tailwind 3.4.13, TanStack Query 5.59.0, zustand 4.5.5, zod 4.6.7, i18next 26.3.4, vitest 4.1.12 — **with the prerender step kept**, exactly as `main-site` does it (`tsc --noEmit && vite build && node scripts/prerender.mjs`) | The React-vs-prerender conflict in `21` §5.1 dissolves: BSDC has both, so Undal gets both. Specified in `23-web-stack.md`. |
| 2 | Worker topology | **Split out `admin` only.** `brain` stays folded into `core` (its removal was deliberate — a binding to a nonexistent Worker makes `wrangler deploy` refuse outright). `advanced-brain-ai` is not created. | **70** admin routes move out of `core`'s 216. New hostname must be `admin.api.undal.bsdc.info.bd`: `deploy-edge.py` L52 rejects any pattern outside `[a-z0-9.-]+\.api\.undal\.bsdc\.info\.bd`, and L47 rejects a worker directory with no entry in `SECRETS`. |
| 3 | Numeric targets | **Aim at them at full volume** — 15,000+ lines per response rather than the ~3,800 the previous series averaged, on the grounds that the per-response output ceiling is far above what R31–R41 used. | §2 replaces the arithmetic in `21` §3.1 with a plan built on 15k/response. |
| 4 | First build surface | **Backend + AI first.** | R46–R50 are backend; the web migration is R51–R52; Android is R53–R54; proof and handover are R55. |

### 1.1 One finding that changes the web plan

`deploy-edge.py` L20 already reads:

```python
PAGES = {'site': 'undal-site', 'web': 'undal-mn-bsdc', 'admin': 'undal-admin-bsdc'}
```

and L66 includes a Pages project only `if (root / 'apps' / directory / 'package.json').is_file()`.
Only `apps/site` exists, so the two Pages projects the brief names — `undal-mn-bsdc` and
`undal-admin-bsdc` — are **already wired into the deploy plan and silently skipped**.
Creating `apps/web/` and `apps/admin/` with a `package.json` puts them live with no change
to the deploy script. That is the seam the web migration is planned around: the new apps
are additions, not replacements, and `apps/site` keeps serving until they do.

---

## 2. The volume plan

`21` §3.1 computed ~38,000 lines for ten responses from the observed R31–R41 rate. The
owner's answer is that the rate was self-limited, not ceiling-limited, and that 15,000+
lines per response is available. Planned against that figure:

| Target (brief) | Now | Ten responses at 15k lines | Verdict |
|---|---|---|---|
| 50+ migrations | 50 (`0154`–`0203`) | +30–60, each with a proof | **Met already**, grows further |
| 4,000+ files | 656 | 150,000 new lines over ~3,300 new files needs an **average of ~45 lines/file**, against today's 217 | **Reachable, and only one way** — see below |
| 500,000+ lines | 142,355 | lands at ~292,000 | **Not reachable in ten** at 15k/response; 500k needs ~35,800 lines per response. Either the series runs longer or the total moves. Reported honestly each response. |
| 200+ Android screens per app | 8 / 9 / 9 | ~600 screens at ~150 lines each **with a shared kit** ≈ 90,000 lines of Kotlin | **Reachable only if the kit exists first** (R53 builds it before it builds screens) |
| 2,000+ admin features | 299 routes | see §2.2 | Depends on the counting unit |

### 2.1 How the file count is actually reached

The only mechanism that produces 3,300 files from 150,000 lines without inventing content
is **decomposition** — and the 700-line rule already demands it. A file at 45 lines average
means one component per file, one hook per file, one zod schema per file, one query per
file, one string namespace per file, one test per unit. That is what `main-site` and
`corporate-kit` look like, and it is what R51 adopts. So the file target and the
web-stack decision are the same decision: **the React migration is what makes 4,000 files
possible**, because 217-line hand-rolled prerender modules cannot be split that finely
without becoming nonsense.

Two rules hold while doing it:

- A file exists because a concern lives in it. `file-size.mjs` and `no-mock.mjs` stay as
  they are, and anything that trips them gets reworked — **the gates are not weakened to
  make a count**, which is a standing instruction from earlier in this project and is not
  reversed by a volume target.
- Every response reports its delta in the five columns of `15-master-plan.md` §1 (files,
  lines, routes, screens, migrations). If a response added documentation and no code, the
  table says so.

### 2.2 What counts as an admin feature

`13-feature-registry.md` is **generated from the routers**, and `feature-registry.mjs
--check` fails when the document and the code disagree. That generator is the counting
authority: whatever unit is chosen must be emitted by it, never tallied by hand
(`14-handover.md` §4: if two files must agree, generate one of them). R46 extends the
registry to emit **three** units per route — the route, the permission it requires, and
the operator capability it serves — so "2,000 admin features" has a machine-checkable
meaning instead of a rhetorical one. The target is then whatever the generator prints.

---

## 3. The schedule

Each response ends with the gate green and pushed. "Gate" means: `npm run lint` (14
scripts), `npm run typecheck`, `npx vitest run`, `npm run build`, `release-check.mjs`,
`audit-bundle.mjs`, `preflight.mjs`, `feature-registry.mjs --check`, plus
`undal/scripts/lint-txn.mjs` for anything touching a migration.

### R46 — Split `undal-admin` out of `core`; the registry's three units

The structural response. Nothing else can be planned on top of a 216-route worker that is
about to lose 70 routes.

- `undal/workers/admin/` — `wrangler.toml` (`name = "undal-admin"`, `main`, `workers_dev =
  false`, `preview_urls = false`, `routes = [{ pattern = "admin.api.undal.bsdc.info.bd",
  custom_domain = true }]`, `[observability] enabled = true`, `[vars] UNDAL_WORKER =
  "admin"`), entry point, and the router built with the same `createWorker` from
  `@undal/shared-edge`.
- `'admin': (BACKEND + INTERNAL, ())` added to `SECRETS` in `deploy-edge.py` — the worker
  is not deployed without it (L47 raises). No `CRON`: the cron clocks stay on `realtime`,
  `hybrid-core` and `tracking`, because one clock per job is what `dispatch`'s comment
  already argues for.
- The 70 `/admin/*` routes move with their handlers, guards, schemas and tests. `core`
  keeps a service binding to `undal-admin` only if a core route genuinely calls one;
  otherwise no binding is added, since an unused binding is exactly the mistake recorded
  in `core/wrangler.toml`.
- `audit-monitoring.mjs` — every alert's worker attribution updated; the gate prints the
  mapping, so a stale one fails the build rather than misfiring an alert at 3 a.m.
- Registry generator emits route + permission + capability; `13-feature-registry.md`
  regenerated.
- **Acceptance:** 2,526 tests still pass with the admin tests relocated, not deleted;
  `deploy-edge.py`'s `plan()` lists eight workers; both hostnames validated by the regex;
  no route lost — the pre-split and post-split route sets are diffed and the diff is empty
  apart from the moved prefix; `preflight.mjs` fatal count unchanged at 8.

### R47 — Batching becomes real

`shared-math` already computes capacity, prep-spread and a marginal-detour ceiling, and
`15-master-plan.md` §2 records the math as shipped. What is not shipped is an *offer* with
two drops in it.

- Multi-drop offer construction and acceptance; per-leg ETA and per-leg sequence; the
  rider sees the whole run, not one order.
- Ledger correctness for a batch: commission, tax, the 3% rider bonus and the small-order
  fee split must be computed per order and reconciled to the batch total. `prove-*.sql`
  asserts the sum, because a batching bug that loses ৳3 across 400 orders is invisible
  without it.
- Batching interacts with the delivery-proof trigger (`guard_delivery_proof` refuses
  `on_the_way → delivered` without a proof row) and with the PIN threshold
  (`undal.delivery_pin_threshold()` vs `DeliveryProof.PIN_THRESHOLD_POISHA`, pinned by
  `delivery-proof-parity.test.ts`). Both must hold per leg.
- **Acceptance:** a batch of two orders assigned, picked up, delivered and reconciled in a
  proof; detour ceiling respected — a batch whose marginal detour exceeds it is refused,
  and the refusal is asserted; no double offer to the same rider (one live offer per order
  stays true per order).

### R48 — The ten ranking stages, measured

`04-ai-math-statemachines.md` specifies ten stages; `core/src/services/brain.ts` builds the
list `GET /stores` returns. Nothing proves which stage changed an outcome.

- Per-stage instrumentation writing an explainability row per scored store, so "why is this
  restaurant first?" has an answer that is data and not a guess.
- Personalised features from real history: cuisine affinity, reorder rate, basket shape,
  delivery-address cluster. No third-party model — the brief is explicit that the AI is
  ours, and `15-master-plan.md` records the same.
- An evaluation harness that scores the ranker against recorded outcomes and prints a
  number, so a later change that makes ranking worse is caught by a gate instead of by a
  vendor complaining.
- **Acceptance:** all ten stages emit a row; a query with no history falls back to the
  non-personalised ordering and says so; the harness runs in CI and fails on a regression
  against a pinned baseline.

### R49 — Demand forecast and per-zone pricing

- Forecast by zone, hour-of-day, day-of-week and weather, from the platform's own order
  history. Stored, versioned, and readable by the pricing engine.
- Surge driven by *forecast vs available capacity* rather than by realised SDR alone, with
  the existing bands (1.5–2.2 / 1.2–1.4 / 1.0) as the ceiling so a forecast bug cannot
  double a fare.
- Geofence-driven pricing matrix, editable in the admin panel, with the edit audited — and
  with `14-handover.md` §3.1a respected: `revenue_report` resolves zone by containment at
  read time, so redrawing a polygon moves yesterday's revenue. A zone change must therefore
  quote a settlement run for history and be recorded, not silently applied.
- **Acceptance:** a forecast feeds a fare and the fare stays inside the band; a zone redraw
  produces an audit row and does not alter a closed invoice; `prove-*.sql` covers both.

### R50 — Ops intelligence: fraud, scoring, dispute triage

The R44 sweep writes `undal_fraud_findings` only, and detectors never suspend, freeze or
penalise (`0200`, asserted by `prove-fraud.sql` §6). That invariant is kept.

- Rider and vendor scoring from the platform's own ledger history; anomaly detection across
  remittance, cancellation and refund patterns; dispute triage that ranks a queue by
  exposure rather than by arrival time.
- `raise_finding` stays idempotent per open `(kind, subject)` and severity only rises.
- **Acceptance:** `prove-fraud.sql` still passes unmodified; a new detector that attempts a
  write outside `undal_fraud_findings` fails a test; no customer or rider screen prints
  "fraud" (`FraudCopyRules.NEVER_SHOWN` holds).

### R51 — Web platform I: `apps/web` on the BSDC stack

The public site as a React app, per `23-web-stack.md`. `apps/site` keeps serving until
`apps/web` proves itself; both are Pages projects and both deploy.

- **Acceptance:** `apps/web/package.json` exists so `deploy-edge.py` picks it up as
  `undal-mn-bsdc`; `vite build` + `prerender.mjs` produce full HTML with content in it for
  every route in `static-routes.json`, plus `sitemap.xml` and `robots.txt`; zero routes
  render an empty `#root`; the existing 50 px gate passes on the new markup; bn and en both
  prerender.

### R52 — Web platform II: `apps/admin` on the BSDC stack

The operator's panel as a real app against the `undal-admin` worker built in R46: live
fleet command, dispatch controls, the pricing matrix editor, governance and KYC, money and
invoices, disputes, exports, the read-audit.

- **Acceptance:** `undal-admin-bsdc` deploys; every panel calls a real route with a real
  permission from the registry; RBAC and TOTP behaviour asserted by tests; the immutable
  audit log has no edit and no delete path in the UI or the API.

### R53 — Customer Android app, with the shared kit first

8 screens today. The kit is the point: `corporate-kit` is the precedent in this repo, and a
screen built from it is ~150 lines instead of ~420. That is what makes 200 screens per app
affordable.

- Kit first — the shared components, their themes, their strings, their tests. Then the
  screens: search and filters, favourites, reorder, wallet, referral, loyalty, scheduled
  orders, substitution choices, address book, order tracking depth, help, settings.
- **Acceptance:** every screen compiles in CI (no JDK here, so a push is the compiler);
  `audit-android-modules.mjs` keeps the four modules one-way; `lint-kotlin.mjs` passes;
  strings land in both languages via the existing translation ledger, not inline; the empty
  state says there are no vendors rather than showing a skeleton forever.

### R54 — Vendor and rider Android apps

Vendor: menu variants and add-ons, combos, availability windows, inventory, the board's
depth, statements. Rider: earnings detail, history, tiers, incentives, batch acceptance
(from R47), remittance flow depth.

- **Acceptance:** same gates as R53, plus `gen-earnings-parity.mjs --check` still agrees
  with `shared-math` after any earnings change, and the QR refusals in `18-rider-app.md`
  still refuse.

### R55 — Proof, browser, and the handover rewritten

- A browser job for Undal in Actions, so the 50 px requirement and the prerendered content
  stop being static claims and become a rendered assertion. `14-handover.md` §3.1 is
  explicit that nothing proves the layout today, and §3.5 defers the BSDC platform suites —
  both are closed here or named as still open.
- Pristine replay: every migration from empty, twice, with `lint-txn.mjs` and
  `lint-search-path.mjs` clean (the `0206` fix at `4809380` is the precedent: the file was
  repaired rather than grandfathered).
- The doze matrix re-counted: `17-fcm-doze-matrix.md` pins four proved rows and six claims,
  and the test asserts that count so a claim cannot be quietly promoted. R55 either proves
  a row on a device or leaves the count alone.
- `14-handover.md` rewritten against the new tree, and `21` §1 re-measured.
- **Acceptance:** the numbers in `21` §1 are re-run and the new values published; every
  claim still marked as a claim; the gate green; the platform suites run before merge.

---

## 4. Invariants every response holds

These are not aspirations; each is enforced by something that already fails a build.

1. **COD only.** No payment gateway, no card, no wallet top-up that creates customer credit.
2. **Data-only FCM.** `fcm-channels.test.ts` asserts no `notification` block for all
   thirteen types. A fourteenth type inherits the assertion or the test fails.
3. **Integer poisha everywhere.** No float reaches a ledger column.
4. **No mock, demo, seed or placeholder content.** `no-mock.mjs` inspects 213 source files
   today and the count only grows.
5. **700 lines per file**, source and documentation alike. `file-size.mjs` inspects 591.
6. **No gate is weakened to make CI green.** `lint-txn.mjs`'s grandfathered list stays at
   fifteen.
7. **Every migration ends** `set search_path = public, extensions, pg_temp;` and carries no
   transaction control of its own.
8. **Proofs run `--single-transaction`** and delete their own fixtures.
9. **If two files must agree, one of them is generated** — registry, channel table,
   earnings parity, alert list.
10. **The empty state is a real state.** A new vendor-less zone shows "no vendors", not a
    spinner.

---

## 5. Out of scope for every response

- **LOSDA.** Not held. `14-handover.md` §3.3 and `templates/LOSDA-REQUEST.md`. A human gate;
  no response closes it, and commercial operation waits on it.
- **Force-stopped apps.** FCM cannot start them on any platform. Row 7 of the doze matrix is
  the analysis and it does not change. The mitigation (reconciliation on resume, 60 s TTL,
  45 s loop ceiling) is already built.
- **The Cloudflare edge 403.** Seven workers' `/health` returned 403 to the deploy smoke
  check. `/health` is public and the limiter answers 429, so no worker code path produces
  it. The diagnostics at `4a2e122` name the blocker in a check annotation; the fix is in the
  Cloudflare account — WAF custom rules, Bot Fight Mode, or an Access application over those
  hostnames. No response changes a WAF setting blind.
- **Secrets.** `preflight.mjs` lists them; four degraded ones (`UNDAL_PUBLIC_DOMAIN`,
  `UNDAL_ANDROID_SHA256`, `UNDAL_APPLE_TEAM_ID`, `UNDAL_TILE_URL`) turn off App Links,
  universal links and map tiles rather than blocking a deploy.
- **A handset, a browser and a JDK in this sandbox.** None exist. CI is the only Kotlin
  compiler; R55 is what adds a browser.
- **CockroachDB, TiDB, MySQL.** Supabase Postgres + PostGIS is the relational store and
  Cloudflare D1 holds ephemeral rider tracking. Stated in the brief and unchanged.
