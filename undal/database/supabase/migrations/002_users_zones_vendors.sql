-- ============================================================================
-- Undal Migration 002: Users, Admin Security, PostGIS Zones, Vendors & Menus
-- ============================================================================

CREATE TABLE IF NOT EXISTS undal.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid TEXT NOT NULL UNIQUE,
  email CITEXT UNIQUE,
  phone TEXT UNIQUE,
  full_name TEXT NOT NULL,
  role undal.user_role NOT NULL DEFAULT 'CUSTOMER',
  avatar_url TEXT,
  fcm_token TEXT,
  fcm_platform TEXT CHECK (fcm_platform IN ('android', 'web')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  last_heartbeat_at TIMESTAMPTZ,
  default_address TEXT,
  default_location GEOGRAPHY(Point, 4326),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS undal.admin_security (
  user_id UUID PRIMARY KEY REFERENCES undal.users(id) ON DELETE CASCADE,
  totp_secret_encrypted TEXT NOT NULL,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  backup_codes_hash TEXT[] NOT NULL DEFAULT '{}',
  session_timeout_minutes INTEGER NOT NULL DEFAULT 30 CHECK (session_timeout_minutes BETWEEN 5 AND 240),
  allowed_zone_ids UUID[] NOT NULL DEFAULT '{}',
  last_totp_verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS undal.delivery_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  template_type TEXT CHECK (template_type IN ('CITY_CORE', 'UNIVERSITY_BELT', 'SUBURBAN_RING', 'CUSTOM')),
  boundary GEOGRAPHY(Polygon, 4326) NOT NULL,
  center_point GEOGRAPHY(Point, 4326) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  current_weather undal.weather_condition NOT NULL DEFAULT 'clear',
  base_fare_motorbike_paisa BIGINT NOT NULL DEFAULT 3000,
  base_fare_bicycle_paisa BIGINT NOT NULL DEFAULT 2500,
  per_km_motorbike_paisa BIGINT NOT NULL DEFAULT 1200,
  per_km_bicycle_paisa BIGINT NOT NULL DEFAULT 800,
  traffic_step_paisa BIGINT NOT NULL DEFAULT 500,
  max_orders_per_rider INTEGER NOT NULL DEFAULT 2 CHECK (max_orders_per_rider BETWEEN 1 AND 5),
  max_detour_minutes INTEGER NOT NULL DEFAULT 10,
  pickup_proximity_meters INTEGER NOT NULL DEFAULT 500,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS undal.cuisines (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_category TEXT NOT NULL,
  icon_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS undal.vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES undal.users(id),
  track undal.vendor_track NOT NULL,
  business_name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  owner_legal_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  contact_email CITEXT NOT NULL,
  address_text TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  zone_id UUID REFERENCES undal.delivery_zones(id),
  logo_url TEXT,
  cover_url TEXT,
  exterior_photo_url TEXT,
  kitchen_photo_url TEXT,
  menu_photo_url TEXT,
  kyc_status undal.kyc_status NOT NULL DEFAULT 'DRAFT',
  kyc_rejection_reason TEXT,
  is_open BOOLEAN NOT NULL DEFAULT FALSE,
  is_device_online BOOLEAN NOT NULL DEFAULT FALSE,
  is_emergency_paused BOOLEAN NOT NULL DEFAULT FALSE,
  allow_pickup BOOLEAN NOT NULL DEFAULT TRUE,
  allow_preorder BOOLEAN NOT NULL DEFAULT FALSE,
  commission_rate_bps INTEGER NOT NULL DEFAULT 1500,
  tax_rate_bps INTEGER NOT NULL DEFAULT 500,
  avg_prep_minutes INTEGER NOT NULL DEFAULT 20 CHECK (avg_prep_minutes BETWEEN 5 AND 200),
  rating_avg NUMERIC(3,2) NOT NULL DEFAULT 0.00,
  rating_count INTEGER NOT NULL DEFAULT 0,
  payout_method undal.payout_method NOT NULL DEFAULT 'BKASH',
  payout_account_name TEXT,
  payout_account_number TEXT,
  payout_bank_name TEXT,
  payout_routing_number TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_home_kitchen_policy CHECK (
    track <> 'HOME_KITCHEN' OR (allow_preorder = FALSE AND allow_pickup = FALSE)
  )
);

CREATE TABLE IF NOT EXISTS undal.vendor_cuisines (
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  cuisine_id INTEGER NOT NULL REFERENCES undal.cuisines(id) ON DELETE CASCADE,
  PRIMARY KEY (vendor_id, cuisine_id)
);

CREATE TABLE IF NOT EXISTS undal.vendor_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  open_time TIME NOT NULL,
  close_time TIME NOT NULL,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (vendor_id, day_of_week),
  CONSTRAINT chk_min_4_hours CHECK (
    is_closed = TRUE OR EXTRACT(EPOCH FROM (close_time - open_time)) >= 14400
  )
);

CREATE TABLE IF NOT EXISTS undal.vendor_kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN (
    'TRADE_LICENSE', 'NID_OR_PASSPORT', 'TIN_CERT', 'BIN_CERT',
    'UTILITY_BILL', 'BANK_PROOF', 'MFS_SCREENSHOT'
  )),
  cloudinary_public_id TEXT NOT NULL,
  cloudinary_secure_url TEXT NOT NULL,
  verified_by UUID REFERENCES undal.users(id),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS undal.menu_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS undal.menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  category_id UUID REFERENCES undal.menu_categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  price_paisa BIGINT NOT NULL CHECK (price_paisa > 0),
  prep_minutes INTEGER NOT NULL DEFAULT 15 CHECK (prep_minutes BETWEEN 1 AND 200),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_flash_box BOOLEAN NOT NULL DEFAULT FALSE,
  vendor_discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (vendor_discount_bps BETWEEN 0 AND 8000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_undal_users_firebase ON undal.users(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_undal_users_role ON undal.users(role);
CREATE INDEX IF NOT EXISTS idx_undal_users_location ON undal.users USING GIST(default_location);
CREATE INDEX IF NOT EXISTS idx_undal_zones_boundary ON undal.delivery_zones USING GIST(boundary);
CREATE INDEX IF NOT EXISTS idx_undal_vendors_location ON undal.vendors USING GIST(location);
CREATE INDEX IF NOT EXISTS idx_undal_vendors_zone_open ON undal.vendors(zone_id, kyc_status, is_open, is_device_online);
CREATE INDEX IF NOT EXISTS idx_undal_menu_items_vendor ON undal.menu_items(vendor_id, is_available);
