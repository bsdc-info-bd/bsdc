-- ============================================================================
-- Undal Migration 003: Riders, Orders, Exact BIGINT Paisa Ledger & Settlements
-- ============================================================================

CREATE TABLE IF NOT EXISTS undal.riders (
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
  cod_limit_paisa BIGINT NOT NULL DEFAULT 500000,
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

CREATE TABLE IF NOT EXISTS undal.rider_kyc_documents (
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

CREATE TABLE IF NOT EXISTS undal.orders (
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
  item_subtotal_paisa BIGINT NOT NULL CHECK (item_subtotal_paisa > 0),
  small_order_fee_paisa BIGINT NOT NULL DEFAULT 0,
  small_order_vendor_share_paisa BIGINT NOT NULL DEFAULT 0,
  small_order_rider_share_paisa BIGINT NOT NULL DEFAULT 0,
  small_order_platform_share_paisa BIGINT NOT NULL DEFAULT 0,
  delivery_fee_paisa BIGINT NOT NULL DEFAULT 0,
  rider_base_payout_paisa BIGINT NOT NULL DEFAULT 0,
  rider_bundle_bonus_paisa BIGINT NOT NULL DEFAULT 0,
  rider_tax_bonus_paisa BIGINT NOT NULL DEFAULT 0,
  vendor_commission_paisa BIGINT NOT NULL DEFAULT 0,
  vendor_tax_paisa BIGINT NOT NULL DEFAULT 0,
  vendor_promo_deduction_paisa BIGINT NOT NULL DEFAULT 0,
  customer_total_cod_paisa BIGINT NOT NULL CHECK (customer_total_cod_paisa > 0),
  vendor_net_payout_paisa BIGINT NOT NULL,
  rider_net_payout_paisa BIGINT NOT NULL,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS undal.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES undal.orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES undal.menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paisa BIGINT NOT NULL,
  discount_paisa BIGINT NOT NULL DEFAULT 0,
  line_total_paisa BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS undal.order_status_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES undal.orders(id) ON DELETE CASCADE,
  from_status undal.order_status,
  to_status undal.order_status NOT NULL,
  actor_user_id UUID REFERENCES undal.users(id),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS undal.weekly_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_period_key TEXT NOT NULL,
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

CREATE TABLE IF NOT EXISTS undal.cod_settlements (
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

CREATE INDEX IF NOT EXISTS idx_undal_riders_zone_online ON undal.riders(zone_id, is_online, kyc_status);
CREATE INDEX IF NOT EXISTS idx_undal_orders_status ON undal.orders(status, zone_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_undal_orders_vendor ON undal.orders(vendor_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_undal_orders_rider ON undal.orders(rider_id, status);
