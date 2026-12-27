-- 0220 — Forem-inspired reactions, feeds, reading lists and threaded reads.
--
-- The enum labels were added in 0219, in a previous transaction. This file can
-- therefore use the complete reaction palette. Existing toggle RPC signatures
-- are preserved for current Web and Android clients; the new set/summary RPCs
-- expose every reaction kind without changing those clients' return types.

set search_path = public, bsdc, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- Multi-reaction storage. A member can react with more than one kind, matching
-- Forem's per-(member, category) uniqueness. likes_count is the number of
-- reaction rows, so the summary total and per-kind counts always agree.
-- ---------------------------------------------------------------------------
alter table public.comment_reactions add column if not exists reaction bsdc_reaction not null default 'like';

alter table public.post_reactions drop constraint if exists post_reactions_pkey;
alter table public.post_reactions add primary key (post_id, uid, reaction);
alter table public.comment_reactions drop constraint if exists comment_reactions_pkey;
alter table public.comment_reactions add primary key (comment_id, uid, reaction);

create index if not exists post_reactions_kind_idx
  on public.post_reactions (post_id, reaction, created_at desc);
create index if not exists post_reactions_member_idx
  on public.post_reactions (uid, post_id, reaction);
create index if not exists comment_reactions_kind_idx
  on public.comment_reactions (comment_id, reaction, created_at desc);
create index if not exists comment_reactions_member_idx
  on public.comment_reactions (uid, comment_id, reaction);

create or replace function bsdc.recount_post_reactions(p_post_id uuid)
returns void
language sql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  update public.posts p
     set likes_count = (
       select count(*)::integer from public.post_reactions pr where pr.post_id = p_post_id
     )
   where p.id = p_post_id;
$$;

create or replace function bsdc.recount_comment_reactions(p_comment_id uuid)
returns void
language sql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  update public.comments c
     set likes_count = (
       select count(*)::integer from public.comment_reactions cr where cr.comment_id = p_comment_id
     )
   where c.id = p_comment_id;
$$;

create or replace function bsdc.sync_reaction_counts()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_author text;
begin
  if tg_op = 'INSERT' then
    perform bsdc.recount_post_reactions(new.post_id);
    select p.author_uid into v_author from public.posts p where p.id = new.post_id;
    perform bsdc.notify(v_author, new.uid, 'reaction', new.post_id, null, new.reaction::text);
  elsif tg_op = 'UPDATE' then
    if old.post_id is distinct from new.post_id then perform bsdc.recount_post_reactions(old.post_id); end if;
    perform bsdc.recount_post_reactions(new.post_id);
  elsif tg_op = 'DELETE' then
    perform bsdc.recount_post_reactions(old.post_id);
  end if;
  return null;
end;
$$;

create or replace function bsdc.sync_comment_reaction_counts()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_author text; v_post uuid;
begin
  if tg_op = 'INSERT' then
    perform bsdc.recount_comment_reactions(new.comment_id);
    select c.author_uid, c.post_id into v_author, v_post from public.comments c where c.id = new.comment_id;
    perform bsdc.notify(v_author, new.uid, 'reaction', v_post, new.comment_id, new.reaction::text);
  elsif tg_op = 'UPDATE' then
    if old.comment_id is distinct from new.comment_id then perform bsdc.recount_comment_reactions(old.comment_id); end if;
    perform bsdc.recount_comment_reactions(new.comment_id);
  elsif tg_op = 'DELETE' then
    perform bsdc.recount_comment_reactions(old.comment_id);
  end if;
  return null;
end;
$$;

drop trigger if exists post_reactions_sync on public.post_reactions;
create trigger post_reactions_sync after insert or update or delete on public.post_reactions
  for each row execute function bsdc.sync_reaction_counts();
drop trigger if exists comment_reactions_sync on public.comment_reactions;
create trigger comment_reactions_sync after insert or update or delete on public.comment_reactions
  for each row execute function bsdc.sync_comment_reaction_counts();

-- Reassert the visibility and ownership boundaries after widening the keys.
-- Direct writes remain available to older clients, but every row must belong to
-- the caller and every inserted/updated reaction must target a readable item.
drop policy if exists post_reactions_read on public.post_reactions;
create policy post_reactions_read on public.post_reactions
  for select to anon, authenticated using (
    exists (
      select 1 from public.posts p where p.id = post_id and p.status = 'published' and p.deleted_at is null
        and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
        and not exists (
          select 1 from public.blocks b where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = p.author_uid)
            or (b.blocker_uid = p.author_uid and b.blocked_uid = bsdc.current_uid())
        )
    )
  );
