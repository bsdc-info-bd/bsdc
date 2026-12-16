-- Keep one ballot per member with an atomic upsert. Retrying a timed-out vote now
-- has the same final state, and concurrent submissions cannot leave a delete/insert
-- gap where neither request records the member's choice.
begin;

create or replace function bsdc.sync_poll_votes()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    update public.poll_options
       set votes = votes + 1
     where id = new.option_id;
  elsif tg_op = 'DELETE' then
    update public.poll_options
       set votes = greatest(votes - 1, 0)
     where id = old.option_id;
  elsif tg_op = 'UPDATE' and old.option_id is distinct from new.option_id then
    update public.poll_options
       set votes = greatest(votes - 1, 0)
     where id = old.option_id;
    update public.poll_options
       set votes = votes + 1
     where id = new.option_id;
  end if;
  return null;
end;
$$;

drop trigger if exists poll_votes_sync on public.poll_votes;
create trigger poll_votes_sync
  after insert or update or delete on public.poll_votes
  for each row execute function bsdc.sync_poll_votes();

create or replace function public.cast_poll_vote(p_post_id uuid, p_option_id uuid)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
begin
  if v_uid is null then
    raise exception 'auth/required' using errcode = '28000';
  end if;

  if not exists (
    select 1
      from public.poll_options o
     where o.id = p_option_id
       and o.post_id = p_post_id
  ) then
    raise exception 'poll/option-mismatch' using errcode = '22023';
  end if;

  insert into public.poll_votes (post_id, voter_uid, option_id)
  values (p_post_id, v_uid, p_option_id)
  on conflict (post_id, voter_uid) do update
     set option_id = excluded.option_id;
end;
$$;

grant execute on function public.cast_poll_vote(uuid, uuid) to authenticated;

commit;
