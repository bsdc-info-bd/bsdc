# 14 — Handover: what is proven, what is not, and what not to assume

> Response 30, the last one. Thirty responses built a platform; this document is the
> part that survives the people who built it. It is not a summary — `09-response-log.md`
> is the log and `10-as-built.md` is the per-Worker detail. This is the **audit**: the
> claims that a command re-proves, the gaps that none does, and the handful of facts a
> successor will otherwise rediscover the expensive way.
>
> The rule this file is written under: **a claim that cannot be run is marked as a claim.**
> Three documents in this set used to say "verified" about things that were not, and each
> is corrected here rather than quietly softened.

---

## 1. The gate, and how to run all of it

Everything below is one sequence, in the order a defect should be found:

```bash
cd undal
npm run lint          # 15 gates: budget, no-mock, tokens, search_path, transactions, docs,
                      # Kotlin, the Android module graph, the shared-ops export map and the
                      # no-Worker-imports-a-Worker rule, the generated channel table, the
                      # earnings parity fixture, narrow layout, licences, rate limits, alerts
npm run typecheck     # every workspace
npx vitest run        # the suite
npm run build         # site + Workers
node scripts/audit-bundle.mjs      # every local reference in the built site resolves
node scripts/release-check.mjs     # one version, across the tree
node scripts/lint-docs.mjs         # every link and every numbered reference in this set
node scripts/feature-registry.mjs --check   # 13-feature-registry.md still matches the code
node scripts/preflight.mjs         # which secrets and domain facts are still unset
```

and, against a database, the two things a unit test cannot prove:

```bash
# pristine replay + every proof, each in its own transaction
for f in supabase/checks/prove*.sql; do psql -v ON_ERROR_STOP=1 --single-transaction -f "$f"; done
# the launch check, read-only, against whatever serves customers
node scripts/launch-check.mjs --dsn "$UNDAL_DB_URL"
```

### 1.1 The baselines, as of Response 57

| Gate | Value | Fails when |
|---|---|---|
| Test suite | **145 files, 2779 tests** | any test fails |
| Database proofs | **44** files; 26 registered in the sequence | registered proof fails, or a migration does not replay |
| Source + docs budget | 620 files, **≤700 lines each** | one file crosses 700 |
| Lint scripts | **15** | see §1 |
| Route registry | **306 routes, 8 Workers** | the doc and the routers disagree |

Two of those five were stale before R49 and are corrected here rather than in the response that
made them stale: the route registry has said 300 since R47 took it to 306, and the file budget has
said 605 since before R46. Only the test-suite row is held by a test
(`apps/site/test/handover-scripts.test.ts`, equality not a bound), which is exactly why the other
two could drift — **a baseline nobody asserts is a baseline nobody notices.**

The number that matters most is the one that is not in this table: **how many of those
tests would fail if the feature were removed.** §4 is the honest accounting of the ones
where the answer is "not enough".

---

### 1.2 Checkout pricing release blocker (Response 54)

Order placement recomputes the fare but neither verifies the saved quote and its expiry nor
obtains confirmation of a changed amount. The quote table also permits direct authenticated
inserts. Do not deploy this pricing increment until server-issued quote integrity, price-change
confirmation and atomic order placement have been implemented and verified. The legacy
forecast is not safe for automated pricing; see `04` §2.6b for its sampling, timezone,
geofence and staffing limitations. Admin MFA remains unenforced on the backend per session.

---

### 1.3 Release and monitoring hold (Response 55)

The deploy script and Worker workflow hold releases containing core or admin; they do not
stop direct Cloudflare operations, Pages-only or hybrid-only deployments, or the database
workflow. See `11-release-runbook.md` §4.1. Alert definitions are not an installed monitor.
The launch signal and CLI proofs now pass against a local scratch PostgreSQL 16;
the post-fix hosted CI passed. No deployment or alert-delivery proof is claimed. See the governance hold in the runbook:
MFA is not session-bound, service-role audit attribution is unproven, and payout
actor binding and net settlement are not production-safe. A database uniqueness guard
now reserves payout ledger rows; see the migration review in the runbook.

---

## 2. What a command re-proves

Each row is a claim, the command that fails if the claim stops being true, and — the
column that makes this an audit — what the command does **not** cover.