drop policy if exists post_reactions_write_self on public.post_reactions;
drop policy if exists post_reactions_insert_self on public.post_reactions;
drop policy if exists post_reactions_update_self on public.post_reactions;
drop policy if exists post_reactions_delete_self on public.post_reactions;
create policy post_reactions_insert_self on public.post_reactions
  for insert to authenticated with check (
    uid = bsdc.current_uid() and exists (
      select 1 from public.profiles member where member.uid = uid and member.status = 'active'
    ) and exists (
      select 1 from public.posts p where p.id = post_id and p.status = 'published' and p.deleted_at is null
        and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
        and not exists (select 1 from public.blocks b where (b.blocker_uid = uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = uid))
    )
  );
create policy post_reactions_update_self on public.post_reactions
  for update to authenticated using (uid = bsdc.current_uid()) with check (
    uid = bsdc.current_uid() and exists (
      select 1 from public.profiles member where member.uid = uid and member.status = 'active'
    ) and exists (
      select 1 from public.posts p where p.id = post_id and p.status = 'published' and p.deleted_at is null
        and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
        and not exists (select 1 from public.blocks b where (b.blocker_uid = uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = uid))
    )
  );
create policy post_reactions_delete_self on public.post_reactions
  for delete to authenticated using (uid = bsdc.current_uid());

drop policy if exists comment_reactions_write_self on public.comment_reactions;
drop policy if exists comment_reactions_insert_self on public.comment_reactions;
drop policy if exists comment_reactions_update_self on public.comment_reactions;
drop policy if exists comment_reactions_delete_self on public.comment_reactions;
create policy comment_reactions_insert_self on public.comment_reactions
  for insert to authenticated with check (
    uid = bsdc.current_uid() and exists (
      select 1 from public.profiles member where member.uid = uid and member.status = 'active'
    ) and exists (
      select 1 from public.comments c join public.posts p on p.id = c.post_id
       where c.id = comment_id and c.status = 'published' and c.deleted_at is null
         and p.status = 'published' and p.deleted_at is null
         and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
         and not exists (select 1 from public.blocks b where (b.blocker_uid = uid and b.blocked_uid = c.author_uid) or (b.blocker_uid = c.author_uid and b.blocked_uid = uid))
    )
  );
create policy comment_reactions_update_self on public.comment_reactions
  for update to authenticated using (uid = bsdc.current_uid()) with check (
    uid = bsdc.current_uid() and exists (
      select 1 from public.profiles member where member.uid = uid and member.status = 'active'
    ) and exists (
      select 1 from public.comments c join public.posts p on p.id = c.post_id
       where c.id = comment_id and c.status = 'published' and c.deleted_at is null
         and p.status = 'published' and p.deleted_at is null
         and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
         and not exists (select 1 from public.blocks b where (b.blocker_uid = uid and b.blocked_uid = c.author_uid) or (b.blocker_uid = c.author_uid and b.blocked_uid = uid))
    )
  );
create policy comment_reactions_delete_self on public.comment_reactions
  for delete to authenticated using (uid = bsdc.current_uid());

drop policy if exists comment_reactions_read on public.comment_reactions;
create policy comment_reactions_read on public.comment_reactions
  for select to anon, authenticated using (
    uid = bsdc.current_uid() or exists (
      select 1 from public.comments c join public.posts p on p.id = c.post_id
       where c.id = comment_id and c.status = 'published' and c.deleted_at is null
         and p.status = 'published' and p.deleted_at is null
         and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
         and not exists (
           select 1 from public.blocks b where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = c.author_uid)
             or (b.blocker_uid = c.author_uid and b.blocked_uid = bsdc.current_uid())
         )
    )
  );

