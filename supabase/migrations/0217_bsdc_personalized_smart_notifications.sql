-- 0217 — personalized, rate-limited smart recommendations.
--
-- The push Worker proposes content; this migration remains the authority for
-- visibility, blocks, preferences, deduplication and the per-member daily cap.
-- Recommendations are ordinary notification rows, so the existing Web Push,
-- FCM, digest, receipt and deep-link paths remain the only delivery transports.

set search_path = public, bsdc, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- Member controls. Every eligible member has a target of at least five items
-- per local day (default five). The morning
-- planner reserves two slots for instant high-relevance alerts; the evening
-- planner fills whatever remains with relevant or general readable activity.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists smart_notifications_enabled boolean not null default true,
  add column if not exists smart_daily_target integer not null default 5,
  add column if not exists smart_fallback_enabled boolean not null default true;

do $$
begin
  -- The product requirement is a target of at least five per eligible member.
  -- Replace the draft constraint as well as creating it so a replay cannot
  -- silently leave the old lower bound in place.
  alter table public.profiles
    drop constraint if exists profiles_smart_daily_target_chk;
  alter table public.profiles
    add constraint profiles_smart_daily_target_chk
    check (smart_daily_target between 5 and 20);
end
$$;

-- A private ledger makes the cap and deduplication survive notification deletion
-- and make retries harmless. It is never exposed through PostgREST or RLS.
create table if not exists bsdc.smart_recommendation_log (
  uid          text not null references public.profiles (uid) on delete cascade,
  content_kind text not null check (content_kind in ('post', 'comment', 'job')),
  content_id   uuid not null,
  local_date   date not null,
  score        numeric not null check (score >= 0 and score <= 100),
  source       text not null check (source in ('instant', 'daily')),
  created_at   timestamptz not null default now(),
  primary key (uid, content_kind, content_id)
);
create index if not exists smart_recommendation_log_day_idx
  on bsdc.smart_recommendation_log (uid, local_date);
create index if not exists smart_recommendation_log_content_idx
  on bsdc.smart_recommendation_log (content_kind, content_id);
alter table bsdc.smart_recommendation_log enable row level security;
revoke all on bsdc.smart_recommendation_log from public, anon, authenticated;

-- A separate completion ledger makes a boundary retry safe. The Worker marks a
-- member only after its commit batch has no rejected items; a failed page stays
-- eligible for the surviving shard or the next five-minute pass. This table is
-- private like the recommendation ledger and is never exposed through RLS.
create table if not exists bsdc.smart_daily_plan_completion (
  uid          text not null references public.profiles (uid) on delete cascade,
  local_date   date not null,
  boundary     smallint not null check (boundary in (6, 20)),
  completed_at timestamptz not null default now(),
  primary key (uid, local_date, boundary)
);
alter table bsdc.smart_daily_plan_completion enable row level security;
revoke all on bsdc.smart_daily_plan_completion from public, anon, authenticated;

-- A due row is registered as pending when the scan first returns it. The
-- Worker marks it complete only after its candidate and commit RPCs finish.
-- Pending rows remain eligible after the ten-minute discovery overlap; a
-- failed run therefore cannot strand older backlog behind a moving window.
create table if not exists bsdc.smart_due_scan_log (
  content_kind text not null check (content_kind in ('post', 'comment', 'job')),
  content_id   uuid not null,
  published_at timestamptz not null,
  scanned_at   timestamptz not null default now(),
  completed_at timestamptz,
  primary key (content_kind, content_id, published_at)
);
create index if not exists smart_due_scan_pending_idx
  on bsdc.smart_due_scan_log (content_kind, content_id)
  where completed_at is null;
alter table bsdc.smart_due_scan_log enable row level security;
revoke all on bsdc.smart_due_scan_log from public, anon, authenticated;

-- Empty-wake-up delivery receipts are marked before the service worker asks
-- for content, so they must not double as content-read receipts. Keep a
-- separate per-device read ledger for the legacy content endpoint.
create table if not exists bsdc.push_content_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  endpoint        text not null references public.push_subscriptions(endpoint) on delete cascade,
  read_at         timestamptz not null default now(),
  primary key (notification_id, endpoint)
);
create index if not exists push_content_reads_endpoint_idx
  on bsdc.push_content_reads (endpoint, notification_id);
