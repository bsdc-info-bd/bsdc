-- ============================================================================
-- Undal Migration 004: Reviews, Dispute Tickets & Immutable WORM Audit Logs
-- ============================================================================

CREATE TABLE IF NOT EXISTS undal.reviews (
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

CREATE TABLE IF NOT EXISTS undal.dispute_tickets (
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

CREATE TABLE IF NOT EXISTS undal.worm_audit_logs (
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

DROP TRIGGER IF EXISTS trg_worm_immutable ON undal.worm_audit_logs;
CREATE TRIGGER trg_worm_immutable
BEFORE UPDATE OR DELETE ON undal.worm_audit_logs
FOR EACH ROW EXECUTE FUNCTION undal.prevent_worm_mutation();

CREATE INDEX IF NOT EXISTS idx_undal_worm_created ON undal.worm_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_undal_disputes_status ON undal.dispute_tickets(status, created_at DESC);