-- ---------------------------------------------------------------------------
-- Legacy toggles retain their row-shaped returns. Removing a requested kind
-- preserves other kinds; choosing a new kind resets the old single-reaction
-- set. New clients use set_post_reaction for non-destructive multi-reactions.
-- ---------------------------------------------------------------------------
create or replace function public.toggle_reaction(p_post_id uuid, p_reaction bsdc_reaction)
returns table (reacted boolean, reaction bsdc_reaction, total integer)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_total integer;
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.uid = v_uid and p.status = 'active') then
    raise exception 'active member required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.posts p where p.id = p_post_id and p.status = 'published' and p.deleted_at is null
      and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
      and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = v_uid))
  ) then raise exception 'post not available' using errcode = 'P0002'; end if;

  if exists (select 1 from public.post_reactions pr where pr.post_id = p_post_id and pr.uid = v_uid and pr.reaction = p_reaction) then
    -- Removing the requested kind must not erase unrelated kinds created by a
    -- multi-reaction client. The legacy row-shaped return remains unchanged.
    delete from public.post_reactions pr
     where pr.post_id = p_post_id and pr.uid = v_uid and pr.reaction = p_reaction;
    v_total := (select count(*)::integer from public.post_reactions pr where pr.post_id = p_post_id);
    return query select false, p_reaction, v_total;
  else
    -- An old client choosing a new kind retains its historical switch behavior:
    -- replace its single-reaction set. New clients use set_post_reaction to add
    -- a kind without discarding the others.
    delete from public.post_reactions pr where pr.post_id = p_post_id and pr.uid = v_uid;
    insert into public.post_reactions (post_id, uid, reaction) values (p_post_id, v_uid, p_reaction);
    v_total := (select count(*)::integer from public.post_reactions pr where pr.post_id = p_post_id);
    return query select true, p_reaction, v_total;
  end if;
end;
$$;

create or replace function public.toggle_comment_reaction(p_comment_id uuid)
returns table (reacted boolean, total integer)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_total integer; v_reacted boolean;
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.uid = v_uid and p.status = 'active') then
    raise exception 'active member required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
     where c.id = p_comment_id and c.status = 'published' and c.deleted_at is null
       and p.status = 'published' and p.deleted_at is null
       and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
       and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = c.author_uid) or (b.blocker_uid = c.author_uid and b.blocked_uid = v_uid))
  ) then raise exception 'comment not available' using errcode = 'P0002'; end if;

  if exists (select 1 from public.comment_reactions cr where cr.comment_id = p_comment_id and cr.uid = v_uid) then
    -- The old comment control has no kind parameter and therefore toggles the
    -- member's complete legacy reaction set off. New clients use the kind-aware
    -- set_comment_reaction RPC to remove or add just one kind.
    delete from public.comment_reactions cr where cr.comment_id = p_comment_id and cr.uid = v_uid;
    v_reacted := false;
  else
    insert into public.comment_reactions (comment_id, uid, reaction) values (p_comment_id, v_uid, 'like')
    on conflict (comment_id, uid, reaction) do nothing;
    v_reacted := true;
  end if;
  perform bsdc.recount_comment_reactions(p_comment_id);
  select c.likes_count into v_total from public.comments c where c.id = p_comment_id;
  return query select v_reacted, v_total;
end;
$$;

create or replace function public.set_post_reaction(p_post_id uuid, p_reaction bsdc_reaction)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_reacted boolean;
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.uid = v_uid and p.status = 'active') then
    raise exception 'active member required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.posts p where p.id = p_post_id and p.status = 'published' and p.deleted_at is null
      and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
      and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = v_uid))
  ) then raise exception 'post not available' using errcode = 'P0002'; end if;
  if exists (select 1 from public.post_reactions pr where pr.post_id = p_post_id and pr.uid = v_uid and pr.reaction = p_reaction) then
    delete from public.post_reactions pr where pr.post_id = p_post_id and pr.uid = v_uid and pr.reaction = p_reaction;
    v_reacted := false;
  else
    insert into public.post_reactions (post_id, uid, reaction) values (p_post_id, v_uid, p_reaction)
    on conflict (post_id, uid, reaction) do nothing;
    v_reacted := true;
  end if;
  perform bsdc.recount_post_reactions(p_post_id);
  return jsonb_build_object(
    'reacted', v_reacted, 'reaction', p_reaction,
    'total', (select count(*)::integer from public.post_reactions pr where pr.post_id = p_post_id),
    'viewerReactions', coalesce((select jsonb_agg(pr.reaction::text order by pr.reaction) from public.post_reactions pr where pr.post_id = p_post_id and pr.uid = v_uid), '[]'::jsonb)
  );
end;
$$;

