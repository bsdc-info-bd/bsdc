-- ---------------------------------------------------------------------------
-- 0214 — cross-platform comment permalinks and channel-safe visibility
--
-- The first cross-platform phase needs three things from the database:
--   * a comment URL must resolve to the same public post/channel as the post;
--   * profile comment lists must never expose a private room through an embed;
--   * crawlers need the same comment metadata and sitemap entries as the app.
-- Reading streaks and messenger presence are intentionally not part of this
-- migration; they have their own later, stateful phase.
-- ---------------------------------------------------------------------------

set search_path = public, bsdc, extensions, pg_temp;

-- Keep the comment read policy in step with posts_read_visible.  In particular,
-- a public post in a private group must not make its comments public merely
-- because the comment itself has no channel_id column.
drop policy if exists comments_read_visible on public.comments;
create policy comments_read_visible on public.comments
  for select using (
    (
      (
        deleted_at is null
        and status = 'published'
        and exists (
          select 1 from public.posts p
          where p.id = post_id
            and p.status <> 'removed'
            and p.deleted_at is null
            and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
            and bsdc.can_read_channel(p.channel_id)
        )
      )
      or (
        deleted_at is not null
        and status <> 'removed'
        and (
          author_uid = bsdc.current_uid()
          or exists (
            select 1 from public.posts p
            where p.id = post_id
              and p.author_uid = bsdc.current_uid()
          )
        )
      )
    )
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = author_uid)
         or (b.blocker_uid = author_uid and b.blocked_uid = bsdc.current_uid())
    )
  );

-- ---------------------------------------------------------------------------
-- Comment metadata for the edge.  This is a separate lookup rather than a
-- rewrite of seo_for_path: existing overrides, achievement pages and every
-- other record keep their current behaviour byte for byte.
-- ---------------------------------------------------------------------------

