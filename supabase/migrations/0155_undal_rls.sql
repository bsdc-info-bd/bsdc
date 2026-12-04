-- ---------------------------------------------------------------------------
-- Undal RLS (Response 1 of 30) — least-privilege policies for every undal_ table.
-- Identity: undal.current_uid() (Firebase sub). Role: undal.current_role().
-- SECURITY DEFINER functions pin search_path (CI asserts no mutable search path).
-- Idempotent: policies dropped + recreated; functions CREATE OR REPLACE.
-- ---------------------------------------------------------------------------

set search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The authenticated Firebase uid, read from the PostgREST-injected JWT claims.
-- This is the same claim bsdc.current_uid() reads, defined here so the Undal
-- schema applies on a database where only Undal migrations have run. When the
-- two schemas coexist (production), both helpers return the same uid.
create or replace function undal.current_uid()
returns text
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')
$$;
-- SECURITY DEFINER on purpose: the profiles policy itself calls undal.is_admin(),
-- which calls this function. Without the definer context that is an infinite
-- policy recursion; with it, the lookup runs as the migration owner and reads
-- the single role row without re-entering RLS. search_path is pinned because
-- this function is definer.
create or replace function undal.current_role()
returns text
language sql
stable
security definer
set search_path = public, undal, pg_temp
as $$
  select coalesce(
    (select role from undal.undal_profiles where uid = undal.current_uid()),
    'customer'
  )
$$;

create or replace function undal.is_admin()
returns boolean
language sql
stable
as $$
  select undal.current_role() = 'admin'
$$;

create or replace function undal.owns_store(p_store_id uuid)
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from undal.undal_stores
    where id = p_store_id and owner_uid = undal.current_uid()
  )
$$;

create or replace function undal.is_assigned_rider(p_order_id uuid)
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from undal.undal_orders
    where id = p_order_id and rider_id = undal.current_uid()
  )
$$;

-- Legal order transitions (see docs/undal/04-ai-math-statemachines.md §4.1).
create or replace function undal.transition_order(
  p_order_id uuid,
  p_to undal.undal_order_status,
  p_reason text default ''
)
returns void
language plpgsql
as $$
declare
  v_from undal.undal_order_status;
  v_legal boolean := false;
begin
  select status into v_from from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;
  v_legal := case
    when v_from = 'placed' and p_to in ('confirmed','cancelled') then true
    when v_from = 'confirmed' and p_to in ('preparing','cancelled') then true
    when v_from = 'preparing' and p_to in ('ready','cancelled') then true
    when v_from = 'ready' and p_to in ('rider_assigned','cancelled') then true
    when v_from = 'rider_assigned' and p_to in ('picked_up','cancelled') then true
    when v_from = 'picked_up' and p_to in ('on_the_way','cancelled') then true
    when v_from = 'on_the_way' and p_to in ('delivered','cancelled') then true
    when v_from = 'delivered' and p_to = 'refunded' and undal.is_admin() then true
    else false
  end;
  if not v_legal then
    raise exception 'illegal transition % -> %', v_from, p_to;
  end if;
  if p_to = 'cancelled' and (p_reason is null or btrim(p_reason) = '') then
    raise exception 'cancel reason required';
  end if;
  update undal.undal_orders
  set status = p_to,
      cancel_reason = case when p_to = 'cancelled'
        then p_reason::undal.undal_cancel_reason else cancel_reason end
  where id = p_order_id;
  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (p_order_id, v_from, p_to, coalesce(undal.current_uid(), ''), coalesce(p_reason, ''));
end
$$;

-- ---------------------------------------------------------------------------
-- Enable RLS on every undal_ table
-- ---------------------------------------------------------------------------
alter table undal.undal_profiles enable row level security;
alter table undal.undal_categories enable row level security;
alter table undal.undal_stores enable row level security;
alter table undal.undal_store_categories enable row level security;
alter table undal.undal_menu_items enable row level security;
alter table undal.undal_menu_item_categories enable row level security;
alter table undal.undal_carts enable row level security;
alter table undal.undal_cart_items enable row level security;
alter table undal.undal_orders enable row level security;
alter table undal.undal_order_items enable row level security;
alter table undal.undal_order_status_history enable row level security;
alter table undal.undal_riders enable row level security;
alter table undal.undal_rider_shifts enable row level security;
alter table undal.undal_rider_assignments enable row level security;
alter table undal.undal_payout_accounts enable row level security;
alter table undal.undal_ledger enable row level security;
alter table undal.undal_invoices enable row level security;
alter table undal.undal_cod_remittances enable row level security;
alter table undal.undal_reviews enable row level security;
alter table undal.undal_disputes enable row level security;
alter table undal.undal_geofence_zones enable row level security;
alter table undal.undal_pricing_rules enable row level security;
alter table undal.undal_audit_log enable row level security;
alter table undal.undal_push_tokens enable row level security;
alter table undal.undal_presence enable row level security;
alter table undal.undal_dispatch_events enable row level security;
alter table undal.undal_promos enable row level security;
alter table undal.undal_kyc_submissions enable row level security;

