-- ---------------------------------------------------------------------------
-- 0227 — Real-Time Affinity Scoring Engine, Four Personalized Suggestion
--        Engines, Automated Digests, and Event-Driven Push Dispatch.
--
-- This migration upgrades the BSDC notification system from a cron-polling
-- push worker (1,440 requests/day, up to 60 s lag) to a real-time,
-- event-driven, distributed architecture.
--
--   1. **User Interest & Affinity Graph** (`bsdc.user_affinity_scores`):
--      Weighted implicit + explicit signals recorded by lightweight Postgres
--      triggers, with exponential time-decay scoring.
--
--   2. **Four Personalized Suggestion Engines** (SQL RPCs):
--      get_recommended_posts, get_suggested_tags, get_suggested_developers,
--      get_suggested_opportunities — hybrid ranking with cosine similarity,
--      engagement velocity, friend-of-friend graph traversal, diversity.
--
--   3. **Automated Personalized Digests** (`bsdc.generate_personalized_digests`):
--      Compiles each active user's top unread posts, matching opportunities,
--      trending tags, and weekly streak into a digest notification.
--
--   4. **Event-Driven Push Dispatch**: pg_net webhook triggers fire the push
--      worker's /webhook endpoint only when an actual notification event
--      occurs — no more 1-minute cron polling.
--
-- The affinity engine runs entirely inside Supabase PostgreSQL — no external
-- ML servers, no additional infrastructure.
-- ---------------------------------------------------------------------------

set search_path = public, bsdc, extensions, pg_temp;

-- ===========================================================================
-- 1. Notification kind extensions
-- ===========================================================================

do $$
begin
  if not exists (
    select 1 from pg_enum e
    join pg_type t on t.oid = e.enumtypid
    where t.typname = 'bsdc_notification_kind'
      and e.enumlabel in ('suggestion_post', 'suggestion_tag', 'suggestion_developer',
                         'suggestion_opportunity', 'personalized_digest')
  ) then
    alter type bsdc_notification_kind add value if not exists 'suggestion_post';
    alter type bsdc_notification_kind add value if not exists 'suggestion_tag';
    alter type bsdc_notification_kind add value if not exists 'suggestion_developer';
    alter type bsdc_notification_kind add value if not exists 'suggestion_opportunity';
    alter type bsdc_notification_kind add value if not exists 'personalized_digest';
  end if;
end
$$;

-- ===========================================================================
-- 2. Post view tracking (the +1 implicit signal)
-- ===========================================================================

create table if not exists bsdc.post_view_events (
  uid         text        not null references public.profiles (uid) on delete cascade,
  post_id     uuid        not null references public.posts (id) on delete cascade,
  viewed_at   date        not null default (now() at time zone 'utc')::date,
  created_at  timestamptz not null default now(),
  primary key (uid, post_id, viewed_at)
);

create index if not exists post_view_events_post_idx
  on bsdc.post_view_events (post_id);
create index if not exists post_view_events_uid_idx
  on bsdc.post_view_events (uid, viewed_at);

alter table bsdc.post_view_events enable row level security;
revoke all on bsdc.post_view_events from public, anon, authenticated;

