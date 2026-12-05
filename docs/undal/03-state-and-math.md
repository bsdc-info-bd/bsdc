# Undal state machines, deterministic ranking, and money specifications

All amounts are integer poisha. All scores and policy inputs are versioned. Calculations are pure functions with golden tests, property tests, boundary tests, and independent ledger reconciliation. “AI” here means deterministic optimization over explicitly documented signals; no external model/API is implied. Shadow-score before enabling assignment/ranking changes.

## 1. Lifecycle state machines

### Order

`DRAFT → QUOTED → PLACED → VENDOR_ACKNOWLEDGED → PREPARING → READY_FOR_PICKUP → RIDER_ASSIGNED → PICKED_UP → DELIVERED`

Exceptional terminal states: `CANCELLED_BY_CUSTOMER`, `CANCELLED_VENDOR_UNREACHABLE`, `CANCELLED_VENDOR`, `CANCELLED_ADMIN`, `FAILED_NO_RIDER`. Only server RPC transitions are authoritative; every transition uses order version compare-and-swap, writes `order_event`, ledger effects if relevant, and outbox in one transaction. Rules: quote expires; placement revalidates price/stock/zone/COD; vendor acceptance records a bounded prep estimate (1–200 min) and can adjust until ready; dispatch offer has expiry; QR pickup is single-use; delivered requires accepted assignment and permitted completion evidence. A cancelled/terminal order cannot transition back; correction is a new audited event/order adjustment.

### Vendor unreachable timer

At placement, create `vendor_ack_deadline = placed_at + 120 seconds`, requiring `vendor.state=ONLINE` at dispatch. Track `last_seen` heartbeat lease. If acknowledgement arrives by deadline, transition normally. At timeout, cancel only if still awaiting acknowledgement, same order version, and vendor is currently stale/unreachable according to defined lease; otherwise keep pending or explicitly surface `VENDOR_ACK_TIMEOUT` for operator policy. The timer mechanism (Durable Object alarm / approved scheduler / delayed queue) must be tested and available within selected Cloudflare plan; a request-triggered check alone cannot guarantee execution at exactly 120s. Idempotent timeout event means late/duplicate timer execution is harmless. Do not auto-cancel an order while vendor has already acknowledged.

### Vendor/rider presence

States: `OFFLINE`, `CONNECTING`, `ONLINE_IDLE`, `ONLINE_BUSY`, `STALE`, `SUSPENDED`. Store lease, `last_seen`, monotonic device sequence and source. Heartbeat renews lease; if `now > lease_until` mark presumed `STALE` on next scheduled alarm/read/heartbeat. Target lease window 2s is aggressive and may create false offline states on mobile networks; pilot with measured distributions and configurable threshold. A 2-second claim is only a display SLO under healthy connectivity, not a guarantee. Reconnection must reconcile server order assignments before enabling controls. `END_SHIFT` is a transaction with location purge; it fails visibly/retries if the purge cannot commit.

### Rider shift and COD lock

`NOT_ONBOARDED → PENDING_REVIEW → APPROVED → OFFLINE ↔ ONLINE_IDLE/ONLINE_BUSY → CASH_DUE → REMITTANCE_SUBMITTED → ADMIN_REVIEW → (APPROVED → OFFLINE | NEEDS_INFO → CASH_DUE)`.

Rider shift start requires verified eligibility, approved account, current selfie verification within policy window, notification/location permissions explained, and no unresolved cash lock. Shift end disables new offers, resolves/retains active assignment according to safety policy, snapshots amount due, purges current location, then enters `CASH_DUE` if collected cash >0. Submission requires transaction ID and sender name/number; selfie and optional screenshot evidence use public/private provider policy (never upload sensitive evidence to public ImgBB). Admin decisions require reason and are immutable audit events. Lock screen is a client state backed by server state; reinstall/offline cannot clear it. Do not promise continuous sound when Android blocks execution.

### Vendor onboarding

`DRAFT → SUBMITTED → REVIEWING → NEEDS_INFORMATION ↔ SUBMITTED → APPROVED | REJECTED | SUSPENDED`. Required document matrix depends on vendor type and jurisdiction. Store document metadata and approval state server-side. No catalog acceptance or customer listing before approved. Hours validator enforces >=4 available hours/day on >=5 days/week only after time-zone normalization and exception review.

## 2. Deterministic ten-stage organic ranking

Eligible set `E` is first hard-filtered: approved/active vendor, open-now or scheduled availability, service polygon contains customer point, requested category, items available, and no safety/compliance hold. If `E` empty, return no vendors; never fabricate a vendor. Ranking is per candidate and bounded to a query-selected candidate pool. Stage outputs carry stable reason codes and policy version.

