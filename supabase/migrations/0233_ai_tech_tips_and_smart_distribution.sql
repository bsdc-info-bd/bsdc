-- 0233 — AI tech tips: published entities, tag-matched distribution, budget ledger.
--
-- Part 3 of the push/distributed-engagement programme. The Workers AI batch
-- generator (`ai-digest-worker/`) produces a bounded daily pool of standalone
-- micro-tips; this migration is where they become first-class, public,
-- SEO-indexed entities and where they are matched to members.
--
-- Budget honesty (read before touching the caps): the Workers AI free tier
-- grants 10,000 Neurons/day. The generator therefore treats generations —
-- not users — as the scarce resource: its daily pool is sized from the
-- active-member count `U` but hard-capped (1,500 generations/day absolute,
-- circuit breaker at 9,000 estimated Neurons), so cost is flat from 50 to
-- 100M members. Distribution is pure SQL tag matching over
-- `profiles.skills`/`interests` against `category_tags`, at most two tips
-- per member per local day, never repeating a tip (`bsdc.ai_tip_deliveries`
-- is the seen-ledger). Generation and distribution are separate RPCs so a
-- failed generation run can never strand already-published tips.
--
-- Secret model unchanged from 0217/0232: worker-called functions are
-- anon-executable but raise 42501 unless bsdc.push_secret_matches() passes.
-- The generator holds the publishable key + flush secret only, never a
-- service key. Public reads go through two definer RPCs (list/get) that
-- only ever return `status = 'published'` rows.

set search_path = public, bsdc, extensions, pg_temp;

-- ===========================================================================
-- 1. Notification kind
-- ===========================================================================

do $$
begin
  if not exists (
    select 1 from pg_enum e
    join pg_type t on t.oid = e.enumtypid
    where t.typname = 'bsdc_notification_kind' and e.enumlabel = 'ai_tip'
  ) then
    alter type bsdc_notification_kind add value 'ai_tip';
  end if;
end
$$;

-- ===========================================================================
-- 2. ai_tech_tips — the published entity
-- ===========================================================================

create table if not exists public.ai_tech_tips (
  id            uuid primary key default gen_random_uuid(),
  slug          citext not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,79}$'),
  title         text not null check (char_length(btrim(title)) between 1 and 120),
  summary       text not null check (char_length(btrim(summary)) between 1 and 280),
  markdown_body text not null check (char_length(btrim(markdown_body)) between 1 and 60000),
  category_tags text[] not null default '{}' check (coalesce(array_length(category_tags, 1), 0) <= 12),
  difficulty    text not null default 'beginner'
                check (difficulty in ('beginner', 'intermediate', 'advanced')),
  status        text not null default 'draft'
                check (status in ('draft', 'published', 'archived')),
  model         text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  published_at  timestamptz
);

alter table public.ai_tech_tips enable row level security;

drop policy if exists ai_tech_tips_public_read on public.ai_tech_tips;
create policy ai_tech_tips_public_read
  on public.ai_tech_tips
  for select to anon, authenticated
  using (status = 'published');

drop policy if exists ai_tech_tips_deny_write on public.ai_tech_tips;
create policy ai_tech_tips_deny_write
  on public.ai_tech_tips
  for all to public
  using (false) with check (false);

create index if not exists ai_tech_tips_public_idx
  on public.ai_tech_tips (published_at desc nulls last, created_at desc)
  where status = 'published';
create index if not exists ai_tech_tips_tags_gin_idx
  on public.ai_tech_tips using gin (category_tags)
  where status = 'published';
create index if not exists ai_tech_tips_difficulty_idx
  on public.ai_tech_tips (difficulty)
  where status = 'published';

revoke all on table public.ai_tech_tips from public;
grant select on table public.ai_tech_tips to anon, authenticated;

comment on table public.ai_tech_tips is
  'Workers-AI-generated standalone micro-tips, published as SEO entities at /tips/[slug]. Written only by ai_publish_tips (secret-gated); public reads are published-only via RLS and the list/get RPCs.';