alter table bsdc.push_content_reads enable row level security;
revoke all on bsdc.push_content_reads from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- One public-content catalog shared by candidate selection and commit checks.
-- Private/followers-only posts, private channels, trashed rows and expired or
-- closed jobs never enter the recommendation pipeline. This is deliberately
-- narrower than the general feed: recommendations must not leak a room that a
-- member cannot read.
-- ---------------------------------------------------------------------------
create or replace function bsdc.smart_content_catalog()
returns table (
  content_kind text,
  content_id uuid,
  actor_uid text,
  post_id uuid,
  comment_id uuid,
  title text,
  body text,
  language text,
  is_sensitive boolean,
  tags text[],
  target_url text,
  published_at timestamptz
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with post_rows as (
    select
      'post'::text as content_kind,
      p.id as content_id,
      p.author_uid as actor_uid,
      p.id as post_id,
      null::uuid as comment_id,
      left(p.title, 240) as title,
      left(p.body, 4000) as body,
      p.language as language,
      p.is_sensitive as is_sensitive,
      coalesce((
        select array_agg(pt.tag_slug::text order by pt.tag_slug)
        from public.post_tags pt where pt.post_id = p.id
      ), '{}'::text[]) as tags,
      '/p/' || p.slug::text as target_url,
      coalesce(p.published_at, p.created_at) as published_at
    from public.posts p
    where p.status = 'published'
      and p.visibility = 'public'
      and p.deleted_at is null
      and coalesce(p.published_at, p.created_at) <= now()
      and (
        p.channel_id is null or exists (
          select 1
          from public.channels ch
          join public.groups g on g.id = ch.group_id
          where ch.id = p.channel_id
            and g.privacy = 'public'
            and not g.is_archived
        )
      )
  ), comment_rows as (
    select
      'comment'::text as content_kind,
      c.id as content_id,
      c.author_uid as actor_uid,
      p.id as post_id,
      c.id as comment_id,
      left(p.title, 240) as title,
      left(c.body, 4000) as body,
      p.language as language,
      p.is_sensitive as is_sensitive,
      coalesce((
        select array_agg(pt.tag_slug::text order by pt.tag_slug)
        from public.post_tags pt where pt.post_id = p.id
      ), '{}'::text[]) as tags,
      '/p/' || p.slug::text || '/comments/' || c.id::text as target_url,
      c.created_at as published_at
    from public.comments c
    join public.posts p on p.id = c.post_id
    where c.status = 'published'
      and c.deleted_at is null
      and c.created_at <= now()
      and p.status = 'published'
      and p.visibility = 'public'
      and p.deleted_at is null
      and coalesce(p.published_at, p.created_at) <= now()
      and (
        p.channel_id is null or exists (
          select 1
          from public.channels ch
          join public.groups g on g.id = ch.group_id
          where ch.id = p.channel_id
            and g.privacy = 'public'
            and not g.is_archived
        )
      )
  ), job_rows as (
    select
      'job'::text as content_kind,
      j.id as content_id,
      j.poster_uid as actor_uid,
      null::uuid as post_id,
      null::uuid as comment_id,
      left(j.title, 240) as title,
      left(j.description, 4000) as body,
      ''::text as language,
      false as is_sensitive,
      j.skills as tags,
      '/jobs/' || j.slug::text as target_url,
      coalesce(j.published_at, j.created_at) as published_at
    from public.jobs j
    where j.status = 'open'
      and coalesce(j.published_at, j.created_at) <= now()
      and (j.expires_at is null or j.expires_at > now())
  )
  select * from post_rows
  union all
  select * from comment_rows
  union all
  select * from job_rows;
$$;
revoke all on function bsdc.smart_content_catalog() from public, anon, authenticated;
grant execute on function bsdc.smart_content_catalog() to service_role;

-- ---------------------------------------------------------------------------
-- A member's daily catalog is paged by content, not by an arbitrary 40-item
-- cutoff. The cursor is (published_at DESC, content_kind ASC, content_id ASC).
-- Both the first daily page and every later page use this function, so fallback
-- can only be chosen after the Worker has seen every eligible relevant item.
-- ---------------------------------------------------------------------------
create or replace function bsdc.smart_member_content(
  p_uid text,
  p_at timestamptz default now(),
  p_after jsonb default null,
  p_limit integer default 40
)
returns table (
  content_kind text,
  content_id uuid,
  actor_uid text,
  post_id uuid,
  comment_id uuid,
  title text,
  body text,
  language text,
  is_sensitive boolean,
  tags text[],
  target_url text,
  published_at timestamptz
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with member as (
    select
      pr.uid,
      pr.language,
      coalesce(fp.muted_tags, '{}'::text[]) as muted_tags,
      coalesce(fp.languages, array[pr.language]) as languages,
      coalesce(fp.show_sensitive, false) as show_sensitive
    from public.profiles pr
    left join public.feed_preferences fp on fp.uid = pr.uid
   where pr.uid = p_uid
     and pr.status = 'active'
     and pr.smart_notifications_enabled
     and pr.notification_digest_mode <> 'off'
  ), cursor as (
    select
      case
        when p_after is null or jsonb_typeof(p_after) = 'null' then null
        else (p_after ->> 'published_at')::timestamptz
      end as published_at,
      case
        when p_after is null or jsonb_typeof(p_after) = 'null' then null
        else p_after ->> 'content_kind'
      end as content_kind,
      case
        when p_after is null or jsonb_typeof(p_after) = 'null' then null
        else (p_after ->> 'content_id')::uuid
      end as content_id
  )
  select c.*
  from bsdc.smart_content_catalog() c
  cross join member m
  cross join cursor cur
  where c.actor_uid <> m.uid
    and c.published_at <= coalesce(p_at, now())
    and c.published_at >= coalesce(p_at, now()) - interval '45 days'
    and (not c.is_sensitive or m.show_sensitive)
    and not (coalesce(c.tags, '{}'::text[]) && m.muted_tags)
    and (
      c.language = ''
      or c.language = m.language
      or c.language = any (m.languages)
    )
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_uid = m.uid and b.blocked_uid = c.actor_uid)
         or (b.blocker_uid = c.actor_uid and b.blocked_uid = m.uid)
    )
    and (
      c.content_kind <> 'comment'
      or coalesce(bsdc.notification_allowed(m.uid, 'comment'::bsdc_notification_kind), true)
    )
    and (
      c.content_kind <> 'post'
      or not exists (
        select 1 from public.follows f
        where f.follower_uid = m.uid and f.followee_uid = c.actor_uid
      )
      or coalesce(bsdc.notification_allowed(m.uid, 'post_published'::bsdc_notification_kind), true)
    )
    and not exists (
      select 1 from bsdc.smart_recommendation_log l
      where l.uid = m.uid and l.content_kind = c.content_kind and l.content_id = c.content_id
    )
    and not exists (
      select 1 from public.notifications n
      where n.uid = m.uid
        and (
          n.subject_key = 'smart:' || c.content_kind || ':' || c.content_id::text
          or (
            c.content_kind in ('post', 'comment')
            and n.kind = case c.content_kind
              when 'post' then 'post_published'::bsdc_notification_kind
              else 'comment'::bsdc_notification_kind
            end
            and n.actor_uid = c.actor_uid
            and n.post_id is not distinct from c.post_id
            and n.comment_id is not distinct from c.comment_id
          )
        )
    )
    and (
      cur.published_at is null
      or c.published_at < cur.published_at
      or (
        c.published_at = cur.published_at
        and (c.content_kind, c.content_id) > (cur.content_kind, cur.content_id)
      )
    )
  order by c.published_at desc, c.content_kind asc, c.content_id asc
  limit least(40, greatest(1, coalesce(p_limit, 40)));
