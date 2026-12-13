# 21 — Platform audit at R45: what exists, measured, and what the brief still needs

> **Plan response 1 of 2.** This file is an audit, not a promise. Every number in §1 came
> from a command run against the tree at `4809380`; the command is named beside it so a
> successor can re-run it and get the same figure or a better one. The rule
> `14-handover.md` is written under applies here: **a claim that cannot be run is marked
> as a claim.**
>
> It exists because the brief that opened R45 described Undal as "the basic architecture
> and basic implementation, just like small project". That description does not match the
> tree. Planning an upgrade to a platform requires knowing which platform is there, and
> §2 is the list of things that must not be rebuilt because they already work.

---

## 1. The tree, measured

| Surface | Value | Command |
|---|---|---|
| Files under `undal/` | **656** | `find undal -type f -not -path "*/node_modules/*" \| wc -l` |
| Code lines (ts, tsx, kt, py, sql, mjs) | **142,355** | same `find` piped to `cat \| wc -l` |
| TypeScript / Kotlin / SQL / mjs files | 324 / 172 / 44 / 22 | `find … \| sed 's/.*\.//' \| sort \| uniq -c` |
| Workers | **7** (core, dispatch, hybrid, hybrid-core, notifications, realtime, tracking) | `ls undal/workers` |
| Registered routes | **299** | `node scripts/feature-registry.mjs --check` |
| Web apps | **1** (`apps/site`), prerendered, **no React anywhere** | `grep -rl react undal/**/package.json` → empty |
| Prerendered pages | **67** HTML files = ~34 paths × 2 locales (bn, en) | `npm run build` then `find apps/site/dist -name '*.html'` |
| Android | 1 module graph, 4 Gradle modules (`:core :data :ui :app`), **3 flavours** | `undal/android/settings.gradle.kts` |
| Android screens | **26** — customer 8, rider 9, vendor 9 | `find undal/android/app/src/<flavour> -name '*Screen.kt'` |
| Kotlin files | 172 (`:core` 36, `:data` 7, `:ui` 2, `:app` 127) | `npm run lint` → the module-graph gate |
| Undal migrations | **50**, `0154`–`0203`, at repo-root `supabase/migrations/` | `ls supabase/migrations \| grep -c undal` |
| Test suite | **128 files / 2526 tests, all passing** | `npx vitest run` |
| Lint gates | **14, all passing locally** | `npm run lint` |
| 700-line budget | 579 of 591 inspected files within budget | `node scripts/file-size.mjs` |
| Documents in this set | 24, ~7,266 lines | `wc -l docs/undal/*.md` |
| Deploy readiness from a bare sandbox | 8 fatal, 4 degraded, 0 ok | `node scripts/preflight.mjs` |

The last row is not a defect: the fatal set is deploy-time secrets that live in GitHub
Actions, and one is `apps/site/dist`, which a build creates. `14-handover.md` §3.4 records
the same shape as the documented "nothing is configured here" baseline.

### 1.1 Where the 142,355 lines actually are

| Worker | Routes | Lines | Note |
|---|---|---|---|
| `core` | 216 | 39,906 | catalogue, cart, checkout, orders, admin ops, **and the ranker** (`src/services/brain.ts`) |
| `dispatch` | 36 | 5,775 | assignment, batching, offers |
| `realtime` | 6 | 3,004 | presence, channels |
| `tracking` | 10 | 1,875 | D1 rider positions, 100 m gate, purge |
| `hybrid-core` | 5 | 1,373 | |
| `notifications` | 7 | 1,285 | data-only FCM, service-account signer |
| `hybrid` | 12 | 1,075 | |

One Worker holds 73% of the routes. That is a fact about the current shape, and §5 asks
whether the brief's ten-Worker topology should change it.

---

## 2. Already at or above the brief — do not rebuild

Verified at R45 means a command in §1 or a file read in this session produced it.
"Doc claim" means it is asserted by an earlier document and was **not** re-run here; those
rows are the ones to re-prove before trusting them in a build response.

