# Undal Platform — Plan 1 of 2 (Part 2): Complete Supabase PostgreSQL + PostGIS DDL Schema

All persistent entities live in the shared BSDC Supabase PostgreSQL 15+ database under the dedicated `undal` schema (with `postgis`, `pgcrypto`, and `citext` enabled). All monetary values are stored as exact integer **paisa** (`BIGINT`, where `100 paisa = 1.00 BDT`) to eliminate floating-point drift.

---

## 1. Extensions, Schema & Domain Enums

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE SCHEMA IF NOT EXISTS undal;

CREATE TYPE undal.user_role AS ENUM (
  'CUSTOMER',
  'VENDOR_OWNER',
  'RIDER',
  'ADMIN_SUPER',
  'ADMIN_FINANCE',
  'ADMIN_DISPATCHER',
  'ADMIN_ONBOARDING',
  'ADMIN_COMPLIANCE'
);

CREATE TYPE undal.vendor_track AS ENUM ('RESTAURANT', 'HOME_KITCHEN');
CREATE TYPE undal.kyc_status AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED');
CREATE TYPE undal.vehicle_type AS ENUM ('MOTORBIKE', 'BICYCLE');
CREATE TYPE undal.payout_method AS ENUM ('BKASH', 'NAGAD', 'BANK');
CREATE TYPE undal.weather_condition AS ENUM ('clear', 'rain', 'storm', 'extreme_heat');

CREATE TYPE undal.order_status AS ENUM (
  'PENDING',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'RIDER_ASSIGNED',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED'
);

CREATE TYPE undal.cancel_reason AS ENUM (
  'CUSTOMER_REQUEST',
  'VENDOR_REJECTED',
  'VENDOR_DEVICE_UNREACHABLE',
  'NO_RIDER_AVAILABLE',
  'ADMIN_INTERVENTION',
  'FRAUD_SUSPECTED'
);

