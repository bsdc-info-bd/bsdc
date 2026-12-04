# Undal Platform — Plan 2 of 2 (Part 4): Automated Verification & Test Matrix

Every commit runs automated verification in `.github/workflows/undal-ci-tests.yml` without requiring any local CLI.

---

## 1. Financial Math & Order Ledger Verification (Vitest — `undal/tests/ts-financial/`)

| Test ID | Scenario | Exact Expected Paisa Result |
|---|---|---|
| `FIN-01` | Subtotal `10000` paisa (`100.00 BDT`, boundary) | `small_order_fee_paisa = 0` (rule is strictly `> 100.00 BDT`) |
| `FIN-02` | Subtotal `10001` paisa (`100.01 BDT`) | `small_order_fee_paisa = 2500` (`+500` vendor, `+500` rider, `+1500` platform) |
| `FIN-03` | Subtotal `50000` paisa (`500.00 BDT`), no promo | `commission = 7500` (15%), `tax = 2500` (5%), `rider_tax_bonus = 1500` (3% from tax pool, `0` added to customer) |
| `FIN-04` | 25% Flash Box item (`40000` paisa) | `vendor_promo_deduction = 10000`, customer pays `30000 + delivery + small_order_fee` |
| `FIN-05` | Idempotent weekly invoice generation | Running Friday/Saturday generator twice for `2026-W49-RIDER` produces exactly 1 invoice row |

---

## 2. Dynamic Rider Fare, Surge & Batching Verification (Pytest — `undal/tests/py-ai-engine/`)

| Test ID | Scenario | Exact Expected Result |
|---|---|---|
| `AI-01` | `active_orders = 0` | `SDR = 2.0`, `M_surge = 1.0` |
| `AI-02` | `SDR = 0.25` (Severe Shortage) | `M_surge = clamp(1.5 + 0.25 * 1.4, 1.5, 2.2) = 1.85` |
| `AI-03` | `SDR = 0.75` (Moderate Demand) | `M_surge = 1.2 + 0.25 * 0.4 = 1.30` |
| `AI-04` | Motorbike `5.0 km`, `clear`, `SDR = 1.5`, `0` delay | `3000 + (3.0 * 1200) = 6600` paisa (`66.00 BDT`) |
| `AI-05` | Bicycle `3.5 km`, `rain` (`1.20x`), `10m` traffic (`2` steps @ `500`) | `round((2500 + 1200 + 1000) * 1.20) = 5640` paisa (`56.40 BDT`) |
| `AI-06` | Batched secondary order (`0.75x` base + `+1000` bundle bonus) | Verified exact paisa match |
| `AI-07` | Bicycle radius enforcement (`> 4.0 km`) | Rejected by dispatch eligibility filter |

---

## 3. Real-Time, Security & Code-Quality CI Gates

1. **700-Line Cap Gate:** CI script scans all source files under `undal/` and fails if any file exceeds 700 lines.
2. **Zero-Placeholder Gate:** CI script fails if `TODO`, `FIXME`, `Not implemented`, or hardcoded demo restaurant fixtures appear in `undal/`.
3. **FCM v1 Payload Contract Test:** Asserts every outgoing FCM JSON payload contains `"android": { "priority": "HIGH" }` and `"data"` map, and strictly **omits** `"notification"`.
4. **D1 Zero-Bloat Lifecycle Test:** Asserts `< 100m` GPS pings are dropped and `POST /v1/tracking/offline` executes `DELETE FROM rider_live_channels`.
5. **RBAC & WORM Audit Test:** Asserts non-admin or non-TOTP requests return `403`, and every admin mutation writes an append-only `undal.worm_audit_logs` entry.