| Brief requirement | Where | Status |
|---|---|---|
| Data-only FCM, no `notification` block, 13 message types | `packages/shared-edge/src/fcm-channels.ts` | **verified**: the channel gate prints "4 channels, 13 types" |
| Channel table generated into Kotlin, checked in CI | `scripts/gen-android-channels.mjs` → `NotificationChannels.kt` | **verified**: `npm run lint` asserts the two agree |
| Looping alert tone with a local ceiling | `LoopController` in `:core`, 45 s ceiling vs 60 s TTL | doc claim (`17-fcm-doze-matrix.md` §3) |
| Fare: base + 12৳/km motorbike, 8৳/km bicycle, SDR bands 1.5–2.2 / 1.2–1.4 / 1.0, rain +20%, storm +40%, traffic per 5 min | `packages/shared-math/src/fare.ts` | doc claim (`15-master-plan.md` §2); the earnings-parity gate prints "30 rate rows, 8 periods" — **verified that the fixture and the math agree** |
| Small-order fee ৳25 above ৳100, split ৳5 rider / ৳5 vendor | `shared-math/src/money.ts`, `core/src/services/order.ts` | doc claim |
| 15% commission, 5% tax, 3% rider bonus funded from the tax | `order.ts`, one allocation function | doc claim |
| All money as integer poisha | `roundPoisha` | **verified**: `no-mock` and the math suite run on it |
| COD-only, remittance with selfie + bKash transaction id, rider blocked until approved | `cod-rider.ts`, `admin-cash.ts`, `undal_cod_remittances` | doc claim (`14-handover.md` §5b rule 6) |
| Weekly invoices: riders Friday, vendors Saturday, PDF to Cloudinary | `invoices.ts`, `invoice-documents.ts` | doc claim |
| Rider tracking: 100 m movement gate, D1 channel, purge on offline, no cron | `workers/tracking` | doc claim |
| Presence: 2 s stall detection, re-check prompt, unreachable vendor → cancel | `lifecycle.ts`, migration `0175` | doc claim |
| QR pickup scan, Google Maps handoff | rider flavour, `18-rider-app.md` | doc claim; the rider flavour has 9 screens (**verified count**) |
| Admin: KYC, cash, disputes, promos, command map, live order tower, audit log | `apps/site/src/admin-pages.ts` and the `admin-*` client modules | **verified the pages build**: `admin/`, `admin/insight/`, `admin/map/` are in `dist/` |
| RBAC beyond `admin`, TOTP, session timeout, read-audit, immutable log | R39 | doc claim (`15-master-plan.md` §4) |
| Outbox written by trigger in the fact's transaction, job leases, per-channel circuit breaker | R41 | doc claim |
| Signed release APK **and** Play AAB from Actions, keystore from secrets, zero CLI | `.github/workflows/undal-android.yml` | **verified by reading the workflow**: three flavours assembled, one APK per flavour asserted, keystore restored only on tag or `release` dispatch |
| Prerendered SEO pages, full HTML not an empty shell, two locales | `apps/site/src/build.ts` | **verified**: 67 files in `dist/`, and the build prints "built 2 locales" |
| Responsive down to 50 px | `scripts/audit-narrow.mjs` | **verified the gate passes**; it is a static check — `14-handover.md` §3.1 is explicit that nothing proves the rendered layout |
| 42 database proofs replaying from empty | `undal/supabase/checks/prove*.sql` | doc claim; needs a PostgreSQL DSN this sandbox does not have |
| PASVL-1.0 licence | referenced in `README.md` | **verified as a reference**; the LOSDA it requires is **not held** (§4) |

---

## 3. The gap, against the brief's own numbers

