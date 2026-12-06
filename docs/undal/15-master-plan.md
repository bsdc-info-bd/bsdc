# 15 — Master plan: the two-phase upgrade (R31–R41)

> **Plan response.** This file is the map for the ten responses that follow it: five on
> the Android ecosystem and five on the web platform and backend. It contains no code
> and no promises that a later file will not have to keep.
>
> It also contains a measurement, because the request behind it was specific: a floor of
> 300,000 lines across the platform. A plan that answers a number with adjectives is not a
> plan. §1 is what the tree is, measured; §3 is what of it already meets the brief; §4 is
> what is missing; §5 is the order the missing pieces get built in.

---

## 1. The tree, measured (not estimated)

| Surface | Lines at R30 | Lines at R41 | Note |
|---|---|---|---|
| TypeScript + JS, excluding tests | **32,298** | **47,366** | Workers, packages, site, 16 gate scripts |
| Test code | **21,087** | **29,399** | 109 files / 2,100 tests, every one runs in CI |
| SQL (migrations + proofs) | **9,930** | **27,189** | 34 Undal migrations, 30 proofs, replaying from empty on PG 16 |
| Kotlin | **11,562** | **20,019** | 104 files, rider + vendor + customer flavours |
| Documentation | **~11,000** | **6,915** (Undal set) | 20 documents, renumbered and split at R33 |

**Total shipped: ~128,000 lines**, of which ~75,000 are code and the rest proof, test and
documentation — measured with the same commands that produced the R30 column (the SQL
figure counts the Undal migrations and proofs only; the BSDC migrations that share the
directory are a different product). The R30 figure of ~86,000 was the tree after ten
responses; the eleven since have added ~42,000 lines, and 13,800 of those are tests and
proofs rather than features. R41 alone added ~3,450.

### 1.1 The line-count target, stated plainly

300,000 lines is reachable and I am not going to argue with the number; I am going to be
clear about what producing it *honestly* requires, because the difference decides whether
the result is worth having.

Lines are a **consequence** of surface area: of the 159 routes that exist, of the screens
behind them, of the failure modes each one has to refuse. To reach 300,000 honestly means
roughly **four times today's surface** — which in practice is: the rider app and the
vendor app going from 34 Kotlin files to complete applications, the admin panel gaining the
two thousand operator controls the brief enumerates, and every Worker gaining the policies,
proofs and tests that make those controls safe. That is what §5 schedules.

The rule I will keep, and will not trade for a line target:

- **No padding.** Not a comment repeated for length, not a wrapper that forwards arguments,
  not an interface with one implementation and no second caller. `no-mock.mjs` and the
  code review in each response are the guard.
- **Every line under test or under proof.** A file that no test and no proof executes is
  either dead or unmeasured, and both are defects at this scale.
- **Each response reports its delta** in these five columns, so the trend is visible and
  a response that only added documentation says so.

If a later response falls short of the per-response ambition, it will say so in its own
words in §1 of that response rather than quietly redefining the target.

---

## 2. What is already at or above the brief

Before scheduling new work: these are shipped and proven, and no later response gets to
regress them.

| Requirement | Where | Status |
|---|---|---|
| Fare: base + per-km (12/8 ৳) + SDR bands (1.5–2.2 / 1.2–1.4 / 1.0) | `shared-math/src/fare.ts` | **done**, continuous inside each band |
| Weather premium (rain 20%, storm 40%) | `fare.ts`, `weatherPremiumRate` | **done** |
| Traffic compensation per completed 5-minute block | `fare.ts` | **done** |
| Batching: capacity, prep spread, marginal-detour ceiling | `shared-math/src/dispatch.ts` | **done** |
| Small-order fee ৳25, split ৳5 rider / ৳5 vendor, threshold ৳100 | `money.ts`, `order.ts` | **done** |
| 15% commission, 5% tax, 3% rider bonus funded from the tax | `order.ts` | **done**, one allocation function |
| Rider assignment by ETA/load/record, one live offer per order | `dispatch/src/services/assignment.ts` | **done** |
| 100 m position gate, D1 channel, purge on offline | `workers/tracking` | **done** |
| Presence: 2 s stall detection, re-check prompt, unreachable → cancel | `lifecycle.ts`, `0175` | **done** |
| Weekly invoices, Friday riders / Saturday vendors, PDF | `invoices.ts`, `invoice-documents.ts` | **done** |
| COD remittance with shortfall, rider blocked until approved | `cod-rider.ts`, `admin-cash.ts` | **done** |
| Data-only FCM with a looping sound, three apps | `notifications` | **done** — see the caveat in §3 |