create or replace function public.set_comment_reaction(p_comment_id uuid, p_reaction bsdc_reaction)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_reacted boolean;
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.uid = v_uid and p.status = 'active') then
    raise exception 'active member required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
     where c.id = p_comment_id and c.status = 'published' and c.deleted_at is null
       and p.status = 'published' and p.deleted_at is null
       and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
       and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = c.author_uid) or (b.blocker_uid = c.author_uid and b.blocked_uid = v_uid))
  ) then raise exception 'comment not available' using errcode = 'P0002'; end if;
  if exists (select 1 from public.comment_reactions cr where cr.comment_id = p_comment_id and cr.uid = v_uid and cr.reaction = p_reaction) then
    delete from public.comment_reactions cr where cr.comment_id = p_comment_id and cr.uid = v_uid and cr.reaction = p_reaction;
    v_reacted := false;
  else
    insert into public.comment_reactions (comment_id, uid, reaction) values (p_comment_id, v_uid, p_reaction)
    on conflict (comment_id, uid, reaction) do nothing;
    v_reacted := true;
  end if;
  perform bsdc.recount_comment_reactions(p_comment_id);
  return jsonb_build_object(
    'reacted', v_reacted, 'reaction', p_reaction,
    'total', (select count(*)::integer from public.comment_reactions cr where cr.comment_id = p_comment_id),
    'viewerReactions', coalesce((select jsonb_agg(cr.reaction::text order by cr.reaction) from public.comment_reactions cr where cr.comment_id = p_comment_id and cr.uid = v_uid), '[]'::jsonb)
  );
end;
$$;

create or replace function public.post_reaction_summary(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if not exists (
    select 1 from public.posts p where p.id = p_post_id and p.status = 'published' and p.deleted_at is null
      and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
      and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = v_uid))
  ) then
    return null;
  end if;
  return jsonb_build_object(
    'postId', p_post_id,
    'total', (select count(*)::integer from public.post_reactions pr where pr.post_id = p_post_id),
    'counts', coalesce((select jsonb_object_agg(x.reaction, x.total) from (select pr.reaction, count(*)::integer as total from public.post_reactions pr where pr.post_id = p_post_id group by pr.reaction) x), '{}'::jsonb),
    'viewerReactions', coalesce((select jsonb_agg(pr.reaction::text order by pr.reaction) from public.post_reactions pr where pr.post_id = p_post_id and pr.uid = v_uid), '[]'::jsonb)
  );
end;
$$;

create or replace function public.comment_reaction_summary(p_comment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if not exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
     where c.id = p_comment_id and c.status = 'published' and c.deleted_at is null
       and p.status = 'published' and p.deleted_at is null
       and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
       and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = c.author_uid) or (b.blocker_uid = c.author_uid and b.blocked_uid = v_uid))
  ) then
    return null;
  end if;
  return jsonb_build_object(
    'commentId', p_comment_id,
    'total', (select count(*)::integer from public.comment_reactions cr where cr.comment_id = p_comment_id),
    'counts', coalesce((select jsonb_object_agg(x.reaction, x.total) from (select cr.reaction, count(*)::integer as total from public.comment_reactions cr where cr.comment_id = p_comment_id group by cr.reaction) x), '{}'::jsonb),
    'viewerReactions', coalesce((select jsonb_agg(cr.reaction::text order by cr.reaction) from public.comment_reactions cr where cr.comment_id = p_comment_id and cr.uid = v_uid), '[]'::jsonb)
  );
end;
$$;

-- Keep the original interaction-state RPC row-shaped for existing clients. If a
-- member has several kinds, it returns the like kind first, then lexical order;
-- the new summary RPC is the complete representation.
create or replace function public.post_interaction_state(p_post_ids uuid[])
returns table (post_id uuid, reaction bsdc_reaction, bookmarked boolean)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select p.id, pr.reaction, (b.post_id is not null) as bookmarked
    from unnest(p_post_ids) as requested(id)
    join public.posts p on p.id = requested.id
    left join lateral (
      select r.reaction from public.post_reactions r
       where r.post_id = p.id and r.uid = bsdc.current_uid()
       order by case when r.reaction = 'like' then 0 else 1 end, r.reaction limit 1
    ) pr on true
    left join public.bookmarks b on b.post_id = p.id and b.uid = bsdc.current_uid()
   where p.status = 'published' and p.deleted_at is null
     and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
     and bsdc.can_read_channel(p.channel_id)
     and not exists (
       select 1 from public.blocks b
        where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = p.author_uid)
           or (b.blocker_uid = p.author_uid and b.blocked_uid = bsdc.current_uid())
     );
$$;