$$;
revoke all on function bsdc.smart_member_content(text, timestamptz, jsonb, integer) from public, anon, authenticated;
grant execute on function bsdc.smart_member_content(text, timestamptz, jsonb, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Instant candidates. The secret check is the only caller gate; the row set is
-- bounded and contains only active, non-blocked recipients and public content.
-- The push Worker performs deterministic skill/interest scoring on these signals.
-- ---------------------------------------------------------------------------
create or replace function public.personalization_instant_candidates(
  p_secret text,
  p_kind text,
  p_id uuid
)
returns table (
  uid text,
  profile_language text,
  skills text[],
  interests text[],
  muted_tags text[],
  languages text[],
  show_sensitive boolean,
  affinity jsonb,
  followed_tags text[],
  followed_authors text[],
  content_kind text,
  content_id uuid,
  actor_uid text,
  post_id uuid,
  comment_id uuid,
  title text,
  body text,
  language text,
  is_sensitive boolean,
  tags text[],
  target_url text,
  published_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind not in ('post', 'comment', 'job') then
    raise exception 'invalid content kind' using errcode = '22023';
  end if;

  return query
    select
      pr.uid,
      pr.language,
      pr.skills,
      pr.interests,
      coalesce(fp.muted_tags, '{}'::text[]),
      coalesce(fp.languages, array[pr.language]),
      coalesce(fp.show_sensitive, false),
      coalesce((
        select jsonb_object_agg(ta.tag_slug::text, ta.score)
        from public.topic_affinity ta where ta.uid = pr.uid
      ), '{}'::jsonb),
      coalesce((
        select array_agg(tf.tag_slug::text order by tf.tag_slug)
        from public.tag_follows tf where tf.uid = pr.uid
      ), '{}'::text[]),
      coalesce((
        select array_agg(f.followee_uid order by f.followee_uid)
        from public.follows f where f.follower_uid = pr.uid
      ), '{}'::text[]),
      c.content_kind,
      c.content_id,
      c.actor_uid,
      c.post_id,
      c.comment_id,
      c.title,
      c.body,
      c.language,
      c.is_sensitive,
      c.tags,
      c.target_url,
      c.published_at
    from bsdc.smart_content_catalog() c
    join public.profiles pr
      on pr.status = 'active' and pr.uid <> c.actor_uid
    left join public.feed_preferences fp on fp.uid = pr.uid
   where c.content_kind = p_kind
     and c.content_id = p_id
     and pr.smart_notifications_enabled
     and pr.notification_digest_mode <> 'off'
     and not exists (
       select 1 from public.blocks b
       where (b.blocker_uid = pr.uid and b.blocked_uid = c.actor_uid)
          or (b.blocker_uid = c.actor_uid and b.blocked_uid = pr.uid)
     )
     and (
       c.content_kind <> 'comment'
       or coalesce(bsdc.notification_allowed(pr.uid, 'comment'::bsdc_notification_kind), true)
     )
     and (
       c.content_kind <> 'post'
       or not exists (
         select 1 from public.follows f
         where f.follower_uid = pr.uid and f.followee_uid = c.actor_uid
       )
       or coalesce(bsdc.notification_allowed(pr.uid, 'post_published'::bsdc_notification_kind), true)
     )
     and (not c.is_sensitive or coalesce(fp.show_sensitive, false))
     and not (coalesce(c.tags, '{}'::text[]) && coalesce(fp.muted_tags, '{}'::text[]))
     and (
       c.language = ''
       or c.language = pr.language
       or c.language = any (coalesce(fp.languages, array[pr.language]))
     )
     and not exists (
       select 1 from bsdc.smart_recommendation_log l
       where l.uid = pr.uid and l.content_kind = c.content_kind and l.content_id = c.content_id
     )
     and not exists (
       select 1 from public.notifications n
       where n.uid = pr.uid
         and n.subject_key = 'smart:' || c.content_kind || ':' || c.content_id::text
     )
   order by pr.uid
   limit 500;
end;
$$;
revoke all on function public.personalization_instant_candidates(text, text, uuid) from public;
grant execute on function public.personalization_instant_candidates(text, text, uuid)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Scheduled candidate batches. Each row is one member plus at most 40 recent
-- public items. The planner runs during member-local 06:00 and 20:00 boundary
-- hours; morning leaves two slots for instant alerts, evening fills the
-- remaining target. A private completion ledger suppresses successful pages on
-- later retries, while rejected/failed pages remain retryable. Hash sharding
-- lets independent Workers process disjoint member sets; keyset pagination
-- ensures commits and completion markers cannot skip later members.
-- ---------------------------------------------------------------------------
drop function if exists public.personalization_daily_candidates(text, timestamptz, integer, integer, integer);
drop function if exists public.personalization_daily_candidates(text, timestamptz, integer, integer, integer, integer);
drop function if exists public.personalization_daily_candidates(text, timestamptz, integer, integer, integer, text);

create or replace function public.personalization_daily_candidates(
  p_secret text,
  p_at timestamptz default now(),
  p_shard integer default 0,
  p_of integer default 2,
  p_user_limit integer default 25,
  p_after_uid text default ''
)
returns table (
  uid text,
  profile jsonb,
  candidates jsonb,
  desired_count integer
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_of integer := least(8, greatest(1, coalesce(p_of, 2)));
  v_shard integer := p_shard;
  v_limit integer := least(50, greatest(1, coalesce(p_user_limit, 25)));
  v_after text := coalesce(p_after_uid, '');
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_shard < 0 or v_shard >= v_of then
    raise exception 'invalid shard' using errcode = '22023';
  end if;

  return query
    with eligible as (
      select
        pr.uid,
        pr.language,
        pr.skills,
        pr.interests,
        pr.smart_daily_target,
        pr.smart_fallback_enabled,
        pr.notification_digest_mode,
        coalesce(fp.muted_tags, '{}'::text[]) as muted_tags,
        coalesce(fp.languages, array[pr.language]) as languages,
        coalesce(fp.show_sensitive, false) as show_sensitive,
        bsdc.safe_timezone_name(pr.quiet_hours_tz) as tz,
        (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz)) as local_at,
        (
          select count(*)::integer
          from bsdc.smart_recommendation_log l
          where l.uid = pr.uid
            and l.local_date = (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz))::date
        ) as smart_count
      from public.profiles pr
      left join public.feed_preferences fp on fp.uid = pr.uid
     where pr.status = 'active'
       and pr.smart_notifications_enabled
       and pr.notification_digest_mode <> 'off'
       and abs(hashtext(pr.uid)) % v_of = v_shard
       and extract(hour from (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz))) in (6, 20)
       and not exists (
         select 1 from bsdc.smart_daily_plan_completion done
         where done.uid = pr.uid
           and done.local_date = (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz))::date
           and done.boundary = extract(hour from (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz)))::smallint
       )
    ), planned as (
      select
        e.*,
        greatest(
          case when extract(hour from e.local_at) = 6 then 2 else 0 end
          , 0
        ) as reserve_slots,
        greatest(e.smart_daily_target - e.smart_count -
          case when extract(hour from e.local_at) = 6 then 2 else 0 end, 0
        ) as wanted
      from eligible e
    )
    select
      p.uid,
      jsonb_build_object(
        'language', p.language,
        'skills', p.skills,
        'interests', p.interests,
        'muted_tags', p.muted_tags,
        'languages', p.languages,
        'show_sensitive', p.show_sensitive,
        'affinity', coalesce((
          select jsonb_object_agg(ta.tag_slug::text, ta.score)
          from public.topic_affinity ta where ta.uid = p.uid
        ), '{}'::jsonb),
        'followed_tags', coalesce((
          select array_agg(tf.tag_slug::text order by tf.tag_slug)
          from public.tag_follows tf where tf.uid = p.uid
        ), '{}'::text[]),
        'followed_authors', coalesce((
          select array_agg(f.followee_uid order by f.followee_uid)
          from public.follows f where f.follower_uid = p.uid
        ), '{}'::text[]),
        'fallback_enabled', p.smart_fallback_enabled,
        'target', p.smart_daily_target,
        'smart_count', p.smart_count,
        'local_date', p.local_at::date
      ),
      coalesce(candidate_set.items, '[]'::jsonb),
      p.wanted
    from planned p
    cross join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'content_kind', c.content_kind,
          'content_id', c.content_id,
          'actor_uid', c.actor_uid,
          'post_id', c.post_id,
          'comment_id', c.comment_id,
          'title', c.title,
          'body', c.body,
          'language', c.language,
          'is_sensitive', c.is_sensitive,
          'tags', c.tags,
          'target_url', c.target_url,
          'published_at', c.published_at
        ) order by c.published_at desc, c.content_kind asc, c.content_id asc
      ) as items
      from bsdc.smart_member_content(p.uid, v_at, null, 40) c
    ) candidate_set
   where (v_after = '' or p.uid > v_after)
   order by p.uid
   limit v_limit;
end;
$$;
revoke all on function public.personalization_daily_candidates(text, timestamptz, integer, integer, integer, text) from public;
grant execute on function public.personalization_daily_candidates(text, timestamptz, integer, integer, integer, text)
  to anon, authenticated, service_role;

