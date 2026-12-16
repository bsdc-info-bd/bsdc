# 04 — AI Math & State Machines (Normative Specification)

> All money in **poisha (integer)**. All formulas below are implemented once in
> `undal/packages/shared-math` and unit-tested with the worked examples in §7.
> Clients never compute fares, scores, or invoice totals — they display what
> Workers return. No paid AI APIs. No CPC/paid ranking.

---

## 1. Undal AI Engine v1 — 10-stage ranking (`brain.api`)

### 1.1 Stages (each 0–1, weighted sum → 0–100)

| # | Stage | Signal | Formula (normalized 0–1) |
|---|---|---|---|
| 1 | Geo proximity | Distance customer → store | `1 − min(1, distKm / 10)` (10 km decay) |
| 2 | Quality | Avg rating (1–5) + review count | `(rating/5) × min(1, log10(1+reviews)/2)` |
| 3 | Prep reliability | On-time prep % (last 30 d) | `onTimePreps / totalPreps` (0 if <5 preps → 0.5 neutral) |
| 4 | Prep speed | Avg prep minutes vs. category median | `1 − min(1, avgPrep / (2 × medianPrep))` |
| 5 | Availability | Open now + schedule coverage | `1` if open, `0.3` if opens <30 min, else `0` |
| 6 | Price competitiveness | Avg item price vs. category median | `1 − min(1, avgPrice / (2 × medianPrice))` |
| 7 | Personal affinity | Customer's past orders + interaction analyzer | `min(1, pastOrders/10) × 0.6 + interactionScore × 0.4` |
| 8 | Demand balance | Zone demand vs. capacity (avoid overload) | `1 − min(1, activeOrders / (riders × 3))` |
| 9 | Freshness | Menu freshness + promo recency | `1` if menu updated <7 d, decays 0.1/day to 0.3 floor |
| 10 | Reliability history | Cancellation + dispute rate | `1 − (cancels + disputes) / max(1, totalOrders)` |

### 1.2 Weights (sum = 1.0; hard-coded in the current Worker ranker)

```
geo 0.25 · quality 0.15 · prep_reliability 0.15 · prep_speed 0.10
availability 0.10 · price 0.05 · affinity 0.10 · demand 0.05
freshness 0.02 · reliability 0.03
```

`score = 100 × Σ(weight_i × stage_i)`. Ties → higher `quality`, then lower
`distKm`, then opaque store ID. Non-approved stores are excluded; closed stores
opening within 30 minutes are scored, while other closed cards are shown last and
unscored. Empty result → `[]` (empty state, never fake stores).

### 1.3 Interaction analyzer (feeds stage 7)

Events: `view`, `cart_add`, `cart_remove`, `search`, `favorite`, `order_again`,
`try_new`, `abandon`. `interactionScore = weighted count (30 d decay)`:
`order_again 3, favorite 2, cart_add 1, view 0.2, abandon −1`. Clamped 0–1.
No PII leaves `brain.api`; only the score is returned.

### 1.4 ETA estimation

`prepMinutes = store.prep_base_min × sizeFactor × weatherFactor`
(`sizeFactor = 1 + 0.1 × (items − 3)` if items > 3; `weatherFactor = 1.15`
rain, `1.3` storm, else `1.0`). `travelMinutes = OSRM duration (rider→vendor→customer)`.
`totalMinutes = prepMinutes + travelMinutes`. `confidence = 0.5 + 0.5 × (1 − trafficVariance)`.

---

### 1.5 As built in Response 53 — evidence, limits and offline evaluation

The catalogue resolves a category slug to its UUID before calling the UUID-only
`brain_store_signals` and `brain_category_stats` functions. When resolution fails, it
keeps the category membership result but marks ranking signals unavailable; it does not
silently use the entire catalogue's personal signals. Signed-in interactions are forwarded
with the caller token because `record_interaction` derives its UID from that token. This
is a mocked-HTTP contract test, **not** proof of a real Firebase-to-PostgREST trust setup.
The interaction table currently also grants authenticated users direct insertion under
own-UID RLS, bypassing RPC-only checks and allowing client-selected timestamps. Restricting
that path with a forward migration and database proof remains a security prerequisite.

