-- ---------------------------------------------------------------------------
-- Undal ephemeral tracking store — Cloudflare D1 (free tier), database
-- `undal-tracking`. Written by `tracking.api.undal.bsdc.info.bd` only.
--
-- Holds ACTIVE rider coordinates only, while the rider is online / on shift /
-- assigned to an order. Every Offline or End Shift purges the rider's rows
-- immediately (see docs/undal/02-data-architecture.md §2.2). No names, no
-- phones, no addresses, no order contents, no history.
--
-- Applied by .github/workflows/undal-database.yml:
--   wrangler d1 execute undal-tracking --remote --file=undal/workers/tracking/schema.sql
-- Idempotent: every statement is IF NOT EXISTS.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS rider_locations (
  rider_id    TEXT PRIMARY KEY,           -- Firebase uid
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  accuracy_m  REAL NOT NULL DEFAULT 0,
  speed_mps   REAL NOT NULL DEFAULT 0,
  heading_deg REAL NOT NULL DEFAULT 0,
  order_id    TEXT,                       -- active order, or NULL when idle
  shift_id    TEXT,                       -- active shift, or NULL
  updated_at  INTEGER NOT NULL            -- unix seconds
);

CREATE INDEX IF NOT EXISTS idx_rider_locations_updated
  ON rider_locations (updated_at);

CREATE INDEX IF NOT EXISTS idx_rider_locations_order
  ON rider_locations (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS rider_sessions (
  rider_id    TEXT PRIMARY KEY,
  state       TEXT NOT NULL,              -- 'online' | 'disconnected' | 'offline'
  device_id   TEXT NOT NULL DEFAULT '',
  started_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rider_sessions_state
  ON rider_sessions (state, updated_at);

CREATE TABLE IF NOT EXISTS tracking_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  rider_id    TEXT NOT NULL,
  event       TEXT NOT NULL,              -- 'online'|'offline'|'purge'|'delta_skip'
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tracking_events_created
  ON tracking_events (created_at);

-- Purge statements (documented here; executed by tracking.api, never by cron
-- alone because the rider's tap must be instant):
--   DELETE FROM rider_locations WHERE rider_id = ?1;           -- Offline
--   DELETE FROM rider_sessions  WHERE rider_id = ?1;           -- Offline
--   DELETE FROM rider_locations WHERE updated_at < ?1;         -- hourly sweep
--   DELETE FROM tracking_events WHERE created_at < ?1;         -- 7-day prune
