-- ===========================================================================
-- 0168 — An order number a person can say out loud
-- ===========================================================================
--
-- Response 14's bridge builds the payload that lands on a lock screen, and the one
-- field that cannot wait for the app to open is the order's name. `undal_orders`
-- has had a uuid since 0154 and nothing else — which is fine for a database and
-- useless at a counter ("the order ending in f3a2?" "no, the other one") and
-- useless on a locked phone, which cannot fetch a uuid it has not been told.
--
-- The format is `UND-YYYY-NNNNNN`: the platform, the year, and a sequence that
-- restarts every January. Six digits is 999,999 orders a year, which is two orders
-- of magnitude above what the brief projects, and short enough to read over a
-- phone. It is deliberately *not* the uuid truncated: a number that a human reads
-- to another human must have no ambiguous glyphs and must not collide because two
-- uuids happened to start alike.
--
-- Uniqueness is enforced per year, not globally: last year's `UND-2025-000042` and
-- this year's `UND-2026-000042` are different orders and both should exist.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The counter
-- ---------------------------------------------------------------------------

/**
 * One row per year. `last_value` is the last number issued.
 *
 * A table rather than a Postgres sequence because the value restarts annually and
 * a sequence's `setval` dance around New Year is the kind of thing that works
 * eleven months and then issues `UND-2026-000043` on 1 January to an order that
 * should be `000001`.
 */
create table if not exists undal.undal_order_counters (
  year        integer primary key,
  last_value  integer not null default 0 check (last_value >= 0),
  updated_at  timestamptz not null default now()
);

comment on table undal.undal_order_counters is
  'Per-year order sequence for the human-readable order number. Platform-written only. Response 14.';

alter table undal.undal_order_counters enable row level security;

-- No policy at all: a table with RLS enabled and no policy grants nothing to any
-- client, which is exactly right for a counter. The function below is `security
-- definer`, so it writes this row as its owner.

-- ---------------------------------------------------------------------------
-- 2. The number
-- ---------------------------------------------------------------------------

/**
 * The next order number for this year.
 *
 * `insert … on conflict do update … returning` in one statement, because two orders
 * placed in the same millisecond are a normal lunchtime, not a race condition. A
 * read-then-write would issue the same number twice and the unique index would then
 * fail the second order — at checkout, in front of the customer.
 *
 * The row lock is held only for the duration of this statement.
 */
create or replace function undal.next_order_number(p_now timestamptz default now())
returns text
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_year integer := extract(year from (p_now at time zone 'Asia/Dhaka'))::integer;
  v_next integer;
begin
  insert into undal.undal_order_counters (year, last_value, updated_at)
  values (v_year, 1, p_now)
  on conflict (year) do update
     set last_value = undal.undal_order_counters.last_value + 1,
         updated_at = p_now
  returning last_value into v_next;

  return format('UND-%s-%s', v_year, lpad(v_next::text, 6, '0'));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The column
-- ---------------------------------------------------------------------------

alter table undal.undal_orders
  add column if not exists order_number text not null default '';

/**
 * Every order gets a number, always.
 *
 * The first draft left this to the caller and made the column's default `''`. Four
 * proof files insert orders directly, and every one of them collided on the unique
 * index below with the same empty string — which is the *migration's* bug, not the
 * proofs': a schema where "give this order a number" is optional produces exactly
 * that, and it would have surfaced in production the first time any path other than
 * checkout inserted an order (an admin re-creation, a migration, a manual fix).
 *
 * `before insert` keeps it atomic with the insert and needs no trigger ordering,
 * and the explicit `set` means a caller that *does* have a number keeps it.
 */
create or replace function undal.set_order_number()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if new.order_number is null or btrim(new.order_number) = '' then
    new.order_number := undal.next_order_number(coalesce(new.created_at, now()));
  end if;
  return new;
end
$$;

drop trigger if exists undal_orders_number on undal.undal_orders;
create trigger undal_orders_number
  before insert on undal.undal_orders
  for each row execute function undal.set_order_number();

comment on column undal.undal_orders.order_number is
  'Human-readable UND-YYYY-NNNNNN. Set by next_order_number() at placement; the bridge sends it to a lock screen.';

/**
 * Backfill.
 *
 * Existing rows get a number in creation order, per year, so the numbers stay
 * monotonic with time — a support agent sorting by number gets a chronological
 * list, which is how every other system they use behaves. Runs before the unique
 * index so the backfill can never collide with itself.
 */
do $$
declare
  v_row record;
  v_year integer;
  v_next integer;
begin
  for v_year in
    select distinct extract(year from (o.created_at at time zone 'Asia/Dhaka'))::integer
      from undal.undal_orders o
     where o.order_number = ''
  loop
    v_next := 0;
    for v_row in
      select o.id
        from undal.undal_orders o
       where o.order_number = ''
         and extract(year from (o.created_at at time zone 'Asia/Dhaka'))::integer = v_year
       order by o.created_at, o.id
    loop
      v_next := v_next + 1;
      update undal.undal_orders
         set order_number = format('UND-%s-%s', v_year, lpad(v_next::text, 6, '0'))
       where id = v_row.id;
    end loop;

    -- The counter must continue from where the backfill stopped, or the next real
    -- order would reuse a number this loop just issued.
    insert into undal.undal_order_counters (year, last_value, updated_at)
    values (v_year, v_next, now())
    on conflict (year) do update
       set last_value = greatest(undal.undal_order_counters.last_value, excluded.last_value),
           updated_at = now();
  end loop;
end
$$;

-- Unique, now that every row has one. A partial index on `<> ''` would let an
-- order be placed without a number — which is the bug this whole migration exists
-- to prevent — so the constraint is total.
create unique index if not exists undal_orders_number_once
  on undal.undal_orders (order_number);

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.next_order_number(timestamptz) from public;
grant execute on function undal.next_order_number(timestamptz) to authenticated, service_role;

-- The trigger function is called by the database, never by a client.
revoke all on function undal.set_order_number() from public;


commit;

set search_path = public, extensions, pg_temp;