The list and explanation share `buildStoreSignals` and Dhaka schedule calculation,
including overnight windows. Malformed hours are closed. An explanation accepts both
coordinates together and an optional category, returning all ten stage values, weights
and weighted points, with the score, signal status and a stated location/personalisation
basis. Without location it reports `distanceKm: null` and does not claim the store is
nearby; the rank calculation still uses its existing 1 km default. Missing signals are
marked partial/unavailable rather than described as proof of no history. Explanations
are fresh computations, not saved impressions; signals and time may change after a list
was loaded. They do not prove the store's actual position. Responses are not shared-cached.

**Ordering remains page-local.** Postgres selects a rating-ordered page (now with a stable
ID tie-break), then the Worker scores that page. It does not rank all approved stores
before pagination. Category membership remains capped at 200 IDs, the signals RPC can be
truncated upstream, and missing medians fall back. Closed cards remain visible after the
ranked candidates with a zero `rankScore`; that zero means unscored, not poor quality.
The new status can detect missing signal rows, not every missing field or median. No
persisted per-impression stage ledger, consent/retention policy, global candidate ordering,
or private history feature beyond the existing store affinity has been implemented.

The optional offline command is `npm run evaluate:ranking -- <dataset.json> <baseline.json>`
from `undal/`. The version-1 dataset is `{version: 1, k, cases: [{candidates: [{signals,
relevance}]}]}`; `signals` is the complete `StoreSignals` snapshot at impression time and
relevance is an integer 0–3. Every case must have an eligible positive outcome; duplicate
IDs, missing stages, unknown fields, invalid scores and empty datasets fail. Store IDs must
be pseudonymised and no customer identifiers or raw behavioural records should be included.
The command computes NDCG@k, MRR@k and hit rate@k and emits aggregate numbers only.

The baseline has exactly `version`, `datasetSha256`, `k`, `minCases`, `minNdcg`, `minMrr`
and `minHitRate`. It must be independently reviewed and bound to the exact dataset bytes;
a mismatch or any threshold regression fails the command. The library and CLI are tested
in CI with synthetic fixtures, including a failing threshold. **There is no recorded
outcome dataset or approved quality baseline in this repository**, so no actual quality
metric or release gate can yet be claimed. A trustworthy study also needs representative
logged exposures, a non-leaking train/evaluation split, consent/retention controls and
attention to position bias; these offline metrics alone cannot establish causal impact.

---

## 2. Undal AI Engine v2 — fare, surge, weather, traffic, batching (`advanced-brain-ai`)

### 2.1 Inputs (exact)

```ts
FareInput = {
  base_fare: number,              // BDT, 0–2 km baseline (admin rule)
  travel_distance_km: number,     // rider → vendor → customer via OSRM/OSM
  traffic_delay_minutes: number,  // float
  active_orders_in_zone: number,  // int
  active_riders_in_zone: number,  // int
  weather_condition: "clear" | "rain" | "storm" | "extreme_heat",
  vehicle_mode: "motorbike" | "bicycle",
}
```

Rates: motorbike **12 BDT/km**, bicycle **8 BDT/km**. Radii: motorbike 4–10+ km,
bicycle 3–4 km (enforced at dispatch, not in fare).

### 2.2 Supply-Demand Ratio (SDR) & surge multiplier

```
SDR = active_riders_in_zone / max(1, active_orders_in_zone)
```

| SDR band | Label | Surge multiplier |
|---|---|---|
| `SDR < 0.5` | Severe Shortage | `1.5 + 0.7 × (0.5 − SDR) / 0.5` → **1.5×** approaching SDR 0.5 from below, rising to **2.2×** at SDR 0 |
| `0.5 ≤ SDR ≤ 1.0` | Moderate Demand | `1.2 + 0.2 × (1.0 − SDR) / 0.5` → **1.4×** at SDR 0.5 exactly, falling to **1.2×** at SDR 1.0 |
| `SDR > 1.0` | Sufficient Supply | **1.0×** |