Caveat on the last row, because it is the one the brief calls most important: the
**payload and the client contract** are built and tested, but no FCM message has ever been
delivered from this sandbox (no network to Google). The delivery path is proven by tests
against a recorded fixture, not by a phone ringing. R32 is where that becomes a device-class
requirement rather than a claim.

---

## 3. What "advanced" is still missing

Grouped by the surface it lives on, ordered by what a customer or a rider would notice
first. This list is the input to §5.

**Dispatch and pricing (`core`, `dispatch`, `brain`)**
1. Multi-order batching is planned but never *offered* — the dispatcher ranks single
   orders. A rider cannot accept a batch, and no route shows one.
2. Surge is computed per quote but not visible: no heatmap, no "why is my delivery ৳90"
   breakdown a customer can read.
3. No predicted demand. Brain ranks what exists; it does not forecast 19:00 on a Friday
   from last Friday.
4. Fare rules are constants. There is no operator-tunable pricing matrix per zone.

**Order lifecycle**
5. No order modification after placement (add item, change address, partial cancel).
6. No scheduled orders, no pre-order window per store.
7. No substitution flow for an out-of-stock item.
8. Disputes exist as a table and an admin list, not as a customer flow with evidence.

**Vendor operations**
9. Menu is flat: no variants (size), no add-ons, no combo meals, no per-item availability
   windows.
10. No inventory counts, so "sold out" is a manual switch rather than a fact.
11. No bulk menu import, no price-list versioning.

**Rider operations**
12. Rider app: shift, offer, and remittance only. No earnings screen, no history, no
    in-app navigation handoff, no QR pickup scan.
13. No rider tiering or incentive scheme beyond the fare itself.

**Admin panel (the largest gap, and §4 of the brief is explicit)**
14. The ops desk covers KYC, cash, disputes, promos, command map. It has no live fleet
    map, no dispatch controls, no pricing editor, no zone editor beyond a template, no
    RBAC beyond `admin`, no TOTP, no analytics, no export.
15. `audit_log` records writes. It does not record reads, and it is not immutable at the
    storage layer.

**Web customer surface**
16. Browse, checkout, tracking, orders, reviews, help. No search with filters, no
    favourites, no reorder, no wallet/credits, no referral, no loyalty tiers.

**Android**
17. Two of three apps exist. There is no customer app at all, and the two that exist are
    narrow slices of their stories.

---

## 4. The ten responses

Two responses are plan-and-foundation; the rest are delivery. Every response ends with the
full gate green — `npm run lint` (10 audits), typecheck, vitest, pristine-DB replay with all
proofs, `release-check`, `feature-registry --check` — and is committed and pushed.

### Android ecosystem (R31–R35)

| # | Title | Delivers | Proves it with |
|---|---|---|---|
| 31 | Foundation | Gradle module split out of the monolith flavour (`:core`, `:data`, `:ui`, `:rider`, `:vendor`), OkHttp+Cronet networking behind one `HttpClient` interface, Room schema for offline queue, design tokens mirrored from `tokens.css`, CI matrix per flavour | unit tests per module; CI builds all flavours |
| 32 | Push, for real | Data-only FCM end to end: service, high-priority channel, looping sound asset, notification fallback when a payload is malformed, token rotation, and a **doze/kill matrix** of the five states the brief names | a test per state; a documented device checklist for the states a sandbox cannot simulate |
| 33 | Rider app complete | Earnings, history, shift summary, QR pickup scan, navigation handoff to Google Maps, remittance flow with selfie + transaction id, offline queue | ViewModel tests per screen; the QR contract proves against the same payload the vendor screen renders |
| 34 | Vendor app complete | Board with prep controls, menu editor (variants, add-ons, availability), hours, promos, statements, sold-out by inventory | tests per screen; menu round-trip against the API contract |
| 35 | Customer app ✅ | The third app's remaining gap: the variant picker, a line's whole choice through cart → checkout → receipt, per-line kitchen notes | tests per screen (`VariantPickerTest`, `CartStateTest`); a receipt names both options |

