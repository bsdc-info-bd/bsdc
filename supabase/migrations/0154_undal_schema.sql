-- ---------------------------------------------------------------------------
-- Undal schema (Response 1 of 30) — standalone multi-vendor food, home-kitchen
-- and grocery delivery & pickup platform (COD-first, bKash/Nagad/Bank payouts).
--
-- Isolation: all tables live in the `undal` schema. BSDC marketplace tables
-- (public.shops, public.orders, ...) are never joined or mutated by Undal.
-- Identity: Firebase uid (bsdc.current_uid()). Money: poisha (integer).
-- Idempotent: every statement is IF NOT EXISTS / DO $$ guarded (CI replays twice).
-- ---------------------------------------------------------------------------

set search_path = public, undal, extensions, pg_temp;

create schema if not exists undal;

-- No extensions are required. PostGIS is deliberately absent: BSDC proves the
-- whole chain on a bare Postgres image in CI, and geo maths use the haversine
-- helper below. `gen_random_uuid()` is core since Postgres 13, so pgcrypto is
-- not needed either — keeping this migration dependency-free is what lets it
-- apply on a throwaway database before anything else has been installed.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'undal_store_type') then
    create type undal.undal_store_type as enum ('restaurant','home_kitchen','cloud_kitchen');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_store_status') then
    create type undal.undal_store_status as enum ('pending','approved','suspended','closed');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_order_status') then
    create type undal.undal_order_status as enum (
      'placed','confirmed','preparing','ready','rider_assigned',
      'picked_up','on_the_way','delivered','cancelled','refunded'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_cancel_reason') then
    create type undal.undal_cancel_reason as enum (
      'customer','vendor','rider','vendor_device_unreachable',
      'rider_unavailable','payment_failed','admin','timeout'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_vehicle_mode') then
    create type undal.undal_vehicle_mode as enum ('motorbike','bicycle');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_rider_status') then
    create type undal.undal_rider_status as enum ('offline','online','on_delivery','paused','locked');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_shift_status') then
    create type undal.undal_shift_status as enum ('active','ended','locked_pending_remittance','approved');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_invoice_status') then
    create type undal.undal_invoice_status as enum ('pending','verified','paid','rejected');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_invoice_kind') then
    create type undal.undal_invoice_kind as enum ('rider_friday','vendor_saturday');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_kyc_status') then
    create type undal.undal_kyc_status as enum ('pending','approved','rejected');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_dispute_status') then
    create type undal.undal_dispute_status as enum ('open','investigating','resolved','closed');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_payout_method') then
    create type undal.undal_payout_method as enum ('bkash','nagad','bank');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_presence_state') then
    create type undal.undal_presence_state as enum ('online','disconnected','offline');
  end if;
  if not exists (select 1 from pg_type where typname = 'undal_ledger_kind') then
    create type undal.undal_ledger_kind as enum (
      'sale','commission','tax','small_fee_share','delivery','bonus','penalty','refund','payout','adjustment'
    );
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- undal_profiles — one row per Firebase uid (role + onboarding)
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_profiles (
  uid               text primary key,
  role              text not null default 'customer'
    check (role in ('customer','vendor','rider','admin')),
  onboarding_step   integer not null default 0 check (onboarding_step between 0 and 5),
  onboarding_complete boolean not null default false,
  display_name      text not null default '' check (char_length(display_name) <= 80),
  phone             text not null default '' check (char_length(phone) <= 20),
  avatar_url        text not null default '',
  home_lat          double precision,
  home_lng          double precision,
  home_address      text not null default '' check (char_length(home_address) <= 300),
  push_token        text not null default '',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists undal_profiles_role_idx on undal.undal_profiles (role);

-- ---------------------------------------------------------------------------
-- undal_categories — 100+ categories + subcategories (hierarchical)
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_categories (
  id          uuid primary key default gen_random_uuid(),
  parent_id   uuid references undal.undal_categories (id) on delete cascade,
  slug        text not null unique check (char_length(slug) between 1 and 80),
  name_bn     text not null check (char_length(name_bn) between 1 and 80),
  name_en     text not null check (char_length(name_en) between 1 and 80),
  sort        integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists undal_categories_parent_idx on undal.undal_categories (parent_id);

-- ---------------------------------------------------------------------------
-- undal_stores — restaurants / home kitchens / cloud kitchens
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_stores (
  id                uuid primary key default gen_random_uuid(),
  owner_uid         text not null,
  type              undal.undal_store_type not null,
  status            undal.undal_store_status not null default 'pending',
  name              text not null check (char_length(name) between 1 and 120),
  description       text not null default '' check (char_length(description) <= 1000),
  logo_url          text not null default '',
  cover_url         text not null default '',
  lat               double precision not null check (lat between -90 and 90),
  lng               double precision not null check (lng between -180 and 180),
  address           text not null default '' check (char_length(address) <= 300),
  phone             text not null default '' check (char_length(phone) <= 20),
  prep_base_min     integer not null default 20 check (prep_base_min between 5 and 200),
  schedule          jsonb not null default '{}'::jsonb,
  on_demand_only    boolean not null default false,
  avg_rating        numeric(3,2) not null default 0 check (avg_rating between 0 and 5),
  rating_count      integer not null default 0 check (rating_count >= 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists undal_stores_owner_idx on undal.undal_stores (owner_uid);
create index if not exists undal_stores_status_idx on undal.undal_stores (status);
-- Geo lookups: bounding-box prefilter on lat/lng, then exact haversine
-- (undal.km_between). No PostGIS dependency, so bare-Postgres CI proves hold.
create index if not exists undal_stores_geo_idx on undal.undal_stores (lat, lng);

create table if not exists undal.undal_store_categories (
  store_id    uuid not null references undal.undal_stores (id) on delete cascade,
  category_id uuid not null references undal.undal_categories (id) on delete cascade,
  primary key (store_id, category_id)
);

-- ---------------------------------------------------------------------------
-- undal_menu_items
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_menu_items (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references undal.undal_stores (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 120),
  description   text not null default '' check (char_length(description) <= 500),
  price_poisha  integer not null check (price_poisha >= 0),
  image_url     text not null default '',
  available     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists undal_menu_items_store_idx on undal.undal_menu_items (store_id);

create table if not exists undal.undal_menu_item_categories (
  item_id     uuid not null references undal.undal_menu_items (id) on delete cascade,
  category_id uuid not null references undal.undal_categories (id) on delete cascade,
  primary key (item_id, category_id)
);

-- ---------------------------------------------------------------------------
-- undal_carts / undal_cart_items
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_carts (
  id            uuid primary key default gen_random_uuid(),
  customer_uid  text not null,
  store_id      uuid references undal.undal_stores (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists undal_carts_customer_idx
  on undal.undal_carts (customer_uid);

create table if not exists undal.undal_cart_items (
  id                uuid primary key default gen_random_uuid(),
  cart_id           uuid not null references undal.undal_carts (id) on delete cascade,
  item_id           uuid not null references undal.undal_menu_items (id) on delete cascade,
  qty               integer not null check (qty between 1 and 99),
  unit_price_poisha integer not null check (unit_price_poisha >= 0),
  unique (cart_id, item_id)
);

-- ---------------------------------------------------------------------------
-- undal_orders / undal_order_items / undal_order_status_history
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_orders (
  id                    uuid primary key default gen_random_uuid(),
  customer_uid          text not null,
  store_id              uuid not null references undal.undal_stores (id) on delete restrict,
  rider_id              text,
  status                undal.undal_order_status not null default 'placed',
  cancel_reason         undal.undal_cancel_reason,
  subtotal_poisha       integer not null check (subtotal_poisha >= 0),
  small_fee_poisha      integer not null default 0 check (small_fee_poisha in (0, 2500)),
  delivery_fee_poisha   integer not null default 0 check (delivery_fee_poisha >= 0),
  total_poisha          integer not null check (total_poisha >= 0),
  commission_poisha     integer not null default 0 check (commission_poisha >= 0),
  tax_poisha            integer not null default 0 check (tax_poisha >= 0),
  rider_bonus_poisha    integer not null default 0 check (rider_bonus_poisha >= 0),
  payment_method        text not null default 'cod' check (payment_method in ('cod','bkash','nagad','bank')),
  delivery_address      text not null default '' check (char_length(delivery_address) <= 300),
  delivery_lat          double precision,
  delivery_lng          double precision,
  prep_minutes          integer check (prep_minutes between 1 and 200),
  qr_token_hash         text not null default '',
  qr_expires_at         timestamptz,
  promo_id              uuid,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists undal_orders_customer_idx on undal.undal_orders (customer_uid, created_at desc);
create index if not exists undal_orders_store_idx on undal.undal_orders (store_id, status);
create index if not exists undal_orders_rider_idx on undal.undal_orders (rider_id, status)
  where rider_id is not null;
create index if not exists undal_orders_active_idx on undal.undal_orders (status)
  where status not in ('delivered','cancelled','refunded');

create table if not exists undal.undal_order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references undal.undal_orders (id) on delete cascade,
  item_id           uuid references undal.undal_menu_items (id) on delete set null,
  qty               integer not null check (qty between 1 and 99),
  unit_price_poisha integer not null check (unit_price_poisha >= 0),
  line_total_poisha integer not null check (line_total_poisha >= 0)
);
create index if not exists undal_order_items_order_idx on undal.undal_order_items (order_id);

create table if not exists undal.undal_order_status_history (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references undal.undal_orders (id) on delete cascade,
  from_status undal.undal_order_status,
  to_status   undal.undal_order_status not null,
  actor_uid   text not null default '',
  reason      text not null default '' check (char_length(reason) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists undal_order_history_order_idx
  on undal.undal_order_status_history (order_id, created_at);

-- ---------------------------------------------------------------------------
-- undal_riders / undal_rider_shifts / undal_rider_assignments
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_riders (
  uid           text primary key,
  vehicle_mode  undal.undal_vehicle_mode not null,
  radius_km     numeric(4,2) not null check (radius_km > 0),
  status        undal.undal_rider_status not null default 'offline',
  zone_id       uuid,
  avg_rating    numeric(3,2) not null default 0 check (avg_rating between 0 and 5),
  rating_count  integer not null default 0 check (rating_count >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists undal.undal_rider_shifts (
  id                    uuid primary key default gen_random_uuid(),
  rider_uid             text not null,
  started_at            timestamptz not null default now(),
  ended_at              timestamptz,
  status                undal.undal_shift_status not null default 'active',
  cod_collected_poisha  integer not null default 0 check (cod_collected_poisha >= 0),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists undal_rider_shifts_rider_idx
  on undal.undal_rider_shifts (rider_uid, started_at desc);

create table if not exists undal.undal_rider_assignments (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references undal.undal_orders (id) on delete cascade,
  rider_uid     text not null,
  status        text not null default 'offered'
    check (status in ('offered','accepted','rejected','expired')),
  reason        text not null default '' check (char_length(reason) <= 500),
  score         numeric(5,2) not null default 0,
  offered_at    timestamptz not null default now(),
  responded_at  timestamptz
);
create index if not exists undal_assignments_rider_idx
  on undal.undal_rider_assignments (rider_uid, status);

-- ---------------------------------------------------------------------------
-- undal_payout_accounts / undal_ledger / undal_invoices
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_payout_accounts (
  id            uuid primary key default gen_random_uuid(),
  owner_uid     text not null,
  method        undal.undal_payout_method not null,
  account_name  text not null check (char_length(btrim(account_name)) between 2 and 100),
  account_ref   text not null check (char_length(btrim(account_ref)) between 4 and 40),
  bank_name     text not null default '' check (char_length(bank_name) <= 100),
  branch        text not null default '' check (char_length(branch) <= 100),
  is_default    boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (owner_uid, method, account_ref)
);
create index if not exists undal_payout_accounts_owner_idx
  on undal.undal_payout_accounts (owner_uid);

create table if not exists undal.undal_ledger (
  id            uuid primary key default gen_random_uuid(),
  owner_uid     text not null,
  order_id      uuid references undal.undal_orders (id) on delete set null,
  invoice_id    uuid,
  kind          undal.undal_ledger_kind not null,
  amount_poisha integer not null,
  memo          text not null default '' check (char_length(memo) <= 200),
  created_at    timestamptz not null default now(),
  constraint undal_ledger_nonzero check (amount_poisha <> 0),
  constraint undal_ledger_direction check (
    (kind in ('sale','small_fee_share','delivery','bonus') and amount_poisha > 0)
    or (kind in ('commission','tax','payout') and amount_poisha < 0)
    or (kind in ('penalty','refund','adjustment') and amount_poisha <> 0)
  )
);
create index if not exists undal_ledger_owner_idx
  on undal.undal_ledger (owner_uid, created_at desc);
create unique index if not exists undal_ledger_sale_once
  on undal.undal_ledger (order_id, kind) where order_id is not null;

create table if not exists undal.undal_invoices (
  id            uuid primary key default gen_random_uuid(),
  owner_uid     text not null,
  kind          undal.undal_invoice_kind not null,
  period_start  date not null,
  period_end    date not null,
  pdf_url       text not null default '',
  pdf_public_id text not null default '',
  status        undal.undal_invoice_status not null default 'pending',
  totals        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists undal_invoices_owner_idx
  on undal.undal_invoices (owner_uid, kind, created_at desc);

-- ---------------------------------------------------------------------------
-- undal_cod_remittances / undal_reviews / undal_disputes
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_cod_remittances (
  id                uuid primary key default gen_random_uuid(),
  shift_id          uuid not null references undal.undal_rider_shifts (id) on delete cascade,
  rider_uid         text not null,
  selfie_url        text not null default '',
  bkash_txid        text not null default '' check (char_length(bkash_txid) <= 40),
  screenshot_urls   text[] not null default '{}',
  sender_number     text not null default '' check (char_length(sender_number) <= 20),
  sender_name       text not null default '' check (char_length(sender_name) <= 100),
  status            undal.undal_kyc_status not null default 'pending',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists undal_cod_remittances_rider_idx
  on undal.undal_cod_remittances (rider_uid, created_at desc);

create table if not exists undal.undal_reviews (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null unique references undal.undal_orders (id) on delete cascade,
  customer_uid  text not null,
  store_id      uuid references undal.undal_stores (id) on delete set null,
  rider_id      text,
  stars         integer not null check (stars between 1 and 5),
  text          text not null default '' check (char_length(text) <= 1000),
  created_at    timestamptz not null default now()
);

create table if not exists undal.undal_disputes (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references undal.undal_orders (id) on delete cascade,
  opened_by     text not null,
  status        undal.undal_dispute_status not null default 'open',
  resolution    text not null default '' check (char_length(resolution) <= 1000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists undal_disputes_order_idx on undal.undal_disputes (order_id);

-- ---------------------------------------------------------------------------
-- undal_geofence_zones / undal_pricing_rules / undal_audit_log
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_geofence_zones (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  polygon     jsonb not null default '[]'::jsonb,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists undal.undal_pricing_rules (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique check (char_length(key) between 1 and 80),
  value       jsonb not null default '{}'::jsonb,
  active      boolean not null default true,
  updated_by  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists undal.undal_audit_log (
  id          uuid primary key default gen_random_uuid(),
  actor_uid   text not null,
  action      text not null check (char_length(action) between 1 and 80),
  entity      text not null default '' check (char_length(entity) <= 80),
  entity_id   text not null default '',
  before      jsonb not null default '{}'::jsonb,
  after       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists undal_audit_log_actor_idx
  on undal.undal_audit_log (actor_uid, created_at desc);

-- ---------------------------------------------------------------------------
-- undal_push_tokens / undal_presence / undal_dispatch_events
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_push_tokens (
  uid         text not null,
  token       text not null,
  platform    text not null default 'android' check (platform in ('android','web','ios')),
  updated_at  timestamptz not null default now(),
  primary key (uid, token)
);

create table if not exists undal.undal_presence (
  uid               text primary key,
  state             undal.undal_presence_state not null default 'offline',
  last_heartbeat_at timestamptz not null default now(),
  device_id         text not null default ''
);
create index if not exists undal_presence_state_idx
  on undal.undal_presence (state, last_heartbeat_at);

create table if not exists undal.undal_dispatch_events (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid references undal.undal_orders (id) on delete set null,
  event       text not null check (char_length(event) between 1 and 80),
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists undal_dispatch_events_order_idx
  on undal.undal_dispatch_events (order_id, created_at);

-- ---------------------------------------------------------------------------
-- undal_promos / undal_kyc_submissions
-- ---------------------------------------------------------------------------
create table if not exists undal.undal_promos (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references undal.undal_stores (id) on delete cascade,
  discount_pct  numeric(5,2) not null check (discount_pct between 0 and 100),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  constraint undal_promos_window check (ends_at > starts_at)
);
create index if not exists undal_promos_store_idx on undal.undal_promos (store_id);

create table if not exists undal.undal_kyc_submissions (
  id          uuid primary key default gen_random_uuid(),
  uid         text not null,
  kind        text not null check (char_length(kind) between 1 and 80),
  doc_urls    text[] not null default '{}',
  status      undal.undal_kyc_status not null default 'pending',
  reason      text not null default '' check (char_length(reason) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists undal_kyc_uid_idx on undal.undal_kyc_submissions (uid, status);

-- ---------------------------------------------------------------------------
-- Geo helper: great-circle distance in km (haversine, no PostGIS).
-- Used by catalog geo search and by the rider radius checks in dispatch.
-- ---------------------------------------------------------------------------
create or replace function undal.km_between(
  p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision
)
returns double precision
language sql
immutable
as $$
  select 6371.0 * 2 * asin(
    sqrt(
      power(sin(radians(p_lat2 - p_lat1) / 2), 2)
      + cos(radians(p_lat1)) * cos(radians(p_lat2))
        * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
    )
  )
$$;

-- Promo link on orders (declared after both tables exist).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'undal_orders_promo_fk'
  ) then
    alter table undal.undal_orders
      add constraint undal_orders_promo_fk
      foreign key (promo_id) references undal.undal_promos (id) on delete set null;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- updated_at triggers.
--
-- Undal defines its own touch function rather than borrowing bsdc.touch_updated_at:
-- the Undal schema must apply on a database where only Undal migrations have
-- run (the deploy job applies Undal files alone), and a hidden dependency on
-- BSDC's 0001 is exactly the kind of coupling that fails at 2am.
-- ---------------------------------------------------------------------------
create or replace function undal.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'undal_profiles','undal_categories','undal_stores','undal_menu_items',
    'undal_carts','undal_orders','undal_riders','undal_rider_shifts',
    'undal_invoices','undal_cod_remittances','undal_disputes',
    'undal_geofence_zones','undal_pricing_rules','undal_kyc_submissions'
  ] loop
    execute format(
      'drop trigger if exists %I_touch_updated_at on undal.%I',
      t, t
    );
    execute format(
      'create trigger %I_touch_updated_at before update on undal.%I
         for each row execute function undal.touch_updated_at()',
      t, t
    );
  end loop;
end
$$;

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