Interpolation is linear within each band, so a single rider coming online never
jumps a fare. The one discontinuity is at **exactly SDR 0.5**, where the first
band's ceiling (1.5×) meets the second band's floor (1.4×): the brief's own
inequalities put 0.5 inside the moderate band (`0.5 ≤ SDR ≤ 1.0`), so 1.4× is
correct there and the 1.5× is a limit, not a value. `shared-math` implements it
that way and tests both sides of the boundary.

**Empty zone:** if `active_orders_in_zone = 0`, the multiplier is **1.0×**
regardless of SDR. A marketplace with nothing to deliver is not in shortage, and
`0/1 = 0` would otherwise read as "severe shortage" and surge a zone that is
simply closed. Caps: surge ≤ 2.2× always (admin `surge_cap` rule can lower it).

### 2.3 Fare formula (poisha)

```
rate            = vehicle_mode == "motorbike" ? 1200 : 800   // poisha/km
distanceFare    = ROUND(travel_distance_km × rate)
baseFare        = ROUND(base_fare × 100)                     // poisha
subtotal        = baseFare + distanceFare
afterSurge      = ROUND(subtotal × surgeMultiplier)
weatherPremium  = weather == "rain"  ? ROUND(afterSurge × 0.20)
                : weather == "storm" ? ROUND(afterSurge × 0.40)
                : 0                                        // clear/extreme_heat: 0
trafficBlocks   = FLOOR(traffic_delay_minutes / 5)
trafficComp     = trafficBlocks × TRAFFIC_PER_BLOCK_POISHA  // admin rule, default 500 (5 BDT)
riderPayout     = afterSurge + weatherPremium + trafficComp
customerDeliveryFee = riderPayout                            // COD-first: customer pays delivery
```

`TRAFFIC_PER_BLOCK_POISHA` default **500** (5 BDT per 5 min block) — the
"variable per-hour earnings safeguard". Admin-tunable via `undal_pricing_rules`.

### 2.4 Small order fee, commission, tax, rider bonus (order-level)

```
subtotalPoisha  = Σ(qty × unit_price_poisha)
smallFeePoisha  = subtotalPoisha > 10000 ? 2500 : 0          // 25 BDT if > 100 BDT
  → rider 500 (5 BDT) + vendor 500 (5 BDT) + platform 1500 (15 BDT)
commissionPoisha = ROUND(subtotalPoisha × 0.15)              // 15% vendor commission
taxPoisha        = ROUND(subtotalPoisha × 0.05)              // 5% vendor tax
riderBonusPoisha = ROUND(subtotalPoisha × 0.03)              // 3% from tax share (never customer)
totalPoisha      = subtotalPoisha + smallFeePoisha + customerDeliveryFee
vendorNetPoisha  = subtotalPoisha − commissionPoisha − taxPoisha + 500 (small-fee share)
riderNetPoisha   = riderPayout + 500 (small-fee share) + riderBonusPoisha
platformPoisha   = commissionPoisha + 1500 (small-fee share) // tax funds rider bonus pool
```

`riderBonusPoisha` is **funded from** `taxPoisha` (5%): the platform retains
`taxPoisha − riderBonusPoisha` (= 2% of subtotal). Never deducted from customer.

### 2.5 Batching / bundling

Orders batch if: same zone, compatible prep times (|Δprep| ≤ 10 min),
compatible routes (OSRM detour ≤ 15% vs. single-order route), and rider
capacity (motorbike ≤ 3, bicycle ≤ 2 concurrent). `POST /route/optimize`
returns the sequence minimizing `totalKm + 0.5 × totalMinutes`. Batching
reduces per-order `travel_distance_km` (shared legs counted once).

### 2.6a As built (Response 21) — where these inputs come from

`04` §2.2 defined surge as a function of the SDR and nothing produced the SDR: the
quote took the caller's counts, so a client that sent zeros paid no surge at all.
`0173` and `shared-math/brain-v2.ts` supply it now, from three reads that are all
`stable` — a fare must be reproducible from the same second's data.

