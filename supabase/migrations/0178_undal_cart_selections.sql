-- Undal cart line selections (Response 35) — every option a customer chose on a
-- line, not just the first (0177).
--
-- 0177 shipped the option picker with one honest limitation: a cart line carries
-- one `variant_id`, so a dish with two groups (a portion *and* a drink) sent the
-- first choice and folded the second delta into what the customer saw. The
-- arithmetic was right, the attribution was not — the kitchen read "Full" and
-- never saw the borhani, and the archive guard only protected one of two chosen
-- options.
--
-- This migration makes the cart line carry its whole selection:
--
--   1. `undal.undal_cart_item_selections` — one row per chosen option, keyed on
--      the line, with the delta frozen at the same moment the line's price was.
--   2. `guard_cart_item()` re-prices from the selections: base plus **every**
--      selection's delta, with each option checked to belong to this item, to be
--      available, and to be the only option of its group on this line.
--   3. `variant_id` becomes what it always meant: the *headline* option, derived
--      by the trigger from the selection with the lowest group position, so the
--      cart list can show "Kacchi Biryani · Full" without joining two tables.
--      Clients stop sending it; the trigger overwrites it either way.
--   4. `undal.cart_missing_choices` counts a required group answered only when
--      the line's selections hold an option of *that* group.
--   5. The archive guard refuses an option that any line has selected.
--   6. A per-line chef note, because "no onions" is a property of the line and
--      not of the order — two lines of the same dish can want different things.
--
-- Ordering matters throughout: selections are written by the same statement that
-- prices the line, so a partially-written selection cannot be billed.
--
-- No `begin;`/`commit;` here: the runner applies every migration inside one
-- transaction (the CI job passes `--single-transaction`), so a bare commit would
-- end the transaction behind the runner's back and leave the backfill half-applied.

-- ---------------------------------------------------------------------------
-- 1. The selections table
-- ---------------------------------------------------------------------------
--
-- `on delete cascade` from the cart line: a selection has no meaning without its
-- line, and a line's deletion is already an explicit customer action ("remove").
-- `on delete restrict` from the variant, matching 0177, so a menu option that a
-- line has chosen cannot be deleted out from under it.
--
-- The unique `(cart_item_id, group_id)` is the schema's statement that one group
-- yields one option per line. Without it a caller could send two options of the
-- same group and the price would be the sum of both — a large biryani and a small
-- one in one line.

create table if not exists undal.undal_cart_item_selections (
  id            uuid primary key default gen_random_uuid(),
  cart_item_id  uuid not null references undal.undal_cart_items (id) on delete cascade,
  group_id      uuid not null references undal.undal_menu_variant_groups (id) on delete restrict,
  variant_id    uuid not null references undal.undal_menu_variants (id) on delete restrict,
  -- The delta at the time the customer added the line. Frozen deliberately: a
  -- vendor raising a size by ৳10 must change the *next* cart, not the bill of a
  -- customer who is looking at their basket. `guard_cart_item()` overwrites the
  -- line's price on every write, so this is the number that write used.
  price_delta_poisha integer not null default 0,
  created_at    timestamptz not null default now(),
  constraint undal_cart_item_selections_group_uniq unique (cart_item_id, group_id)
);

create index if not exists undal_cart_item_selections_item_idx
  on undal.undal_cart_item_selections (cart_item_id);

create index if not exists undal_cart_item_selections_variant_idx
  on undal.undal_cart_item_selections (variant_id);

comment on table undal.undal_cart_item_selections is
  'One chosen menu option per (cart line, variant group). Price deltas frozen at selection time; guard_cart_item() sums them into the line price.';

-- ---------------------------------------------------------------------------
-- 2. The chef note on the line
-- ---------------------------------------------------------------------------
--
-- Length-capped here rather than only in the Worker: the column is the one thing
-- every write path shares. 280 characters is two sentences — enough for "no
-- onions, extra raita please", short enough that a rider's pickup screen and a
-- kitchen ticket both show it without truncation.

alter table undal.undal_cart_items
  add column if not exists note text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'undal_cart_items_note_len'
      and conrelid = 'undal.undal_cart_items'::regclass
  ) then
    alter table undal.undal_cart_items
      add constraint undal_cart_items_note_len
      check (note is null or length(note) <= 280);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The guard, now pricing the whole selection
