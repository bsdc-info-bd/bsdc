# Undal Platform — Plan 2 of 2 (Part 1): Undal AI Engine, Dynamic Surge/Fare & Exact Paisa Financial Math

All monetary arithmetic runs in integer **paisa** (`BIGINT`, `100 paisa = 1.00 BDT`) with half-up integer rounding (`Math.round` / Python `Decimal` `ROUND_HALF_UP`).

---

## 1. Undal AI Engine #1: 10-Stage Geo-Personalized Ranking (`brain.api.undal.bsdc.info.bd`)

Zero paid ads or CPC auctions exist. Storefront and item visibility is 100% meritocratic across 10 deterministic pipeline stages:

1. **Stage 1 — Spatial Eligibility (PostGIS):** Filter `undal.vendors` where `kyc_status = 'APPROVED'`, `is_emergency_paused = FALSE`, `ST_Contains(zone.boundary, customer_point)`, and vendor distance $d \le R_{\max}$ (10 km default).
2. **Stage 2 — Live Reachability Gate:** Prioritize `is_open = TRUE AND is_device_online = TRUE`. Offline/closed stores drop to a separate "Currently Closed" section with zero ranking bleed.
3. **Stage 3 — Distance Decay Score ($S_{\text{dist}}$):**
   $$S_{\text{dist}} = \exp\left(-\frac{d_{\text{km}}}{3.5}\right) \in (0, 1]$$
4. **Stage 4 — Bayesian Quality Rating ($S_{\text{rating}}$):**
   $$S_{\text{rating}} = \frac{v \cdot R + m \cdot C}{v + m}, \quad m = 10,\; C = 4.2$$
   Normalized to $[0, 1]$ by dividing by $5.0$.
5. **Stage 5 — Prep-Time & SLA Reliability ($S_{\text{sla}}$):**
   $$S_{\text{sla}} = 0.6 \cdot \left(1 - \frac{\min(t_{\text{prep}}, 60)}{60}\right) + 0.4 \cdot \text{on\_time\_rate}$$
6. **Stage 6 — Customer Behavioral Affinity ($S_{\text{affinity}}$):** Boosts vendors/cuisines ordered by the user in the last 90 days ("Order Again" rail) and novel high-rated cuisines ("Try New" rail).
7. **Stage 7 — Contextual Time-of-Day & Weather Relevance ($S_{\text{ctx}}$):** Matches breakfast/lunch/snack/dinner/late-night cuisine tags and boosts warm/comfort categories during `rain`/`storm`.
8. **Stage 8 — Value & 25% Flash Box Signal ($S_{\text{val}}$):** Mild meritocratic boost ($+0.05$) for active vendor-funded discounts or 25% Flash Box items.
9. **Stage 9 — Diversity & New-Partner Cold-Start Exploration ($S_{\text{exp}}$):** Grants newly approved vendors (< 14 days, < 20 orders) a bounded $+0.08$ exploration bonus and enforces max 2 consecutive stores of the same cuisine.
10. **Stage 10 — Final Composite Score:**
    $$S_{\text{final}} = 0.25 S_{\text{dist}} + 0.25 S_{\text{rating}} + 0.20 S_{\text{sla}} + 0.15 S_{\text{affinity}} + 0.08 S_{\text{ctx}} + 0.07 S_{\text{val}} + S_{\text{exp}}$$

### Automated Prep-Time & ETA Predictor (200-Minute Cap)
$$t_{\text{prep}} = \text{clamp}\left(\text{round}\left(t_{\text{vendor\_hist}} \cdot \alpha_{\text{load}} + \Delta_{\text{items}} + \Delta_{\text{weather}}\right),\; 5,\; 200\right)$$
where $\alpha_{\text{load}} = 1 + 0.08 \cdot \text{active\_vendor\_orders}$, $\Delta_{\text{items}} = 2 \cdot \max(0, \text{item\_count} - 2)$, and $\Delta_{\text{weather}} \in \{0, 3, 6\}$ min.

---

## 2. Undal AI Engine #2: Dynamic Rider Fare, Surge & Batching (`advanced-brain-ai.api.bsdc.info.bd`)

### Inputs
- `base_fare_paisa`: `3000` (30.00 BDT motorbike) or `2500` (25.00 BDT bicycle), configurable per zone.
- `travel_distance_km`: OSRM real road routing distance (`rider -> vendor -> customer`).
- `traffic_delay_minutes`: Delay above free-flow OSRM duration.
- `active_orders_in_zone`, `active_riders_in_zone`.
- `weather_condition`: `"clear" | "rain" | "storm" | "extreme_heat"`.
- `is_batched_secondary`: Boolean indicating 2nd+ order in a multi-order bundle.