**Supply is rider-equivalents, not a headcount.** An idle rider is `1.0` whatever
they ride; a motorbike holding one of three orders is `2/3` and a bicycle holding one
of two is `1/2`. Counting riders would let a zone where everybody is online and
everybody is mid-delivery report "sufficient supply" while customers wait — which is
exactly the evening a surge exists for. `zone_supply()` returns both the weighted
figure and the raw counts (`riders_present`, `riders_busy`), because "nine online,
all full" is a staffing problem and "nobody online" is an outage, and one number
cannot tell an operator which they have.

`quoteFare` therefore accepts a **fractional** `activeRidersInZone`. Rounding would
invent supply or refuse to surge, and both are invisible in a test that only ever
passed whole numbers.

**The zone is the store's, not the customer's.** Surge is a property of the
kitchen's neighbourhood: the rider has to reach the shop first. `zone_for_point` is
Postgres's answer and the Worker never re-derives it; a point in no fence is `null`,
which is a real state (a store whose pin drifted) and is reported rather than
dropped.

**Weather is a reading with an age.** `undal_weather_readings` stores what a provider
observed, and `weather_now()` resolves zone → citywide → `clear`. Classification is
`classifySky`, which has no clock in it: ≥0.1 mm/h is rain, ≥15 mm/h is a storm, ≥38 °C
is extreme heat, and a storm outranks heat when both apply because the rain is what
makes the road dangerous. Staleness is a property of the **read** (`expires_at`, plus
a one-minute future tolerance so a fast device clock cannot hold a premium); a late
reading is stored as the storm it observed, never rewritten to `clear`.

The ETA now reads the same sky as the fare, which closes the item carried forward
from Response 9: prep inflated for rain while the delivery fee was priced clear.

### 2.6b Response 54 — current forecast and pricing limitations

Checkout now resolves the store's live zone **before** fetching `fare_rules(zone, vehicle)`,
so a zone-specific matrix cell can be used instead of always reading the default. A weather
RPC failure no longer discards an otherwise successful zone/supply read; its clear-sky
fallback is flagged degraded. Matrix zero values for base fare and weather premiums remain
zero. The fare math rejects invalid caps, weather rates and traffic amounts. These are
unit and mocked-HTTP integration checks; no real PostgREST request or production fare was
verified. A zone read failure still falls back to the default cell and quiet counts.

The operator service reads both legacy `demand_forecast` and `demand_vs_staffing` so it can
surface the former's rider minutes, order value and count of **dates with deliveries**,
apply the requested threshold, and mark missing comparisons as unknown. Its weekly sum is
divided by seven for a daily figure. This is **not** a reliable forecast of demand: `0182`
excludes cancelled orders and dates with no delivered orders, uses session timezone, assigns
history using today's geofence and store coordinates, and counts shift **starts**, not riders
present throughout an hour. The two RPCs are separate snapshots. Some UI labels still say
"on shift" despite that limitation. No weather-conditioned, versioned model, measured
accuracy, or forecast-driven fare has been implemented. Do not use these numbers as an
automated pricing or staffing decision. `0182` also grants authenticated users direct
execution of aggregate forecast functions with a caller-controlled scan window; database-side
authorization and bounds need review before release.

**Checkout release blocker:** placement re-prices but does not accept or compare a saved
quote ID, enforce its expiry, or request renewed confirmation if the price changed. The
quote table also permits direct authenticated inserts; a future quote-binding design must
protect the integrity of server-issued evidence and use an atomic placement transaction.
Fix and verify this, geofence-history/settlement handling, and the server-side MFA gap
before deploying the pricing change. No invoice immutability proof or zone-redraw settlement
flow was added here.

### 2.6 Retention nudges (behavioral, ad-free)

`POST /nudge/plan` returns ≤3 nudges: `rate_your_order` (if delivered <7 d,
unrated), `review_store`, `order_again` (favorite store, >14 d since order),
`try_new` (new category, affinity <0.2), `discount_available` (active vendor
promo). No paid placement. No CPC. Nudges are data-only FCM + in-app cards.