-- ---------------------------------------------------------------------------
-- Reading lists are separate from bookmarks: a bookmark can belong to a
-- collection, while a reading list is the member's ordered Forem-style queue.
-- ---------------------------------------------------------------------------
create table if not exists public.reading_lists (
  uid        text not null references public.profiles(uid) on delete cascade,
  post_id    uuid not null references public.posts(id) on delete cascade,
  note       text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  primary key (uid, post_id)
);
create index if not exists reading_lists_recent_idx on public.reading_lists (uid, created_at desc);
alter table public.reading_lists enable row level security;
alter table public.reading_lists force row level security;
drop policy if exists reading_lists_own_read on public.reading_lists;
create policy reading_lists_own_read on public.reading_lists for select to authenticated using (uid = bsdc.current_uid());
drop policy if exists reading_lists_no_direct_write on public.reading_lists;
create policy reading_lists_no_direct_write on public.reading_lists for all to public using (false) with check (false);
revoke all on public.reading_lists from public, anon, authenticated;
grant select on public.reading_lists to authenticated;
grant all on public.reading_lists to service_role;

create or replace function public.toggle_reading_list(p_post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.status = 'published' and p.deleted_at is null and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)) then
    raise exception 'post not available' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.reading_lists r where r.uid = v_uid and r.post_id = p_post_id) then
    delete from public.reading_lists r where r.uid = v_uid and r.post_id = p_post_id;
    return false;
  end if;
  insert into public.reading_lists (uid, post_id) values (v_uid, p_post_id);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- JSON read model shared by article, feed, comment and SEO functions.
-- ---------------------------------------------------------------------------
create or replace function bsdc.article_json(p_id uuid, p_include_body boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_post public.posts%rowtype; v_result jsonb;
begin
  select * into v_post from public.posts p
   where p.id = p_id and p.status = 'published' and p.deleted_at is null
     and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
     and bsdc.can_read_channel(p.channel_id)
     and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = v_uid));
  if not found then return null; end if;
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'kind', p.kind::text, 'status', p.status::text,
    'visibility', p.visibility::text, 'title', p.title,
    'excerpt', p.excerpt, 'body', case when p_include_body then p.body else '' end,
    'coverUrl', p.cover_url, 'language', p.language, 'frontmatter', p.frontmatter,
    'canonicalUrl', p.canonical_url, 'publishedAt', p.published_at, 'createdAt', p.created_at,
    'updatedAt', p.updated_at, 'editedAt', p.edited_at, 'scheduledFor', p.scheduled_for,
    'readingTime', p.reading_time, 'likes', p.likes_count, 'comments', p.comments_count,
    'views', p.views_count, 'isSensitive', p.is_sensitive, 'allowComments', p.allow_comments,
    'author', jsonb_build_object('uid', a.uid, 'username', a.username, 'displayName', a.display_name, 'avatarUrl', a.avatar_url),
    'organization', case when o.id is null then null else jsonb_build_object(
      'id', o.id, 'slug', o.slug, 'name', o.name, 'summary', o.summary,
      'logoUrl', o.logo_url, 'coverUrl', o.cover_url, 'verified', o.verification = 'verified'
    ) end,
    'series', case when s.id is null then null else jsonb_build_object(
      'id', s.id, 'slug', s.slug, 'title', s.title, 'description', s.description,
      'coverUrl', s.cover_url, 'position', p.series_position
    ) end,
    'tags', coalesce((select jsonb_agg(pt.tag_slug::text order by pt.tag_slug) from public.post_tags pt where pt.post_id = p.id), '[]'::jsonb),
    'collaborators', coalesce((select jsonb_agg(jsonb_build_object(
      'uid', cp.uid, 'username', cp.username, 'displayName', cp.display_name,
      'role', c.role, 'status', c.status
    ) order by c.created_at) from public.post_collaborators c join public.profiles cp on cp.uid = c.uid where c.post_id = p.id and c.status = 'active'), '[]'::jsonb),
    'reactions', coalesce((select jsonb_object_agg(x.reaction, x.total) from (select pr.reaction, count(*)::integer as total from public.post_reactions pr where pr.post_id = p.id group by pr.reaction) x), '{}'::jsonb),
    'viewerReactions', coalesce((select jsonb_agg(pr.reaction::text order by pr.reaction) from public.post_reactions pr where pr.post_id = p.id and pr.uid = v_uid), '[]'::jsonb),
    'bookmarked', exists(select 1 from public.bookmarks b where b.post_id = p.id and b.uid = v_uid),
    'readingListed', exists(select 1 from public.reading_lists r where r.post_id = p.id and r.uid = v_uid)
  ) into v_result
    from public.posts p
    left join public.profiles a on a.uid = p.author_uid
    left join public.organizations o on o.id = p.organization_id
    left join public.article_series s on s.id = p.series_id
   where p.id = p_id;
  return v_result;
