# Undal Platform — Plan 1 of 2 (Part 3): Cloudflare D1 Ephemeral Telemetry Schema

Cloudflare D1 (SQLite at Edge) is strictly reserved for **ephemeral real-time operational state**: active online rider GPS telemetry, 2-second presence heartbeats, and 2-minute vendor-unreachable order watchdogs. No historical or financial data is ever stored in D1.

---

## 1. D1 SQLite Schema (`undal/database/d1/migrations/0001_ephemeral_telemetry.sql`)

```sql
-- Active online riders ONLY.
-- Created on shift-start selfie approval; updated ONLY on >= 100m displacement;
-- HARD-DELETED immediately on Go Offline or End Shift.
CREATE TABLE IF NOT EXISTS rider_live_channels (
  rider_id TEXT PRIMARY KEY,
  zone_id TEXT NOT NULL,
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('MOTORBIKE', 'BICYCLE')),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  heading REAL NOT NULL DEFAULT 0.0,
  speed_kmh REAL NOT NULL DEFAULT 0.0,
  active_order_id TEXT,
  active_order_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL -- Unix epoch milliseconds
);

CREATE INDEX IF NOT EXISTS idx_rider_live_zone
  ON rider_live_channels(zone_id, vehicle_type, active_order_count);

CREATE INDEX IF NOT EXISTS idx_rider_live_updated
  ON rider_live_channels(updated_at);

-- 2-second presence heartbeat table for online Vendors and Riders.
CREATE TABLE IF NOT EXISTS presence_heartbeats (
  actor_id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('VENDOR', 'RIDER')),
  zone_id TEXT NOT NULL,
  last_ping_ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ONLINE', 'OFFLINE'))
);

CREATE INDEX IF NOT EXISTS idx_presence_stale
  ON presence_heartbeats(status, last_ping_ms);

-- 2-minute vendor-unreachable watchdog for newly placed orders.
CREATE TABLE IF NOT EXISTS order_reachability_watchdogs (
  order_id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  deadline_at_ms INTEGER NOT NULL, -- created_at_ms + 120000
  fcm_attempts INTEGER NOT NULL DEFAULT 1,
  resolved INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_watchdog_deadline
  ON order_reachability_watchdogs(resolved, deadline_at_ms);
```

---

## 2. Zero-Bloat Lifecycle Rules

1. **Row Creation (`INSERT OR REPLACE`):**
   - Triggered exclusively when a verified Rider passes shift-start live selfie verification (`ImgBB` upload confirmed) and transitions to `ONLINE`, or accepts an order.
2. **100-Meter Displacement Update Filter:**
   - The Rider Android app (`core-maps`) computes the Haversine distance $d$ between the last uploaded coordinate $(\phi_1, \lambda_1)$ and the current fused GPS coordinate $(\phi_2, \lambda_2)$.
   - Only when $d \ge 100\text{ meters}$ does the app send `POST /v1/tracking/ping` to `tracking.api.undal.bsdc.info.bd`.
   - The edge worker verifies the displacement server-side before executing `UPDATE rider_live_channels SET lat = ?, lng = ?, heading = ?, speed_kmh = ?, updated_at = ? WHERE rider_id = ?`.
3. **Instant Hard Deletion (`DELETE`):**
   - The instant a rider taps **Go Offline** or **End Shift** (or is forced offline by the 2-second heartbeat drop detector / COD lock), `tracking.api` executes:
     ```sql
     DELETE FROM rider_live_channels WHERE rider_id = ?;
     ```
   - Resolved `order_reachability_watchdogs` rows are immediately hard-deleted on vendor acceptance or 120-second auto-cancellation.

---

## 3. Free-Tier Quota Proof

- **Cloudflare D1 Free Tier Limits:** `5,000,000` row reads/day, `100,000` row writes/day, `5 GB` storage.
- **Projected Load (100 simultaneous active riders, 8-hour shifts, avg 20 km/hr):**
  - Distance per rider/shift: `160 km` -> `1,600` updates at `>= 100m` spacing (actual delivery movement is ~40% of shift = `~640` writes/rider/day).
  - Total writes/day for 100 active riders: `~64,000` writes/day (comfortably below `100,000` free-tier ceiling).
  - Active storage footprint: `< 50 KB` (0.001% of `5 GB`).