---

## 3. Prep-time controls

Smart default: `prep_base_min` (store avg) × size factor × weather factor
(§1.4), clamped 5–200 min. Vendor adjusts with `+`/`−` (1 min steps) up to
**200 min** max. `POST /orders/:id/transition` to `preparing` requires
`prepMinutes` (default = smart default). Rider ETA + dispatch scoring use
the vendor-confirmed value.

---

## 4. State machines (normative)

### 4.1 Order lifecycle

```
placed → confirmed → preparing → ready → rider_assigned → picked_up
       → on_the_way → delivered
  │          │            │           │            │             │
  └──────────┴────────────┴───────────┴────────────┴──→ cancelled (any pre-delivered)
delivered → refunded (admin only, dispute path)
```

Legal moves (enforced by `undal.transition_order()`):

| From | To | Actor | Guard |
|---|---|---|---|
| `placed` | `confirmed` | vendor | vendor online + prepMinutes set |
| `placed` | `cancelled` | customer/vendor/admin | reason required |
| `confirmed` | `preparing` | vendor | — |
| `preparing` | `ready` | vendor | — |
| `ready` | `rider_assigned` | dispatch (service) | rider accepted offer |
| `rider_assigned` | `picked_up` | rider | QR verify (single-use token) |
| `picked_up` | `on_the_way` | rider | — |
| `on_the_way` | `delivered` | rider | dropoff verify; ledger written atomically |
| any pre-delivered | `cancelled` | participant/admin | reason required; 2-min rule may force it |
| `delivered` | `refunded` | admin | dispute resolved |

Illegal move → `409 STATE_CONFLICT`. Missing reason where required →
`422 BUSINESS_RULE`. Every move writes `undal_order_status_history`.

### 4.2 Rider shift & COD lock

```
offline → online → (on_delivery ⇄ online) → locked_pending_remittance
        → approved → offline
```

At shift end with `cod_collected > 0`: status → `locked_pending_remittance`
(lock screen, ticking `tik tik` alert). Rider must submit: live selfie
(imgbb), bKash TxID, screenshot(s) (if available), sender number + name.
Admin approves → `approved` → rider may go `online` again. No submission →
rider stays locked (cannot accept offers).

### 4.2a As built (Response 22) — the declaration and the shortfall

`submit_remittance` records what the rider says they sent, and the amount is a
separate fact from `cod_collected_poisha`: storing only a difference makes a ৳650
shortfall indistinguishable from a ৳650 overpayment.

| Rule | Why it is a rule |
|---|---|
| A shortfall is **accepted**, never refused | A rider who lost money still has to be able to say so; refusing leaves the shift locked with no route out |
| `amount > collected` is refused | A typo that would record cash which does not exist |
| A declaration needs a TxID **or** a screenshot | Neither is an assertion with nothing to check |
| A TxID must contain a letter | `01710000009` is a phone number, and it is what people paste |
| Proof URLs must sit under `undal/cod_proof/` | A bKash receipt that did not come through our signed upload is any image on the internet |
| Correcting the amount is its own call, audited both ways | It is the only path that moves a shortfall to zero without money moving |
| A shortfall **cannot be approved** | Approving ৳1,200 of ৳1,850 records a customer's money as settled inside a status change nobody can audit |

```
offline → locked_pending_remittance → submit → pending → approved → offline
                          ↑                       ↓
                          └────── rejected ───────┘   (cash is in hand again)
```

`cod_account(uid)` answers in the units the app needs to speak: `cash_poisha` is
money in hand with nothing filed, `shortfall_poisha` is money a filed declaration
admits it did not send. `0172`'s `cod_outstanding` counted a *rejected* declaration
as claimed cash, which is the opposite of what a rejection means.

