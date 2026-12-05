-- Undal order item options (Response 35) — what the kitchen is actually cooking.
--
-- 0178 gave a cart line its whole choice. An order, though, snapshots its
-- *items* at placement (`undal_order_items`), and that snapshot has no place for
-- the choice: the order says "Kacchi Biryani, ৳210" and the ticket in the kitchen
-- says the same. The Full portion and the borhani live only inside the number.
--
-- That is a reconciliation bug waiting for its first bad night: the vendor cannot
-- see they need to plate a drink, the customer cannot prove they ordered one, and
-- a refund has nothing to refund against but a total.
--
-- This migration snapshots the choice with the order:
--
--   1. `undal.undal_order_item_options` — one row per chosen option, per order
--      item, with the **name** and the delta frozen at placement. A rename or a
--      price change tomorrow must not rewrite yesterday's receipt.
--   2. `undal_order_items.note` — the line's note to the kitchen, snapshotted for
--      the same reason: the cart row is deleted when the order is placed.
--   3. `undal_order_items.variant_name` — the headline label, denormalised so a
--      receipt line reads "Kacchi Biryani · Full" without a join. It is derived,
--      not authored: the service copies what 0178's headline says.
--
-- No trigger writes these. They are order-time facts, written once, by the one
-- function that places an order — and a trigger that "helpfully" recomputed them
-- from the menu would rewrite history every time a vendor changed a price.

-- ---------------------------------------------------------------------------
-- 1. The snapshot table
-- ---------------------------------------------------------------------------
--
-- `on delete cascade` from the order item: options have no meaning without the
-- line they describe. No `on delete` clause at all from the menu tables: an
-- order's option names are text, not a reference, so deleting a dish tomorrow
-- leaves yesterday's receipt readable. That is the whole point of a snapshot.

create table if not exists undal.undal_order_item_options (
  id                uuid primary key default gen_random_uuid(),
  order_item_id     uuid not null references undal.undal_order_items (id) on delete cascade,
  -- The group and option as they were named *when the order was placed*.
  group_name        text not null default '',
  variant_name      text not null default '',
  price_delta_poisha integer not null default 0,
  -- The ids are kept for reporting ("how many full portions this week"), and they
  -- are nullable because the menu row may be deleted later; the names above are
  -- what every screen prints.
  group_id          uuid,
  variant_id        uuid,
  created_at        timestamptz not null default now()
);

create index if not exists undal_order_item_options_item_idx
  on undal.undal_order_item_options (order_item_id);

comment on table undal.undal_order_item_options is
  'Frozen record of every option a customer chose on an order line: names and deltas as they were at placement.';

-- ---------------------------------------------------------------------------
-- 2. The line's note and headline label on the order item
-- ---------------------------------------------------------------------------

alter table undal.undal_order_items
  add column if not exists note text;

alter table undal.undal_order_items
  add column if not exists variant_name text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'undal_order_items_note_len'
      and conrelid = 'undal.undal_order_items'::regclass
  ) then
    alter table undal.undal_order_items
      add constraint undal_order_items_note_len
      check (note is null or length(note) <= 280);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. A placed order's options cannot be edited
-- ---------------------------------------------------------------------------
--
-- The realistic failure is not a hostile client — it is a backfill, a repair
-- script, or an "fix the typo" update months later that quietly changes what a
-- customer was sold. A receipt is a record; records are append-only.

create or replace function undal.guard_order_item_option_write()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'an order''s options are a record, not editable'
      using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'delete the order item instead; its options go with it'
      using errcode = '23514';
  end if;
  return new;
end
$$;

drop trigger if exists undal_order_item_option_guard on undal.undal_order_item_options;
create trigger undal_order_item_option_guard
  before update or delete on undal.undal_order_item_options
  for each row execute function undal.guard_order_item_option_write();

-- A cascade delete from the order item is still allowed: the guard fires on a
-- direct `delete from undal_order_item_options`, and a cascade is the parent's
-- decision. That distinction is what lets an order be purged under a retention
-- policy while a stray edit is refused.

-- ---------------------------------------------------------------------------
-- 4. RLS: an order's options are readable with the order
-- ---------------------------------------------------------------------------
--
-- Same shape as the policies on `undal_order_items`: the customer who placed the
-- order, the vendor who cooks it, and nobody else. The Worker reads these on the
-- service role for its own screens; this policy exists for the PostgREST path a
-- support tool uses.

alter table undal.undal_order_item_options enable row level security;

drop policy if exists undal_order_item_options_party on undal.undal_order_item_options;
create policy undal_order_item_options_party on undal.undal_order_item_options
  for select to authenticated
  using (
    exists (
      select 1
      from undal.undal_order_items oi
      join undal.undal_orders o on o.id = oi.order_id
      left join undal.undal_stores s on s.id = o.store_id
      where oi.id = undal_order_item_options.order_item_id
        and (o.customer_uid = auth.uid()::text or s.owner_uid = auth.uid()::text)
    )
  );

set search_path = public, extensions, pg_temp;