end;
$$;

create or replace function public.forem_article(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_id uuid;
begin
  select p.id into v_id from public.posts p where p.slug = p_slug and p.status = 'published' and p.deleted_at is null limit 1;
  if v_id is null then return null; end if;
  return bsdc.article_json(v_id, true);
end;
$$;

create or replace function public.forem_feed(
  p_mode text default 'relevant',
  p_limit integer default 20,
  p_tag text default null,
  p_cursor_score numeric default null,
  p_cursor_at timestamptz default null,
  p_cursor_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_mode text := lower(btrim(coalesce(p_mode, 'relevant')));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 45);
  v_tag text := bsdc.resolve_tag_alias(p_tag);
begin
  if v_mode not in ('relevant', 'latest', 'top', 'following') then raise exception 'invalid feed mode' using errcode = '22023'; end if;
  if v_mode = 'following' and v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_tag is not null and v_tag is null then return '[]'::jsonb; end if;
  return (
    with candidates as (
      select p.*,
        (p.likes_count * 2 + p.comments_count + least(p.views_count / 10, 100))::numeric as engagement,
        (p.likes_count * 2 + p.comments_count + least(p.views_count / 10, 100)
          + case when v_uid is not null and exists(select 1 from public.follows f where f.follower_uid = v_uid and f.followee_uid = p.author_uid) then 3 else 0 end
          + case when v_uid is not null and exists(select 1 from public.tag_follows tf join public.post_tags pt on pt.tag_slug = tf.tag_slug where tf.uid = v_uid and pt.post_id = p.id) then 2 else 0 end
        )::numeric as score
      from public.posts p
      where p.status = 'published' and p.deleted_at is null
        and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
        and bsdc.can_read_channel(p.channel_id)
        and not exists (select 1 from public.blocks b where (b.blocker_uid = v_uid and b.blocked_uid = p.author_uid) or (b.blocker_uid = p.author_uid and b.blocked_uid = v_uid))
        and (p_tag is null or exists(select 1 from public.post_tags pt where pt.post_id = p.id and pt.tag_slug = v_tag))
        and (v_mode <> 'following' or exists(select 1 from public.follows f where f.follower_uid = v_uid and f.followee_uid = p.author_uid))
    ), page as (
      select * from candidates c
      where (v_mode = 'latest' and (p_cursor_at is null or (c.published_at, c.id) < (p_cursor_at, p_cursor_id)))
         or (v_mode <> 'latest' and (p_cursor_score is null or c.score < p_cursor_score or (c.score = p_cursor_score and (c.published_at, c.id) < (p_cursor_at, p_cursor_id))))
      order by case when v_mode = 'latest' then c.published_at end desc nulls last,
               case when v_mode <> 'latest' then c.score end desc,
               c.published_at desc nulls last, c.id desc
      limit v_limit
    )
    select coalesce(jsonb_agg(
      jsonb_set(coalesce(bsdc.article_json(page.id, false), '{}'::jsonb), '{rankingScore}', to_jsonb(page.score), true)
      order by case when v_mode = 'latest' then page.published_at end desc nulls last,
               case when v_mode <> 'latest' then page.score end desc,
               page.published_at desc nulls last, page.id desc
    ), '[]'::jsonb)
    from page
  );
end;
$$;

create or replace function public.my_reading_list(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(bsdc.article_json(x.post_id, false) order by x.created_at desc)
      from (
        select r.post_id, r.created_at from public.reading_lists r where r.uid = v_uid
        order by r.created_at desc limit least(greatest(p_limit, 1), 100)
      ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function bsdc.comment_json(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_result jsonb;
begin
  if not exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
     where c.id = p_id and c.status = 'published' and c.deleted_at is null
       and p.status = 'published' and p.deleted_at is null
       and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)
  ) then return null; end if;
  select jsonb_build_object(
    'id', c.id, 'postId', c.post_id, 'parentId', c.parent_id, 'rootId', c.root_id,
    'depth', c.depth, 'body', c.body, 'status', c.status::text,
    'likes', c.likes_count, 'replies', c.replies_count, 'isAnswer', c.is_answer,
    'createdAt', c.created_at, 'updatedAt', c.updated_at, 'editedAt', c.edited_at,
    'author', jsonb_build_object('uid', a.uid, 'username', a.username, 'displayName', a.display_name, 'avatarUrl', a.avatar_url),
    'image', case when c.image_url = '' then null else jsonb_build_object('url', c.image_url, 'thumbUrl', c.image_thumb_url, 'alt', c.image_alt, 'width', c.image_width, 'height', c.image_height) end,
    'viewerReactions', coalesce((select jsonb_agg(cr.reaction::text order by cr.reaction) from public.comment_reactions cr where cr.comment_id = c.id and cr.uid = v_uid), '[]'::jsonb)
  ) into v_result
    from public.comments c left join public.profiles a on a.uid = c.author_uid where c.id = p_id;
  return v_result;
end;
$$;

create or replace function public.forem_comments(p_post_id uuid, p_limit integer default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.status = 'published' and p.deleted_at is null and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)) then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(bsdc.comment_json(x.id) order by x.created_at, x.id)
      from (
        select c.id, c.created_at from public.comments c
         where c.post_id = p_post_id and c.status = 'published' and c.deleted_at is null
         order by c.created_at, c.id limit least(greatest(p_limit, 1), 500)
      ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_threaded_comment(
  p_post_id uuid,
  p_parent_id uuid default null,
  p_body text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_id uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 4000 then raise exception 'invalid comment body' using errcode = '22023'; end if;
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.status = 'published' and p.deleted_at is null and p.allow_comments and bsdc.can_read_post(p.author_uid, p.status, p.visibility) and bsdc.can_read_channel(p.channel_id)) then
    raise exception 'post not available' using errcode = 'P0002';
  end if;
  if p_parent_id is not null and not exists (select 1 from public.comments c where c.id = p_parent_id and c.post_id = p_post_id and c.status = 'published' and c.deleted_at is null) then
    raise exception 'parent comment not available' using errcode = 'P0002';
  end if;
  insert into public.comments (id, post_id, author_uid, parent_id, body)
  values (v_id, p_post_id, v_uid, p_parent_id, btrim(p_body));
  return bsdc.comment_json(v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Organization and series reads. Writes remain in 0219 and are permission
-- checked there; these routines only expose active public catalogs.
-- ---------------------------------------------------------------------------
create or replace function public.forem_organizations(p_query text default '', p_limit integer default 24)
returns jsonb
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'slug', x.slug, 'name', x.name, 'summary', x.summary,
    'logoUrl', x.logo_url, 'coverUrl', x.cover_url, 'location', x.location,
    'verified', x.verification = 'verified', 'members', x.members_count,
    'followers', x.followers_count, 'articles', x.articles_count
  ) order by x.created_at desc), '[]'::jsonb)
    from (
      select o.* from public.organizations o
       where o.status = 'active'
         and (coalesce(p_query, '') = '' or o.name ilike '%' || btrim(p_query) || '%' or o.summary ilike '%' || btrim(p_query) || '%')
       order by o.created_at desc limit least(greatest(p_limit, 1), 50)
    ) x;