CREATE TYPE undal.invoice_status AS ENUM ('GENERATED', 'VERIFIED', 'PAID', 'DISPUTED');
CREATE TYPE undal.cod_settlement_status AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');
```

---

## 2. Identity, Auth Profiles, Admin RBAC & TOTP 2FA

```sql
CREATE TABLE undal.users (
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

CREATE TABLE undal.admin_security (
  user_id UUID PRIMARY KEY REFERENCES undal.users(id) ON DELETE CASCADE,
  totp_secret_encrypted TEXT NOT NULL,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  backup_codes_hash TEXT[] NOT NULL DEFAULT '{}',
  session_timeout_minutes INTEGER NOT NULL DEFAULT 30 CHECK (session_timeout_minutes BETWEEN 5 AND 240),
  allowed_zone_ids UUID[] NOT NULL DEFAULT '{}',
  last_totp_verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_undal_users_firebase ON undal.users(firebase_uid);
CREATE INDEX idx_undal_users_role ON undal.users(role);
CREATE INDEX idx_undal_users_location ON undal.users USING GIST(default_location);
```

---

## 3. PostGIS Delivery Zones & Dynamic Pricing Matrix

```sql
CREATE TABLE undal.delivery_zones (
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

CREATE INDEX idx_undal_zones_boundary ON undal.delivery_zones USING GIST(boundary);
```

---

## 4. Vendors (Restaurants & Home Kitchens), Cuisines, Schedules & Menus

```sql
CREATE TABLE undal.cuisines (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_category TEXT NOT NULL,
  icon_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE undal.vendors (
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
  commission_rate_bps INTEGER NOT NULL DEFAULT 1500, -- 15.00%
  tax_rate_bps INTEGER NOT NULL DEFAULT 500,         -- 5.00%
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

CREATE TABLE undal.vendor_cuisines (
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  cuisine_id INTEGER NOT NULL REFERENCES undal.cuisines(id) ON DELETE CASCADE,
  PRIMARY KEY (vendor_id, cuisine_id)
);

CREATE TABLE undal.vendor_schedules (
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

CREATE TABLE undal.vendor_kyc_documents (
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

CREATE TABLE undal.menu_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE undal.menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id) ON DELETE CASCADE,
  category_id UUID REFERENCES undal.menu_categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  price_paisa BIGINT NOT NULL CHECK (price_paisa > 0),
  prep_minutes INTEGER NOT NULL DEFAULT 15 CHECK (prep_minutes BETWEEN 1 AND 200),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_flash_box BOOLEAN NOT NULL DEFAULT FALSE, -- 25% Flash Box campaign
  vendor_discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (vendor_discount_bps BETWEEN 0 AND 8000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_undal_vendors_location ON undal.vendors USING GIST(location);
CREATE INDEX idx_undal_vendors_zone_open ON undal.vendors(zone_id, kyc_status, is_open, is_device_online);
CREATE INDEX idx_undal_menu_items_vendor ON undal.menu_items(vendor_id, is_available);
```

---

## 5. Riders, Eligibility, Shift Selfies & COD Liability

```sql
CREATE TABLE undal.riders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES undal.users(id) ON DELETE CASCADE,
  vehicle_type undal.vehicle_type NOT NULL,
  date_of_birth DATE NOT NULL,
  zone_id UUID REFERENCES undal.delivery_zones(id),
  kyc_status undal.kyc_status NOT NULL DEFAULT 'DRAFT',
  kyc_rejection_reason TEXT,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  is_cod_locked BOOLEAN NOT NULL DEFAULT FALSE,
  cod_cash_held_paisa BIGINT NOT NULL DEFAULT 0 CHECK (cod_cash_held_paisa >= 0),
  cod_limit_paisa BIGINT NOT NULL DEFAULT 500000, -- 5,000.00 BDT default cap
  shift_started_at TIMESTAMPTZ,
  shift_ends_at TIMESTAMPTZ,
  shift_selfie_url TEXT,
  bicycle_photo_url TEXT,
  payout_method undal.payout_method NOT NULL DEFAULT 'BKASH',
  payout_account_name TEXT,
  payout_account_number TEXT,
  rating_avg NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  completed_orders_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_rider_age_18 CHECK (date_of_birth <= (CURRENT_DATE - INTERVAL '18 years'))
);

CREATE TABLE undal.rider_kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id UUID NOT NULL REFERENCES undal.riders(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN (
    'NID_OR_BIRTH_CERT', 'DRIVING_LICENSE', 'VEHICLE_REGISTRATION', 'TAX_TOKEN'
  )),
  cloudinary_public_id TEXT NOT NULL,
  cloudinary_secure_url TEXT NOT NULL,
  verified_by UUID REFERENCES undal.users(id),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_undal_riders_zone_online ON undal.riders(zone_id, is_online, kyc_status);
```

---

## 6. Orders, Items, QR Handshake, Financial Ledger & Invoices

```sql
CREATE TABLE undal.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES undal.users(id),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id),
  rider_id UUID REFERENCES undal.riders(id),
  zone_id UUID NOT NULL REFERENCES undal.delivery_zones(id),
  batch_group_id UUID,
  is_pickup BOOLEAN NOT NULL DEFAULT FALSE,
  status undal.order_status NOT NULL DEFAULT 'PENDING',
  cancel_reason undal.cancel_reason,
  delivery_address TEXT NOT NULL,
  delivery_location GEOGRAPHY(Point, 4326) NOT NULL,
  pickup_qr_token TEXT NOT NULL UNIQUE,
  pickup_qr_verified_at TIMESTAMPTZ,
  prep_minutes_assigned INTEGER NOT NULL DEFAULT 20 CHECK (prep_minutes_assigned BETWEEN 1 AND 200),
  -- Exact BIGINT Paisa Financial Breakdown
  item_subtotal_paisa BIGINT NOT NULL CHECK (item_subtotal_paisa > 0),
  small_order_fee_paisa BIGINT NOT NULL DEFAULT 0,
  small_order_vendor_share_paisa BIGINT NOT NULL DEFAULT 0,
  small_order_rider_share_paisa BIGINT NOT NULL DEFAULT 0,
  small_order_platform_share_paisa BIGINT NOT NULL DEFAULT 0,
  delivery_fee_paisa BIGINT NOT NULL DEFAULT 0,
  rider_base_payout_paisa BIGINT NOT NULL DEFAULT 0,
  rider_bundle_bonus_paisa BIGINT NOT NULL DEFAULT 0,
  rider_tax_bonus_paisa BIGINT NOT NULL DEFAULT 0,       -- 3% funded from 5% vendor tax
  vendor_commission_paisa BIGINT NOT NULL DEFAULT 0,     -- 15% of subtotal
  vendor_tax_paisa BIGINT NOT NULL DEFAULT 0,            -- 5% of subtotal
  vendor_promo_deduction_paisa BIGINT NOT NULL DEFAULT 0,-- Flash Box 25% + vendor discounts
  customer_total_cod_paisa BIGINT NOT NULL CHECK (customer_total_cod_paisa > 0),
  vendor_net_payout_paisa BIGINT NOT NULL,
  rider_net_payout_paisa BIGINT NOT NULL,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ
);

CREATE TABLE undal.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES undal.orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES undal.menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paisa BIGINT NOT NULL,
  discount_paisa BIGINT NOT NULL DEFAULT 0,
  line_total_paisa BIGINT NOT NULL
);

CREATE TABLE undal.order_status_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES undal.orders(id) ON DELETE CASCADE,
  from_status undal.order_status,
  to_status undal.order_status NOT NULL,
  actor_user_id UUID REFERENCES undal.users(id),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE undal.weekly_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_period_key TEXT NOT NULL, -- e.g. 2026-W49-RIDER or 2026-W49-VENDOR
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('RIDER', 'VENDOR')),
  recipient_id UUID NOT NULL,
  gross_amount_paisa BIGINT NOT NULL,
  commission_paisa BIGINT NOT NULL DEFAULT 0,
  tax_paisa BIGINT NOT NULL DEFAULT 0,
  bonus_paisa BIGINT NOT NULL DEFAULT 0,
  promo_deduction_paisa BIGINT NOT NULL DEFAULT 0,
  penalty_paisa BIGINT NOT NULL DEFAULT 0,
  net_payout_paisa BIGINT NOT NULL,
  status undal.invoice_status NOT NULL DEFAULT 'GENERATED',
  pdf_cloudinary_url TEXT NOT NULL,
  payout_reference TEXT,
  verified_by UUID REFERENCES undal.users(id),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (settlement_period_key, recipient_type, recipient_id)
);

CREATE TABLE undal.cod_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id UUID NOT NULL REFERENCES undal.riders(id),
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa > 0),
  selfie_imgbb_url TEXT NOT NULL,
  bkash_trx_id TEXT NOT NULL UNIQUE,
  bkash_screenshot_imgbb_url TEXT NOT NULL,
  sender_bkash_number TEXT NOT NULL,
  sender_account_name TEXT NOT NULL,
  status undal.cod_settlement_status NOT NULL DEFAULT 'PENDING_REVIEW',
  reviewed_by UUID REFERENCES undal.users(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_undal_orders_status ON undal.orders(status, zone_id, placed_at DESC);
CREATE INDEX idx_undal_orders_vendor ON undal.orders(vendor_id, placed_at DESC);
CREATE INDEX idx_undal_orders_rider ON undal.orders(rider_id, status);
```

---

## 7. Reviews, Dispute Tickets & Immutable WORM Audit Logs

```sql
CREATE TABLE undal.reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES undal.orders(id),
  customer_id UUID NOT NULL REFERENCES undal.users(id),
  vendor_id UUID NOT NULL REFERENCES undal.vendors(id),
  rider_id UUID REFERENCES undal.riders(id),
  vendor_rating SMALLINT NOT NULL CHECK (vendor_rating BETWEEN 1 AND 5),
  rider_rating SMALLINT CHECK (rider_rating BETWEEN 1 AND 5),
  comment TEXT,
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE undal.dispute_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES undal.orders(id),
  reporter_user_id UUID NOT NULL REFERENCES undal.users(id),
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  refund_paisa BIGINT NOT NULL DEFAULT 0,
  refund_attribution TEXT CHECK (refund_attribution IN ('VENDOR', 'RIDER', 'PLATFORM', 'NONE')),
  assigned_admin_id UUID REFERENCES undal.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE undal.worm_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id UUID NOT NULL REFERENCES undal.users(id),
  admin_role undal.user_role NOT NULL,
  action TEXT NOT NULL,
  target_table TEXT NOT NULL,
  target_id TEXT NOT NULL,
  ip_address INET NOT NULL,
  before_json JSONB,
  after_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION undal.prevent_worm_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'undal.worm_audit_logs is append-only (WORM); UPDATE/DELETE forbidden';
END;
$$;

CREATE TRIGGER trg_worm_immutable
BEFORE UPDATE OR DELETE ON undal.worm_audit_logs
FOR EACH ROW EXECUTE FUNCTION undal.prevent_worm_mutation();
```
