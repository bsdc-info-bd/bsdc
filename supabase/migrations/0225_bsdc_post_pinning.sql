-- Admin post pinning: at most three pins, ranks 1..3, unique per rank.
-- The feed presentation rule (pins lead the feed in rank order) lives in the
-- clients; the database guarantees the invariants the rule relies on: ranks
-- are unique, only admins set or clear them, and collisions shift down.
alter table public.posts add column if not exists pin_rank smallint;
alter table public.posts add column if not exists pinned_at timestamptz;
alter table public.posts drop constraint if exists posts_pin_rank_range;
alter table public.posts
  add constraint posts_pin_rank_range check (pin_rank between 1 and 3);
create unique index if not exists posts_pin_rank_unique
  on public.posts (pin_rank) where pin_rank is not null;

create or replace function public.admin_pin_post(p_post_id uuid, p_rank smallint default null)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_role text;
  v_shifted uuid[];
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  select role::text into v_role from public.profiles where uid = v_uid;
  if v_role not in ('admin', 'owner') then
    raise exception 'only admins manage pins' using errcode = '42501';
  end if;
  if p_post_id is null or not exists (
    select 1 from public.posts p where p.id = p_post_id
  ) then
    raise exception 'post not found' using errcode = '22023';
  end if;
  if p_rank is null then
    update public.posts set pin_rank = null, pinned_at = null where id = p_post_id;
    return;
  end if;
  if p_rank not between 1 and 3 then
    raise exception 'pin rank must be between 1 and 3' using errcode = '22023';
  end if;
  -- Collision handling: existing pins at or below the requested rank shift
  -- down one; a pin pushed past rank 3 is released. Pins are cleared first so
  -- the unique index never sees a transient duplicate.
  v_shifted := array(
    select id from public.posts
    where pin_rank is not null and id <> p_post_id and pin_rank >= p_rank
    order by pin_rank
  );
  update public.posts set pin_rank = null, pinned_at = null where pin_rank is not null;
  for i in 1 .. coalesce(array_upper(v_shifted, 1), 0) loop
    update public.posts
    set pin_rank = p_rank + i, pinned_at = now()
    where id = v_shifted[i] and p_rank + i <= 3;
  end loop;
  update public.posts set pin_rank = p_rank, pinned_at = now() where id = p_post_id;
end;
$$;
revoke all on function public.admin_pin_post(uuid, smallint) from public, anon;
grant execute on function public.admin_pin_post(uuid, smallint) to authenticated;