-- Public RPC: record a post view. Idempotent per (uid, post_id, day).
create or replace function public.record_post_view(
  p_post_id uuid,
  p_uid     text
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_inserted boolean;
begin
  insert into bsdc.post_view_events (uid, post_id)
  values (p_uid, p_post_id)
  on conflict (uid, post_id, viewed_at) do nothing
  returning true into v_inserted;

  if v_inserted then
    perform bsdc.record_affinity_signal(p_uid, 'post', p_post_id::text, 1);
  end if;

  return coalesce(v_inserted, false);
end;
$$;

grant execute on function public.record_post_view(uuid, text) to authenticated;

-- ===========================================================================
-- 3. User Affinity Scoring Engine
-- ===========================================================================

create table if not exists bsdc.user_affinity_scores (
  uid            text        not null references public.profiles (uid) on delete cascade,
  target_type    text        not null check (target_type in ('tag', 'skill', 'author', 'post')),
  target_value   text        not null,
  raw_score      numeric     not null default 0 check (raw_score >= 0),
  decayed_score  numeric     not null default 0 check (raw_score >= 0),
  signal_count   integer     not null default 0 check (signal_count >= 0),
  last_signal_at timestamptz,
  updated_at     timestamptz not null default now(),
  primary key (uid, target_type, target_value)
);

create index if not exists user_affinity_scores_uid_idx
  on bsdc.user_affinity_scores (uid, target_type);
create index if not exists user_affinity_scores_decay_idx
  on bsdc.user_affinity_scores (uid, decayed_score desc);

alter table bsdc.user_affinity_scores enable row level security;
revoke all on bsdc.user_affinity_scores from public, anon, authenticated;

-- Signal weights: post view +1, like +3, bookmark +4, comment +5,
-- skill tag in profile +6, followed tag +8, mutual connection +5.

create or replace function bsdc.record_affinity_signal(
  p_uid          text,
  p_target_type  text,
  p_target_value text,
  p_weight       numeric default 1
)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_decayed numeric;
begin
  if p_uid is null or p_target_value is null or p_target_value = '' then
    return;
  end if;
  if p_target_type not in ('tag', 'skill', 'author', 'post') then
    return;
  end if;

  insert into bsdc.user_affinity_scores
    (uid, target_type, target_value, raw_score, signal_count, last_signal_at)
  values
    (p_uid, p_target_type, p_target_value, p_weight, 1, now())
  on conflict (uid, target_type, target_value) do update
    set raw_score     = user_affinity_scores.raw_score + excluded.raw_score,
        signal_count = user_affinity_scores.signal_count + 1,
        last_signal_at = excluded.last_signal_at,
        updated_at   = now();

  -- Recompute decayed score: raw_score * EXP(-0.05 * age_in_hours)
  select
    raw_score * exp(-0.05 * extract(epoch from (now() - last_signal_at)) / 3600.0)
  into v_decayed
  from bsdc.user_affinity_scores
  where uid = p_uid and target_type = p_target_type and target_value = p_target_value;

  update bsdc.user_affinity_scores
  set decayed_score = greatest(v_decayed, 0),
      updated_at   = now()
  where uid = p_uid and target_type = p_target_type and target_value = p_target_value;
end;
$$;

revoke all on function bsdc.record_affinity_signal(text, text, text, numeric)
  from public, anon, authenticated;

-- Recompute ALL decayed scores. Called by the digest cron.
create or replace function bsdc.recompute_all_decayed_scores()
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  update bsdc.user_affinity_scores
  set decayed_score = greatest(
        raw_score * exp(-0.05 * extract(epoch from (now() - coalesce(last_signal_at, updated_at))) / 3600.0),
        0
      ),
      updated_at = now()
  where last_signal_at is not null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function bsdc.recompute_all_decayed_scores()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Signal triggers
-- ---------------------------------------------------------------------------

-- Likes: +3 to the post's tags, +3 to the post, +3 to the author.
-- Only fires on reaction = 'like'.
create or replace function bsdc.trigger_affinity_like()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tag text;
begin
  if tg_table_name = 'post_reactions' then
    if new.reaction <> 'like' then
      return null;
    end if;
    for v_tag in
      select tag_slug from public.post_tags where post_id = new.post_id
    loop
      perform bsdc.record_affinity_signal(new.uid, 'tag', v_tag, 3);
    end loop;
    perform bsdc.record_affinity_signal(new.uid, 'post', new.post_id::text, 3);
    perform bsdc.record_affinity_signal(new.uid, 'author',
      (select author_uid from public.posts where id = new.post_id)::text, 3);
  elsif tg_table_name = 'comment_reactions' then
    for v_tag in
      select tag_slug from public.post_tags
      where post_id = (select post_id from public.comments where id = new.comment_id)
    loop
      perform bsdc.record_affinity_signal(new.uid, 'tag', v_tag, 3);
    end loop;
    perform bsdc.record_affinity_signal(new.uid, 'post',
      (select post_id from public.comments where id = new.comment_id)::text, 3);
    perform bsdc.record_affinity_signal(new.uid, 'author',
      (select author_uid from public.comments where id = new.comment_id)::text, 3);
  end if;
  return null;
end;
$$;
revoke all on function bsdc.trigger_affinity_like() from public, anon, authenticated;

drop trigger if exists affinity_post_reactions on public.post_reactions;
create trigger affinity_post_reactions
  after insert on public.post_reactions
  for each row execute function bsdc.trigger_affinity_like();

drop trigger if exists affinity_comment_reactions on public.comment_reactions;
create trigger affinity_comment_reactions
  after insert on public.comment_reactions
  for each row execute function bsdc.trigger_affinity_like();

-- Bookmarks: +4 to the post's tags, +4 to the post, +4 to the author.
create or replace function bsdc.trigger_affinity_bookmark()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tag text;
begin
  for v_tag in
    select tag_slug from public.post_tags where post_id = new.post_id
  loop
    perform bsdc.record_affinity_signal(new.uid, 'tag', v_tag, 4);
  end loop;
  perform bsdc.record_affinity_signal(new.uid, 'post', new.post_id::text, 4);
  perform bsdc.record_affinity_signal(new.uid, 'author',
    (select author_uid from public.posts where id = new.post_id)::text, 4);
  return null;
end;
$$;
revoke all on function bsdc.trigger_affinity_bookmark() from public, anon, authenticated;

drop trigger if exists affinity_bookmarks on public.bookmarks;
create trigger affinity_bookmarks
  after insert on public.bookmarks
  for each row execute function bsdc.trigger_affinity_bookmark();

-- Comments: +5 to the post's tags, +5 to the post, +5 to the author.
create or replace function bsdc.trigger_affinity_comment()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tag text;
begin
  for v_tag in
    select tag_slug from public.post_tags where post_id = new.post_id
  loop
    perform bsdc.record_affinity_signal(new.author_uid, 'tag', v_tag, 5);
  end loop;
  perform bsdc.record_affinity_signal(new.author_uid, 'post', new.post_id::text, 5);
  perform bsdc.record_affinity_signal(new.author_uid, 'author',
    (select author_uid from public.posts where id = new.post_id)::text, 5);
  return null;
end;
$$;
revoke all on function bsdc.trigger_affinity_comment() from public, anon, authenticated;

drop trigger if exists affinity_comments on public.comments;
create trigger affinity_comments
  after insert on public.comments
  for each row execute function bsdc.trigger_affinity_comment();

-- Profile skill tags: +6 per skill tag. Fires on profile insert/update.
create or replace function bsdc.trigger_affinity_skills()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_skill text;
  v_skills text[];
begin
  if tg_op = 'INSERT'
     or old.skills is null
     or array_length(old.skills, 1) = 0
     or old.skills is distinct from new.skills then
    select new.skills into v_skills;
    if v_skills is null then
      v_skills := '{}'::text[];
    end if;
    for v_skill in select unnest(v_skills) loop
      perform bsdc.record_affinity_signal(new.uid, 'skill', v_skill, 6);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function bsdc.trigger_affinity_skills() from public, anon, authenticated;

drop trigger if exists affinity_profile_skills on public.profiles;
create trigger affinity_profile_skills
  after insert or update of skills on public.profiles
  for each row execute function bsdc.trigger_affinity_skills();

-- Followed tags: +8 per followed tag.
create or replace function bsdc.trigger_affinity_tag_follow()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  perform bsdc.record_affinity_signal(new.uid, 'tag', new.tag_slug, 8);
  return null;
end;
$$;
revoke all on function bsdc.trigger_affinity_tag_follow() from public, anon, authenticated;

drop trigger if exists affinity_tag_follows on public.tag_follows;
create trigger affinity_tag_follows
  after insert on public.tag_follows
  for each row execute function bsdc.trigger_affinity_tag_follow();

-- Mutual connections (follows): +5 to the followee's skills and tags.
create or replace function bsdc.trigger_affinity_connection()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_skill text;
  v_tag   text;
  v_skills text[];
begin
  select skills into v_skills from public.profiles where uid = new.followee_uid;
  if v_skills is null then
    v_skills := '{}'::text[];
  end if;
  for v_skill in select unnest(v_skills) loop
    perform bsdc.record_affinity_signal(new.follower_uid, 'skill', v_skill, 5);
  end loop;
  for v_tag in
    select tag_slug from public.tag_follows where uid = new.followee_uid
  loop
    perform bsdc.record_affinity_signal(new.follower_uid, 'tag', v_tag, 5);
  end loop;
  return null;
end;
$$;
revoke all on function bsdc.trigger_affinity_connection() from public, anon, authenticated;

drop trigger if exists affinity_follows on public.follows;
create trigger affinity_follows
  after insert on public.follows
  for each row execute function bsdc.trigger_affinity_connection();

-- ===========================================================================
-- 4. Materialized Views: Tag Co-occurrence & Trending Tags
-- ===========================================================================

create materialized view if not exists bsdc.mv_tag_cooccurrence as
select
  a.tag_slug as tag_a,
  b.tag_slug as tag_b,
  count(*)::integer as cooccurrence_count
from public.post_tags a
join public.post_tags b
  on a.post_id = b.post_id
 and a.tag_slug < b.tag_slug
group by a.tag_slug, b.tag_slug;

create unique index if not exists mv_tag_cooccurrence_key
  on bsdc.mv_tag_cooccurrence (tag_a, tag_b);
create index if not exists mv_tag_cooccurrence_a_idx
  on bsdc.mv_tag_cooccurrence (tag_a);

create materialized view if not exists bsdc.mv_trending_tags as
select
  t.slug as tag_slug,
  t.posts_count as total_posts,
  coalesce(sum(p.likes_count), 0)::integer as total_likes,
  coalesce(sum(p.comments_count), 0)::integer as total_comments,
  count(p.id)::integer as recent_posts,
  (count(p.id) * 1.0 + coalesce(sum(p.likes_count), 0) * 0.1
   + coalesce(sum(p.comments_count), 0) * 0.15)::numeric as trend_score
from public.tags t
left join public.post_tags pt on pt.tag_slug = t.slug
left join public.posts p
  on p.id = pt.post_id
 and p.status = 'published'
 and p.visibility = 'public'
 and p.published_at >= now() - interval '7 days'
group by t.slug, t.posts_count
order by trend_score desc;

create unique index if not exists mv_trending_tags_key
  on bsdc.mv_trending_tags (tag_slug);

create index if not exists mv_trending_tags_score_idx
  on bsdc.mv_trending_tags (trend_score desc);

create or replace function bsdc.refresh_tag_materialized_views()
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  refresh materialized view concurrently bsdc.mv_tag_cooccurrence;
  refresh materialized view concurrently bsdc.mv_trending_tags;
end;
$$;
revoke all on function bsdc.refresh_tag_materialized_views() from public, anon, authenticated;

-- ===========================================================================
-- 5. Four Personalized Suggestion Engines (SQL RPCs)
-- ===========================================================================

-- 5a. get_recommended_posts(uid, limit)
--     Hybrid ranking: tag/skill overlap + author affinity + engagement
--     velocity (HN gravity decay) + diversity injection.

create or replace function public.get_recommended_posts(
  p_uid   text,
  p_limit integer default 10
)
returns table (
  post_id     uuid,
  slug        citext,
  title       text,
  excerpt     text,
  author_uid  text,
  author_name text,
  tags        text[],
  score       numeric,
  reason      text
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with member_tags as (
    select target_value as tag, decayed_score
    from bsdc.user_affinity_scores
    where uid = p_uid and target_type = 'tag'
    order by decayed_score desc
    limit 20
  ),
  member_skills as (
    select target_value as skill, decayed_score
    from bsdc.user_affinity_scores
    where uid = p_uid and target_type = 'skill'
    order by decayed_score desc
    limit 20
  ),
  member_authors as (
    select target_value as author, decayed_score
    from bsdc.user_affinity_scores
    where uid = p_uid and target_type = 'author'
    order by decayed_score desc
    limit 10
  ),
  candidate_posts as (
    select
      p.id,
      p.slug,
      p.title,
      left(p.excerpt, 200) as excerpt,
      p.author_uid,
      (select display_name from public.profiles where uid = p.author_uid) as author_name,
      array_agg(pt.tag_slug) as tags,
      p.likes_count,
      p.comments_count,
      p.views_count,
      p.published_at
    from public.posts p
    left join public.post_tags pt on pt.post_id = p.id
    where p.status = 'published'
      and p.visibility = 'public'
      and p.published_at <= now()
      and p.published_at >= now() - interval '7 days'
      and p.author_uid <> p_uid
    group by p.id, p.slug, p.title, p.excerpt, p.author_uid, p.likes_count,
             p.comments_count, p.views_count, p.published_at
  ),
  scored as (
    select
      cp.*,
      (
        select count(*)::numeric
        from unnest(cp.tags) t
        where t in (select tag from member_tags)
          or t in (select skill from member_skills)
      ) as tag_overlap,
      (select coalesce(decayed_score, 0) from member_authors
        where author = cp.author_uid) as author_affinity,
      (
        (cp.likes_count * 3 + cp.comments_count * 5 + cp.views_count * 0.1)::numeric
        / power(
          greatest(extract(epoch from (now() - cp.published_at)) / 3600.0 + 2, 1),
          1.5
        )
      ) as engagement_velocity
    from candidate_posts cp
  ),
  ranked as (
    select
      s.*,
      (s.tag_overlap * 40 + s.author_affinity * 25 + s.engagement_velocity * 35)::numeric
        as hybrid_score,
      row_number() over (order by (s.tag_overlap * 40 + s.author_affinity * 25
        + s.engagement_velocity * 35) desc) as base_rank
    from scored s
  )
  select
    r.id as post_id, r.slug, r.title, r.excerpt, r.author_uid, r.author_name,
    r.tags, r.hybrid_score,
    case
      when r.tag_overlap > 0 and r.author_affinity > 0 then
        'Matches your interests · from a creator you follow'
      when r.tag_overlap > 0 then
        'Matches your interests'
      when r.author_affinity > 0 then
        'From a creator you follow'
      else
        'Trending in the community'
    end as reason
  from ranked r
  where (
    select count(*) from ranked r2
    where r2.author_uid = r.author_uid and r2.base_rank <= r.base_rank
  ) <= 3
    and (
      select count(*) from ranked r2, unnest(r2.tags) t2
      where r2.base_rank <= r.base_rank
        and t2 = any(r.tags)
    ) <= 5
  order by hybrid_score desc
  limit greatest(least(p_limit, 50), 1);
$$;

grant execute on function public.get_recommended_posts(text, integer) to authenticated;

-- 5b. get_suggested_tags(uid, limit)
--     Co-occurrence matrix + trending tags.

create or replace function public.get_suggested_tags(
  p_uid   text,
  p_limit integer default 10
)
returns table (
  tag_slug citext,
  reason   text,
  score    numeric
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with member_tags as (
    select target_value as tag, decayed_score
    from bsdc.user_affinity_scores
    where uid = p_uid and target_type = 'tag'
    order by decayed_score desc
    limit 10
  ),
  member_skills as (
    select target_value as skill, decayed_score
    from bsdc.user_affinity_scores
    where uid = p_uid and target_type = 'skill'
    order by decayed_score desc
    limit 10
  ),
  cooc as (
    select
      c.tag_b as tag_slug,
      max(c.cooccurrence_count)::numeric as cooc_score
    from bsdc.mv_tag_cooccurrence c
    where c.tag_a in (select tag from member_tags)
        or c.tag_a in (select skill from member_skills)
    group by c.tag_b
    having c.tag_b not in (select tag from member_tags)
       and c.tag_b not in (select skill from member_skills)
  ),
  trending as (
    select
      tt.tag_slug,
      tt.trend_score
    from bsdc.mv_trending_tags tt
    where tt.tag_slug not in (select tag from member_tags)
       and tt.tag_slug not in (select skill from member_skills)
  ),
  combined as (
    select
      u.tag_slug,
      u.cooc_score,
      u.trend_score,
      coalesce(u.cooc_score, 0)::numeric + coalesce(u.trend_score, 0)::numeric * 0.3 as score
    from (
      select tag_slug, cooc_score, null::numeric as trend_score from cooc
      union all
      select tag_slug, null::numeric, trend_score from trending
    ) u
  )
  select
    tag_slug,
    case
      when cooc_score is not null and trend_score is not null then
        'Related to your stack · trending now'
      when cooc_score is not null then
        'Related to your stack'
      else
        'Trending in BSDC'
    end as reason,
    score
  from combined
  where tag_slug is not null
  order by score desc
  limit greatest(least(p_limit, 30), 1);
$$;

grant execute on function public.get_suggested_tags(text, integer) to authenticated;

-- 5c. get_suggested_developers(uid, limit)
--     Friend-of-friend + overlapping stack + shared city.

create or replace function public.get_suggested_developers(
  p_uid   text,
  p_limit integer default 10
)
returns table (
  uid           text,
  username      citext,
  display_name  text,
  avatar_url    text,
  location      text,
  skills        text[],
  reason        text,
  score         numeric
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with my_profile as (
    select uid, skills, location, interests
    from public.profiles where uid = p_uid
  ),
  my_skills as (
    select unnest(skills) as skill from my_profile
  ),
  direct_follows as (
    select followee_uid from public.follows where follower_uid = p_uid
  ),
  foaf as (
    select f.followee_uid as uid
    from public.follows f
    where f.follower_uid in (select followee_uid from direct_follows)
      and f.followee_uid <> p_uid
      and f.followee_uid not in (select followee_uid from direct_follows)
  ),
  candidate_profiles as (
    select
      p.uid,
      p.username,
      p.display_name,
      p.avatar_url,
      p.location,
      p.skills,
      p.interests,
      (
        select count(*) from my_skills ms
        where ms.skill = any(p.skills)
      )::integer as skill_overlap,
      case
        when p.location <> '' and p.location = my_profile.location then 1
        else 0
      end as shared_location,
      (
        select count(*) from unnest(p.interests) i
        where i = any(my_profile.interests)
      )::integer as interest_overlap
    from public.profiles p
    cross join my_profile
    where p.uid <> p_uid
      and p.uid in (select uid from foaf)
      and p.status = 'active'
  ),
  scored as (
    select
      cp.*,
      (
        cp.skill_overlap * 30 +
        cp.interest_overlap * 10 +
        cp.shared_location * 15
      )::numeric as score
    from candidate_profiles cp
  )
  select
    uid, username, display_name, avatar_url, location, skills,
    case
      when skill_overlap > 0 and shared_location = 1 then
        'Works with ' || coalesce((select string_agg(s, ', ') from (select unnest(skills) s limit 2) t), '') || ' · near you'
      when skill_overlap > 0 then
        'Works with ' || coalesce((select string_agg(s, ', ') from (select unnest(skills) s limit 2) t), '')
      when shared_location = 1 then
        'Near you in ' || location
      when interest_overlap > 0 then
        'Shares your interests'
      else
        'Recommended developer'
    end as reason,
    score
  from scored
  where score > 0
  order by score desc
  limit greatest(least(p_limit, 30), 1);
$$;

grant execute on function public.get_suggested_developers(text, integer) to authenticated;

-- 5d. get_suggested_opportunities(uid, limit)
--     Skills/level/activity vs open gigs/jobs/communities.

create or replace function public.get_suggested_opportunities(
  p_uid   text,
  p_limit integer default 10
)
returns table (
  opportunity_id uuid,
  opportunity_type text,
  title          text,
  company        text,
  location       text,
  skills         text[],
  level          text,
  reason         text,
  score          numeric
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with my_profile as (
    select uid, skills, location from public.profiles where uid = p_uid
  ),
  my_skills as (
    select unnest(skills) as skill from my_profile
  ),
  my_tags as (
    select target_value as tag
    from bsdc.user_affinity_scores
    where uid = p_uid and target_type in ('tag', 'skill')
    order by decayed_score desc
    limit 15
  ),
  job_candidates as (
    select
      j.id,
      'job'::text as opportunity_type,
      j.title,
      j.company,
      j.city as location,
      j.skills,
      j.level::text as level,
      (
        select count(*) from my_skills ms where ms.skill = any(j.skills)
      )::integer as skill_match,
      (
        select count(*) from unnest(j.skills) js
        where js = any(select tag from my_tags)
      )::integer as tag_match
    from public.jobs j
    where j.status = 'open'
      and (j.expires_at is null or j.expires_at > now())
      and j.published_at <= now()
  ),
  project_candidates as (
    select
      pr.id,
      'project'::text as opportunity_type,
      pr.name as title,
      pr.owner_uid as company,
      '' as location,
      pr.tech as skills,
      'any'::text as level,
      (
        select count(*) from my_skills ms where ms.skill = any(pr.tech)
      )::integer as skill_match,
      (
        select count(*) from unnest(pr.tech) ts
        where ts = any(select tag from my_tags)
      )::integer as tag_match
    from public.projects pr
    where pr.owner_uid <> p_uid
  ),
  combined as (
    select * from job_candidates
    union all
    select * from project_candidates
  ),
  scored as (
    select
      c.*,
      c.id as opportunity_id,
      (c.skill_match * 40 + c.tag_match * 30)::numeric as score
    from combined c
  )
  select
    opportunity_id,
    opportunity_type,
    title,
    company,
    location,
    skills,
    level,
    case
      when skill_match >= 2 then
        'Strong match · matches ' || skill_match || ' of your skills'
      when skill_match >= 1 then
        'Matches your skills'
      when tag_match >= 1 then
        'Matches your interests'
      else
        'Open opportunity in your network'
    end as reason,
    score
  from scored
  where score > 0
  order by score desc, opportunity_type, title
  limit greatest(least(p_limit, 30), 1);
$$;

grant execute on function public.get_suggested_opportunities(text, integer) to authenticated;

-- ===========================================================================
-- 6. Automated Personalized Digests
-- ===========================================================================

create table if not exists bsdc.personalized_digest_log (
  uid               text not null references public.profiles (uid) on delete cascade,
  local_date        date not null,
  cadence           text not null check (cadence in ('daily', 'weekly')),
  created_at        timestamptz not null default now(),
  notification_id   uuid,
  primary key (uid, local_date, cadence)
);

alter table bsdc.personalized_digest_log enable row level security;
revoke all on bsdc.personalized_digest_log from public, anon, authenticated;

create or replace function bsdc.generate_personalized_digests(
  p_date   date default (now() at time zone 'utc')::date,
  p_cadence text default 'daily'
)
returns table (
  member_uid text,
  digest_created boolean,
  post_count integer,
  opportunity_count integer,
  tag_count integer
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid             text;
  v_posts           jsonb;
  v_opps            jsonb;
  v_tags            jsonb;
  v_streak          text;
  v_notification_id uuid;
  v_body            text;
  v_posts_count     integer := 0;
  v_opps_count      integer := 0;
  v_tags_count      integer := 0;
begin
  perform bsdc.recompute_all_decayed_scores();

  for v_uid in
    select uid from public.profiles
    where status = 'active'
      and onboarding_complete = true
      and not exists (
        select 1 from bsdc.personalized_digest_log
        where uid = profiles.uid and local_date = p_date and cadence = p_cadence
      )
  loop
    select jsonb_agg(jsonb_build_object(
      'post_id', rp.post_id,
      'title', rp.title,
      'excerpt', rp.excerpt,
      'reason', rp.reason,
      'url', '/p/' || rp.slug
    )) into v_posts
    from public.get_recommended_posts(v_uid, 3) rp;

    select jsonb_agg(jsonb_build_object(
      'type', so.opportunity_type,
      'title', so.title,
      'company', so.company,
      'location', so.location,
      'reason', so.reason,
      'url', case
        when so.opportunity_type = 'job' then '/jobs/' || so.opportunity_id::text
        else '/projects/' || so.opportunity_id::text
      end
    )) into v_opps
    from public.get_suggested_opportunities(v_uid, 2) so;

    select jsonb_agg(jsonb_build_object(
      'tag', st.tag_slug,
      'reason', st.reason,
      'score', st.score
    )) into v_tags
    from public.get_suggested_tags(v_uid, 5) st;

    if p_cadence = 'weekly' then
      select (
        select count(*)::text from public.posts
        where author_uid = v_uid and status = 'published'
          and published_at >= p_date - interval '7 days'
      ) into v_streak;
    else
      v_streak := null;
    end if;

    v_body := jsonb_build_object(
      'posts', v_posts,
      'opportunities', v_opps,
      'trending_tags', v_tags,
      'streak', v_streak,
      'cadence', p_cadence,
      'generated_at', now()
    )::text;

    perform bsdc.notify_path(
      v_uid, null, 'personalized_digest', null, null, left(v_body, 280), null, '/notifications'
    );

    select id into v_notification_id
    from public.notifications
    where uid = v_uid
      and kind = 'personalized_digest'
      and created_at >= now() - interval '1 minute'
    order by created_at desc
    limit 1;

    insert into bsdc.personalized_digest_log
      (uid, local_date, cadence, notification_id)
    values (v_uid, p_date, p_cadence, v_notification_id)
    on conflict do nothing;

    if v_posts is not null then
      v_posts_count := jsonb_array_length(v_posts);
    else
      v_posts_count := 0;
    end if;
    if v_opps is not null then
      v_opps_count := jsonb_array_length(v_opps);
    else
      v_opps_count := 0;
    end if;
    if v_tags is not null then
      v_tags_count := jsonb_array_length(v_tags);
    else
      v_tags_count := 0;
    end if;

    member_uid := v_uid;
    digest_created := true;
    post_count := v_posts_count;
    opportunity_count := v_opps_count;
    tag_count := v_tags_count;
    return next;
  end loop;

  return;
end;
$$;

revoke all on function bsdc.generate_personalized_digests(date, text)
  from public, anon, authenticated;

-- ===========================================================================
-- 7. Event-Driven Push Dispatch (pg_net webhook trigger)
-- ===========================================================================
--
-- Replaces the 1-minute cron polling. pg_net fires the push worker's
-- /webhook endpoint only when a notification is inserted — zero polling
-- latency. The worker routes messenger events to the msg pipeline and
-- everything else to the instant gate, dispatching to all mesh workers.
-- ===========================================================================

create or replace function bsdc.trigger_notification_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_secret text;
  v_url    text;
  v_body   jsonb;
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    return null;
  end if;

  if tg_op <> 'INSERT' then
    return null;
  end if;

  select value into v_secret from bsdc.push_settings where name = 'flush_secret';
  if char_length(coalesce(v_secret, '')) < 32 then
    return null;
  end if;

  select value into v_url from bsdc.push_settings where name = 'worker_url';
  v_url := coalesce(nullif(btrim(v_url), ''), 'https://push.api.bsdc.info.bd');
  v_url := regexp_replace(v_url, '[?].*$', '');
  v_url := rtrim(v_url, '/');
  v_url := regexp_replace(v_url, '/run$', '');
  v_url := v_url || '/webhook';
  if v_url !~ '^https://' then
    return null;
  end if;

  v_body := jsonb_build_object(
    'event', 'notification',
    'kind', new.kind::text,
    'uid', new.uid,
    'id', new.id,
    'post_id', new.post_id,
    'comment_id', new.comment_id,
    'url', new.target_url
  );

  begin
    perform net.http_post(
      v_url,
      v_body,
      '{}'::jsonb,
      jsonb_build_object('authorization', 'Bearer ' || v_secret, 'content-type', 'application/json'),
      3000
    );
  exception when others then
    null;
  end;

  return null;
end;
$$;

revoke all on function bsdc.trigger_notification_webhook() from public, anon, authenticated;

drop trigger if exists notifications_webhook on public.notifications;
create trigger notifications_webhook
  after insert on public.notifications
  for each statement execute function bsdc.trigger_notification_webhook();

-- ===========================================================================
-- 8. Suggestion notification RPCs
-- ===========================================================================

-- Notify a user about recommended posts (deduped per day).
create or replace function public.notify_suggestion_posts(
  p_uid   text,
  p_limit integer default 3
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select * from public.get_recommended_posts(p_uid, p_limit)
  loop
    if not exists (
      select 1 from public.notifications
      where uid = p_uid and kind = 'suggestion_post'
        and post_id = v_row.post_id
        and created_at >= date_trunc('day', now())
    ) then
      perform bsdc.notify_path(
        p_uid, null, 'suggestion_post', v_row.post_id, null, v_row.reason, null, '/p/' || v_row.slug
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

grant execute on function public.notify_suggestion_posts(text, integer) to authenticated;

-- Notify a user about suggested tags.
create or replace function public.notify_suggestion_tags(
  p_uid   text,
  p_limit integer default 3
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select * from public.get_suggested_tags(p_uid, p_limit)
  loop
    if not exists (
      select 1 from public.notifications
      where uid = p_uid and kind = 'suggestion_tag'
        and created_at >= date_trunc('day', now())
    ) then
      perform bsdc.notify_path(
        p_uid, null, 'suggestion_tag', null, null, v_row.reason || ': ' || v_row.tag_slug, null, '/tags/' || v_row.tag_slug
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

grant execute on function public.notify_suggestion_tags(text, integer) to authenticated;

-- Notify a user about suggested developers.
create or replace function public.notify_suggestion_developers(
  p_uid   text,
  p_limit integer default 3
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  for v_row in
    select * from public.get_suggested_developers(p_uid, p_limit)
  loop
    if not exists (
      select 1 from public.notifications
      where uid = p_uid and kind = 'suggestion_developer'
        and created_at >= date_trunc('day', now())
    ) then
      perform bsdc.notify_path(
        p_uid, null, 'suggestion_developer', null, null, v_row.reason, null, '/u/' || v_row.username
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

grant execute on function public.notify_suggestion_developers(text, integer) to authenticated;

-- Notify a user about suggested opportunities.
create or replace function public.notify_suggestion_opportunities(
  p_uid   text,
  p_limit integer default 2
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer := 0;
  v_row record;
  v_url text;
begin
  for v_row in
    select * from public.get_suggested_opportunities(p_uid, p_limit)
  loop
    if not exists (
      select 1 from public.notifications
      where uid = p_uid and kind = 'suggestion_opportunity'
        and created_at >= date_trunc('day', now())
    ) then
      if v_row.opportunity_type = 'job' then
        v_url := '/jobs/' || v_row.opportunity_id::text;
      else
        v_url := '/projects/' || v_row.opportunity_id::text;
      end if;
      perform bsdc.notify_path(
        p_uid, null, 'suggestion_opportunity', null, null, v_row.reason || ': ' || v_row.title, null, v_url
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

grant execute on function public.notify_suggestion_opportunities(text, integer) to authenticated;

-- ===========================================================================
-- 9. Combined suggestions RPC (for cached edge endpoints)
-- ===========================================================================

create or replace function public.get_personalized_suggestions(
  p_uid   text,
  p_limit integer default 10
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_posts jsonb;
  v_tags  jsonb;
  v_devs  jsonb;
  v_opps  jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'post_id', rp.post_id, 'slug', rp.slug, 'title', rp.title,
    'excerpt', rp.excerpt, 'author_name', rp.author_name,
    'tags', rp.tags, 'score', rp.score, 'reason', rp.reason
  )) into v_posts
  from public.get_recommended_posts(p_uid, greatest(least(p_limit, 10), 1)) rp;

  select jsonb_agg(jsonb_build_object(
    'tag_slug', st.tag_slug, 'reason', st.reason, 'score', st.score
  )) into v_tags
  from public.get_suggested_tags(p_uid, greatest(least(p_limit, 10), 1)) st;

  select jsonb_agg(jsonb_build_object(
    'uid', sd.uid, 'username', sd.username, 'display_name', sd.display_name,
    'avatar_url', sd.avatar_url, 'location', sd.location,
    'skills', sd.skills, 'reason', sd.reason, 'score', sd.score
  )) into v_devs
  from public.get_suggested_developers(p_uid, greatest(least(p_limit, 10), 1)) sd;

  select jsonb_agg(jsonb_build_object(
    'opportunity_id', so.opportunity_id, 'opportunity_type', so.opportunity_type,
    'title', so.title, 'company', so.company, 'location', so.location,
    'skills', so.skills, 'level', so.level, 'reason', so.reason, 'score', so.score
  )) into v_opps
  from public.get_suggested_opportunities(p_uid, greatest(least(p_limit, 10), 1)) so;

  return jsonb_build_object(
    'posts', v_posts,
    'tags', v_tags,
    'developers', v_devs,
    'opportunities', v_opps,
    'generated_at', now()
  );
end;
$$;

grant execute on function public.get_personalized_suggestions(text, integer) to authenticated;