One declaration per shift, and the partial unique index is the other way round
from the obvious one: `where status <> 'rejected'`. A plain unique index on
`shift_id` meant a rider whose declaration was rejected could never declare again —
the rejected row still held the slot, the shift stayed locked, and there was no way
out of it. `prove-cod-remittance.sql` found that, not review.

### 4.3 Vendor/rider presence (2 s detector)

```
online --(miss 2 heartbeats / 2 s)--> disconnected --(check-in)--> online
  │                                        │
  │                                        └──(5 min)--> offline (+ D1 purge)
  └──(explicit offline)--> offline (+ D1 purge)
```

Heartbeat: 1 s interval. `now − last_heartbeat_at > 2000 ms` → `disconnected`
+ FCM `checkin_prompt`. Reconnect → `POST /presence/checkin` → `online`.

### 4.4 Vendor-unreachable auto-cancel (2 min)

If order is `confirmed`/`preparing` and vendor is `disconnected`/`offline`:
start 120 s timer (in `realtime.api` watchdog, 1/min cron). FCM ping vendor
every 15 s (data-only, looping sound). If still unreachable at 120 s →
`cancelled` with `vendor_device_unreachable` + FCM to customer/rider +
audit log. If vendor checks in before 120 s → timer cancelled.

### 4.5 Dispatch offer

```
offered → accepted (→ rider_assigned) | rejected (reason + alt-rider check)
        → expired (60 s, no response → next rider)
```

Reject guard: `active_riders_in_zone ≥ 2` or another rider within radius
with `score ≥ 0.5`. Else `422 BUSINESS_RULE` ("another rider must be available").

### 4.6 Invoice lifecycle

```
pending → verified → paid
   │           │
   └──→ rejected ←──┘ (admin, with reason; re-issue creates new pending)
```

### 4.7 Run sheet (as built, Response 47)

A batch, once accepted, becomes a sequence of stops. `0210` writes the rows; the sequence itself
is **derived and never stored**, so a leg can always be re-measured.

```
open_run_sheet(batch, rider)  →  one pickup leg (seq 1) + one dropoff leg per order
                                 nearest door first, measured from the store
advance_leg(batch, seq, rider, now)
                                 pending → done          (only when seq is the next one)
skip_cancelled_legs(batch, now)  pending → skipped       (platform only; seq becomes NULL,
                                                          planned_seq is kept forever, and every
                                                          leg after it is re-measured)
```

State per leg, with the checks `0210` puts on the table rather than on the caller:

```
pending → done      (completed_at set, skipped_at null)
pending → skipped   (skipped_at set, completed_at null)   -- a cancelled door, never a kitchen
done | skipped      -- terminal; neither timestamp may be null and both may never be set
```

* `kind = 'pickup'` implies `planned_seq = 1` and can never be `skipped`: the bags are in one
  kitchen, and `0211` is what makes that true of an offer too (see §2.5).
* `unique (batch_id, seq)` is `NULLS DISTINCT`, so several cancelled doors can all hold `seq IS
  NULL` while no two live stops share a number.
* Renumbering after a cancellation is one statement — `row_number() over (order by seq)` — because
  moving 4→3 while the cancelled 3 still holds 3 trips that unique constraint mid-pass.

**Refusals.** All eleven are `P0001` with a name in the message, which is why the Worker carries
the name to the phone in `fields[{path:'reason'}]` instead of relying on a status code:

| Name | Raised when |
| --- | --- |
| `RUN_SHEET_NO_BATCH` | no accepted batch for that rider |
| `RUN_SHEET_NOT_YOURS` | the batch belongs to another rider (hint is not forwarded) |
| `RUN_SHEET_NOT_ACCEPTED` | the offer was never accepted |
| `RUN_SHEET_NO_STORE` | the batch has no store to measure from |
| `RUN_SHEET_NO_COORDINATES` | an order has no pin; dispatch has to fix the address |
| `RUN_SHEET_NO_LEG` | that `seq` is not on this sheet |
| `RUN_SHEET_ALREADY_DONE` | the stop is closed — a double tap, not a failure |
| `RUN_SHEET_SKIPPED` | that order was cancelled, so it is not a stop |
| `RUN_SHEET_OUT_OF_SEQUENCE` | a lower `seq` is still open (skipped legs do not count) |
| `RUN_SHEET_BEFORE_PICKUP` | a door cannot close before the kitchen |
| `RUN_SHEET_ORDER_NOT_DELIVERED` | the order is not `delivered` yet |