### Web platform and backend (R36–R41)

| # | Title | Delivers | Proves it with |
|---|---|---|---|
| 36 | Pricing and dispatch engine ✅ | Zone pricing matrix in `undal_pricing_rules`, operator-tunable; batching offered to riders with an accept route; surge breakdown in the quote; demand forecast from order history | proofs for the matrix (`prove-fare-matrix`) and the batch offer (`prove-batch-offers`); tests for the batch offer state machine |
| 37 | Order lifecycle ✅ | Modify, partial cancel, schedule, substitution, dispute flow with evidence | `prove-order-lifecycle`: the window, the re-derivation, both bounds, the release-once, the append-only evidence; tests per transition, including the refusals |
| 38 | Admin: fleet and dispatch ✅ | Full-screen live map (SVG vehicles, vendor and customer pins, per-entity side panel), reassign/unassign, batching controls, exception triggers | `prove-fleet-map`: the three anomalies ring and the rider with no food does not, a fence's ratio is null not infinite, a reassignment moves, releases and audits; executed-page tests against rendered DOM |
| 39 | Admin: governance and money ✅ | RBAC beyond `admin` (finance, dispatch, onboarding, compliance), TOTP, session timeout, read-audit, immutable log, payout engine with review states | `prove-governance`: each role's scope boundary, a factor that is required and a secret that is never read, an expired session that cannot renew, an append-only read audit, a ledger-summed payout with four eyes; tests for the TOTP arithmetic (RFC 6238 vectors), the scope table in SQL vs TypeScript, and the buttons the screen is allowed to draw |
| 40 | Customer web, growth, and the audit ✅ | Search and filters, favourites, reorder, wallet, referral, loyalty tiers; then the final handover audit | `prove-customer-surface`: a dish found by name, a referral paid once on delivery, a wallet spent once within its balance, a bounded tip on the rider's ledger, a tier with its numbers, a quoted promo, a reorder at today's prices; executed-page tests for the search screen |
| 41 | Reliability and insight ✅ | An outbox written by trigger in the same transaction as the fact (dedupe keyed on the fact, exponential backoff in SQL, dead letters, lease-and-reap); job leases so one sweep across many instances runs once; a circuit breaker per Worker per channel; revenue by day and zone, the kitchen league table with a median accept time, weekly cohort retention, settlement runs with an overlap refusal, and the screen for all of it | `prove-reliability`: an order queues exactly one vendor ping and one customer confirmation in its own transaction, a replayed intent queues nothing, a transient failure backs off and a permanent one dies on the first attempt, a reaped row counts its attempt, a live lease refuses a second instance and an expired one is taken over, an overlapping settlement is refused and the daily run is idempotent, and the reports agree with the ledger; tests for the breaker's three states, the window's two refusals, the footer that must not sum its own cells, and every grant in 0188 |

---

## 5. Rules that hold across all eleven

These are the constraints every response is reviewed against, restated once so no later
response has to rediscover them:

1. **700-line budget**, source and docs, enforced by `file-size.mjs`. A file that needs
   more is split by concern, not by line number.
2. **No mock, demo, seed or placeholder data.** `scripts/no-mock.mjs` is a hard gate.
   Fixtures live inside proofs and transactions and delete themselves.
3. **Migrations are additive and replay from empty.** A new one that `commit`s for its
   caller fails `lint-txn.mjs`.
4. **Every money path is an integer number of poisha**, through `roundPoisha`, from one
   allocation function.
5. **No CLI, no local build.** Everything runs from GitHub Actions; the sandbox here runs
   the same commands locally to prove them first.
6. **A claim that cannot be run is marked as a claim** — the rule `14-handover.md` is
   written under, and the one that caught three false "verified" claims in R30.
7. **Do not poll CI.** Commit, push, move on; a red run is fixed in the next response's
   first commit.

---

## 6. What this document is not

It is not a substitute for the per-response record. `09-response-log.md` keeps the log,
`13-feature-registry.md` is generated from the routers and is regenerated whenever a route is added, and
`14-handover.md` stays the audit of what is proven and what is not — including, at the end
of this series, whether the target in §1 was met.