| Claim | Proven by | Not covered |
|---|---|---|
| Every migration replays from empty onto PostgreSQL 16 | the pristine replay in §1 | a production database with data in it; migrations are additive by review, not by test |
| Row-level security separates four roles | 20 proofs, each in a transaction | a policy that is *too narrow*; proofs assert what a role can reach, rarely what it cannot |
| The money rounds the same way twice | `shared-math` tests, Example D = 80.49 | a price the platform has never seen; the cases are enumerated, not generated |
| Push fan-out reaches the right phones, once | fan-out tests, `pushes_last_hour` | the push service itself; FCM is a network the sandbox does not have |
| The site's pages render and its links resolve | `audit-bundle.mjs` on `dist/` | what they look like; no browser, so no layout assertion (see §3.1) |
| The release has one version | `release-check.mjs` | that the AAB was actually uploaded; `publish-play.mjs` does that, and it has never run against Play |
| Seven alerts name signals the launch check judges | `audit-monitoring.mjs` | that they fire; they are YAML for a service that is not deployed |
| The docs describe this tree | `lint-docs.mjs` | whether they describe it *well* |
| The registry matches the routers | `feature-registry.mjs --check` | that the routes work; `describe()` is registration, not behaviour |
| A delivery intent cannot be lost between the fact and the Worker | `prove-reliability` §1–§3, `outbox.test.ts` | a *slow* FCM: the proof shows a queued row is retried and eventually dies, not that five attempts arrive inside a minute |
| One sweep runs once across many instances | `prove-reliability` §4, `claim_job_lease` | a **clock skew** between instances. The lease is `now()` in the database, so it is one clock — but a two-minute skew in a Worker's own view of "is it time" is untested |
| A settlement is a statement and cannot be quietly replaced | `prove-reliability` §5 | a finance reader's interpretation of `gross`/`net`; the columns are asserted, the accounting policy is not |
| The reports agree with the ledger | `prove-reliability` §6, `analytics.test.ts` | a **zone that was redrawn**: the report attributes by containment at read time, so yesterday's revenue moves if somebody edits a polygon today |
| The breaker opens, probes and re-opens | `outbox.test.ts` (three states, per-channel independence) | that Cloudflare's isolate actually lives long enough to carry a circuit between ticks; a cold start is a closed breaker |

---

## 3. The gaps, named

These are the things that are **not** verified. They are listed because a successor who
finds them by surprise will assume a bug; a successor who reads them will assume a
boundary.

### 3.1 The 50 px layout requirement is built, not proven

`07-ux-screenshot-analysis.md` §6.2 used to claim a Playwright viewport test. There is no
browser in this build and no headless one in CI, so there was no such test, and the
claim has been removed. What replaced it, `scripts/audit-narrow.mjs`, checks the two
static causes of a sideways-scrolling page — a fixed `min-width` above 50 px and a
stray `white-space: nowrap` — and it found one real defect: `min-width: 10rem` on the
admin dispute filter, now `min-width: 0` inside a wrapping row.

It does **not** prove that at 50 px the page shows who is signed in, the cart count and
a way to reach help. **Nothing does.** That needs a browser; it is the first thing to add
when one is available.

### 3.1a The zone a number is attributed to can move under the report

`revenue_report` resolves a kitchen's zone by containment against `undal_geofence_zones`
**at read time**, because the zone column that would freeze it does not exist on
`undal_orders`. That is the right choice for "which zone is this order in" and the wrong one
for "what did Zone A earn last Tuesday": redraw a polygon today and yesterday's report changes.

What freezes a number is a settlement run — the window's totals are written into
`undal_settlement_runs` and its per-owner lines into `undal_settlement_lines`, and the
overlap refusal means the run cannot be replaced. So the rule for a successor is: **quote a
settlement run for history, quote `revenue_report` for the current shape of the network.**
A future response that needs the second to be stable adds `zone_id` to the order at placement,
which is a backfill and a decision, not a bug fix.

### 3.2 The customer surface is the website

`undal/android` ships the **rider** and **vendor** apps. There is no customer APK, so
every "the app" in this documentation that means a customer means `apps/site` on a phone,
and the Play rollout in `12-launch.md` covers rider and vendor only.

### 3.3 LOSDA is not held, and it blocks

PASVL-1.0 requires a LOSDA (Legal Ownership and Source Data Agreement) before commercial
operation. **None is held.** `templates/LOSDA-REQUEST.md` is the request. This is a
human-owned gate, not an engineering one, and it is the only item in this file that no
further response can close.

### 3.4 Six secrets are still unset

`scripts/preflight.mjs` reports **7 fatal, 5 degraded, 6 ok** on this tree, which is the
documented "nothing is configured" baseline, not a regression. The fatal set is the
deploy-time secrets; of the degraded set, `UNDAL_PUBLIC_DOMAIN`, `UNDAL_ANDROID_SHA256`,
`UNDAL_APPLE_TEAM_ID` and `UNDAL_TILE_URL` degrade a *feature* (App Links, maps) rather
than stopping a deploy. Unset is loud — the build says so — which is the rule: a
placeholder that ships silently is worse than a build that refuses.

### 3.5 The BSDC platform suites

The monorepo's other applications have their own suites, and this branch touches shared
tooling. They were deferred to this response by the roadmap and remain deferred: run them
before merging `arena/df599c3e-bsdc` to `main`, and expect them to be the first place a
shared-directory change shows up.

---

## 4. Six defects this set found late

Not a brag list — a pattern. Every one was found by a *generated* check rather than by
reading, and every one had been true for several responses.

| Defect | Found by | How long it was true |
|---|---|---|
| `03` pointed at ~~10-tracking.md~~, a file that never existed | `lint-docs.mjs` | ~2 responses |
| `min-width: 10rem` on the admin filter | `audit-narrow.mjs` | since Response 21 |
| A `delivered` order with no pickup could stop a launch unpaged | `audit-monitoring.mjs` | one response |
| Push failure rate divided by a total that already counted failures | `launch-check` test | one response |
| `describe()` reported an optional-auth route as `public` | the registry test | the same response it was written |
| The site's canonical URL pointed at Bengali | a string-table test | since Response 3 |

