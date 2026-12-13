-- Guard vendor prep changes and constrain the vendor transition RPC itself.
-- Both functions are SECURITY DEFINER and callable by authenticated users, so the
-- ownership and allowed-transition checks must not rely solely on Worker routes.
set search_path = public, extensions, pg_temp;

create or replace function undal.record_prep_change(
  p_order_id uuid,
  p_minutes integer,
  p_reason text default ''
)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_status undal.undal_order_status;
  v_current integer;
  v_store_id uuid;
begin
  select status, prep_minutes, store_id into v_status, v_current, v_store_id
    from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;

  if not coalesce(undal.is_admin(), false) and not undal.owns_store(v_store_id) then
    raise exception 'this order belongs to another store' using errcode = '42501';
  end if;

  if v_status <> 'preparing' then
    raise exception 'prep changes are recorded only while cooking, not while %', v_status;
  end if;

  if p_minutes is null or p_minutes < 5 or p_minutes > 200 then
    raise exception 'prep minutes must be between 5 and 200';
  end if;

  if v_current is not null and p_minutes >= v_current then
    raise exception 'a prep correction must shorten the existing promise' using errcode = '23514';
  end if;

  perform set_config('undal.prep_change', 'recorded', true);

  update undal.undal_orders
     set prep_minutes = p_minutes,
         updated_at = now()
   where id = p_order_id;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (p_order_id, v_status, v_status, coalesce(undal.current_uid(), ''),
          format('prep %s -> %s min%s', v_current, p_minutes,
                 case when btrim(coalesce(p_reason, '')) = '' then ''
                      else ': ' || p_reason end));

  perform set_config('undal.prep_change', '', true);
  return p_minutes;
end
$$;

create or replace function undal.vendor_transition_order(
  p_order_id uuid,
  p_to text,
  p_prep_minutes integer default null,
  p_reason text default ''
)
returns undal.undal_orders
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_row undal.undal_orders;
  v_admin boolean := undal.is_admin();
begin
  select * into v_row from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if not v_admin and not undal.owns_store(v_row.store_id) then
    raise exception 'this order belongs to another store' using errcode = '42501';
  end if;

  if p_to is null or p_to not in ('confirmed', 'preparing', 'ready') then
    raise exception 'vendors may only confirm, start or ready an order' using errcode = '42501';
  end if;

  if p_to = 'confirmed' and not v_admin then
    if v_row.accept_by is not null and now() > v_row.accept_by then
      raise exception 'the accept window for this order has closed' using errcode = '23514';
    end if;
  end if;

  if p_prep_minutes is not null then
    if p_to not in ('confirmed', 'preparing') then
      raise exception 'a prep time is set when accepting or starting, not when moving to %', p_to
        using errcode = '23514';
    end if;
    if p_prep_minutes < 5 or p_prep_minutes > 200 then
      raise exception 'prep minutes must be between 5 and 200' using errcode = '23514';
    end if;
  end if;

  -- The move comes first, the promise second. Order matters: while the order is
  -- still `placed` the latch refuses any prep time at all, so writing the number
  -- before the status flip would fail — which is the guard doing its job, and it
  -- caught this ordering here rather than in a vendor's hands.
  perform undal.transition_order(p_order_id, p_to::undal.undal_order_status, p_reason);

  if p_prep_minutes is not null then
    update undal.undal_orders
       set prep_minutes = p_prep_minutes, updated_at = now()
     where id = p_order_id;
  end if;

  select * into v_row from undal.undal_orders where id = p_order_id;
  return v_row;
end
$$;

set search_path = public, extensions, pg_temp;
