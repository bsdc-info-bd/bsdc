-- 0234 — feed_candidates gains a composite keyset cursor (published_at, id).
--
-- The home feed paginates by `published_at < p_before` alone (0005/0050/0129).
-- Timestamps tie constantly — imports, scheduled posts, same-second publishes —
-- and a tie straddling a page boundary is either duplicated on the next page
-- (clients dedupe it away, wasting a slot) or skipped entirely. The cursor
-- becomes the pair (sort instant, post id), compared as a row value against
-- the same pair in ORDER BY, so pages partition the feed exactly: no repeats,
-- no gaps, at any page size, on either client.
--
-- The sort key is coalesce(published_at, created_at) — in the filter, the
-- ORDER BY and the new index alike. Published rows always carry published_at
-- (posts_published_has_timestamp), so the coalesce is defensive: it gives any
-- legacy null-published row a defined position instead of letting it fall out
-- of every `published_at < cursor` comparison. The OUT column published_at
-- carries that same instant, which is what both clients already treat as the
-- post's feed timestamp.
--
-- Signature change, so the old (integer, timestamptz) overload is dropped
-- first (create-or-replace cannot change arguments), following the 0129
-- precedent. The new signature itself is CREATE OR REPLACE so the file is
-- replay-safe under the apply-twice proofs (Database + Undal CI) — a plain
-- CREATE FUNCTION passes a single apply and fails the second. Grants match
-- 0129 exactly. channel_feed keeps its p_before cursor — channel pages are
-- small and were not part of this change.

drop function if exists public.feed_candidates(integer, timestamptz);

create or replace function public.feed_candidates(
  p_limit integer default 60,
  p_before_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  post_id uuid, author_uid text, published_at timestamptz,
  likes_count integer, comments_count integer, views_count integer,
  language text, is_sensitive boolean, kind bsdc_post_kind,
  author_followed boolean, affinity real, already_seen boolean, tags text[],
  channel_id uuid, channel_name text, channel_slug text,
  group_slug text, group_name text
)
language sql
stable
set search_path = public, bsdc, extensions, pg_temp
as $$
  select
    p.id,
    p.author_uid,
    coalesce(p.published_at, p.created_at),
    p.likes_count,
    p.comments_count,
    p.views_count,
    p.language,
    p.is_sensitive,
    p.kind,
    exists (
      select 1 from public.follows f
      where f.follower_uid = bsdc.current_uid() and f.followee_uid = p.author_uid
    ) as author_followed,
    coalesce((
      select sum(ta.score)
      from public.topic_affinity ta
      join public.post_tags pt on pt.tag_slug = ta.tag_slug
      where ta.uid = bsdc.current_uid() and pt.post_id = p.id
    ), 0)::real as affinity,
    exists (
      select 1 from public.feed_seen s
      where s.uid = bsdc.current_uid() and s.post_id = p.id
    ) as already_seen,
    coalesce(array(
      select pt.tag_slug::text from public.post_tags pt where pt.post_id = p.id
    ), '{}') as tags,
    p.channel_id,
    c.name,
    c.slug::text,
    g.slug::text,
    g.name
  from public.posts p
  left join public.channels c on c.id = p.channel_id
  left join public.groups g on g.id = c.group_id
  where p.status = 'published'
    and p.deleted_at is null
    and (
      p_before_at is null
      or p_before_id is null
      or (coalesce(p.published_at, p.created_at), p.id) < (p_before_at, p_before_id)
    )
    and (p.channel_id is null or bsdc.can_read_channel(p.channel_id))
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = p.author_uid)
         or (b.blocker_uid = p.author_uid and b.blocked_uid = bsdc.current_uid())
    )
  order by coalesce(p.published_at, p.created_at) desc, p.id desc
  limit least(greatest(p_limit, 1), 120);
$$;

revoke all on function public.feed_candidates(integer, timestamptz, uuid) from public;
grant execute on function public.feed_candidates(integer, timestamptz, uuid) to anon, authenticated;

comment on function public.feed_candidates(integer, timestamptz, uuid) is
  'Feed stage one: the newest readable published posts below an optional (published_at, id) keyset cursor, newest first. The composite cursor (0234) partitions pages exactly across timestamp ties; the sort instant is coalesce(published_at, created_at) everywhere — filter, order, index and OUT column.';

-- The old cursor had no index of its own (posts_kind_idx leads with kind), so
-- every page was a sort. This expression index matches the ORDER BY exactly
-- under the same partial predicate the query carries.
create index if not exists posts_feed_cursor_idx
  on public.posts (coalesce(published_at, created_at) desc, id desc)
  where status = 'published' and deleted_at is null;