create or replace function public.comment_seo_for_path(p_path text)
returns table(
  path text,
  title text,
  description text,
  image_url text,
  canonical text,
  robots text,
  source text,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_path text := bsdc.normalise_path(p_path);
  v_parts text[] := string_to_array(v_path, '/');
  v_slug text;
  v_comment uuid;
  v_body text;
  v_created timestamptz;
  v_updated timestamptz;
  v_status text;
  v_deleted timestamptz;
  v_title text;
  v_excerpt text;
  v_cover_url text;
  v_post_status text;
  v_visibility text;
  v_post_deleted timestamptz;
  v_channel_id uuid;
  v_author_name text;
  v_public_ok boolean := false;
begin
  if v_path is null or array_length(v_parts, 1) <> 5
     or v_parts[1] <> '' or v_parts[2] <> 'p' or v_parts[4] <> 'comments' then
    return query select v_path, 'Not found — BSDC', 'This comment does not exist.',
      '/og/og-image.png'::text, v_path, 'noindex'::text, 'missing'::text, null::timestamptz;
    return;
  end if;

  v_slug := v_parts[3];
  begin
    v_comment := v_parts[5]::uuid;
  exception when others then
    return query select v_path, 'Not found — BSDC', 'This comment does not exist.',
      '/og/og-image.png'::text, v_path, 'noindex'::text, 'missing'::text, null::timestamptz;
    return;
  end;

  select c.body, c.created_at, c.updated_at, c.status::text, c.deleted_at,
         p.title, p.excerpt, p.cover_url, p.status::text, p.visibility::text,
         p.deleted_at, p.channel_id, pr.display_name
    into v_body, v_created, v_updated, v_status, v_deleted,
         v_title, v_excerpt, v_cover_url, v_post_status, v_visibility,
         v_post_deleted, v_channel_id, v_author_name
    from public.comments c
    join public.posts p on p.id = c.post_id
    left join public.profiles pr on pr.uid = c.author_uid
   where c.id = v_comment and p.slug = v_slug
   limit 1;

  if not found or v_status <> 'published' or v_deleted is not null then
    return query select v_path, 'Not found — BSDC', 'This comment does not exist.',
      '/og/og-image.png'::text, v_path, 'noindex'::text, 'missing'::text, null::timestamptz;
    return;
  end if;

  v_public_ok := v_post_status = 'published'
    and v_visibility = 'public'
    and v_post_deleted is null
    and (
      v_channel_id is null
      or exists (
        select 1 from public.channels ch
        join public.groups g on g.id = ch.group_id
        where ch.id = v_channel_id
          and g.privacy = 'public' and not g.is_archived
      )
    );

  return query select
    v_path,
    case when v_public_ok then
      bsdc.clip_text(coalesce(nullif(v_author_name, ''), 'Member'), 40) ||
      ' on ' || bsdc.clip_text(coalesce(nullif(v_title, ''), v_excerpt, 'Post'), 40) ||
      ' — BSDC'
      else 'Comment — BSDC' end,
    case when v_public_ok then bsdc.clip_text(v_body, 155)
      else 'This comment is not public.' end,
    case when v_public_ok and coalesce(v_cover_url, '') <> ''
      then v_cover_url else '/og/og-image.png' end,
    v_path,
    case when v_public_ok then 'index' else 'noindex' end,
    'comment'::text,
    coalesce(v_updated, v_created);
end;
$$;

revoke all on function public.comment_seo_for_path(text) from public;
grant execute on function public.comment_seo_for_path(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Comment sitemap section.  The edge calls these only for the comments
-- section; the existing sitemap functions remain unchanged for all others.
-- ---------------------------------------------------------------------------

create or replace function public.comment_sitemap_urls(
  p_page integer default 1,
  p_size integer default 1000
)
returns table(loc text, lastmod timestamptz, changefreq text, priority numeric)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with page as (
    select greatest(1, coalesce(p_page, 1)) as n,
           least(5000, greatest(1, coalesce(p_size, 1000))) as size
  )
  select '/p/' || p.slug || '/comments/' || c.id as loc,
         greatest(c.updated_at, c.created_at) as lastmod,
         'weekly'::text as changefreq,
         0.6::numeric as priority
    from public.comments c
    join public.posts p on p.id = c.post_id
   where c.status = 'published' and c.deleted_at is null
     and p.status = 'published' and p.visibility = 'public' and p.deleted_at is null
     and (p.channel_id is null or exists (
       select 1 from public.channels ch join public.groups g on g.id = ch.group_id
       where ch.id = p.channel_id and g.privacy = 'public' and not g.is_archived
     ))
   order by lastmod desc, loc
   offset (select (n - 1) * size from page)
   limit (select size from page);
$$;

create or replace function public.comment_sitemap_sections(p_size integer default 1000)
returns table(section text, urls integer, pages integer, lastmod timestamptz)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with visible as (
    select c.id, greatest(c.updated_at, c.created_at) as activity_lastmod
      from public.comments c
      join public.posts p on p.id = c.post_id
     where c.status = 'published' and c.deleted_at is null
       and p.status = 'published' and p.visibility = 'public' and p.deleted_at is null
       and (p.channel_id is null or exists (
         select 1 from public.channels ch join public.groups g on g.id = ch.group_id
         where ch.id = p.channel_id and g.privacy = 'public' and not g.is_archived
       ))
  ), counted as (
    select count(*)::integer as url_count, max(activity_lastmod) as max_lastmod from visible
  )
  select 'comments'::text, url_count,
         greatest(1, ceil(url_count::numeric / least(5000, greatest(1, coalesce(p_size, 1000))))::integer),
         max_lastmod
    from counted
   where url_count > 0;
$$;

revoke all on function public.comment_sitemap_urls(integer, integer) from public;
revoke all on function public.comment_sitemap_sections(integer) from public;
grant execute on function public.comment_sitemap_urls(integer, integer) to anon, authenticated;
grant execute on function public.comment_sitemap_sections(integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reactions use the same visibility boundary as the comment reads.
--
-- `toggle_comment_reaction` is security definer, so the comments RLS policy does
-- not protect it: without an explicit check a caller who guesses a comment id
-- could react to a private room, a draft, or a row in the recovery bin. Keep
-- the old toggle shape, but refuse a target that is not publicly/room visible.
-- The parent predicates intentionally mirror comments_read_visible rather than
-- requiring a public channel; a member of a private room may still use the
-- reaction on a comment they are allowed to read there.
-- ---------------------------------------------------------------------------

create or replace function public.toggle_comment_reaction(p_comment_id uuid)
returns table (reacted boolean, total integer)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid   text := bsdc.current_uid();
  v_total integer;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.comments c
    join public.posts p on p.id = c.post_id
   where c.id = p_comment_id
     and c.status = 'published'
     and c.deleted_at is null
     and p.status <> 'removed'
     and p.deleted_at is null
     and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
     and bsdc.can_read_channel(p.channel_id)
     and not exists (
       select 1 from public.blocks b
       where (b.blocker_uid = v_uid and b.blocked_uid = c.author_uid)
          or (b.blocker_uid = c.author_uid and b.blocked_uid = v_uid)
     )
  ) then
    raise exception 'comment not available' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.comment_reactions cr
    where cr.comment_id = p_comment_id and cr.uid = v_uid
  ) then
    delete from public.comment_reactions cr
      where cr.comment_id = p_comment_id and cr.uid = v_uid;
    select c.likes_count into v_total from public.comments c where c.id = p_comment_id;
    return query select false, v_total;
  else
    insert into public.comment_reactions (comment_id, uid)
      values (p_comment_id, v_uid)
      on conflict (comment_id, uid) do nothing;
    select c.likes_count into v_total from public.comments c where c.id = p_comment_id;
    return query select true, v_total;
  end if;
end;
$$;

-- Reaction rows are not a second public comments feed. A member can always
-- read their own reaction; everybody else can read reactions only when the
-- target comment is published, non-trashed, and visible under the same parent
-- and block rules. This also keeps trashed recovery from exposing other
-- members' reaction activity.
drop policy if exists comment_reactions_read on public.comment_reactions;
create policy comment_reactions_read on public.comment_reactions
  for select using (
    uid = bsdc.current_uid()
    or exists (
      select 1
      from public.comments c
      join public.posts p on p.id = c.post_id
     where c.id = comment_id
       and c.status = 'published'
       and c.deleted_at is null
       and p.status <> 'removed'
       and p.deleted_at is null
       and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
       and bsdc.can_read_channel(p.channel_id)
       and not exists (
         select 1 from public.blocks b
         where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = c.author_uid)
            or (b.blocker_uid = c.author_uid and b.blocked_uid = bsdc.current_uid())
       )
    )
  );