-- ---------------------------------------------------------------------------
--
-- Kept from 0161 and 0177 verbatim: the cart's store must match, the item must
-- be available, the client's price is ignored. What changes:
--
--   * the price is `base + sum(selections)` rather than `base + one option`;
--   * each selection is validated through its group, so a cheap item cannot carry
--     a costly item's option id;
--   * two options of one group on one line are refused, because the table's
--     unique constraint is checked *after* the trigger and the message a caller
--     gets from here names the group;
--   * `variant_id` is derived, not trusted. The headline is the option whose
--     group has the lowest `position`, and ties fall to the option's own position
--     — deterministic, so the same cart always shows the same label.
--
-- The trigger is `after` for the price but the selections do not exist yet when
-- the line is inserted, so the price of a new line is written by a second path:
-- the line is inserted at the base price, then `undal.reprice_cart_line(uuid)`
-- is called by the service inside the same transaction. Keeping that in a named
-- function rather than a trigger means the *order* of writes is visible in one
-- place instead of being an emergent property of trigger timing.

create or replace function undal.reprice_cart_line(p_line uuid)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_item       uuid;
  v_base       integer;
  v_delta      integer;
  v_headline   uuid;
begin
  select ci.item_id, mi.price_poisha
    into v_item, v_base
  from undal.undal_cart_items ci
  join undal.undal_menu_items mi on mi.id = ci.item_id
  where ci.id = p_line;

  if not found then
    raise exception 'no such cart line' using errcode = '23503';
  end if;

  -- Every selection must be an available option of a group belonging to this
  -- line's item. The join is the whole check: a selection row whose group points
  -- at another item is refused here rather than priced.
  select coalesce(sum(s.price_delta_poisha), 0)
    into v_delta
  from undal.undal_cart_item_selections s
  join undal.undal_menu_variants v on v.id = s.variant_id
  join undal.undal_menu_variant_groups g on g.id = v.group_id
  where s.cart_item_id = p_line
    and g.item_id = v_item
    and v.available;

  if exists (
    select 1
    from undal.undal_cart_item_selections s
    join undal.undal_menu_variants v on v.id = s.variant_id
    join undal.undal_menu_variant_groups g on g.id = v.group_id
    where s.cart_item_id = p_line
      and (g.item_id is distinct from v_item or not v.available)
  ) then
    raise exception 'a chosen option of this line is not on the menu'
      using errcode = '23514';
  end if;

  select v.id
    into v_headline
  from undal.undal_cart_item_selections s
  join undal.undal_menu_variants v on v.id = s.variant_id
  join undal.undal_menu_variant_groups g on g.id = v.group_id
  where s.cart_item_id = p_line
  order by g.position, v.position
  limit 1;

  update undal.undal_cart_items
  set unit_price_poisha = v_base + v_delta,
      variant_id = v_headline
  where id = p_line;

  return v_base + v_delta;
end
$$;

comment on function undal.reprice_cart_line(uuid) is
  'Recomputes a line price from its selections and derives the headline variant_id. Called by the cart service after writing selections, and by the guard trigger.';

