-- An audit entity id is text, and undal_staff is keyed by the Firebase UID.
-- 0186 inserted NULL here, so a successful verification rolled back entirely.
-- This records enrollment confirmation only; it does NOT enforce MFA per session.
create or replace function undal.confirm_totp(p_uid text, p_verified boolean)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_staff undal.undal_staff;
begin
  select * into v_staff from undal.undal_staff where uid = p_uid for update;
  if not found then
    raise exception 'no such staff member: %', p_uid using errcode = 'P0002';
  end if;
  if not v_staff.active then
    raise exception 'this account is disabled' using errcode = 'P0001';
  end if;
  if char_length(v_staff.totp_secret) < 16 then
    raise exception 'no second factor has been issued for this account' using errcode = 'P0001';
  end if;

  if p_verified then
    update undal.undal_staff
       set totp_confirmed_at = coalesce(totp_confirmed_at, now()), updated_at = now()
     where uid = p_uid;
    insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
    values (p_uid, 'staff.mfa_confirmed', 'undal_staff', p_uid, '{}'::jsonb, '{}'::jsonb);
  end if;
  return p_verified;
end
$$;

-- The boolean is only trustworthy from the service after it verifies the TOTP.
revoke all on function undal.confirm_totp(text, boolean) from public, anon, authenticated;
grant execute on function undal.confirm_totp(text, boolean) to service_role;

-- The old fallback's accidental three-part name fails at runtime even when the
-- staff role is present. Keep deriving the actor from the database JWT context.
create or replace function undal.log_read(
  p_resource text, p_target text default '', p_fields text[] default '{}', p_reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := undal.current_uid();
  v_role text;
  v_id uuid;
begin
  if coalesce(v_uid, '') = '' then
    raise exception 'a read audit needs an actor' using errcode = '42501';
  end if;
  if char_length(coalesce(p_resource, '')) = 0 then
    raise exception 'a read audit needs a resource' using errcode = '22023';
  end if;
  v_role := coalesce(undal.staff_role_of(v_uid), undal.current_role()::text, '');
  insert into undal.undal_read_audit (actor_uid, actor_role, resource, target, fields, reason)
  values (v_uid, v_role, left(p_resource, 120), left(coalesce(p_target, ''), 200),
          coalesce(p_fields, '{}'), left(coalesce(p_reason, ''), 300))
  returning id into v_id;
  return v_id;
end
$$;


-- Read-only compliance access must not authorize a payout request.
create or replace function undal.raise_payout(
  p_payee_kind text,
  p_payee_uid text,
  p_ledger_ids uuid[],
  p_method text default 'bkash',
  p_account_ref text default '',
  p_actor_uid text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_amount integer;
  v_count integer;
  v_id uuid;
begin
  if not (undal.has_scope('payouts.approve') or undal.is_admin()) then
    raise exception 'only finance may raise a payout' using errcode = '42501';
  end if;
  if p_payee_kind not in ('rider', 'vendor') then
    raise exception 'a payout is to a rider or a vendor' using errcode = '22023';
  end if;
  if p_ledger_ids is null or array_length(p_ledger_ids, 1) is null then
    raise exception 'a payout must settle at least one ledger row' using errcode = '22023';
  end if;

  -- `undal_ledger` has one `owner_uid` and a signed `amount_poisha`: a payout to a rider is
  -- the sum of that rider's positive rows (deliveries, bonuses, small-fee shares), and the
  -- platform's own commission and tax rows belong to nobody's payout. Reading the amount off
  -- the rows is the whole point — the caller never supplies a number.
  select count(*), coalesce(sum(l.amount_poisha), 0)
    into v_count, v_amount
  from undal.undal_ledger l
  where l.id = any (p_ledger_ids)
    and l.owner_uid = p_payee_uid
    and l.amount_poisha > 0
    and l.kind in ('sale', 'small_fee_share', 'delivery', 'bonus');

  if v_count <> array_length(p_ledger_ids, 1) then
    raise exception 'one of those ledger rows does not belong to this payee' using errcode = '23514';
  end if;
  if v_amount <= 0 then
    raise exception 'these ledger rows come to %, which is not a payout', v_amount using errcode = '22023';
  end if;

  -- The same ledger row cannot be paid twice. A payout that includes a row already settled is
  -- a second payment for the same delivery, and it is the commonest way a platform loses money
  -- to its own bookkeeping.
  if exists (
    select 1 from undal.undal_payouts p
    where p.status in ('approved', 'paid')
      and p.ledger_ids && p_ledger_ids
  ) then
    raise exception 'one of those ledger rows is already in an approved or paid payout'
      using errcode = '23505';
  end if;

  insert into undal.undal_payouts
    (payee_kind, payee_uid, amount_poisha, method, account_ref, ledger_ids, requested_by)
  values
    (p_payee_kind, p_payee_uid, v_amount, p_method, left(coalesce(p_account_ref, ''), 120),
     p_ledger_ids, p_actor_uid)
  returning id into v_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (p_actor_uid, 'payout.raised', 'undal_payouts', v_id, '{}'::jsonb,
          jsonb_build_object('payeeKind', p_payee_kind, 'payeeUid', p_payee_uid, 'amountPoisha', v_amount));

  return v_id;
end
$$;

revoke all on function undal.raise_payout(text, text, uuid[], text, text, text) from public, anon, authenticated;
grant execute on function undal.raise_payout(text, text, uuid[], text, text, text) to service_role;

set search_path = public, extensions, pg_temp;