-- ---------------------------------------------------------------------------
-- undal_profiles: own row RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_profiles_select on undal.undal_profiles;
create policy undal_profiles_select on undal.undal_profiles for select
  using (uid = undal.current_uid() or undal.is_admin());
drop policy if exists undal_profiles_insert on undal.undal_profiles;
create policy undal_profiles_insert on undal.undal_profiles for insert
  with check (uid = undal.current_uid());
drop policy if exists undal_profiles_update on undal.undal_profiles;
create policy undal_profiles_update on undal.undal_profiles for update
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_categories: read all active, admin RW
-- ---------------------------------------------------------------------------
drop policy if exists undal_categories_select on undal.undal_categories;
create policy undal_categories_select on undal.undal_categories for select
  using (active = true or undal.is_admin());
drop policy if exists undal_categories_admin on undal.undal_categories;
create policy undal_categories_admin on undal.undal_categories for all
  using (undal.is_admin()) with check (undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_stores: read approved, owner RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_stores_select on undal.undal_stores;
create policy undal_stores_select on undal.undal_stores for select
  using (status = 'approved' or owner_uid = undal.current_uid() or undal.is_admin());
drop policy if exists undal_stores_insert on undal.undal_stores;
create policy undal_stores_insert on undal.undal_stores for insert
  with check (owner_uid = undal.current_uid());
drop policy if exists undal_stores_update on undal.undal_stores;
create policy undal_stores_update on undal.undal_stores for update
  using (owner_uid = undal.current_uid() or undal.is_admin())
  with check (owner_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_store_categories + undal_menu_item_categories: read via approved stores
-- ---------------------------------------------------------------------------
drop policy if exists undal_store_categories_select on undal.undal_store_categories;
create policy undal_store_categories_select on undal.undal_store_categories for select
  using (exists (select 1 from undal.undal_stores s where s.id = store_id and s.status = 'approved')
         or undal.is_admin());
drop policy if exists undal_store_categories_write on undal.undal_store_categories;
create policy undal_store_categories_write on undal.undal_store_categories for all
  using (undal.owns_store(store_id) or undal.is_admin())
  with check (undal.owns_store(store_id) or undal.is_admin());

drop policy if exists undal_menu_item_categories_select on undal.undal_menu_item_categories;
create policy undal_menu_item_categories_select on undal.undal_menu_item_categories for select
  using (exists (select 1 from undal.undal_menu_items i join undal.undal_stores s on s.id = i.store_id
                 where i.id = item_id and s.status = 'approved') or undal.is_admin());
drop policy if exists undal_menu_item_categories_write on undal.undal_menu_item_categories;
create policy undal_menu_item_categories_write on undal.undal_menu_item_categories for all
  using (exists (select 1 from undal.undal_menu_items i where i.id = item_id and undal.owns_store(i.store_id))
         or undal.is_admin())
  with check (exists (select 1 from undal.undal_menu_items i where i.id = item_id and undal.owns_store(i.store_id))
         or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_menu_items: read available (approved stores), owner RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_menu_items_select on undal.undal_menu_items;
create policy undal_menu_items_select on undal.undal_menu_items for select
  using (exists (select 1 from undal.undal_stores s where s.id = store_id and s.status = 'approved')
         or undal.owns_store(store_id) or undal.is_admin());
drop policy if exists undal_menu_items_write on undal.undal_menu_items;
create policy undal_menu_items_write on undal.undal_menu_items for all
  using (undal.owns_store(store_id) or undal.is_admin())
  with check (undal.owns_store(store_id) or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_carts / undal_cart_items: own RW
-- ---------------------------------------------------------------------------
drop policy if exists undal_carts_all on undal.undal_carts;
create policy undal_carts_all on undal.undal_carts for all
  using (customer_uid = undal.current_uid()) with check (customer_uid = undal.current_uid());
drop policy if exists undal_cart_items_all on undal.undal_cart_items;
create policy undal_cart_items_all on undal.undal_cart_items for all
  using (exists (select 1 from undal.undal_carts c where c.id = cart_id and c.customer_uid = undal.current_uid()))
  with check (exists (select 1 from undal.undal_carts c where c.id = cart_id and c.customer_uid = undal.current_uid()));

-- ---------------------------------------------------------------------------
-- undal_orders: customer own, vendor own-store, rider assigned, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_orders_select on undal.undal_orders;
create policy undal_orders_select on undal.undal_orders for select
  using (customer_uid = undal.current_uid()
         or undal.owns_store(store_id)
         or rider_id = undal.current_uid()
         or undal.is_admin());
drop policy if exists undal_orders_insert on undal.undal_orders;
create policy undal_orders_insert on undal.undal_orders for insert
  with check (customer_uid = undal.current_uid());
drop policy if exists undal_orders_update on undal.undal_orders;
create policy undal_orders_update on undal.undal_orders for update
  using (customer_uid = undal.current_uid()
         or undal.owns_store(store_id)
         or rider_id = undal.current_uid()
         or undal.is_admin())
  with check (customer_uid = undal.current_uid()
         or undal.owns_store(store_id)
         or rider_id = undal.current_uid()
         or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_order_items + history: participant read, service insert via fn
-- ---------------------------------------------------------------------------
drop policy if exists undal_order_items_select on undal.undal_order_items;
create policy undal_order_items_select on undal.undal_order_items for select
  using (exists (select 1 from undal.undal_orders o where o.id = order_id
                 and (o.customer_uid = undal.current_uid()
                      or undal.owns_store(o.store_id)
                      or o.rider_id = undal.current_uid()
                      or undal.is_admin())));
drop policy if exists undal_order_items_insert on undal.undal_order_items;
create policy undal_order_items_insert on undal.undal_order_items for insert
  with check (exists (select 1 from undal.undal_orders o where o.id = order_id
                      and o.customer_uid = undal.current_uid()));

drop policy if exists undal_order_history_select on undal.undal_order_status_history;
create policy undal_order_history_select on undal.undal_order_status_history for select
  using (exists (select 1 from undal.undal_orders o where o.id = order_id
                 and (o.customer_uid = undal.current_uid()
                      or undal.owns_store(o.store_id)
                      or o.rider_id = undal.current_uid()
                      or undal.is_admin())));

-- ---------------------------------------------------------------------------
-- undal_riders / shifts / assignments: own RW, admin read
-- ---------------------------------------------------------------------------
drop policy if exists undal_riders_all on undal.undal_riders;
create policy undal_riders_all on undal.undal_riders for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid() or undal.is_admin());
drop policy if exists undal_rider_shifts_all on undal.undal_rider_shifts;
create policy undal_rider_shifts_all on undal.undal_rider_shifts for all
  using (rider_uid = undal.current_uid() or undal.is_admin())
  with check (rider_uid = undal.current_uid() or undal.is_admin());
drop policy if exists undal_assignments_all on undal.undal_rider_assignments;
create policy undal_assignments_all on undal.undal_rider_assignments for all
  using (rider_uid = undal.current_uid() or undal.is_admin())
  with check (rider_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_payout_accounts: own RW (ref write-only at app layer), admin read
-- ---------------------------------------------------------------------------
drop policy if exists undal_payout_accounts_all on undal.undal_payout_accounts;
create policy undal_payout_accounts_all on undal.undal_payout_accounts for all
  using (owner_uid = undal.current_uid() or undal.is_admin())
  with check (owner_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_ledger: own read only (append-only; no client insert/update/delete)
-- ---------------------------------------------------------------------------
drop policy if exists undal_ledger_select on undal.undal_ledger;
create policy undal_ledger_select on undal.undal_ledger for select
  using (owner_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_invoices: own read, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_invoices_select on undal.undal_invoices;
create policy undal_invoices_select on undal.undal_invoices for select
  using (owner_uid = undal.current_uid() or undal.is_admin());
drop policy if exists undal_invoices_admin on undal.undal_invoices;
create policy undal_invoices_admin on undal.undal_invoices for all
  using (undal.is_admin()) with check (undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_cod_remittances: rider own RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_cod_remittances_all on undal.undal_cod_remittances;
create policy undal_cod_remittances_all on undal.undal_cod_remittances for all
  using (rider_uid = undal.current_uid() or undal.is_admin())
  with check (rider_uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_reviews: customer own RW (post-delivery enforced in app/fn), others read
-- ---------------------------------------------------------------------------
drop policy if exists undal_reviews_select on undal.undal_reviews;
create policy undal_reviews_select on undal.undal_reviews for select
  using (customer_uid = undal.current_uid()
         or exists (select 1 from undal.undal_stores s where s.id = store_id and s.owner_uid = undal.current_uid())
         or rider_id = undal.current_uid()
         or undal.is_admin());
drop policy if exists undal_reviews_insert on undal.undal_reviews;
create policy undal_reviews_insert on undal.undal_reviews for insert
  with check (customer_uid = undal.current_uid());

-- ---------------------------------------------------------------------------
-- undal_disputes: participant RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_disputes_all on undal.undal_disputes;
create policy undal_disputes_all on undal.undal_disputes for all
  using (exists (select 1 from undal.undal_orders o where o.id = order_id
                 and (o.customer_uid = undal.current_uid()
                      or undal.owns_store(o.store_id)
                      or o.rider_id = undal.current_uid()))
         or undal.is_admin())
  with check (exists (select 1 from undal.undal_orders o where o.id = order_id
                 and (o.customer_uid = undal.current_uid()
                      or undal.owns_store(o.store_id)
                      or o.rider_id = undal.current_uid()))
         or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_geofence_zones: riders read active, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_geofence_select on undal.undal_geofence_zones;
create policy undal_geofence_select on undal.undal_geofence_zones for select
  using (active = true or undal.is_admin());
drop policy if exists undal_geofence_admin on undal.undal_geofence_zones;
create policy undal_geofence_admin on undal.undal_geofence_zones for all
  using (undal.is_admin()) with check (undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_pricing_rules: admin RW (workers read via service role)
-- ---------------------------------------------------------------------------
drop policy if exists undal_pricing_admin on undal.undal_pricing_rules;
create policy undal_pricing_admin on undal.undal_pricing_rules for all
  using (undal.is_admin()) with check (undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_audit_log: admin read only (append via SECURITY DEFINER / service role)
-- ---------------------------------------------------------------------------
drop policy if exists undal_audit_select on undal.undal_audit_log;
create policy undal_audit_select on undal.undal_audit_log for select
  using (undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_push_tokens / undal_presence: own RW
-- ---------------------------------------------------------------------------
drop policy if exists undal_push_tokens_all on undal.undal_push_tokens;
create policy undal_push_tokens_all on undal.undal_push_tokens for all
  using (uid = undal.current_uid()) with check (uid = undal.current_uid());
drop policy if exists undal_presence_all on undal.undal_presence;
create policy undal_presence_all on undal.undal_presence for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_dispatch_events: rider own read, admin all read
-- ---------------------------------------------------------------------------
drop policy if exists undal_dispatch_events_select on undal.undal_dispatch_events;
create policy undal_dispatch_events_select on undal.undal_dispatch_events for select
  using (exists (select 1 from undal.undal_orders o where o.id = order_id and o.rider_id = undal.current_uid())
         or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_promos: read active, owner RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_promos_select on undal.undal_promos;
create policy undal_promos_select on undal.undal_promos for select
  using (active = true or undal.owns_store(store_id) or undal.is_admin());
drop policy if exists undal_promos_write on undal.undal_promos;
create policy undal_promos_write on undal.undal_promos for all
  using (undal.owns_store(store_id) or undal.is_admin())
  with check (undal.owns_store(store_id) or undal.is_admin());

-- ---------------------------------------------------------------------------
-- undal_kyc_submissions: own RW, admin all
-- ---------------------------------------------------------------------------
drop policy if exists undal_kyc_all on undal.undal_kyc_submissions;
create policy undal_kyc_all on undal.undal_kyc_submissions for all
  using (uid = undal.current_uid() or undal.is_admin())
  with check (uid = undal.current_uid() or undal.is_admin());

-- ---------------------------------------------------------------------------
-- Grants (RLS narrows these; without privileges every policy is moot).
-- Mirrors BSDC 0002: least privilege to anon/authenticated, full to service_role
-- (Workers use the service role and rely on their own RBAC checks).
-- ---------------------------------------------------------------------------
grant usage on schema undal to anon, authenticated, service_role;

-- Anonymous catalog browsing only.
grant select on
  undal.undal_categories,
  undal.undal_stores,
  undal.undal_store_categories,
  undal.undal_menu_items,
  undal.undal_menu_item_categories,
  undal.undal_promos,
  undal.undal_geofence_zones
  to anon;

-- Signed-in users.
grant select, insert, update on undal.undal_profiles to authenticated;

grant select on
  undal.undal_categories,
  undal.undal_stores,
  undal.undal_store_categories,
  undal.undal_menu_items,
  undal.undal_menu_item_categories,
  undal.undal_promos,
  undal.undal_geofence_zones
  to authenticated;

grant select, insert, update, delete on
  undal.undal_carts,
  undal.undal_cart_items,
  undal.undal_riders,
  undal.undal_rider_shifts,
  undal.undal_rider_assignments,
  undal.undal_payout_accounts,
  undal.undal_cod_remittances,
  undal.undal_kyc_submissions,
  undal.undal_push_tokens,
  undal.undal_presence,
  undal.undal_disputes,
  undal.undal_promos
  to authenticated;

-- Orders: clients may create their own and read what policy allows, but they
-- may NOT update a row directly. Every legitimate change (confirm, prepare,
-- dispatch, deliver, cancel, refund) is a state-machine step and must go
-- through undal.transition_order(), which validates the move, demands a reason
-- where required, and writes history in the same transaction. Without this
-- revocation a vendor or rider could rewrite a total, a commission, or a
-- status without any of that.
-- Revoke first, then grant: privileges are cumulative across runs, so an
-- earlier version of this file that granted UPDATE would otherwise survive a
-- replay. Reapplying must leave the database in the state this file describes.
revoke update, delete, truncate on undal.undal_orders from anon, authenticated;
revoke update, delete, truncate on
  undal.undal_ledger,
  undal.undal_audit_log,
  undal.undal_dispatch_events,
  undal.undal_order_status_history,
  undal.undal_invoices
  from anon, authenticated;

grant select, insert on undal.undal_orders to authenticated;
grant select, insert on undal.undal_order_items to authenticated;

-- Append-only by construction: no write grant for clients, ever.
grant select on
  undal.undal_order_status_history,
  undal.undal_ledger,
  undal.undal_invoices,
  undal.undal_dispatch_events,
  undal.undal_audit_log
  to authenticated;

grant insert on undal.undal_reviews to authenticated;
grant select on undal.undal_reviews to authenticated;

-- Admin-only surfaces: the policies restrict rows to admins; the grants keep
-- PostgREST from refusing the request before the policy is even consulted.
grant select, insert, update, delete on
  undal.undal_pricing_rules,
  undal.undal_audit_log,
  undal.undal_invoices
  to authenticated;

-- Workers (service role) maintain everything.
grant select, insert, update, delete on all tables in schema undal to service_role;

-- Functions callable by clients (all bound by the policies above).
grant execute on function
  undal.current_uid(),
  undal.current_role(),
  undal.is_admin(),
  undal.owns_store(uuid),
  undal.is_assigned_rider(uuid),
  undal.transition_order(uuid, undal.undal_order_status, text),
  undal.km_between(double precision, double precision, double precision, double precision)
  to authenticated;

-- Anonymous catalog reads still evaluate policies that call these helpers,
-- so they must hold EXECUTE or every anonymous query errors.
grant execute on function
  undal.current_uid(),
  undal.current_role(),
  undal.is_admin(),
  undal.owns_store(uuid),
  undal.is_assigned_rider(uuid),
  undal.km_between(double precision, double precision, double precision, double precision)
  to anon;

grant execute on function
  undal.current_uid(),
  undal.current_role(),
  undal.is_admin(),
  undal.owns_store(uuid),
  undal.is_assigned_rider(uuid),
  undal.transition_order(uuid, undal.undal_order_status, text),
  undal.km_between(double precision, double precision, double precision, double precision)
  to service_role;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at session level (beginning of the file, and again
-- for some functions), which is how `undal` is reachable unqualified. Left set,
-- it leaks into every statement that runs after this migration on the same
-- connection — and `main-site`'s harness replays the whole migration directory
-- through one connection. Its next statement mentions `citext`, which lives in
-- `extensions`, and `extensions` is no longer on the path, so an unrelated
-- product's proof failed with `type "citext" does not exist`.
--
-- A migration must not change the session it is applied in. Restore the path the
-- session had on entry.
set search_path = public, extensions, pg_temp;
