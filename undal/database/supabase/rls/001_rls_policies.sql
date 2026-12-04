-- ============================================================================
-- Undal Row-Level Security (RLS) Policies
-- Workers use service_role for trusted server mutations; RLS protects direct
-- PostgREST/anon access and enforces strict multi-tenant isolation.
-- ============================================================================

ALTER TABLE undal.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.admin_security ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.delivery_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.cuisines ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.riders ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.weekly_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.cod_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE undal.worm_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_active_zones" ON undal.delivery_zones;
CREATE POLICY "public_read_active_zones" ON undal.delivery_zones
  FOR SELECT USING (is_active = TRUE);

DROP POLICY IF EXISTS "public_read_cuisines" ON undal.cuisines;
CREATE POLICY "public_read_cuisines" ON undal.cuisines
  FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "public_read_approved_vendors" ON undal.vendors;
CREATE POLICY "public_read_approved_vendors" ON undal.vendors
  FOR SELECT USING (kyc_status = 'APPROVED' AND is_emergency_paused = FALSE);

DROP POLICY IF EXISTS "public_read_available_menu" ON undal.menu_items;
CREATE POLICY "public_read_available_menu" ON undal.menu_items
  FOR SELECT USING (is_available = TRUE);

DROP POLICY IF EXISTS "users_read_own_profile" ON undal.users;
CREATE POLICY "users_read_own_profile" ON undal.users
  FOR SELECT USING (id::text = current_setting('request.jwt.claims', true)::jsonb ->> 'undal_user_id');

DROP POLICY IF EXISTS "orders_read_participant" ON undal.orders;
CREATE POLICY "orders_read_participant" ON undal.orders
  FOR SELECT USING (
    customer_id::text = current_setting('request.jwt.claims', true)::jsonb ->> 'undal_user_id'
  );

DROP POLICY IF EXISTS "worm_admin_read_only" ON undal.worm_audit_logs;
CREATE POLICY "worm_admin_read_only" ON undal.worm_audit_logs
  FOR SELECT USING (
    (current_setting('request.jwt.claims', true)::jsonb ->> 'undal_role')
    IN ('ADMIN_SUPER', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE')
  );