| Brief target | Now | What closing it honestly requires |
|---|---|---|
| 4,000+ files at `/undal` | 656 | Roughly six times the tree. Files are a consequence of surface: at the enforced 700-line budget, 4,000 files means up to 2.8M lines of capacity, so the binding constraint is never the file count — it is how much real behaviour exists to put in them. |
| 500,000+ lines of code | 142,355 | 3.5×. `15-master-plan.md` §1.1 already answered a 300,000-line version of this question and the answer has not changed: lines follow surface, and the only honest way to reach them is to multiply routes, screens, failure modes and proofs. |
| 200+ Android screens **per app** | 8 / 9 / 9 = 26 | 600 screens. At a realistic ~420 lines per screen once the ViewModel, its state, its strings in two languages and its tests are written, that is **~250,000 lines of Kotlin** — 12× the current 20,000. |
| 50+ migrations on the existing system | 50 Undal migrations (`0154`–`0203`) | **Already met.** New work adds to it; the next free number is `0210` (BSDC holds `0204`–`0209`). |
| 2,000+ working admin features | 299 routes across all seven Workers, one admin page with three views | The single largest gap in the brief, and the one where "features" needs a definition before it can be counted — see §5. |
| 10 Workers | 7 | `brain` was **deliberately folded into `core`**: `workers/core/wrangler.toml` records that a binding to a `undal-brain` service that did not exist made `wrangler deploy` refuse the Worker outright. `admin` and `advanced-brain-ai` do not exist. |

### 3.1 The arithmetic of ten responses, stated plainly

The brief asks for ten build responses after two plan responses. The previous series
(R31–R41) added ~42,000 lines across eleven responses — about 3,800 lines each, of which
13,800 were tests and proofs rather than features. That is the observed rate for this tree
with these gates, and it is the rate to plan against.

Ten responses at that rate is **~38,000 lines**, which buys roughly:

- 80–120 new Android screens, not 600;
- 150–250 new routes, not 2,000 admin features;
- 20–40 migrations, each with a proof;
- every one of them under the lint gates (14 at R45, 15 from R46), or not at all.

There are three ways to answer that, and only two of them are honest:

- **(a)** Ten responses aimed at the highest-value gaps, with the numeric targets treated
  as direction rather than quota. Recommended, and §6 is drafted for it.
- **(b)** A longer series — 30+ responses — that approaches the numbers by accumulating
  real surface. Slower, and it is the only way the numbers and the quality bar both hold.
- **(c)** Hit the numbers in ten responses by padding: screens that render nothing,
  wrappers that forward arguments, files split to make a count. `no-mock.mjs` and
  `file-size.mjs` would not catch all of it, and the platform would be worse for it.
  **This one I will not do**, and `15-master-plan.md` §1.1 rules it out for the same reason.

Whichever is chosen, each response reports its delta in the five columns of
`15-master-plan.md` §1 so the trend is visible and a response that only added
documentation says so.

---

## 4. Limits that no response can remove

Named here so a later response does not rediscover them as a bug, and so nobody is
promised something the platform forbids.

1. **A force-stopped app receives nothing.** Not a data message, not a notification, not
   a high-priority one. `17-fcm-doze-matrix.md` row 7 is the analysis and it has not
   changed: the OEM "cleaner" on a Xiaomi or a Realme puts the app in a state where the
   platform is not allowed to start it. The brief's "must work even the app is closed" is
   achievable for swipe-away and not for force-stop, anywhere, by anybody. The design
   answer is reconciliation on resume plus a 60 s TTL, and it is already built.
2. **No handset, no browser, no JDK in this sandbox.** Six of the ten doze/kill rows stay
   claims; no Kotlin change can be compiled locally, so CI is the only compiler and every
   Android response is verified by a push. No rendered layout can be looked at — the 50 px
   requirement is checked statically and that is the ceiling of what is checkable here.
3. **No network beyond GitHub, npm and PyPI.** Cloudflare, Supabase, FCM, imgbb,
   Cloudinary and OSRM are all unreachable from here, so nothing that talks to them can be
   exercised locally. That is why `Undal Deploy`'s 403 had to be answered with diagnostics
   that travel in a check annotation rather than with a request.
4. **`Undal Deploy` is red at the edge, not in the code.** Seven Workers on seven custom
   domains plus a `pages.dev` URL all returned 403 to the smoke check. `/health` is a
   public GET with no role and no profile requirement, and the limiter answers 429, so no
   Worker code path produces it. The fix is in the Cloudflare account — WAF custom rules,
   Bot Fight Mode, or an Access application covering those hostnames.