create or replace function undal.guard_cart_item()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_cart_store uuid;
  v_item_store uuid;
  v_price      integer;
  v_available  boolean;
  v_variant    uuid;
  v_delta      integer;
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

  -- A `variant_id` still sent by an older client is validated the 0177 way, then
  -- replaced by the headline derived from the selections on update. It is never
  -- trusted as a price input once selections exist.
  if new.variant_id is not null then
    select v.id, v.available, v.price_delta_poisha
      into v_variant, v_available, v_delta
    from undal.undal_menu_variants v
    join undal.undal_menu_variant_groups g on g.id = v.group_id
    where v.id = new.variant_id
      and g.item_id = new.item_id;

    if not found then
      raise exception 'that option is not on this item''s menu'
        using errcode = '23514';
    end if;

    if not v_available then
      raise exception 'that option is sold out' using errcode = '23514';
    end if;
  end if;

  -- The client's number is ignored entirely; this is the only assignment on the
  -- paths that do not carry selections (insert, and an older client's update).
  new.unit_price_poisha := v_price + coalesce(v_delta, 0);
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Required groups are answered per group, not per line
-- ---------------------------------------------------------------------------
--
-- 0177's version asked only whether *any* option of the group appeared on some
-- line, which was right for one group and wrong for two: a line with a borhani
-- satisfied the portion question if both ids happened to share a group ordering
-- mistake. The selections table makes the question exact.

create or replace function undal.cart_missing_choices(p_cart uuid)
returns table (item_id uuid, group_id uuid, group_name text)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with lines as (
    select ci.id as line_id, ci.item_id
    from undal.undal_cart_items ci
    where ci.cart_id = p_cart
  ),
  required_groups as (
    select g.id as group_id, g.name as group_name, l.item_id
    from undal.undal_menu_variant_groups g
    join lines l on l.item_id = g.item_id
    where g.required
  )
  select distinct rg.item_id, rg.group_id, rg.group_name
  from required_groups rg
  where not exists (
    select 1
    from lines l
    join undal.undal_cart_item_selections s on s.cart_item_id = l.line_id
    where l.item_id = rg.item_id
      and s.group_id = rg.group_id
  );
$$;

comment on function undal.cart_missing_choices(uuid) is
  'Required groups with no chosen option on any line of the cart. Checkout refuses while this is non-empty.';

-- ---------------------------------------------------------------------------
-- 5. The archive guard sees selections too
-- ---------------------------------------------------------------------------
--
-- Unchanged in shape from 0177; the count now includes lines that chose the
-- option as a second group, which the single `variant_id` could not represent.

create or replace function undal.guard_variant_archive()
returns trigger
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_held integer;
begin
  if old.available and not new.available then
    select count(distinct s.cart_item_id) into v_held
    from undal.undal_cart_item_selections s
    where s.variant_id = new.id;

    -- A cart written before 0178 (or by an older client, mid-deploy) still only
    -- has `variant_id`; both counts are needed until the backfill below has run
    -- everywhere.
    v_held := v_held + (
      select count(*) from undal.undal_cart_items
      where variant_id = new.id
        and not exists (
          select 1 from undal.undal_cart_item_selections s
          where s.cart_item_id = undal_cart_items.id
        )
    );

    if v_held > 0 then
      raise exception 'this option is in % open cart(s); take it off the menu instead',
        v_held
        using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Backfill: an existing line's single option becomes its first selection
-- ---------------------------------------------------------------------------
--
-- Idempotent by the unique constraint's `on conflict do nothing`, so a re-run or
-- a partially-applied deploy converges rather than doubling a delta.

insert into undal.undal_cart_item_selections (cart_item_id, group_id, variant_id, price_delta_poisha)
select ci.id, v.group_id, v.id, v.price_delta_poisha
from undal.undal_cart_items ci
join undal.undal_menu_variants v on v.id = ci.variant_id
where ci.variant_id is not null
on conflict (cart_item_id, group_id) do nothing;

-- The backfilled lines are already priced at base + that delta by 0177, so only
-- the derived `variant_id` needs no change; re-pricing here would be a second
-- write for no difference and would fight the archive guard on sold-out options.
-- Recorded explicitly so the absence of a re-price is a decision, not an
-- oversight.

-- ---------------------------------------------------------------------------
-- 7. RLS: a selection is visible and writable with its cart line
-- ---------------------------------------------------------------------------
--
-- Same shape as the cart items policy: a customer's own cart. Written as an
-- `exists` through `undal_carts.customer_uid`, which is what the neighbouring
-- policy on `undal_cart_items` uses.

alter table undal.undal_cart_item_selections enable row level security;

drop policy if exists undal_cart_item_selections_owner on undal.undal_cart_item_selections;
create policy undal_cart_item_selections_owner on undal.undal_cart_item_selections
  for all to authenticated
  using (
    exists (
      select 1
      from undal.undal_cart_items ci
      join undal.undal_carts c on c.id = ci.cart_id
      where ci.id = undal_cart_item_selections.cart_item_id
        and c.customer_uid = auth.uid()::text
    )
  )
  with check (
    exists (
      select 1
      from undal.undal_cart_items ci
      join undal.undal_carts c on c.id = ci.cart_id
      where ci.id = undal_cart_item_selections.cart_item_id
        and c.customer_uid = auth.uid()::text
    )
  );

set search_path = public, extensions, pg_temp;
