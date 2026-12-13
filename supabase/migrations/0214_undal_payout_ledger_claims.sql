-- Reserve a ledger row for at most one pending, approved or paid payout.
-- Run as one transaction. Existing conflicts abort migration for manual review;
-- no payment or historical row is silently selected as the winner.
lock table undal.undal_payouts in share row exclusive mode;

create table if not exists undal.undal_payout_ledger_claims (
  ledger_id uuid primary key references undal.undal_ledger(id),
  payout_id uuid not null references undal.undal_payouts(id) on delete cascade
);
create index if not exists undal_payout_ledger_claims_payout_idx
  on undal.undal_payout_ledger_claims(payout_id);
alter table undal.undal_payout_ledger_claims enable row level security;
revoke all on undal.undal_payout_ledger_claims from public, anon, authenticated, service_role;

-- Refuse malformed and overlapping historical reservations before backfilling.
do $$
begin
  if exists (
    select 1 from undal.undal_payouts p
    where p.status in ('pending', 'approved', 'paid')
      and (cardinality(p.ledger_ids) = 0 or array_position(p.ledger_ids, null) is not null
           or cardinality(p.ledger_ids) <> (select count(distinct x.id) from unnest(p.ledger_ids) x(id)))
  ) then
    raise exception 'active payout has empty, null or duplicate ledger ids; review before migration';
  end if;
  if exists (
    select 1 from undal.undal_payouts p cross join lateral unnest(p.ledger_ids) x(id)
    where p.status in ('pending', 'approved', 'paid')
    group by x.id having count(*) > 1
  ) then
    raise exception 'active payouts overlap on a ledger row; review before migration';
  end if;
  if exists (
    select 1 from undal.undal_payouts p cross join lateral unnest(p.ledger_ids) x(id)
    left join undal.undal_ledger l on l.id = x.id
    where p.status in ('pending', 'approved', 'paid') and l.id is null
  ) then
    raise exception 'active payout references a missing ledger row; review before migration';
  end if;
  if exists (
    select 1 from undal.undal_payout_ledger_claims c
    left join undal.undal_payouts p on p.id = c.payout_id
    where p.id is null or p.status not in ('pending', 'approved', 'paid') or not (c.ledger_id = any(p.ledger_ids))
  ) then
    raise exception 'stale payout ledger reservation; review before migration';
  end if;
end
$$;

insert into undal.undal_payout_ledger_claims (ledger_id, payout_id)
select x.id, p.id from undal.undal_payouts p cross join lateral unnest(p.ledger_ids) x(id)
where p.status in ('pending', 'approved', 'paid')
on conflict (ledger_id) do nothing;

-- Claim changes and payout changes live in the same transaction. The unique key,
-- not a preflight SELECT, arbitrates overlapping concurrent requests.
create or replace function undal.sync_payout_ledger_claims()
returns trigger language plpgsql security definer
set search_path = undal, public, extensions, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'paid' then
      raise exception 'a paid payout is permanent' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.status = 'paid' then
    raise exception 'a paid payout is permanent' using errcode = '42501';
  end if;
  if new.status in ('pending', 'approved', 'paid') and
     (cardinality(new.ledger_ids) = 0 or array_position(new.ledger_ids, null) is not null
      or cardinality(new.ledger_ids) <> (select count(distinct x.id) from unnest(new.ledger_ids) x(id))) then
    raise exception 'an active payout needs distinct ledger rows' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and old.status in ('pending', 'approved', 'paid')
      and new.status in ('pending', 'approved', 'paid') and old.ledger_ids = new.ledger_ids then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    delete from undal.undal_payout_ledger_claims where payout_id = new.id;
  end if;
  if new.status in ('pending', 'approved', 'paid') then
    insert into undal.undal_payout_ledger_claims (ledger_id, payout_id)
    select x.id, new.id from unnest(new.ledger_ids) x(id) order by x.id;
  end if;
  return new;
end
$$;
revoke all on function undal.sync_payout_ledger_claims() from public, anon, authenticated;

drop trigger if exists undal_payout_claims_insert_update on undal.undal_payouts;
create trigger undal_payout_claims_insert_update
  after insert or update on undal.undal_payouts
  for each row execute function undal.sync_payout_ledger_claims();
drop trigger if exists undal_payout_claims_delete on undal.undal_payouts;
create trigger undal_payout_claims_delete
  before delete on undal.undal_payouts
  for each row execute function undal.sync_payout_ledger_claims();

set search_path = public, extensions, pg_temp;