drop trigger if exists ai_tech_tips_touch on public.ai_tech_tips;
create trigger ai_tech_tips_touch before update on public.ai_tech_tips
  for each row execute function bsdc.touch_updated_at();

-- ===========================================================================
-- 3. Delivery + generation ledgers (private, never exposed)
-- ===========================================================================

create table if not exists bsdc.ai_tip_deliveries (
  uid          text not null references public.profiles (uid) on delete cascade,
  tip_id       uuid not null references public.ai_tech_tips (id) on delete cascade,
  local_date   date not null,
  created_at   timestamptz not null default now(),
  primary key (uid, tip_id)
);
create index if not exists ai_tip_deliveries_day_idx
  on bsdc.ai_tip_deliveries (uid, local_date);

create table if not exists bsdc.ai_generation_log (
  id              uuid primary key default gen_random_uuid(),
  run_date        date not null,
  model           text not null default '',
  requested       integer not null default 0 check (requested >= 0),
  inserted        integer not null default 0 check (inserted >= 0),
  skipped_invalid integer not null default 0 check (skipped_invalid >= 0),
  tokens_estimate integer not null default 0 check (tokens_estimate >= 0),
  neurons_estimate integer not null default 0 check (neurons_estimate >= 0),
  created_at      timestamptz not null default now()
);
create index if not exists ai_generation_log_date_idx
  on bsdc.ai_generation_log (run_date desc);

alter table bsdc.ai_tip_deliveries enable row level security;
alter table bsdc.ai_generation_log enable row level security;
revoke all on table bsdc.ai_tip_deliveries from public, anon, authenticated;
revoke all on table bsdc.ai_generation_log from public, anon, authenticated;
drop policy if exists ai_tip_deliveries_deny_direct_access on bsdc.ai_tip_deliveries;
create policy ai_tip_deliveries_deny_direct_access
  on bsdc.ai_tip_deliveries
  for all to public using (false) with check (false);
drop policy if exists ai_generation_log_deny_direct_access on bsdc.ai_generation_log;
create policy ai_generation_log_deny_direct_access
  on bsdc.ai_generation_log
  for all to public using (false) with check (false);

comment on table bsdc.ai_tip_deliveries is
  'Seen-ledger for AI tip fan-out: one row per (member, tip) ever delivered. Its existence is what guarantees no member receives the same tip twice, at any scale.';
comment on table bsdc.ai_generation_log is
  'One row per generator run: requested/inserted counts + token/neuron estimates driving the daily circuit breaker (see ai_daily_budget).';