### Exact Formulas
1. **Supply-Demand Ratio (SDR):**
   $$\text{SDR} = \begin{cases} 2.0 & \text{if } \text{active\_orders\_in\_zone} = 0 \\ \dfrac{\text{active\_riders\_in\_zone}}{\max(1, \text{active\_orders\_in\_zone})} & \text{otherwise} \end{cases}$$
2. **Surge Multiplier ($M_{\text{surge}}$) applied to `base_fare`:**
   $$M_{\text{surge}} = \begin{cases} \text{clamp}(1.5 + (0.5 - \text{SDR}) \times 1.4,\; 1.5,\; 2.2) & \text{if } \text{SDR} < 0.5 \\ 1.2 + (1.0 - \text{SDR}) \times 0.4 & \text{if } 0.5 \le \text{SDR} \le 1.0 \\ 1.0 & \text{if } \text{SDR} > 1.0 \end{cases}$$
3. **Effective Base Fare (with Batching Adjustment):**
   - Single / primary order: $F_{\text{base}} = \text{round}(\text{base\_fare\_paisa} \times M_{\text{surge}})$
   - Batched secondary order: $F_{\text{base}} = \text{round}(\text{base\_fare\_paisa} \times 0.75 \times M_{\text{surge}})$ plus `rider_bundle_bonus_paisa = 1000` (+10.00 BDT).
4. **Distance Component ($F_{\text{dist}}$):**
   - Motorbike (`4–10+ km` capable): $\text{round}(\max(0, d_{\text{km}} - 2.0) \times 1200)$ paisa (`12.00 BDT/km`).
   - Bicycle (`3–4 km` max radius): $\text{round}(\max(0, d_{\text{km}} - 2.0) \times 800)$ paisa (`8.00 BDT/km`).
5. **Traffic Compensation ($F_{\text{traffic}}$):**
   $$F_{\text{traffic}} = \left\lfloor \frac{\text{traffic\_delay\_minutes}}{5} \right\rfloor \times \text{traffic\_step\_paisa}$$
6. **Weather Premium ($P_{\text{weather}}$) on subtotal payout:**
   - `"clear"` $\rightarrow 1.00$, `"extreme_heat"` $\rightarrow 1.10$, `"rain"` $\rightarrow 1.20$, `"storm"` $\rightarrow 1.40$.
   $$F_{\text{rider\_fare}} = \text{round}\left((F_{\text{base}} + F_{\text{dist}} + F_{\text{traffic}}) \times P_{\text{weather}}\right) + F_{\text{bundle\_bonus}}$$

---

## 3. Exact `BIGINT` Paisa Order Ledger Math (`hybrid-core.api`)

Given `item_subtotal_paisa` ($S$), `vendor_promo_deduction_paisa` ($D$, including 25% Flash Box discounts), and `delivery_fee_paisa` ($F_{\text{del}}$):

1. **Small Order Fee Rule (strictly per specification: `S > 10000` paisa, i.e., `> 100.00 BDT`):**
   - `small_order_fee_paisa` = `2500` (`25.00 BDT`) if `S > 10000` else `0`.
   - Split when triggered:
     - `small_order_rider_share_paisa` = `500` (`+5.00 BDT`)
     - `small_order_vendor_share_paisa` = `500` (`+5.00 BDT`)
     - `small_order_platform_share_paisa` = `1500` (`+15.00 BDT`)
2. **Commission, Tax & 3% Rider Bonus:**
   - `vendor_commission_paisa` = $\text{round}(S \times 0.15)$ (15% of gross subtotal)
   - `vendor_tax_paisa` = $\text{round}(S \times 0.05)$ (5% of gross subtotal)
   - `rider_tax_bonus_paisa` = $\text{round}(S \times 0.03)$ (3% funded strictly from the 5% vendor tax pool; **never** charged to customer)
   - Platform retained tax = `vendor_tax_paisa - rider_tax_bonus_paisa` (2%)
3. **Net Settlement Totals:**
   - `customer_total_cod_paisa` = `(S - D) + F_del + small_order_fee_paisa`
   - `vendor_net_payout_paisa` = `(S - D) - vendor_commission_paisa - vendor_tax_paisa + small_order_vendor_share_paisa`
   - `rider_net_payout_paisa` = `F_rider_fare + rider_tax_bonus_paisa + small_order_rider_share_paisa`