5. **LOSDA is not held.** PASVL-1.0 requires a Legal Ownership and Source Data Agreement
   before commercial operation (`14-handover.md` §3.3). It is a human-owned gate and the
   only item in this file that no response can close.
6. **Secrets are the owner's to set.** `preflight.mjs` names them; the degraded four
   (`UNDAL_PUBLIC_DOMAIN`, `UNDAL_ANDROID_SHA256`, `UNDAL_APPLE_TEAM_ID`,
   `UNDAL_TILE_URL`) turn off App Links, universal links and map tiles rather than
   stopping a deploy.

---

## 5. Decisions this plan needs before R46

1. **Web stack.** The brief says React + Vite + TypeScript for the site and the admin
   panel. The tree says "no framework and no runtime JS: this page has to load on a 3G
   connection in Sylhet on a mid-range Android, and 9 KB of HTML does that better than
   300 KB of hydration" (`apps/site/src/pages.ts`). Both cannot win. The brief *also*
   demands full prerendered content for crawlers, which is what the current build does and
   what a client-rendered SPA does not.
2. **Worker topology.** Whether to create `brain`, `admin` and `advanced-brain-ai` as
   separate Workers — and note that the brief puts worker 9 on `api.bsdc.info.bd` (the
   BSDC apex, not Undal) and spells worker 10 `hybrid.api.undal.badc.info.bd`, which is
   either a typo for `bsdc` or a fourth domain. Splitting `core` means moving 216 routes.
3. **What counts as a "feature"** for the 2,000-feature admin target. Routes? Controls?
   Named operator capabilities? The registry already counts 299 routes and is generated
   from the routers, so whatever the unit is, it should be generated the same way rather
   than tallied by hand.
4. **First build surface.** Android screens, admin depth, customer web growth, or
   backend/AI. They are not equally blocked: Android is the slowest to verify (CI is the
   only compiler) and the web surfaces are the fastest.
5. **Extend, not rewrite.** Nothing in this audit suggests a rewrite, and a rewrite would
   discard 2,526 passing tests and 42 proofs. Confirmation is still worth having, because
   the brief's "the /undal contains the basic architecture and basic implementation"
   reads as though a rebuild was expected.

---

## 6. Draft shape of the ten responses (pending §5)

Deliberately a skeleton: the order changes with the answers above, and a plan that
survives contact with §5 is worth more than one that is detailed now and wrong on R46.

| # | Working title | Depends on |
|---|---|---|
| 46 | Foundations: the decisions in §5 applied — worker topology, web stack, the generated feature unit, and a browser job for Undal so a layout claim can finally be proven | §5 |
| 47 | Admin panel I: the surfaces the brief names first — live fleet command, dispatch controls, pricing matrix editor | 46 |
| 48 | Admin panel II: governance, money, disputes, exports, the read-audit | 47 |
| 49 | Customer app I: the screens between open and order — search with filters, favourites, reorder | 46 |
| 50 | Customer app II: wallet, referral, loyalty, scheduled orders, substitution | 49 |
| 51 | Vendor app: menu depth — variants, add-ons, combos, availability windows, inventory | 46 |
| 52 | Rider app: earnings, history, tiers, incentives, batch acceptance | 46 |
| 53 | Brain: batching actually offered, demand forecast, per-zone pricing, the ranking's ten stages measured | 47 |
| 54 | Reliability and proof: the new surface's proofs, the pristine replay, the doze matrix re-counted | 47–53 |
| 55 | Handover audit: the numbers re-measured, the claims re-marked, `14-handover.md` rewritten against the new tree | all |

Every response ends with the gate green — `npm run lint` (14 gates at R45; 15 from R46,
which added `audit-ops-exports.mjs`), typecheck, vitest,
`release-check`, `feature-registry --check`, `audit-bundle` — and is committed and pushed,
per `15-master-plan.md` §5.

---

## 7. What this document is not

It is not the plan. It is the measurement the plan has to be honest about, and the list of
questions the plan cannot answer for itself. Plan response 2 replaces §6 with a schedule
that has acceptance gates per response, in the shape of `06-execution-roadmap.md`.