-- Continue one member's catalog after the first 40-item page. This is a
-- Worker-only companion to personalization_daily_candidates; it has no
-- member-data response for an unauthenticated caller.
create or replace function public.personalization_daily_content(
  p_secret text,
  p_uid text,
  p_at timestamptz default now(),
  p_after jsonb default null,
  p_limit integer default 40
)
returns table (
  content_kind text,
  content_id uuid,
  actor_uid text,
  post_id uuid,
  comment_id uuid,
  title text,
  body text,
  language text,
  is_sensitive boolean,
  tags text[],
  target_url text,
  published_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_uid is null or btrim(p_uid) = '' then
    raise exception 'invalid daily content member' using errcode = '22023';
  end if;
  if p_after is not null
     and jsonb_typeof(p_after) not in ('object', 'null') then
    raise exception 'invalid daily content cursor' using errcode = '22023';
  end if;
  if p_after is not null and jsonb_typeof(p_after) = 'object' and (
    nullif(p_after ->> 'published_at', '') is null
    or nullif(p_after ->> 'content_kind', '') is null
    or nullif(p_after ->> 'content_id', '') is null
  ) then
    raise exception 'invalid daily content cursor' using errcode = '22023';
  end if;

  -- Do not treat another pass's completion marker as an exhausted catalog:
  -- an in-flight cursor must still be allowed to finish its relevance scan.
  -- Preference and eligibility changes are rechecked by the commit RPC.
  return query
    select * from bsdc.smart_member_content(p_uid, v_at, p_after, p_limit);
end;
$$;
revoke all on function public.personalization_daily_content(text, text, timestamptz, jsonb, integer) from public;
grant execute on function public.personalization_daily_content(text, text, timestamptz, jsonb, integer)
  to anon, authenticated, service_role;

-- A bounded scan for content whose publication time has arrived. The overlap
-- makes a delayed cron retry safe; the instant candidate and commit ledgers
-- make repeated delivery idempotent. No future row is returned by the catalog.
create or replace function public.personalization_due_content(
  p_secret text,
  p_at timestamptz default now(),
  p_after jsonb default null,
  p_limit integer default 100
)
returns table (
  content_kind text,
  content_id uuid,
  published_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
-- Returned column names intentionally match the catalog columns.
#variable_conflict use_column
declare
  v_at timestamptz := coalesce(p_at, now());
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_after is not null
     and jsonb_typeof(p_after) not in ('object', 'null') then
    raise exception 'invalid due content cursor' using errcode = '22023';
  end if;
  if p_after is not null and jsonb_typeof(p_after) = 'object' and (
    nullif(p_after ->> 'published_at', '') is null
    or nullif(p_after ->> 'content_kind', '') is null
    or nullif(p_after ->> 'content_id', '') is null
  ) then
    raise exception 'invalid due content cursor' using errcode = '22023';
  end if;

  -- The ten-minute window limits discovery of old catalog rows. Once a row has
  -- been returned, its pending ledger entry keeps it eligible until completion,
  -- even when a bounded Worker batch cannot finish it before the window moves.
  return query
    with selected as (
      select c.content_kind, c.content_id, c.published_at
      from bsdc.smart_content_catalog() c
      where c.published_at <= v_at
        and not exists (
          select 1 from bsdc.smart_due_scan_log done
          where done.content_kind = c.content_kind
            and done.content_id = c.content_id
            and done.published_at = c.published_at
            and done.completed_at is not null
        )
        and (
          c.published_at >= v_at - interval '10 minutes'
          or exists (
            select 1 from bsdc.smart_due_scan_log pending
            where pending.content_kind = c.content_kind
              and pending.content_id = c.content_id
              and pending.completed_at is null
          )
        )
        and (
          p_after is null
          or jsonb_typeof(p_after) = 'null'
          or c.published_at > (p_after ->> 'published_at')::timestamptz
          or (
            c.published_at = (p_after ->> 'published_at')::timestamptz
            and (c.content_kind, c.content_id) > (
              p_after ->> 'content_kind', (p_after ->> 'content_id')::uuid
            )
          )
        )
      order by c.published_at asc, c.content_kind asc, c.content_id asc
      limit least(100, greatest(1, coalesce(p_limit, 100)))
    ), marked as (
      insert into bsdc.smart_due_scan_log as marked_row (content_kind, content_id, published_at)
      select selected.content_kind, selected.content_id, selected.published_at
      from selected
      on conflict (content_kind, content_id, published_at) do nothing
      returning marked_row.content_kind
    )
    select selected.content_kind, selected.content_id, selected.published_at
    from selected;
end;
$$;
revoke all on function public.personalization_due_content(text, timestamptz, jsonb, integer) from public;
grant execute on function public.personalization_due_content(text, timestamptz, jsonb, integer)
  to anon, authenticated, service_role;

-- The Worker uses this cursor-less companion for bounded scheduling. The
-- original RPC above remains the stable ascending keyset-pagination API.
-- Selection rotates pending rows by their last scan; the returned batch itself
-- is still ordered by published_at for deterministic diagnostics.
create or replace function public.personalization_due_content_batch(
  p_secret text,
  p_at timestamptz default now(),
  p_limit integer default 5
)
returns table (
  content_kind text,
  content_id uuid,
  published_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_at timestamptz := coalesce(p_at, now());
  v_scan_at timestamptz;
begin
  v_scan_at := clock_timestamp();
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Register the discovery window first. Rows selected below receive a newer
  -- scan timestamp; unselected rows keep the older one and therefore win the
  -- next bounded call instead of being starved behind a rejected prefix.
  insert into bsdc.smart_due_scan_log as discovered
    (content_kind, content_id, published_at, scanned_at)
  select c.content_kind, c.content_id, c.published_at, v_scan_at
  from bsdc.smart_content_catalog() c
  where c.published_at <= v_at
    and c.published_at >= v_at - interval '10 minutes'
    and not exists (
      select 1 from bsdc.smart_due_scan_log done
      where done.content_kind = c.content_kind
        and done.content_id = c.content_id
        and done.published_at = c.published_at
        and done.completed_at is not null
    )
  on conflict (content_kind, content_id, published_at) do nothing;

  v_scan_at := clock_timestamp();

  return query
    with pending_scan as (
      select pending.content_kind, pending.content_id, min(pending.scanned_at) as scanned_at
      from bsdc.smart_due_scan_log pending
      where pending.completed_at is null
      group by pending.content_kind, pending.content_id
    ), selected as materialized (
      select c.content_kind, c.content_id, c.published_at,
             coalesce(exact.scanned_at, pending_scan.scanned_at, v_scan_at) as scan_at
      from bsdc.smart_content_catalog() c
      left join bsdc.smart_due_scan_log exact
        on exact.content_kind = c.content_kind
       and exact.content_id = c.content_id
       and exact.published_at = c.published_at
       and exact.completed_at is null
      left join pending_scan
        on pending_scan.content_kind = c.content_kind
       and pending_scan.content_id = c.content_id
      where c.published_at <= v_at
        and not exists (
          select 1 from bsdc.smart_due_scan_log done
          where done.content_kind = c.content_kind
            and done.content_id = c.content_id
            and done.published_at = c.published_at
            and done.completed_at is not null
        )
        and (
          c.published_at >= v_at - interval '10 minutes'
          or pending_scan.content_id is not null
        )
      order by
        coalesce(exact.scanned_at, pending_scan.scanned_at, v_scan_at) asc,
        c.published_at asc, c.content_kind asc, c.content_id asc
      limit least(100, greatest(1, coalesce(p_limit, 5)))
    ), rotated as (
      insert into bsdc.smart_due_scan_log as existing
        (content_kind, content_id, published_at, scanned_at)
      select selected.content_kind, selected.content_id, selected.published_at, v_scan_at
      from selected
      on conflict (content_kind, content_id, published_at) do update
        set scanned_at = v_scan_at
        where existing.completed_at is null
      returning existing.content_kind
    )
    select selected.content_kind, selected.content_id, selected.published_at
    from selected
    order by selected.published_at asc, selected.content_kind asc, selected.content_id asc;
end;
$$;
revoke all on function public.personalization_due_content_batch(text, timestamptz, integer) from public;
grant execute on function public.personalization_due_content_batch(text, timestamptz, integer)
  to anon, authenticated, service_role;

-- Complete only content whose candidate and commit work finished. Replaying an
-- item is harmless; leaving it out of p_items leaves its pending row retryable.
create or replace function public.personalization_due_content_complete(
  p_secret text,
  p_items jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_item jsonb;
  v_kind text;
  v_id_text text;
  v_published_text text;
  v_id uuid;
  v_published timestamptz;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_items is null
     or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) > 100 then
    raise exception 'invalid due content completion batch' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'invalid due content completion item' using errcode = '22023';
    end if;
    v_kind := coalesce(v_item ->> 'content_kind', '');
    v_id_text := coalesce(v_item ->> 'content_id', '');
    v_published_text := coalesce(v_item ->> 'published_at', '');
    if v_kind not in ('post', 'comment', 'job')
       or v_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_published_text = '' then
      raise exception 'invalid due content completion item' using errcode = '22023';
    end if;
    begin
      v_id := v_id_text::uuid;
      v_published := v_published_text::timestamptz;
    exception when others then
      raise exception 'invalid due content completion item' using errcode = '22023';
    end;
    insert into bsdc.smart_due_scan_log
      (content_kind, content_id, published_at, scanned_at, completed_at)
    values (v_kind, v_id, v_published, now(), now())
    on conflict (content_kind, content_id, published_at) do update
      set scanned_at = now(), completed_at = now();
    -- A newer publication version supersedes any older pending version.
    delete from bsdc.smart_due_scan_log old
    where old.content_kind = v_kind
      and old.content_id = v_id
      and old.completed_at is null
      and old.published_at <> v_published;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.personalization_due_content_complete(text, jsonb) from public;
grant execute on function public.personalization_due_content_complete(text, jsonb)
  to anon, authenticated, service_role;

-- Mark only pages whose commit batch was wholly accepted or idempotently
-- skipped. The Worker deliberately does not call this after a rejected item:
-- leaving the page incomplete lets the next pass fill any remaining slots.
create or replace function public.personalization_complete_daily(
  p_secret text,
  p_uids jsonb,
  p_at timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_count integer := 0;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_uids is null
     or jsonb_typeof(p_uids) <> 'array'
     or jsonb_array_length(p_uids) > 50 then
    raise exception 'invalid daily completion batch' using errcode = '22023';
  end if;

  insert into bsdc.smart_daily_plan_completion (uid, local_date, boundary)
  select
    pr.uid,
    (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz))::date,
    extract(hour from (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz)))::smallint
  from public.profiles pr
  join lateral (
    select value from jsonb_array_elements_text(p_uids)
  ) requested on requested.value = pr.uid
  where extract(hour from (v_at at time zone bsdc.safe_timezone_name(pr.quiet_hours_tz))) in (6, 20)
  on conflict (uid, local_date, boundary) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.personalization_complete_daily(text, jsonb, timestamptz) from public;
grant execute on function public.personalization_complete_daily(text, jsonb, timestamptz)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Atomic per-recommendation commit. The public batch function authenticates the
-- Worker; this internal function revalidates every policy at write time. The
-- advisory lock makes the daily count safe under overlapping cron deliveries.
-- ---------------------------------------------------------------------------
create or replace function bsdc.smart_commit_one(
  p_uid text,
  p_kind text,
  p_id uuid,
  p_score numeric,
  p_source text,
  p_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_profile public.profiles%rowtype;
  v_content record;
  v_kind bsdc_notification_kind;
  v_post uuid;
  v_comment uuid;
  v_actor text;
  v_title text;
  v_url text;
  v_local_date date;
  v_count integer;
  v_show_sensitive boolean;
  v_languages text[];
  v_muted_tags text[];
  v_nid uuid;
  v_subject text;
  v_body text;
begin
  if p_uid is null or p_kind not in ('post', 'comment', 'job') or p_id is null then
    return 'rejected';
  end if;
  if p_source not in ('instant', 'daily') then
    return 'rejected';
  end if;
  if p_score is null or p_score < 0 or p_score > 100 then
    return 'rejected';
  end if;
  if p_source = 'instant' and p_score < 70 then
    return 'rejected';
  end if;

  perform pg_advisory_xact_lock(hashtext('bsdc.smart:' || p_uid));
  select * into v_profile
  from public.profiles
  where uid = p_uid and status = 'active' and smart_notifications_enabled;
  if not found then
    return 'rejected';
  end if;
  -- An explicit digest/off choice is a delivery preference, not a reason to
  -- consume a recommendation slot for a row that can never be pushed.
  if v_profile.notification_digest_mode = 'off' then
    return 'rejected';
  end if;
  -- Daily scores below the relevance threshold are the general-activity
  -- fallback. A member who disabled fallback never receives those rows.
  if p_source = 'daily' and p_score < 20 and not v_profile.smart_fallback_enabled then
    return 'rejected';
  end if;

  select * into v_content
  from bsdc.smart_content_catalog() c
  where c.content_kind = p_kind and c.content_id = p_id;
  if not found then
    return 'rejected';
  end if;
  if v_content.published_at is null
     or v_content.published_at > coalesce(p_at, now()) then
    return 'rejected';
  end if;
  if v_content.actor_uid = p_uid then
    return 'rejected';
  end if;
  v_kind := case v_content.content_kind
    when 'post' then 'post_published'::bsdc_notification_kind
    when 'comment' then 'comment'::bsdc_notification_kind
    else 'job'::bsdc_notification_kind
  end;
  v_post := case when p_kind in ('post', 'comment') then v_content.post_id else null end;
  v_comment := case when p_kind = 'comment' then v_content.content_id else null end;
  if exists (
    select 1 from public.blocks b
    where (b.blocker_uid = p_uid and b.blocked_uid = v_content.actor_uid)
       or (b.blocker_uid = v_content.actor_uid and b.blocked_uid = p_uid)
  ) then
    return 'rejected';
  end if;

  select coalesce(fp.show_sensitive, false),
         coalesce(fp.languages, array[v_profile.language]),
         coalesce(fp.muted_tags, '{}'::text[])
    into v_show_sensitive, v_languages, v_muted_tags
  from public.feed_preferences fp where fp.uid = p_uid;
  if not found then
    v_show_sensitive := false;
    v_languages := array[v_profile.language];
    v_muted_tags := '{}'::text[];
  end if;
  if (v_content.is_sensitive and not v_show_sensitive)
     or (coalesce(v_content.language, '') <> ''
         and v_content.language <> v_profile.language
         and not (v_content.language = any (v_languages)))
     or (coalesce(v_content.tags, '{}'::text[]) && v_muted_tags) then
    return 'rejected';
  end if;

  -- A smart post recommendation is not a follower event: general community
  -- activity must still be eligible when the member does not follow its author.
  -- Preserve the existing follower switch for followed-author posts, and the
  -- existing comments switch for comment recommendations. The smart master
  -- switch above remains the common opt-out for every recommendation kind.
  if v_kind = 'comment'
     and not coalesce(bsdc.notification_allowed(p_uid, v_kind), true) then
    return 'rejected';
  end if;
  if v_kind = 'post_published'
     and exists (
       select 1 from public.follows f
       where f.follower_uid = p_uid and f.followee_uid = v_content.actor_uid
     )
     and not coalesce(bsdc.notification_allowed(p_uid, v_kind), true) then
    return 'rejected';
  end if;

  v_local_date := (coalesce(p_at, now()) at time zone bsdc.safe_timezone_name(v_profile.quiet_hours_tz))::date;
  if exists (
    select 1 from bsdc.smart_recommendation_log l
    where l.uid = p_uid and l.content_kind = p_kind and l.content_id = p_id
  ) then
    return 'skipped';
  end if;
  v_subject := 'smart:' || p_kind || ':' || p_id::text;
  if exists (
    select 1 from public.notifications n
    where n.uid = p_uid
      and (
        n.subject_key = v_subject
        or (
          p_kind in ('post', 'comment')
          and n.kind = v_kind
          and n.actor_uid = v_content.actor_uid
          and n.post_id is not distinct from v_post
          and n.comment_id is not distinct from v_comment
        )
      )
  ) then
    return 'skipped';
  end if;

  -- Check deduplication before the cap so a retry after the member reached
  -- their target is still an idempotent skip, not a new rejection.
  select count(*)::integer into v_count
  from bsdc.smart_recommendation_log l
  where l.uid = p_uid and l.local_date = v_local_date;
  if v_count >= v_profile.smart_daily_target then
    return 'rejected';
  end if;

  v_actor := v_content.actor_uid;
  v_title := v_content.title;
  v_url := v_content.target_url;
  if v_url is null
     or char_length(v_url) > 300
     or v_url !~ '^/[^/\\]'
     or v_url ~ '\\'
     or v_url ~ '[[:cntrl:][:space:]]' then
    return 'rejected';
  end if;
  v_body := case p_kind
    when 'post' then bsdc.bilingual(
      'New public post: ' || v_title,
      'নতুন পাবলিক পোস্ট: ' || v_title
    )
    when 'comment' then bsdc.bilingual(
      'New comment on a public discussion: ' || v_title,
      'পাবলিক আলোচনায় নতুন মন্তব্য: ' || v_title
    )
    else bsdc.bilingual(
      'New opportunity: ' || v_title,
      'নতুন সুযোগ: ' || v_title
    )
  end;

  insert into bsdc.smart_recommendation_log
    (uid, content_kind, content_id, local_date, score, source, created_at)
  values
    (p_uid, p_kind, p_id, v_local_date, p_score, p_source, coalesce(p_at, now()))
  on conflict (uid, content_kind, content_id) do nothing;
  if not found then
    return 'skipped';
  end if;

  insert into public.notifications
    (uid, actor_uid, kind, post_id, comment_id, body, target_url, subject_key, created_at)
  values
    (p_uid, v_actor, v_kind, v_post, v_comment, left(v_body, 280), v_url, v_subject,
     coalesce(p_at, now()))
  on conflict (
    uid, actor_uid, kind,
    coalesce(post_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(subject_key, '')
  ) do nothing
  returning id into v_nid;

  if v_nid is null then
    -- Another writer won the notification race. Do not leave a ledger row that
    -- would permanently suppress a later valid recommendation.
    delete from bsdc.smart_recommendation_log l
    where l.uid = p_uid and l.content_kind = p_kind and l.content_id = p_id;
    return 'skipped';
  end if;
  return 'committed';
end;
$$;
revoke all on function bsdc.smart_commit_one(text, text, uuid, numeric, text, timestamptz)
  from public, anon, authenticated;

create or replace function public.personalization_commit_batch(
  p_secret text,
  p_recommendations jsonb,
  p_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_item jsonb;
  v_uid text;
  v_kind text;
  v_id uuid;
  v_score numeric;
  v_source text;
  v_result text;
  v_committed integer := 0;
  v_skipped integer := 0;
  v_rejected integer := 0;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_recommendations is null
     or jsonb_typeof(p_recommendations) <> 'array'
     or jsonb_array_length(p_recommendations) > 200 then
    raise exception 'invalid recommendation batch' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_recommendations) loop
    begin
      v_uid := v_item ->> 'uid';
      v_kind := v_item ->> 'kind';
      v_id := nullif(v_item ->> 'content_id', '')::uuid;
      v_score := nullif(v_item ->> 'score', '')::numeric;
      v_source := coalesce(v_item ->> 'source', 'daily');
      v_result := bsdc.smart_commit_one(v_uid, v_kind, v_id, v_score, v_source, coalesce(p_at, now()));
    exception when others then
      v_result := 'rejected';
    end;
    if v_result = 'committed' then
      v_committed := v_committed + 1;
    elsif v_result = 'skipped' then
      v_skipped := v_skipped + 1;
    else
      v_rejected := v_rejected + 1;
    end if;
  end loop;
  return jsonb_build_object(
    'committed', v_committed,
    'skipped', v_skipped,
    'rejected', v_rejected
  );
end;
$$;
revoke all on function public.personalization_commit_batch(text, jsonb, timestamptz) from public;
grant execute on function public.personalization_commit_batch(text, jsonb, timestamptz)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Member-owned preference RPCs. These are separate from the push transport and
-- use the same Firebase UID identity as every other member setting.
-- ---------------------------------------------------------------------------
create or replace function public.my_smart_notification_preferences()
returns table (
  enabled boolean,
  daily_target integer,
  fallback_enabled boolean
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
    select p.smart_notifications_enabled, p.smart_daily_target, p.smart_fallback_enabled
    from public.profiles p where p.uid = v_uid;
end;
$$;
revoke all on function public.my_smart_notification_preferences() from public, anon;
grant execute on function public.my_smart_notification_preferences() to authenticated;

create or replace function public.update_smart_notification_preferences(
  p_enabled boolean default null,
  p_daily_target integer default null,
  p_fallback_enabled boolean default null
)
returns table (
  enabled boolean,
  daily_target integer,
  fallback_enabled boolean
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_daily_target is not null and p_daily_target not between 5 and 20 then
    raise exception 'daily target must be between 5 and 20' using errcode = '22023';
  end if;
  update public.profiles p
  set smart_notifications_enabled = coalesce(p_enabled, p.smart_notifications_enabled),
      smart_daily_target = coalesce(p_daily_target, p.smart_daily_target),
      smart_fallback_enabled = coalesce(p_fallback_enabled, p.smart_fallback_enabled)
  where p.uid = v_uid;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;
  return query
    select p.smart_notifications_enabled, p.smart_daily_target, p.smart_fallback_enabled
    from public.profiles p where p.uid = v_uid;
end;
$$;
revoke all on function public.update_smart_notification_preferences(boolean, integer, boolean) from public, anon;
grant execute on function public.update_smart_notification_preferences(boolean, integer, boolean)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Database webhooks. pg_net is asynchronous and failures are swallowed so a
-- recommendation outage can never roll back a member's content write. The
-- existing flush secret is reused as the gateway credential; no service-role
-- key is stored in the push Worker.
-- ---------------------------------------------------------------------------
create or replace function bsdc.trigger_smart_content_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_kind text;
  v_id uuid;
  v_secret text;
  v_url text;
begin
  if tg_table_name = 'posts' then
    if new.status <> 'published' or new.visibility <> 'public' or new.deleted_at is not null then
      return null;
    end if;
    if coalesce(new.published_at, new.created_at) > now() then
      return null;
    end if;
    if tg_op = 'UPDATE' and old.status = 'published' and old.visibility = 'public'
       and old.deleted_at is null
       and coalesce(old.published_at, old.created_at) <= now() then
      return null;
    end if;
    v_kind := 'post';
    v_id := new.id;
  elsif tg_table_name = 'comments' then
    if new.status <> 'published' or new.deleted_at is not null then
      return null;
    end if;
    if new.created_at > now() then
      return null;
    end if;
    if tg_op = 'UPDATE' and old.status = 'published' and old.deleted_at is null
       and old.created_at <= now() then
      return null;
    end if;
    v_kind := 'comment';
    v_id := new.id;
  elsif tg_table_name = 'jobs' then
    if new.status <> 'open' or (new.expires_at is not null and new.expires_at <= now()) then
      return null;
    end if;
    if coalesce(new.published_at, new.created_at) > now() then
      return null;
    end if;
    if tg_op = 'UPDATE' and old.status = 'open'
       and (old.expires_at is null or old.expires_at > now())
       and coalesce(old.published_at, old.created_at) <= now() then
      return null;
    end if;
    v_kind := 'job';
    v_id := new.id;
  else
    return null;
  end if;

  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    return null;
  end if;
  select value into v_secret from bsdc.push_settings where name = 'flush_secret';
  select value into v_url from bsdc.push_settings where name = 'smart_worker_url';
  if nullif(btrim(coalesce(v_url, '')), '') is null then
    -- Reuse the existing push endpoint setting; no second public Worker is
    -- required. Accept either its traditional /run URL or a base origin.
    select value into v_url from bsdc.push_settings where name = 'worker_url';
  end if;
  v_url := coalesce(nullif(btrim(coalesce(v_url, '')), ''), 'https://push.api.bsdc.info.bd');
  -- Settings may contain an origin, /run, or an already complete /ingest URL.
  -- Query strings are not part of this route and must not be appended after one.
  v_url := regexp_replace(v_url, '[?].*$', '');
  v_url := rtrim(v_url, '/');
  v_url := regexp_replace(v_url, '/run$', '');
  if v_url !~ '/ingest$' then
    v_url := v_url || '/ingest';
  end if;
  if char_length(coalesce(v_secret, '')) < 32 or v_url !~ '^https://' then
    return null;
  end if;

  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('kind', v_kind, 'id', v_id),
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'authorization', 'Bearer ' || v_secret,
        'content-type', 'application/json'
      ),
      timeout_milliseconds := 4000
    );
  exception when others then
    null;
  end;
  return null;
end;
$$;
revoke all on function bsdc.trigger_smart_content_webhook() from public, anon, authenticated;

drop trigger if exists smart_posts_webhook on public.posts;
create trigger smart_posts_webhook
  after insert or update of status, visibility, deleted_at, published_at on public.posts
  for each row execute function bsdc.trigger_smart_content_webhook();
drop trigger if exists smart_comments_webhook on public.comments;
create trigger smart_comments_webhook
  after insert or update of status, deleted_at on public.comments
  for each row execute function bsdc.trigger_smart_content_webhook();
drop trigger if exists smart_jobs_webhook on public.jobs;
create trigger smart_jobs_webhook
  after insert or update of status, published_at, expires_at on public.jobs
  for each row execute function bsdc.trigger_smart_content_webhook();


-- ---------------------------------------------------------------------------
-- Keep the existing pending-device contract, adding the smart master opt-out
-- for rows that were queued before a member changed their preference.
-- ---------------------------------------------------------------------------

create or replace function public.push_pending_devices(
  p_secret         text,
  p_limit          integer default 200,
  p_lookback_hours integer default 72
)
returns table (
  notification_id uuid,
  uid             text,
  endpoint        text,
  p256dh          text,
  auth            text,
  language        text,
  kind            text,
  body            text,
  actor_name      text,
  actor_avatar    text,
  url             text,
  post_id         uuid,
  conversation_id uuid,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_lookback integer := greatest(1, least(coalesce(p_lookback_hours, 72), 24 * 14));
  v_limit    integer := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select
      n.id,
      n.uid,
      s.endpoint,
      s.p256dh,
      s.auth,
      s.language,
      n.kind::text,
      left(coalesce(n.body, ''), 280),
      coalesce(actor.display_name, ''),
      coalesce(actor.avatar_url, ''),
      case
        when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\]'
          then n.target_url
        when n.kind = 'follow' and actor.username is not null
          then '/@' || actor.username
        else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, post.slug)
      end,
      n.post_id,
      n.conversation_id,
      n.created_at
    from public.notifications n
    join public.push_subscriptions s
      on s.uid = n.uid
     and s.dead_at is null
    left join public.profiles actor on actor.uid = n.actor_uid
    left join public.posts post on post.id = n.post_id
    join public.profiles recipient on recipient.uid = n.uid
   where n.pushed_at is null
     and recipient.status = 'active'
     and n.created_at > now() - make_interval(hours => v_lookback)
     and n.created_at <= now()
     and bsdc.notification_should_push(n.uid, n.kind::text, n.target_url, now())
     and (
       -- A later master opt-out also holds already-queued smart rows.
       n.subject_key is null
       or n.subject_key not like 'smart:%'
       or recipient.smart_notifications_enabled
     )
     and not exists (
       select 1
         from bsdc.push_device_deliveries d
        where d.notification_id = n.id
          and d.endpoint = s.endpoint
     )
   order by n.created_at asc, s.endpoint asc
   limit v_limit;
end;
$$;

revoke all on function public.push_pending_devices(text, integer, integer) from public;
grant execute on function public.push_pending_devices(text, integer, integer) to anon, authenticated;

create or replace function public.fcm_pending_devices(
  p_secret         text,
  p_limit          integer default 200,
  p_lookback_hours integer default 72
)
returns table (
  notification_id uuid,
  uid             text,
  token           text,
  platform        text,
  language        text,
  kind            text,
  body            text,
  actor_name      text,
  actor_avatar    text,
  url             text,
  post_id         uuid,
  conversation_id uuid,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_lookback integer := greatest(1, least(coalesce(p_lookback_hours, 72), 24 * 14));
  v_limit    integer := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select
      n.id,
      n.uid,
      t.token,
      t.platform,
      t.language,
      n.kind::text,
      left(coalesce(n.body, ''), 280),
      coalesce(actor.display_name, ''),
      coalesce(actor.avatar_url, ''),
      case
        when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\]'
          then n.target_url
        when n.kind = 'follow' and actor.username is not null
          then '/@' || actor.username
        else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, post.slug)
      end,
      n.post_id,
      n.conversation_id,
      n.created_at
    from public.notifications n
    join public.fcm_tokens t
      on t.uid = n.uid
     and t.dead_at is null
    left join public.profiles actor on actor.uid = n.actor_uid
    left join public.posts post on post.id = n.post_id
    join public.profiles recipient on recipient.uid = n.uid
   where n.fcm_pushed_at is null
     and recipient.status = 'active'
     and n.created_at > now() - make_interval(hours => v_lookback)
     and n.created_at <= now()
     and bsdc.notification_should_push(n.uid, n.kind::text, n.target_url, now())
     and (
       -- A later master opt-out also holds already-queued smart rows.
       n.subject_key is null
       or n.subject_key not like 'smart:%'
       or recipient.smart_notifications_enabled
     )
     and not exists (
       select 1
         from bsdc.fcm_device_deliveries d
        where d.notification_id = n.id
          and d.token_hash = t.token_hash
     )
   order by n.created_at asc, t.token_hash asc
   limit v_limit;
end;
$$;

revoke all on function public.fcm_pending_devices(text, integer, integer) from public;
grant execute on function public.fcm_pending_devices(text, integer, integer) to anon, authenticated;

-- A re-armed notification receives a new sequence and must be readable again
-- on every device, just as its delivery receipts are cleared by notify_path.
create or replace function bsdc.clear_push_content_reads_on_rearm()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if new.seq is distinct from old.seq then
    delete from bsdc.push_content_reads where notification_id = old.id;
  end if;
  return new;
end;
$$;
revoke all on function bsdc.clear_push_content_reads_on_rearm() from public, anon, authenticated;
drop trigger if exists notifications_clear_content_reads_on_rearm on public.notifications;
create trigger notifications_clear_content_reads_on_rearm
  after update of seq on public.notifications
  for each row execute function bsdc.clear_push_content_reads_on_rearm();

-- ---------------------------------------------------------------------------
-- Legacy empty-wake-up fallback. The rich per-device selectors above are the
-- primary path, but flush.ts can still call these older routines. Keep their
-- ordinary cursor behavior while applying the same policy to smart rows.
-- ---------------------------------------------------------------------------
create or replace function public.push_pending(
  p_secret text,
  p_limit integer default 200
)
returns table (
  notification_id uuid,
  uid             text,
  endpoint        text,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select n.id, n.uid, s.endpoint, n.created_at
    from public.notifications n
    join public.push_subscriptions s
      on s.uid = n.uid
     and s.dead_at is null
    join public.profiles recipient on recipient.uid = n.uid
   where n.pushed_at is null
     and recipient.status = 'active'
     and n.created_at > now() - interval '3 days'
     and n.created_at <= now()
     and bsdc.notification_should_push(n.uid, n.kind::text, n.target_url, now())
     and (
       n.subject_key is null
       or n.subject_key not like 'smart:%'
       or recipient.smart_notifications_enabled
     )
     and not exists (
       select 1 from bsdc.push_device_deliveries d
       where d.notification_id = n.id
         and d.endpoint = s.endpoint
     )
   order by n.created_at asc, s.endpoint asc
   limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;
revoke all on function public.push_pending(text, integer) from public;
grant execute on function public.push_pending(text, integer) to anon, authenticated;

create or replace function public.push_content(p_endpoint text, p_limit integer default 5)
returns table (
  id            uuid,
  kind          text,
  body          text,
  url           text,
  actor_name    text,
  actor_avatar  text,
  language      text,
  created_at    timestamptz
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_subscription public.push_subscriptions;
  v_cursor       bigint;
  v_limit        integer := greatest(1, least(coalesce(p_limit, 5), 20));
begin
  select *
    into v_subscription
  from public.push_subscriptions s
  where s.endpoint = btrim(coalesce(p_endpoint, ''))
    and s.dead_at is null;

  if not found then
    return;
  end if;

  select c.last_seq into v_cursor
  from bsdc.push_content_cursors c
  where c.endpoint = v_subscription.endpoint;

  -- The sequence cursor is only a lower bound for rows covered by the old
  -- watermark. Do not advance it past a row held by quiet hours or a preference:
  -- per-device content reads are the watermark for this fallback. Delivery
  -- receipts are deliberately not consulted: an empty wake-up marks one before
  -- the service worker asks for the content.
  return query
    with selected as (
      select
        n.id,
        n.kind::text as kind,
        n.body,
        case
          when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\\\]'
            then n.target_url
          when n.kind = 'follow' and a.username is not null
            then '/@' || a.username
          else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, p.slug)
        end as url,
        coalesce(a.display_name, '') as actor_name,
        coalesce(a.avatar_url, '') as actor_avatar,
        v_subscription.language as language,
        n.created_at,
        n.seq,
        n.subject_key
      from public.notifications n
      left join public.profiles recipient on recipient.uid = n.uid
      left join public.posts p on p.id = n.post_id
      left join public.profiles a on a.uid = n.actor_uid
     where n.uid = v_subscription.uid
       and n.read_at is null
       and recipient.status = 'active'
       and n.created_at <= now()
       and bsdc.notification_should_push(n.uid, n.kind::text, n.target_url, now())
       and (
         n.subject_key is null
         or n.subject_key not like 'smart:%'
         or recipient.smart_notifications_enabled
       )
       and (
         (v_cursor is not null and n.seq > v_cursor)
         or (v_cursor is null and n.created_at >= v_subscription.last_used_at)
       )
       and not exists (
         select 1 from bsdc.push_content_reads r
         where r.notification_id = n.id
           and r.endpoint = v_subscription.endpoint
       )
     order by n.created_at desc, n.seq desc
     limit v_limit
    ), read_marked as (
      insert into bsdc.push_content_reads (notification_id, endpoint)
      select selected.id, v_subscription.endpoint from selected
      on conflict (notification_id, endpoint) do nothing
      returning notification_id
    )
    select selected.id, selected.kind, selected.body, selected.url,
           selected.actor_name, selected.actor_avatar, selected.language,
           selected.created_at
    from selected;

  -- Keep the legacy informational watermark for cursor-backed subscriptions.
  -- The per-device read ledger, not this timestamp, is the dedup authority.
  if v_cursor is not null then
    update public.push_subscriptions
    set last_used_at = clock_timestamp()
    where endpoint = v_subscription.endpoint;
  end if;
end;
$$;
revoke all on function public.push_content(text, integer) from public;
grant execute on function public.push_content(text, integer) to anon, authenticated;