Writes are `service_role` only (`42501` "only the platform writes a run sheet"); the three readers
are `security definer` with an internal guard, because a rider has no privilege on
`undal_batch_offers` and would otherwise see zero rows rather than their own sheet.

**The arithmetic**, in `packages/shared-math/src/run-sheet.ts` and reproduced exactly by the SQL —
`undal/test/run-sheet-parity.test.ts` is the file that fails if the two drift:

```
legMinutes(km) = round((km × TOWN_MINUTES_PER_KM + STOP_OVERHEAD_MINUTES) × 10) / 10
                 TOWN_MINUTES_PER_KM = 3, STOP_OVERHEAD_MINUTES = 3
roundKm        = 3 decimals                     pickup leg = 0 km, overhead only
arriveBy       = the running sum of legMinutes   (3.0, 8.6, 15.3, 25.6 for the proof's batch)
```

The proof's fixture deliberately gives the three orders `position` 1, 2, 3 in the *reverse* order
of their distance, so a sheet sorted by `position` drives far → mid → near and fails.

---

## 5. Invoice math (Friday / Saturday)

### 5.1 Rider Friday invoice

```
grossPoisha     = Σ riderPayout (all delivered orders in week)
bonusesPoisha   = Σ riderBonusPoisha + Σ trafficComp + Σ weatherPremium
penaltiesPoisha = Σ latePenalty + Σ rejectPenalty + Σ disputePenalty (admin rules)
netPoisha       = grossPoisha + bonusesPoisha − penaltiesPoisha
```

PDF: branded, <1 MB, Cloudinary. Status `PENDING` → Admin `VERIFIED` → `PAID`.

### 5.2 Vendor Saturday invoice

```
grossPoisha       = Σ subtotalPoisha (all delivered orders in week)
commissionPoisha  = Σ commissionPoisha (15%)
taxPoisha         = Σ taxPoisha (5%)
discountsPoisha   = Σ promoDiscountPoisha (vendor-funded flash, e.g. 25%)
netPoisha         = grossPoisha − commissionPoisha − taxPoisha − discountsPoisha
                    + Σ smallFeeVendorShare (500 per qualifying order)
```

PDF: branded, <1 MB, Cloudinary. Same lifecycle. Listing fee is always 0.

### 5.3 As built (Response 23) — the week, the document, the signature

The formulas above are `shared-math/invoice.ts` and have been since Response 3; Response 23
is the row that says a week was **closed**, what it was worth, and who signed it off.

| Rule | Why the database enforces it |
|---|---|
| The total is summed from `undal_ledger`, never supplied | A Worker that posts its own number is a second implementation of what a vendor is owed |
| `period_end = period_start + 6` | A six-day week is a day of somebody's pay |
| A rider week ends **Thursday**, a vendor week **Friday** | `invoicePeriodFor` ends a week the day before issue; two definitions would drift |
| A vendor invoice needs a `store_id` | A shopkeeper with two kitchens otherwise gets one statement for half their work |
| One live invoice per owner, kind, week and store | Partial on `status <> 'rejected'`, so a rejection leaves the week re-issuable |
| `paid` only from `verified` | A payout with no name on the check is a payout nobody can explain |
| A negative net cannot be paid | Penalties can exceed payouts; the machine has no "rider owes us" |

The window is an exclusive upper bound at the next midnight in Asia/Dhaka, not
`lte 23:59:59`: a row written at 23:59:59.500 belongs to the week that is ending. The proof
puts one order at 23:59:30 on the last day and asserts it lands in both the rider's week and
the vendor's, because the two weeks end a day apart.