The lesson a successor should take: **if two files must agree, generate one of them.**
The registry, the threshold table and the alert list are generated or cross-checked for
exactly this reason.

---

## 5. Ten facts that will cost a day to rediscover

1. `node scripts/release-check.mjs` must run from `undal/`, not the repo root.
2. Migrations live at **repo root** `supabase/migrations/`, not under `undal/`.
3. Every migration that sets `search_path` ends with
   `set search_path = public, extensions, pg_temp;` — `lint-search-path.mjs` enforces it.
4. Proofs run with `--single-transaction`. A proof that writes fixtures must delete them
   in the same transaction; a committed fixture is a fake in production.
5. `create or replace` cannot change a function's OUT columns — `category_store_counts`
   in `0159` is frozen for that reason.
6. Cash in flight is `undal_rider_shifts.cod_collected_poisha` plus
   `undal_cod_remittances`; there is no `undal_remittances` table.
7. `undal_order_status_history` uses `from_status`/`to_status`.
8. `pushes_last_hour` already includes failures. 1 of 1 attempts failing is 100%.
9. `launch-check` exits **1 for watch and 2 for stop**. A `set -e` wrapper aborts on
   watch; that is intended, and the CI step must not read it as a crash.
10. No TypeScript syntax in `scripts/*.mjs` — bare `node` runs them. Types go in a
    hand-written `.d.mts` beside the script.

---

## 5a. R42's rules, out of the way

1. **A delivery is never completed without a proof row**, and the refusal is a trigger, not a
   route. `guard_delivery_proof` judges only `on_the_way → delivered`; every other update passes.
2. **The PIN's plaintext is in `undal_delivery_secrets`, which has RLS and no policy.** Read it
   through `undal.customer_delivery_pin` or not at all. A new query there will return zero rows
   and look like a bug.
3. **The PIN threshold is one number in two places** (`undal.delivery_pin_threshold()` and
   `DeliveryProof.PIN_THRESHOLD_POISHA`) and `delivery-proof-parity.test.ts` reads both.
4. **`record_delivery_proof` is idempotent per order.** A "correction" is an update somebody has
   to justify, not a second row — the unique index refuses it.
5. **`book_shift_slot` takes the slot row's lock before counting.** Do not re-implement a
   capacity check outside it; two riders tapping at the same second is the case it exists for.
6. **A receipt's discount is a snapshot** (`undal_orders.discount_poisha`), written at placement.
   Never recompute it from `undal_promos`; a promo edited today must not rewrite last month.
7. **`post_support_message` derives the sender's role** from the order. A caller cannot post as
   support, and adding a fifth role means adding a branch there rather than a parameter.

## 5b. R44's rules, out of the way

1. **A rider application and a vendor KYC form are both rows with a state machine**, in
   `0198`, and both refuse a second open submission. An approval cannot be resubmitted; a
   rejection needs a reason the person can act on.
2. **A search query is parsed by `parse_search` in `0199`, not by a client.** Price phrases,
   "near me", "open now", sort intent and an area name all become columns of one struct, and a
   client that re-implements the grammar will disagree with the server within a month.
3. **A miss is an event, not an empty list.** `undal_search_log` records the query and whether it
   found anything, keyed by no uid and no coordinates, and `search_gaps` groups by the normalised
   term. Do not add identifying columns to it.
4. **The fraud sweep is a cron with `X-Internal-Secret`**, every fifteen minutes, and
   `raise_finding` is idempotent per open `(kind, subject)` — a severity only ever rises. Running
   it twice is safe; that is the whole design.
5. **A detector never suspends, freezes or penalises anybody.** `0200`'s functions only write
   `undal_fraud_findings`; a human acts through routes that already exist. `prove-fraud.sql`
   section 6 asserts this over the function bodies.
6. **Remittances have no amount column.** `undal_cod_remittances` (0154) records a bKash
   transaction and an approval; the cash total is the *shift's*, so "unremitted" means "no
   approved claim", not "a difference between two numbers".
7. **No customer or rider screen ever prints the word "fraud".** `FraudCopyRules.NEVER_SHOWN` is
   the list, `HoldReason` is the only sentence a rider reads, and it says what is happening to the
   money and when — not what anybody suspects.

---

## 6. Where to start, on day one

| If you are… | Read | Then run |
|---|---|---|
| Deploying tonight | `12-launch.md` | `node scripts/launch-check.mjs --dsn …` |
| Fixing an incident | `11-release-runbook.md` | `audit-bundle`, then the alert's signal |
| Adding a route | `03-api-contracts.md` | the suite; the registry check will tell you to regenerate |
| Adding a table | `02-data-architecture.md` | a proof, then the pristine replay |
| Reviewing the product | `13-feature-registry.md` | — it is generated from the routers |
| Taking over the codebase | this file, then `01-monorepo-layout.md` | the gate in §1, top to bottom |

The gate in §1 is the handover. Everything else in this file is commentary on it.
