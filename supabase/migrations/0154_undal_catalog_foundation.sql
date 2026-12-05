-- Undal Response 3 foundation: isolated identity/category/vendor catalog.
--
-- No seed vendors or sample categories are inserted. The public catalog RPC
-- returns a real empty result until reviewed vendor/category records exist.
-- Public users receive a narrow projection only; the underlying schema is not
-- exposed through PostgREST and has no direct client table grants.

begin;

create schema if not exists undal;
revoke all on schema undal from public, anon, authenticated;

create table if not exists undal.identity (
  firebase_uid text primary key,
  account_state text not null default 'active'
    check (account_state in ('active', 'suspended', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(firebase_uid) between 1 and 128)
);

create table if not exists undal.category (
  category_key text primary key
    check (category_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  label_en text not null check (length(label_en) between 1 and 120),
  label_bn text not null check (length(label_bn) between 1 and 120),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists undal.vendor (
  id uuid primary key default gen_random_uuid(),
  owner_firebase_uid text not null references undal.identity(firebase_uid),
  public_slug text not null unique
    check (public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(public_slug) <= 96),
  public_name text not null check (length(btrim(public_name)) between 1 and 160),
  vendor_type text not null
    check (vendor_type in ('restaurant', 'home_kitchen', 'cloud_kitchen')),
  category_key text not null references undal.category(category_key),
  latitude numeric(9, 6) not null check (latitude between -90 and 90),
  longitude numeric(9, 6) not null check (longitude between -180 and 180),
  delivery_radius_m integer not null check (delivery_radius_m between 100 and 50000),
  approval_state text not null default 'pending'
    check (approval_state in ('pending', 'approved', 'rejected', 'suspended')),
  operational_state text not null default 'offline'
    check (operational_state in ('offline', 'online', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists undal_vendor_catalog_category_state
  on undal.vendor (category_key, operational_state, id)
  where approval_state = 'approved';
create index if not exists undal_vendor_catalog_state
  on undal.vendor (operational_state, id)
  where approval_state = 'approved';

create or replace function undal.touch_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, undal
as $function$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$function$;

create trigger undal_identity_touch_updated_at
  before update on undal.identity
  for each row execute function undal.touch_updated_at();
create trigger undal_category_touch_updated_at
  before update on undal.category
  for each row execute function undal.touch_updated_at();
create trigger undal_vendor_touch_updated_at
  before update on undal.vendor
  for each row execute function undal.touch_updated_at();

revoke all on function undal.touch_updated_at() from public, anon, authenticated;

alter table undal.identity enable row level security;
alter table undal.identity force row level security;
alter table undal.category enable row level security;
alter table undal.category force row level security;
alter table undal.vendor enable row level security;
alter table undal.vendor force row level security;

revoke all on all tables in schema undal from public, anon, authenticated;
revoke all on all sequences in schema undal from public, anon, authenticated;

create or replace function public.undal_public_catalog_v1(
  p_latitude numeric,
  p_longitude numeric,
  p_category_key text default null,
  p_limit integer default 20,
  p_after_distance_m numeric default null,
  p_after_vendor_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, undal
as $function$
declare
  v_result jsonb;
begin
  if p_latitude is null or p_latitude < -90 or p_latitude > 90
     or p_longitude is null or p_longitude < -180 or p_longitude > 180 then
    raise exception using errcode = '22023', message = 'invalid catalog coordinates';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception using errcode = '22023', message = 'invalid catalog page size';
  end if;

  if (p_after_distance_m is null) <> (p_after_vendor_id is null)
     or (p_after_distance_m is not null and (
       p_after_distance_m < 0 or p_after_distance_m > 50000
       or p_after_distance_m <> trunc(p_after_distance_m)
     )) then
    raise exception using errcode = '22023', message = 'invalid catalog cursor';
  end if;

  if p_category_key is not null and p_category_key !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    raise exception using errcode = '22023', message = 'invalid category key';
  end if;

  with candidate as (
    select
      v.id,
      v.public_slug as slug,
      v.public_name as name,
      v.vendor_type,
      c.category_key,
      c.label_en as category_label_en,
      c.label_bn as category_label_bn,
      round(
        6371000.0::double precision * 2.0::double precision * asin(sqrt(least(
          1.0::double precision,
          greatest(
            0.0::double precision,
            power(sin(radians((v.latitude::double precision - p_latitude::double precision) / 2.0)), 2)
            + cos(radians(p_latitude::double precision))
              * cos(radians(v.latitude::double precision))
              * power(sin(radians((v.longitude::double precision - p_longitude::double precision) / 2.0)), 2)
          )
        ))))::numeric as distance_m,
      v.delivery_radius_m
    from undal.vendor as v
    join undal.category as c on c.category_key = v.category_key and c.active
    join undal.identity as i on i.firebase_uid = v.owner_firebase_uid and i.account_state = 'active'
    where v.approval_state = 'approved'
      and v.operational_state = 'online'
      and (p_category_key is null or v.category_key = p_category_key)
  ), eligible as (
    select *
    from candidate
    where distance_m <= delivery_radius_m
      and (
        p_after_distance_m is null
        or (distance_m, id) > (p_after_distance_m, p_after_vendor_id)
      )
  ), page as (
    select *
    from eligible
    order by distance_m, id
    limit (p_limit + 1)
  ), visible as (
    select *
    from page
    order by distance_m, id
    limit p_limit
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'slug', slug,
        'name', name,
        'vendor_type', vendor_type,
        'category_key', category_key,
        'category_label_en', category_label_en,
        'category_label_bn', category_label_bn,
        'distance_m', distance_m
      ) order by distance_m, id)
      from visible
    ), '[]'::jsonb),
    'has_more', (select count(*) > p_limit from page)
  ) into v_result;

  return v_result;
end;
$function$;

revoke all on function public.undal_public_catalog_v1(numeric, numeric, text, integer, numeric, uuid)
  from public;
grant execute on function public.undal_public_catalog_v1(numeric, numeric, text, integer, numeric, uuid)
  to anon, authenticated;

commit;