-- ===========================================================================
-- 4. Budget snapshot (the generator's pool-sizing input)
-- ===========================================================================

create or replace function public.ai_daily_budget(p_secret text)
returns table (
  active_users integer,
  published_tips integer,
  tips_today integer,
  generations_today integer,
  neurons_estimate_today integer,
  run_date date
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    (select count(*)::integer from public.profiles p where p.status = 'active'),
    (select count(*)::integer from public.ai_tech_tips t where t.status = 'published'),
    (select count(*)::integer from public.ai_tech_tips t
      where t.status = 'published' and (t.published_at at time zone 'Asia/Dhaka')::date = v_today),
    (select coalesce(sum(requested), 0)::integer from bsdc.ai_generation_log l where l.run_date = v_today),
    (select coalesce(sum(neurons_estimate), 0)::integer from bsdc.ai_generation_log l where l.run_date = v_today),
    v_today;
end;
$$;

revoke all on function public.ai_daily_budget(text) from public, authenticated;
grant execute on function public.ai_daily_budget(text) to anon;

comment on function public.ai_daily_budget(text) is
  'Secret-gated pool-sizing snapshot for the AI tip generator: active members U, pool sizes, and today''s generation/neuron estimates for the circuit breaker.';

-- ===========================================================================
-- 5. Publish a generated batch (the only writer of ai_tech_tips)
-- ===========================================================================

create or replace function public.ai_publish_tips(
  p_secret text,
  p_tips   jsonb,
  p_model  text default '@cf/meta/llama-3.2-1b-instruct'
)
returns table (
  slug text,
  title text,
  summary text,
  difficulty text,
  category_tags text[],
  status text
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_item jsonb;
  v_slug text;
  v_base_slug text;
  v_n integer;
  v_title text;
  v_summary text;
  v_body text;
  v_tags text[];
  v_difficulty text;
  v_out_status text;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_tips is null or jsonb_typeof(p_tips) <> 'array' then
    return;
  end if;

  for v_item in select value from jsonb_array_elements(p_tips)
  loop
    v_title := left(btrim(coalesce(v_item ->> 'title', '')), 120);
    v_summary := left(btrim(coalesce(v_item ->> 'summary', '')), 280);
    v_body := coalesce(v_item ->> 'markdown_body', '');
    v_difficulty := lower(btrim(coalesce(v_item ->> 'difficulty', 'beginner')));
    v_base_slug := lower(left(
      regexp_replace(btrim(coalesce(v_item ->> 'slug', '')), '[^a-z0-9]+', '-', 'g'),
      80));
    v_base_slug := regexp_replace(v_base_slug, '(^-+|-+$)', '', 'g');

    select coalesce(array_agg(t order by ord), '{}'::text[]) into v_tags
      from (
        select lower(btrim(t)) as t, ord
          from jsonb_array_elements_text(coalesce(v_item -> 'category_tags', '[]'::jsonb))
               with ordinality as e(t, ord)
         where lower(btrim(t)) ~ '^[a-z0-9][a-z0-9-]{0,23}$'
      ) s;

    if v_title = '' or v_summary = '' or char_length(btrim(v_body)) < 1
       or v_base_slug = '' or char_length(v_base_slug) < 3
       or v_difficulty not in ('beginner', 'intermediate', 'advanced') then
      slug := nullif(v_base_slug, '');
      title := v_title;
      summary := v_summary;
      difficulty := v_difficulty;
      category_tags := coalesce(v_tags, '{}'::text[]);
      status := 'rejected';
      return next;
      continue;
    end if;

    -- Collision suffix: -2, -3, ... until the slug is free (bounded).
    v_slug := v_base_slug;
    v_n := 2;
    while exists (select 1 from public.ai_tech_tips t where t.slug = v_slug) loop
      v_slug := left(v_base_slug, 80 - char_length(v_n::text) - 1) || '-' || v_n::text;
      v_n := v_n + 1;
      if v_n > 1000 then
        exit;
      end if;
    end loop;

    insert into public.ai_tech_tips
      (slug, title, summary, markdown_body, category_tags, difficulty, status, model, published_at, updated_at)
    values
      (v_slug, v_title, v_summary, left(v_body, 60000), coalesce(v_tags, '{}'::text[]),
       v_difficulty, 'published', left(coalesce(p_model, ''), 80), now(), now())
    on conflict (slug) do nothing
    returning ai_tech_tips.status into v_out_status;

    slug := v_slug;
    title := v_title;
    summary := v_summary;
    difficulty := v_difficulty;
    category_tags := coalesce(v_tags, '{}'::text[]);
    status := coalesce(v_out_status, 'published');
    return next;
  end loop;
  return;
end;
$$;

revoke all on function public.ai_publish_tips(text, jsonb, text) from public, authenticated;
grant execute on function public.ai_publish_tips(text, jsonb, text) to anon;

comment on function public.ai_publish_tips(text, jsonb, text) is
  'Secret-gated batch publisher: validates each generated tip, de-duplicates slugs with numeric suffixes, inserts as published, and reports per-item status (published/rejected). Invalid items never abort the batch.';

-- ===========================================================================
-- 6. Record a generation run (feeds the circuit breaker)
-- ===========================================================================

create or replace function public.ai_record_generation(
  p_secret        text,
  p_model         text default '',
  p_requested     integer default 0,
  p_inserted      integer default 0,
  p_skipped       integer default 0,
  p_tokens        integer default 0,
  p_neurons       integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into bsdc.ai_generation_log
    (run_date, model, requested, inserted, skipped_invalid, tokens_estimate, neurons_estimate)
  values
    ((now() at time zone 'Asia/Dhaka')::date,
     left(coalesce(p_model, ''), 80),
     greatest(0, coalesce(p_requested, 0)),
     greatest(0, coalesce(p_inserted, 0)),
     greatest(0, coalesce(p_skipped, 0)),
     greatest(0, coalesce(p_tokens, 0)),
     greatest(0, coalesce(p_neurons, 0)))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.ai_record_generation(text, text, integer, integer, integer, integer, integer) from public, authenticated;
grant execute on function public.ai_record_generation(text, text, integer, integer, integer, integer, integer) to anon;

-- ===========================================================================
-- 7. Tag-matched fan-out (distribution; zero inference)
-- ===========================================================================

create or replace function public.ai_fanout_tips(
  p_secret text,
  p_limit  integer default 200,
  p_at     timestamptz default now()
)
returns table (uid text, tip_slug text, created boolean)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_limit integer := greatest(1, least(coalesce(p_limit, 200), 1000));
  v_member record;
  v_tip record;
  v_tz text;
  v_local_date date;
  v_today_tips integer;
  v_today_notifs integer;
  v_target integer;
  v_match_kind text;
  v_subject text;
  v_nid uuid;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  for v_member in
    select p.uid, p.skills, p.interests, p.smart_daily_target,
           coalesce(p.timezone, p.quiet_hours_tz) as tz
      from public.profiles p
     where p.status = 'active'
       and p.smart_notifications_enabled
       and p.notification_digest_mode <> 'off'
     order by p.uid
  loop
    uid := v_member.uid;
    tip_slug := null;
    created := false;

    v_tz := bsdc.safe_timezone_name(v_member.tz);
    v_local_date := (v_at at time zone v_tz)::date;

    select count(*) into v_today_tips
      from bsdc.ai_tip_deliveries d
     where d.uid = v_member.uid and d.local_date = v_local_date;
    if v_today_tips >= 2 then
      continue;
    end if;

    select count(*) into v_today_notifs
      from public.notifications n
     where n.uid = v_member.uid
       and (n.created_at at time zone v_tz)::date = v_local_date;
    v_target := greatest(coalesce(v_member.smart_daily_target, 5), 5);
    if v_today_notifs >= v_target then
      continue;
    end if;

    -- Best unseen tip: tag overlap with skills+interests first (most tags
    -- wins, then newest), else the newest unseen tip overall.
    select t.id, t.slug, t.title, t.summary, t.category_tags
      into v_tip
      from public.ai_tech_tips t
     where t.status = 'published'
       and not exists (
         select 1 from bsdc.ai_tip_deliveries d
          where d.uid = v_member.uid and d.tip_id = t.id
       )
       and not exists (
         select 1 from public.notifications n
          where n.uid = v_member.uid and n.subject_key = 'ai_tip:' || t.id::text
       )
     order by
       case when coalesce(t.category_tags, '{}'::text[]) && coalesce(v_member.skills, '{}'::text[])
                  or coalesce(t.category_tags, '{}'::text[]) && coalesce(v_member.interests, '{}'::text[])
            then 0 else 1 end,
       (select count(*) from unnest(coalesce(t.category_tags, '{}'::text[])) tag
         where tag = any (coalesce(v_member.skills, '{}'::text[]))
            or tag = any (coalesce(v_member.interests, '{}'::text[]))) desc,
       t.published_at desc nulls last, t.created_at desc
     limit 1;
    if not found then
      continue;
    end if;

    v_subject := 'ai_tip:' || v_tip.id::text;

   insert into bsdc.ai_tip_deliveries (uid, tip_id, local_date, created_at)
    values (v_member.uid, v_tip.id, v_local_date, v_at)
    on conflict (uid, tip_id) do nothing;
    if not found then
      continue;
    end if;

    v_nid := null;
    insert into public.notifications
      (uid, actor_uid, kind, body, target_url, subject_key, created_at)
    values
      (v_member.uid, null, 'ai_tip', left(coalesce(v_tip.summary, ''), 280),
       '/tips/' || v_tip.slug, v_subject, v_at)
    on conflict (uid, actor_uid, kind,
      coalesce(post_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(subject_key, ''))
    do nothing
    returning id into v_nid;

    tip_slug := v_tip.slug;
    created := v_nid is not null;
    return next;

    v_limit := v_limit - 1;
    if v_limit <= 0 then
      exit;
    end if;
  end loop;
  return;
end;
$$;

revoke all on function public.ai_fanout_tips(text, integer, timestamptz) from public, authenticated;
grant execute on function public.ai_fanout_tips(text, integer, timestamptz) to anon;

comment on function public.ai_fanout_tips(text, integer, timestamptz) is
  'Secret-gated distribution: per member, deliver the best unseen tip (skills/interests tag overlap, then newest) as an ai_tip notification, max 2/member/day, respecting the smart daily target. Returns one row per member considered with created=false when nothing was delivered.';

-- ===========================================================================
-- 8. Public read RPCs (published only)
-- ===========================================================================

create or replace function public.list_ai_tips(
  p_tag text default null,
  p_difficulty text default null,
  p_search text default null,
  p_page integer default 1,
  p_page_size integer default 24
)
returns table (
  id uuid,
  slug text,
  title text,
  summary text,
  category_tags text[],
  difficulty text,
  published_at timestamptz,
  total_count bigint
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with page as (
    select greatest(1, coalesce(p_page, 1)) as n,
           least(60, greatest(1, coalesce(p_page_size, 24))) as size
  ),
  filtered as (
    select t.*
      from public.ai_tech_tips t
     where t.status = 'published'
       and (p_tag is null or btrim(p_tag) = '' or lower(btrim(p_tag)) = any (t.category_tags))
       and (p_difficulty is null or btrim(p_difficulty) = '' or t.difficulty = lower(btrim(p_difficulty)))
       and (p_search is null or btrim(p_search) = ''
            or t.title ilike '%' || btrim(p_search) || '%'
            or t.summary ilike '%' || btrim(p_search) || '%')
  )
  select f.id, f.slug::text, f.title, f.summary, f.category_tags, f.difficulty,
         f.published_at, count(*) over () as total_count
    from filtered f
  order by coalesce(f.published_at, f.created_at) desc, f.id
  offset (select (n - 1) * size from page)
  limit (select size from page);
$$;

revoke all on function public.list_ai_tips(text, text, text, integer, integer) from public;
grant execute on function public.list_ai_tips(text, text, text, integer, integer) to anon, authenticated;

comment on function public.list_ai_tips(text, text, text, integer, integer) is
  'Public directory read for /tips: published tips only, optional tag/difficulty/search filters, paginated with total_count for the pager.';

create or replace function public.get_ai_tip(p_slug text)
returns table (
  id uuid,
  slug text,
  title text,
  summary text,
  markdown_body text,
  category_tags text[],
  difficulty text,
  published_at timestamptz,
  updated_at timestamptz,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select t.id, t.slug::text, t.title, t.summary, t.markdown_body,
         t.category_tags, t.difficulty, t.published_at, t.updated_at, t.created_at
    from public.ai_tech_tips t
   where t.slug = lower(btrim(coalesce(p_slug, '')))
     and t.status = 'published';
$$;

revoke all on function public.get_ai_tip(text) from public;
grant execute on function public.get_ai_tip(text) to anon, authenticated;

comment on function public.get_ai_tip(text) is
  'Public single-tip read for /tips/[slug]: one published tip by slug, full markdown body included.';

create or replace function public.ai_tip_tags()
returns table (tag text, tips_count bigint)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select tag, count(*)::bigint
    from public.ai_tech_tips t,
         unnest(coalesce(t.category_tags, '{}'::text[])) as tag
   where t.status = 'published'
   group by tag
   order by count(*) desc, tag
   limit 60;
$$;

revoke all on function public.ai_tip_tags() from public;
grant execute on function public.ai_tip_tags() to anon, authenticated;

comment on function public.ai_tip_tags() is
  'Tag chips for the /tips directory: published-tip counts per category tag, most-used first.';

-- ===========================================================================
-- 9. Sitemap coverage for /tips (0213 definitions, extended — nothing else changes)
-- ===========================================================================

create or replace function public.sitemap_urls(
  p_section text,
  p_page integer default 1,
  p_size integer default 1000
)
returns table(loc text, lastmod timestamptz, changefreq text, priority numeric)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $function$
  with page as (
    select greatest(1, coalesce(p_page, 1)) as n,
           least(5000, greatest(1, coalesce(p_size, 1000))) as size
  ),
  rows as (
    select '/p/' || p.slug as loc, p.updated_at as lastmod, 'weekly'::text as changefreq,
           0.7::numeric as priority
      from public.posts p
     where p_section = 'posts'
       and p.status = 'published' and p.visibility = 'public'
       and p.deleted_at is null
       and (
         p.channel_id is null
         or exists (
           select 1 from public.channels ch
           join public.groups grp on grp.id = ch.group_id
           where ch.id = p.channel_id and grp.privacy = 'public' and not grp.is_archived
         )
       )
    union all
    select '/g/' || g.slug || '/c/' || c.slug, c.created_at, 'weekly', 0.6
      from public.channels c
      join public.groups g on g.id = c.group_id
     where p_section = 'channels'
       and g.privacy = 'public' and not g.is_archived
    union all
    select '/marketplace/product/' || pr.id::text, pr.updated_at, 'daily', 0.8
      from public.mk_products pr
      join public.mk_vendors v on v.id = pr.vendor_id
     where p_section = 'marketproducts' and pr.status = 'active' and v.status = 'active'
       and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select '/marketplace/shop/' || v.slug, v.updated_at, 'weekly', 0.7
      from public.mk_vendors v
     where p_section = 'shops' and v.status = 'active'
       and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select '/learn/' || c.slug, c.updated_at, 'weekly', 0.8
      from public.courses c
     where p_section = 'courses' and c.status = 'published'
    union all
    select '/g/' || g.slug, g.updated_at, 'weekly', 0.6
      from public.groups g
     where p_section = 'groups' and g.privacy = 'public' and not g.is_archived
    union all
    select '/events/' || e.slug, e.updated_at, 'daily', 0.6
      from public.events e
     where p_section = 'events' and not e.is_cancelled
       and e.ends_at > now() - interval '30 days'
       and (e.group_id is null or exists (select 1 from public.groups g where g.id = e.group_id and g.privacy = 'public'))
    union all
    select '/jobs/' || j.slug, j.updated_at, 'daily', 0.7
      from public.jobs j
     where p_section = 'jobs' and j.status = 'open' and (j.expires_at is null or j.expires_at > now())
    union all
    select '/freelance/' || g.slug, g.updated_at, 'weekly', 0.6
      from public.gigs g
     where p_section = 'gigs' and g.status = 'open'
    union all
    select '/projects/' || pj.slug, pj.updated_at, 'weekly', 0.7
      from public.projects pj
     where p_section = 'projects'
    union all
    select '/tag/' || t.slug, now(), 'weekly', 0.4
      from public.tags t
     where p_section = 'tags' and t.posts_count > 0
    union all
    select '/@' || pf.username, pf.updated_at, 'weekly', 0.5
      from public.profiles pf
     where p_section = 'profiles'
       and pf.username is not null
       and pf.status = 'active'
       and coalesce((pf.privacy ->> 'discoverable')::boolean, true)
    union all
    select '/badge/' || b.slug, b.created_at, 'weekly', 0.6
      from public.achievement_badges b
     where p_section = 'badges' and b.is_active
    union all
    select '/badges', now(), 'weekly', 0.8
     where p_section = 'badges'
    union all
    select '/leaderboard', now(), 'weekly', 0.7
     where p_section = 'badges'
    union all
    select '/digest', now(), 'weekly', 0.6
     where p_section = 'badges'
    union all
    select '/tips/' || t.slug, t.updated_at, 'weekly', 0.7
      from public.ai_tech_tips t
     where p_section = 'tips' and t.status = 'published'
    union all
    select '/tips', now(), 'daily', 0.8
     where p_section = 'tips'
  )
  select r.loc,
         r.lastmod,
         coalesce(o.changefreq::text, r.changefreq),
         coalesce(o.priority, r.priority)
    from rows r
    left join public.seo_overrides o on o.path = r.loc
   where coalesce(o.robots, 'index') = 'index'
   order by r.lastmod desc nulls last, r.loc
   offset (select (n - 1) * size from page)
   limit (select size from page);
$function$;

create or replace function public.sitemap_sections(p_size integer default 1000)
returns table(section text, urls integer, pages integer, lastmod timestamptz)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $function$
  with sizes as (
    select least(5000, greatest(1, coalesce(p_size, 1000))) as size
  ),
  counted as (
    select 'posts'::text as section, count(*)::integer as urls, max(updated_at) as lastmod
      from public.posts p
     where p.status = 'published' and p.visibility = 'public'
       and p.deleted_at is null
       and (
         p.channel_id is null
         or exists (
           select 1 from public.channels ch
           join public.groups grp on grp.id = ch.group_id
           where ch.id = p.channel_id and grp.privacy = 'public' and not grp.is_archived
         )
       )
    union all
    select 'channels', count(*)::integer, max(c.created_at)
      from public.channels c
      join public.groups g on g.id = c.group_id
     where g.privacy = 'public' and not g.is_archived
    union all
    select 'marketproducts', count(*)::integer, max(pr.updated_at)
      from public.mk_products pr
      join public.mk_vendors v on v.id = pr.vendor_id
     where pr.status = 'active' and v.status = 'active'
       and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select 'shops', count(*)::integer, max(v.updated_at)
      from public.mk_vendors v
     where v.status = 'active' and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select 'courses', count(*)::integer, max(updated_at)
      from public.courses where status = 'published'
    union all
    select 'groups', count(*)::integer, max(updated_at)
      from public.groups where privacy = 'public' and not is_archived
    union all
    select 'events', count(*)::integer, max(updated_at)
      from public.events e
     where not e.is_cancelled and e.ends_at > now() - interval '30 days'
       and (e.group_id is null or exists (select 1 from public.groups g where g.id = e.group_id and g.privacy = 'public'))
    union all
    select 'jobs', count(*)::integer, max(updated_at)
      from public.jobs j where j.status = 'open' and (j.expires_at is null or j.expires_at > now())
    union all
    select 'gigs', count(*)::integer, max(updated_at)
      from public.gigs where status = 'open'
    union all
    select 'projects', count(*)::integer, max(updated_at)
      from public.projects
    union all
    select 'tags', count(*)::integer, null::timestamptz
      from public.tags where posts_count > 0
    union all
    select 'profiles', count(*)::integer, max(updated_at)
      from public.profiles
     where username is not null and status = 'active'
       and coalesce((privacy ->> 'discoverable')::boolean, true)
    union all
    select 'badges', count(*)::integer, max(b.created_at)
      from public.achievement_badges b
     where b.is_active
    union all
    select 'tips', count(*)::integer, max(updated_at)
      from public.ai_tech_tips where status = 'published'
  )
  select c.section,
         c.urls,
         greatest(1, ceil(c.urls::numeric / (select size from sizes))::integer),
         c.lastmod
    from counted c
   where c.urls > 0
   order by c.section;
$function$;
grant execute on function public.sitemap_urls(text, integer, integer) to anon, authenticated;
grant execute on function public.sitemap_sections(integer) to anon, authenticated;
