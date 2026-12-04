-- ============================================================================
-- Undal Cloudflare D1 Ephemeral Telemetry Schema (SQLite at Edge)
-- Zero-Bloat Lifecycle:
--   - rider_live_channels: created on shift-start selfie, updated ONLY on
--     >= 100m GPS displacement, HARD-DELETED on Go Offline / End Shift.
-- ============================================================================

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
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rider_live_zone
  ON rider_live_channels(zone_id, vehicle_type, active_order_count);

CREATE INDEX IF NOT EXISTS idx_rider_live_updated
  ON rider_live_channels(updated_at);

CREATE TABLE IF NOT EXISTS presence_heartbeats (
  actor_id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('VENDOR', 'RIDER')),
  zone_id TEXT NOT NULL,
  last_ping_ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ONLINE', 'OFFLINE'))
);

CREATE INDEX IF NOT EXISTS idx_presence_stale
  ON presence_heartbeats(status, last_ping_ms);

CREATE TABLE IF NOT EXISTS order_reachability_watchdogs (
  order_id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  deadline_at_ms INTEGER NOT NULL,
  fcm_attempts INTEGER NOT NULL DEFAULT 1,
  resolved INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_watchdog_deadline
  ON order_reachability_watchdogs(resolved, deadline_at_ms);