The document is optional at issue and required by nobody: `verified` means "the numbers are
checked, the file is outstanding", and the numbers live in `totals` on the row so a PDF
rendered a month later says the same thing. A replacement file is allowed until the invoice
is paid — a re-render after a typo in a store name is not a financial event.

---

## 6. QR pickup verification

At checkout: `qr_token = UUID` (single-use, 30 min TTL, stored hashed on order).
Vendor app displays QR. Rider scans via device camera (ML Kit) →
`POST /pickup/verify { orderId, qrToken }`. Server compares hash, consumes
token, transitions to `picked_up`. Replay/expired → `409 STATE_CONFLICT`.
External Google Maps: one-tap `https://www.google.com/maps/dir/?api=1&origin=…&destination=…&waypoints=…`
(rider → vendor → customer).

---

## 6.1 Implementation and diagrams

The specification below is implemented in `undal/packages/shared-math`
(`money.ts`, `fare.ts`, `order.ts`, `ranking.ts`, `invoice.ts`, `lifecycle.ts`).
Its test suite reproduces every worked example in §7 to the poisha and, where
the spec was wrong, the spec was corrected rather than the test. Mermaid
diagrams of §4's machines live in `docs/undal/08-state-machine-diagrams.md`.

## 7. Worked examples (unit tests must reproduce these)

**Example A — motorbike, rain, moderate demand.**
`base_fare=20 BDT`, `distance=3.5 km`, `traffic=12 min`, `orders=10`, `riders=7`
→ `SDR=0.7` → surge `1.2+0.2×(0.3/0.5)=1.32×`.
`distanceFare=3.5×1200=4200`, `base=2000`, `subtotal=6200`,
`afterSurge=ROUND(6200×1.32)=8184`, `weather=ROUND(8184×0.20)=1637`,
`trafficBlocks=2`, `trafficComp=1000`. `riderPayout=8184+1637+1000=10821` (108.21 BDT).

**Example B — bicycle, clear, sufficient supply.**
`base_fare=15`, `distance=2.0 km`, `traffic=3 min`, `orders=5`, `riders=8`
→ `SDR=1.6` → surge `1.0×`. `distanceFare=1600`, `base=1500`, `subtotal=3100`,
`afterSurge=3100`, `weather=0`, `trafficBlocks=0`. `riderPayout=3100` (31 BDT).

**Example C — order economics (subtotal 250 BDT).**
`subtotal=25000`, `smallFee=2500` (250>100), `commission=3750` (15%),
`tax=1250` (5%), `riderBonus=750` (3% from tax). Vendor net (excl. delivery)
`=25000−3750−1250+500=20500`. Platform (excl. delivery) `=3750+1500+500=5750`.
Vendor 20500 + platform 5750 = 26250 = 25000 subtotal + 2500 small-order fee, so
every poisha of the fee is allocated and none is counted twice: 500 rider + 500
vendor + 1500 platform. (An earlier draft of this example wrote 5250, which
dropped the vendor's 5 BDT share; `shared-math/test/order.test.ts` now asserts
5750 *and* the zero residual, so the arithmetic cannot drift again.)

**Example D — ranking.** Store X: geo 0.8, quality 0.9, prepRel 0.95,
prepSpeed 0.7, avail 1.0, price 0.6, affinity 0.4, demand 0.8, fresh 0.9,
reliab 0.98 → `score=100×(0.25×0.8+0.15×0.9+0.15×0.95+0.10×0.7+0.10×1.0
+0.05×0.6+0.10×0.4+0.05×0.8+0.02×0.9+0.03×0.98)=100×0.8049=80.49`.

**Corrected in Response 28.** This example printed `82.29` until R28, and the
ten stages above — the document's own — weigh to `0.8049` under §1.2's own
weights. The number was wrong by 1.8 points and every test in the repository
restated it rather than deriving it. `apps/site/test/spec-agreement.test.ts` now
parses this list, computes it against §1.2, and fails if either changes; the
figure above is the computed one. (§1.1 and §1.2 are normative; §7 is derived,
and this is the second derived figure that needed correcting — see Example C.)

---

*Response 1 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