1. **Serviceability:** exact zone/polygon and route/radius eligibility; exclude outside service area.
2. **Availability:** open state, menu stock, prep capacity, temporary pause; remove unavailable candidate.
3. **Quality floor:** minimum statistically credible completed-order review score; unknown/new vendors are not assigned an invented score.
4. **Distance/ETA:** OSRM route duration/distance if available; fallback to conservative straight-line estimate with a `ROUTE_ESTIMATE_FALLBACK` reason, never call it road distance.
5. **Reliability:** recent acceptance, cancellation and prep-time calibration, with sample-size shrinkage toward neutral prior.
6. **Customer intent:** explicit category/search/filter match; user-selected filters outweigh inferred preference.
7. **Personalization:** consented interactions (recent orders/favorites) with recency decay; no sensitive traits or protected-class proxies; opt-out means neutral value.
8. **Variety/fair exposure:** bounded novelty/repeat saturation so quality-eligible vendors can be discovered; enforce a non-paid fairness exploration allocation.
9. **Context fit:** delivery type (COD/pickup), requested timeframe, item/meal relevance when explicitly provided, and delivery fee affordability.
10. **Stable tie-break + explanation:** deterministic tie-break by score then vendor UUID hash of request window; return compact explanation keys and no ad/CPC fields.

Proposed normalized score for remaining candidates (v1 weights are provisional and need calibration):

`score = 0.30*quality + 0.20*eta_fit + 0.15*reliability + 0.12*intent + 0.08*personalization + 0.06*availability_slack + 0.05*novelty + 0.04*price_fit`.

Each factor is `[0,1]`, missing evidence maps to documented neutral value with confidence penalty, and all weights sum to 1. Return confidence/sample counts only where privacy-safe. Do not allow vendor payment to alter score. Monitor exposure parity and outcome differences; ranking is not “proven” until evaluated on real, consented, audited data. Never use fabricated seed events.

## 3. Rider assignment and compatible batching

Filter eligible riders first: online lease fresh, approved, permitted vehicle, inside service zone/radius, not COD-locked/suspended, capacity available, no conflicting order. Candidate score uses normalized route ETA to vendor, vehicle fit, acceptance reliability with sample-size shrinkage, fairness/earnings floor, workload and route compatibility. Candidate ordering is deterministic on policy version and request ID. Offers are sequential or small bounded fanout, with a lease/expiry; transaction prevents two simultaneous accepts from exceeding capacity. If a rider rejects, reason required; offer next eligible candidate only if one exists. Do not expose customer phone/address before authorized assignment. Batching v1 is only same-vendor/same pickup, max two orders by default, prep windows overlap within configured threshold, customer route detour ≤ configured time and vehicle capacity; compute combined route and each order's allocated payout before offer. If any constraint fails, keep orders separate. No speculative claim of optimality; compare served ETA, detour and earnings in shadow metrics.

## 4. Fare formula (provisional policy v1)

Input validation: `base_fare_poisha >= 0`; `route_meters >= 0` bounded; `traffic_delay_seconds >=0` capped; counts nonnegative; weather in enum; vehicle `motorbike|bicycle`; route result has provenance. Use distance in **kilometres** exactly as `route_meters / 1000`; no floating point money.

1. Vehicle distance base: `distance_component = round_half_up(route_meters * rate_poisha_per_km / 1000)`, where motorbike = 1200 poisha/km and bicycle = 800 poisha/km. The submitted prompt's base fare covers a 0–2km baseline, while also providing a per-km amount; provisional composition is `pre_surge = max(base_fare_poisha, distance_component)` to avoid adding both a duplicated minimum and a full-distance charge. Product/accounting approval must confirm that interpretation before launch.
2. SDR: `sdr = active_riders / max(1, active_orders)`. If active_orders = 0, no demand surge (multiplier 1.0). Otherwise: shortage if `<0.5`, moderate if `0.5..1.0` inclusive, supply if `>1.0`. To resolve unspecified ranges deterministically, shortage multiplier linearly interpolates `2.2 at SDR=0` to `1.5 at SDR=0.5`; moderate linearly interpolates `1.4 at 0.5` to `1.2 at 1.0`; sufficient=1.0. Clamp SDR to nonnegative and multiplier to policy ceiling 2.2.
3. `surged = round_half_up(pre_surge * multiplier)`.
4. Weather premium: clear 0%; rain 20%; storm 40%; extreme_heat is currently unspecified, so 0% until safety-approved versioned amount exists (do not guess). `weathered = round_half_up(surged * (100 + premium_percent) / 100)`.
5. Traffic compensation: provisional `traffic_units = floor(traffic_delay_seconds / 300)`. Add `traffic_units * traffic_compensation_poisha_per_5m`, where rate is versioned in zone policy, default **0** until approved (not a made-up fare). Cap with `max_traffic_compensation_poisha` and max route payout. Avoid fractional multiplication on money.
6. `rider_gross = min(policy.max_payout, weathered + traffic_compensation + applicable_batch_bonus)`. Batch bonus is explicit policy, not duplicated full base fare.
7. Report a component-level quote with route provenance, input counts snapshot time, weather source/age, policy version, expiry and reason codes. Never dynamically charge a customer a rider payout value unless customer fee policy independently authorizes it.