$$;

create or replace function public.forem_organization(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_org public.organizations%rowtype; v_result jsonb;
begin
  select * into v_org from public.organizations o where o.slug = p_slug and o.status = 'active';
  if not found then return null; end if;
  select jsonb_build_object(
    'id', o.id, 'slug', o.slug, 'name', o.name, 'summary', o.summary,
    'description', o.description, 'url', o.url, 'logoUrl', o.logo_url,
    'coverUrl', o.cover_url, 'location', o.location, 'verified', o.verification = 'verified',
    'membersCount', o.members_count, 'followersCount', o.followers_count,
    'viewerFollowing', exists(select 1 from public.organization_followers f where f.organization_id = o.id and f.uid = v_uid),
    'viewerMember', exists(select 1 from public.organization_memberships m where m.organization_id = o.id and m.uid = v_uid and m.status = 'approved'),
    'members', coalesce((select jsonb_agg(jsonb_build_object('uid', x.uid, 'username', x.username, 'displayName', x.display_name, 'avatarUrl', x.avatar_url, 'role', x.role) order by x.created_at) from (select m.role, m.created_at, p.uid, p.username, p.display_name, p.avatar_url from public.organization_memberships m join public.profiles p on p.uid = m.uid where m.organization_id = o.id and m.status = 'approved' order by m.created_at limit 50) x), '[]'::jsonb),
    'articles', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'slug', x.slug, 'title', x.title, 'excerpt', x.excerpt, 'coverUrl', x.cover_url, 'publishedAt', x.published_at) order by x.published_at desc) from (select p.id, p.slug, p.title, p.excerpt, p.cover_url, p.published_at from public.posts p where p.organization_id = o.id and p.status = 'published' and p.deleted_at is null order by p.published_at desc limit 20) x), '[]'::jsonb)
  ) into v_result from public.organizations o where o.id = v_org.id;
  return v_result;
