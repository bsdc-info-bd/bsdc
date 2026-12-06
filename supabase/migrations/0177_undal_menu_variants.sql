-- ---------------------------------------------------------------------------
-- Undal menu variants (Response 34) — a menu item that has a size, a portion
-- or a set, and a cart line that is priced by the database for the one chosen.
--
-- The brief asks for "vendor menu with variants". The gap was real and not
-- cosmetic: `undal_menu_items` had a single `price_poisha`, so a biryani could
-- not be half or full, and a shop selling by plate had to create two items —
-- which then counted as two menu entries, split their sales in the vendor's
-- statement, and let a customer add both because nothing said they were the
-- same dish.
--
-- The model is deliberately one level deep:
--
--   item  ──▶  group ("Portion", required)  ──▶  option ("Half ৳120", "Full ৳180")
--
-- One level, because a second level is a matrix (size × spice × drink) and the
-- arithmetic of pricing it stops being explainable to a vendor in a sentence.
-- The brief's own examples — a portion, a size, a set — are all one level.
--
-- The five decisions in this file, each of which is a defect that has happened
-- in food ordering software before:
--
--   1. **A group can be required.** Half-or-full is not optional: a customer who
--      picks neither must be refused, not given the cheaper one silently.
--   2. **Exactly one option per required group, at most one per optional group.**
--      Two sizes of one biryani is not an order; it is two orders.
--   3. **The price is the database's.** The cart line stores the option id and a
--      copy of the price; `guard_cart_item()` overwrites both from the menu, so a
--      client that sends `unit_price_poisha: 1` still buys at the listed price.
--   4. **An option's price is the item's price plus a delta**, so the vendor edits
--      the base once and every size follows. A vendor who raises the base by ৳10
--      does not have to remember four options.
--   5. **A variant is archived, never deleted**, for the same reason a menu item
--      is: order history names what was bought, and it has to keep resolving.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. The groups and the options
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_menu_variant_groups (
  id              uuid primary key default gen_random_uuid(),
  item_id         uuid not null references undal.undal_menu_items (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 40),
  -- A required group must be answered. Half-or-full, not "default to half".
  required        boolean not null default true,
  -- At most one option chosen per group. Multi-select is a *different* feature
  -- (add-ons, a drink) and modelling it as a flag on the same table is how the
  -- cart ends up not knowing which of six choices it is holding.
  multi_select    boolean not null default false
                      check (multi_select = false),
  -- Display order, so "Half" is above "Full" and the vendor controls it.
  position        integer not null default 0 check (position >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (item_id, name)
);

create index if not exists undal_variant_groups_item_idx
  on undal.undal_menu_variant_groups (item_id, position);

create table if not exists undal.undal_menu_variants (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references undal.undal_menu_variant_groups (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 40),
  -- The delta from the item's base price. Never negative: a "half" is cheaper than
  -- the base, so the vendor sets the base to the *smallest* size and the deltas are
  -- positive. A negative delta would let an option be cheaper than the item, which
  -- is a discount the pricing engine never sees.
  price_delta_poisha integer not null default 0 check (price_delta_poisha >= 0),
  available       boolean not null default true,
  position        integer not null default 0 check (position >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (group_id, name)
);

create index if not exists undal_variants_group_idx
  on undal.undal_menu_variants (group_id, position);

-- ---------------------------------------------------------------------------
-- 2. The cart line remembers which option it bought
-- ---------------------------------------------------------------------------
--
-- `on delete restrict`, not `cascade`: deleting an option that an open cart is
-- holding would silently turn a large biryani into a small one. The vendor
-- archives instead (see §5), and the archive path refuses while a cart holds it.

alter table undal.undal_cart_items
  add column if not exists variant_id uuid
    references undal.undal_menu_variants (id) on delete restrict;

-- One line per item *and* option: half-biryani and full-biryani are two lines of
-- the same cart, which is exactly what a customer means by "one of each".
create unique index if not exists undal_cart_items_item_variant_idx
  on undal.undal_cart_items (cart_id, item_id, variant_id)
  where variant_id is not null;

-- ---------------------------------------------------------------------------
-- 3. The guard, rewritten to price the option
-- ---------------------------------------------------------------------------
--
-- Everything 0161 established is kept verbatim: the store must match, the item
-- must be available, and the client's price is overwritten rather than checked.
-- The addition is that the chosen option must belong to the item, must be
-- available, and contributes its delta to the price.

create or replace function undal.guard_cart_item()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_cart_store uuid;
  v_item_store uuid;
  v_price integer;
  v_available boolean;
  v_variant_item uuid;
  v_variant_available boolean;
  v_delta integer;
begin
  select store_id into v_cart_store from undal.undal_carts where id = new.cart_id;
  if not found then
    raise exception 'a cart item needs a cart' using errcode = '23503';
  end if;

  select store_id, price_poisha, available
    into v_item_store, v_price, v_available
  from undal.undal_menu_items
  where id = new.item_id;

  if not found then
    raise exception 'no such menu item' using errcode = '23503';
  end if;

  if v_cart_store is null then
    update undal.undal_carts set store_id = v_item_store where id = new.cart_id;
    v_cart_store := v_item_store;
  end if;

  if v_item_store is distinct from v_cart_store then
    raise exception 'this cart belongs to another store'
      using errcode = '23514';
  end if;

  if not v_available then
    raise exception 'that item is sold out' using errcode = '23514';
  end if;

  -- The variant, when one is chosen. The join through the group is what stops a
  -- caller from pairing an item with another item's option: without it, a cheap
  -- item's cart line could carry a costly item's variant id and the price would
  -- come out of the wrong kitchen's menu.
  if new.variant_id is not null then
    select g.item_id, v.available, v.price_delta_poisha
      into v_variant_item, v_variant_available, v_delta
    from undal.undal_menu_variants v
    join undal.undal_menu_variant_groups g on g.id = v.group_id
    where v.id = new.variant_id;

    if not found then
      raise exception 'no such menu option' using errcode = '23503';
    end if;

    if v_variant_item is distinct from new.item_id then
      raise exception 'that option belongs to another item'
        using errcode = '23514';
    end if;

    if not v_variant_available then
      raise exception 'that option is sold out' using errcode = '23514';
    end if;

    v_price := v_price + v_delta;
  end if;

  -- The client's number is ignored entirely; this is the only assignment.
  new.unit_price_poisha := v_price;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A required group must be answered before the cart can be priced
-- ---------------------------------------------------------------------------
--
-- This is a *read* function, not a trigger, because "the cart is complete" is a
-- property of the whole cart and not of one row: the trigger above sees one line
-- at a time and cannot know whether the customer still has to choose a size.
--
-- `undal.cart_missing_choices(cart_id)` returns the item ids whose required
-- groups have no line's option. Empty means the cart may be priced. Checkout
-- refuses while it is non-empty, which is where the customer sees it — before
-- they have paid, not after.

create or replace function undal.cart_missing_choices(p_cart uuid)
returns table (item_id uuid, group_id uuid, group_name text)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with lines as (
    select ci.item_id, ci.variant_id
    from undal.undal_cart_items ci
    where ci.cart_id = p_cart
  ),
  required_groups as (
    select g.id as group_id, g.name as group_name, g.item_id
    from undal.undal_menu_variant_groups g
    join lines l on l.item_id = g.item_id
    where g.required
  )
  select distinct rg.item_id, rg.group_id, rg.group_name
  from required_groups rg
  where not exists (
    select 1
    from undal.undal_menu_variants v
    join lines l on l.variant_id = v.id
    where v.group_id = rg.group_id
  );
$$;

-- ---------------------------------------------------------------------------
-- 5. Archiving an option that an open cart holds is refused
-- ---------------------------------------------------------------------------
--
-- The alternative — archiving anyway — turns a customer's large biryani into a
-- small one at the next re-price, and they find out at the door. The vendor's
-- screen shows "three carts are holding this; choose again in a minute", which
-- is a sentence a shopkeeper can act on.

create or replace function undal.guard_variant_archive()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_held integer;
begin
  -- Only fires on the transition to unavailable; editing a name or a delta on an
  -- available option is a normal edit.
  if old.available and not new.available then
    select count(*) into v_held
    from undal.undal_cart_items
    where variant_id = new.id;

    if v_held > 0 then
      raise exception 'this option is in % open cart(s); take it off the menu instead',
        v_held
        using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists undal_variant_archive_guard on undal.undal_menu_variants;
create trigger undal_variant_archive_guard
  before update on undal.undal_menu_variants
  for each row execute function undal.guard_variant_archive();

-- ---------------------------------------------------------------------------
-- 6. RLS: the vendor's own policies, mirroring the ones on the items
-- ---------------------------------------------------------------------------
--
-- Copied deliberately from `undal_menu_items` in 0154 rather than invented: a
-- group is editable by whoever may edit its item, and a variant by whoever may
-- edit its group's item. Written as `exists` subqueries because that is what the
-- existing policies do, and a second convention in one schema is a second bug.

alter table undal.undal_menu_variant_groups enable row level security;
alter table undal.undal_menu_variants enable row level security;

drop policy if exists undal_variant_groups_owner on undal.undal_menu_variant_groups;
create policy undal_variant_groups_owner on undal.undal_menu_variant_groups
  for all to authenticated
  using (
    exists (
      select 1 from undal.undal_menu_items i
      join undal.undal_stores s on s.id = i.store_id
      where i.id = undal_menu_variant_groups.item_id
        and s.owner_uid = auth.uid()::text
    )
  )
  with check (
    exists (
      select 1 from undal.undal_menu_items i
      join undal.undal_stores s on s.id = i.store_id
      where i.id = undal_menu_variant_groups.item_id
        and s.owner_uid = auth.uid()::text
    )
  );

drop policy if exists undal_variants_owner on undal.undal_menu_variants;
create policy undal_variants_owner on undal.undal_menu_variants
  for all to authenticated
  using (
    exists (
      select 1
      from undal.undal_menu_variant_groups g
      join undal.undal_menu_items i on i.id = g.item_id
      join undal.undal_stores s on s.id = i.store_id
      where g.id = undal_menu_variants.group_id
        and s.owner_uid = auth.uid()::text
    )
  )
  with check (
    exists (
      select 1
      from undal.undal_menu_variant_groups g
      join undal.undal_menu_items i on i.id = g.item_id
      join undal.undal_stores s on s.id = i.store_id
      where g.id = undal_menu_variants.group_id
        and s.owner_uid = auth.uid()::text
    )
  );

-- The public read path is the store page, which runs on the service role. The
-- catalogue does not need a select policy for `anon`: every read goes through a
-- Worker that has already decided the store is approved and the item available.

-- Restore the session path: migrations run sequentially on one connection, and a
-- `security definer` function's `set search_path` above applies to the call, not
-- to the session — but psql leaves the session wherever the last statement put it.
set search_path = public, extensions, pg_temp;