Rounding is integer rational `round_half_up(numerator,denominator)` for nonnegative values; negative ledger entries are exact negations of original entries. Currency display divides poisha by 100. Tests cover boundaries 0/1/2km; SDR 0, .4999, .5, 1, 1.0001; weather enum; exact 5-minute multiples; cap; max; invalid/NaN/overflow inputs; permutation and idempotency. The input schema in the request uses `float`; transport can accept decimal strings or bounded numeric values but code converts to integer units immediately.

## 5. Fee, commission, tax, discount, rider/vendor payables

Use a signed-off `pricing_policy_version` snapshot at order placement. Provisional customer small-order fee: **25 BDT** if and only if eligible food subtotal `> 100 BDT`; exactly 100 BDT incurs none. Allocate 5 BDT to rider earning and 5 BDT to vendor credit; record remaining 15 BDT as platform fee before any tax treatment, subject to accounting approval. This fee's allocation is independent of the rider distance fare and vendor commission.

Provisional vendor settlement on eligible food subtotal `G` (excluding delivery fee and customer small-order fee): commission `C=round_half_up(15%*G)`; vendor tax withholding `T=round_half_up(5%*G)`; 3% rider bonus `B=round_half_up(3%*G)` only if policy/legal approves **that base**, funded from the 5% vendor tax withholding; remaining tax `T-B`. Vendor net before vendor-funded discounts/refunds = `G-C-T-discounts_vendor`. Rider fare is separate. Platform-funded promo is not deducted from vendor; vendor-funded discount reduces vendor net and is separately ledgered. Explicitly avoid deducting an unapproved “3% bonus” twice. Taxes are liabilities, not platform revenue. Refund/adjustment entries reverse the original funding attribution proportionally under a versioned rule. No negative partner payout without an explicit debt/roll-forward policy.

**Important unresolved policy:** If “3% bonus on every order” means 3% of *commission* or 3% of *tax*, not 3% of gross subtotal, the above is wrong. Product owner/accountant must choose and record exact base before release. Tax applicability/withholding and official invoice fields require Bangladesh professional review.

## 6. Friday/Saturday statement math

Statement period is a fixed timezone (`Asia/Dhaka`) inclusive/exclusive boundary; rider cut-off is Friday and vendor cut-off Saturday, but exact week start/end and holiday/off-day handling require signed-off policy. Statement inputs are immutable ledger entries through a recorded cutoff/sequence, not recomputed mutable order rows.

- Rider: `completed_delivery_fares + applicable small-order allocations + approved bonuses + approved tips - assessed penalties - prior-period corrections`. No penalty without a reason, policy citation and appeal. Rider COD cash remitted is a separate balance/control account and is not silently netted from earned pay.
- Vendor: `eligible food subtotal - vendor commission - vendor tax withholding - vendor-funded discounts - vendor-attributed refunds/chargebacks + approved adjustments + small-order vendor allocation`. Show each component, order references, rate, basis, and status.
- PDF is generated from statement snapshot, includes Undal/vendor/rider identifiers, period, totals, line items, policy version, generated time and invoice ID; no secret account data beyond masked payout destination. Reconcile PDF arithmetic to database rows; store SHA-256, byte size <1MB, render version and secure asset ID. Invoice `PENDING → VERIFIED → PAID`; only maker/checker authorized transitions, paid requires payment reference/date and cannot be reversed except compensating audited event.
- Idempotency key `(participant, period, ledger_cutoff, policy_version)`. A duplicate generation returns existing artifact. Corrections create a new version and delta statement.

## 7. Finance invariants & test catalogue

1. Every journal transaction balances to zero across accounts; posting is atomic and idempotent.
2. Each order line's subtotal equals item price × quantity + option totals; cart checkout re-prices from DB, never trusts browser totals.
3. Customer total = food subtotal + authorized customer fees + delivery fee + customer-funded discount + tax only if explicitly approved for customer; COD due matches amount payable at delivery.
4. Vendor/rider settlements reconcile to signed-off order-level ledger basis exactly, within no floating tolerance.
5. Cancel/refund before preparation, after preparation and after pickup follow separate policy; all prior ledger movement has compensating entries, never delete.
6. Statement rows are immutable once verified; paid statement cannot re-enter pending.
7. Boundary/property tests include integer overflow, 0, 1-poisha, exactly 10000/10001 poisha, 1500/2500/3000 bps, order count zero, leap-week and DST-free Asia/Dhaka period boundaries, duplicated webhook/outbox/closeout, parallel checkout, parallel offer accept, and partial dependency failure.