end;
$$;

create or replace function public.forem_series(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_org record;
begin
  select s.*, p.uid as owner_username, p.display_name as owner_name into v_org
    from public.article_series s left join public.profiles p on p.uid = s.owner_uid where s.slug = p_slug;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', v_org.id, 'slug', v_org.slug, 'title', v_org.title,
    'description', v_org.description, 'coverUrl', v_org.cover_url,
    'owner', jsonb_build_object('uid', v_org.owner_uid, 'username', v_org.owner_username, 'displayName', v_org.owner_name),
    'articles', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'slug', p.slug, 'title', p.title, 'excerpt', p.excerpt, 'position', p.series_position, 'publishedAt', p.published_at) order by p.series_position, p.published_at) from public.posts p where p.series_id = v_org.id and p.status = 'published' and p.deleted_at is null), '[]'::jsonb)
  );
end;
$$;

-- Reaction keys are immutable after insertion. Existing clients may change a
-- reaction kind or timestamp, but cannot move another member's row or retarget
-- it to a different post/comment by updating the key columns.
revoke update on public.post_reactions from authenticated;
grant update (reaction, created_at) on public.post_reactions to authenticated;
revoke update on public.comment_reactions from authenticated;
grant update (reaction, created_at) on public.comment_reactions to authenticated;

-- ---------------------------------------------------------------------------
-- Grants. Reads are anonymous-safe only because each routine repeats the RLS
-- visibility predicates. Writes require a verified subject in the function.
-- ---------------------------------------------------------------------------
revoke all on function public.toggle_reaction(uuid, bsdc_reaction) from public, anon;
revoke all on function public.toggle_comment_reaction(uuid) from public, anon;
revoke all on function public.set_post_reaction(uuid, bsdc_reaction) from public, anon;
revoke all on function public.set_comment_reaction(uuid, bsdc_reaction) from public, anon;
revoke all on function public.toggle_reading_list(uuid) from public, anon;
revoke all on function public.my_reading_list(integer) from public, anon;
revoke all on function public.create_threaded_comment(uuid, uuid, text) from public, anon;
revoke all on function public.my_scheduled_articles(integer) from public, anon;

grant execute on function public.toggle_reaction(uuid, bsdc_reaction) to authenticated;
grant execute on function public.toggle_comment_reaction(uuid) to authenticated;
grant execute on function public.set_post_reaction(uuid, bsdc_reaction) to authenticated;
grant execute on function public.set_comment_reaction(uuid, bsdc_reaction) to authenticated;
grant execute on function public.toggle_reading_list(uuid) to authenticated;
grant execute on function public.my_reading_list(integer) to authenticated;
grant execute on function public.create_threaded_comment(uuid, uuid, text) to authenticated;
grant execute on function public.my_scheduled_articles(integer) to authenticated;

revoke all on function public.post_reaction_summary(uuid) from public;
revoke all on function public.comment_reaction_summary(uuid) from public;
revoke all on function public.forem_article(text) from public;
revoke all on function public.forem_feed(text, integer, text, numeric, timestamptz, uuid) from public;
revoke all on function public.forem_comments(uuid, integer) from public;
revoke all on function public.forem_organizations(text, integer) from public;
revoke all on function public.forem_organization(text) from public;
revoke all on function public.forem_series(text) from public;
grant execute on function public.post_reaction_summary(uuid) to anon, authenticated, service_role;
grant execute on function public.comment_reaction_summary(uuid) to anon, authenticated, service_role;
grant execute on function public.forem_article(text) to anon, authenticated, service_role;
grant execute on function public.forem_feed(text, integer, text, numeric, timestamptz, uuid) to anon, authenticated, service_role;
grant execute on function public.forem_comments(uuid, integer) to anon, authenticated, service_role;
grant execute on function public.forem_organizations(text, integer) to anon, authenticated, service_role;
grant execute on function public.forem_organization(text) to anon, authenticated, service_role;
grant execute on function public.forem_series(text) to anon, authenticated, service_role;

revoke all on function public.post_interaction_state(uuid[]) from public;
grant execute on function public.post_interaction_state(uuid[]) to anon, authenticated, service_role;
revoke all on function bsdc.article_json(uuid, boolean) from public;
revoke all on function bsdc.comment_json(uuid) from public;
revoke all on function bsdc.recount_post_reactions(uuid) from public;
revoke all on function bsdc.recount_comment_reactions(uuid) from public;
