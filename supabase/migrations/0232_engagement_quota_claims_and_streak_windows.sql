-- 0232 — Engagement quota engine, atomic device claims, timezone sync, streak windows.
--
-- Four additions, each closing a gap the forensic blueprint named:
--
--   1. profiles.timezone — the member's IANA zone as a first-class column,
--      kept in lock-step with quiet_hours_tz (the 0205 column every digest
--      and streak path already reads). update_my_timezone() is the only
--      writer clients use; it validates against pg_timezone_names.
--
--   2. Streak reminders gain three local-time windows (0215 had one):
--      morning (the member's reminder time, default 09:00), evening (19:00)
--      and critical (22:30, streak at risk). member_reminder_ledger gains a
--      `window` dimension so each window fires at most once per local day;
--      at most one streak notification is created per member per pass, with
--      critical > evening > morning precedence in a catch-up pass.
--
--   3. Daily engagement quota (minimum 6 meaningful notifications/day):
--      bsdc.daily_engagement_quotas tracks per-member local-day delivery,
--      and ensure_daily_engagement() synthesizes ONE spaced fallback per
--      invocation (community pulse pool) when organic notifications fall
--      short — never inside quiet hours, never between 23:00 and 07:00
--      local, never to digest_mode='off' members. Work is partitioned by
--      deterministic bucket: abs(hashtext(uid)) % p_of = p_bucket, so a
--      10-way rotation bounds each invocation's database work.
--
--   4. Atomic device claims: push_claim_devices / fcm_claim_devices replace
--      the racy read-then-mark window (blueprint gap #2). A claim row is
--      inserted ON CONFLICT DO NOTHING semantics with an expiry lease; the
--      losing concurrent pass gets no row for that device. Claims expire
--      harmlessly — delivery receipts remain the permanent ledger, and the
--      legacy pending reads keep working for older workers.
--
-- Secret model unchanged: delivery-side functions are anon-executable but
-- raise 42501 unless bsdc.push_secret_matches() passes. No service key
-- anywhere near a worker.

set search_path = public, bsdc, extensions, pg_temp;

-- ===========================================================================
-- 1. Timezone as a first-class profile column
-- ===========================================================================

alter table public.profiles
  add column if not exists timezone text not null default 'Asia/Dhaka';

-- Backfill AFTER the ALTER, never before: on a populated database the UPDATE
-- queues deferred FK trigger events for profiles, and Postgres then refuses
-- ALTER TABLE on it ("cannot ALTER TABLE ... pending trigger events") —
-- which is exactly how this migration failed against production while the
-- empty-database CI replay passed. One ALTER up front + this UPDATE last
-- leaves the final state identical (NOT NULL, default, per-member zone).
update public.profiles
   set timezone = coalesce(nullif(btrim(coalesce(quiet_hours_tz, '')), ''), 'Asia/Dhaka')
 where coalesce(nullif(btrim(coalesce(quiet_hours_tz, '')), ''), 'Asia/Dhaka') <> timezone;

comment on column public.profiles.timezone is
  'Member IANA timezone (e.g. Asia/Dhaka). Kept in sync with quiet_hours_tz by update_my_timezone; digest cadence, quiet hours, streaks and the engagement quota all read it through that pair.';

create or replace function public.update_my_timezone(p_tz text)
returns text
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_tz  text := btrim(coalesce(p_tz, ''));
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_tz = '' or char_length(v_tz) > 64
     or not exists (select 1 from pg_timezone_names where name = v_tz) then
    raise exception 'timezone/invalid' using errcode = '22023';
  end if;

  update public.profiles
     set timezone = v_tz,
         quiet_hours_tz = v_tz
   where uid = v_uid;
  return v_tz;
end;
$$;

revoke all on function public.update_my_timezone(text) from public, anon;
grant execute on function public.update_my_timezone(text) to authenticated;

-- ===========================================================================
-- 2. Streak reminder windows (morning / evening / critical)
-- ===========================================================================

alter table public.member_reminder_ledger
  add column if not exists "window" text not null default 'morning';

alter table public.member_reminder_ledger
  drop constraint if exists member_reminder_ledger_window_chk;
alter table public.member_reminder_ledger
  add constraint member_reminder_ledger_window_chk
  check ("window" in ('morning', 'evening', 'critical'));

alter table public.member_reminder_ledger
  drop constraint if exists member_reminder_ledger_pkey;
alter table public.member_reminder_ledger
  add primary key (uid, reminder_date, kind, "window");

create or replace function public.create_due_streak_reminders(
  p_secret text,
  p_at timestamptz default now(),
  p_limit integer default 100
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 250));
  v_created integer := 0;
  v_profile record;
  v_tz text;
  v_local_date date;
  v_local_time time;
  v_streak record;
  v_body text;
  v_window text;
  v_key text;
  v_notification_id uuid;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  for v_profile in
    select p.uid, p.quiet_hours_tz, p.streak_reminder_time
    from public.profiles p
    where p.status = 'active'
      and p.streak_reminders_enabled
    order by p.uid
  loop
    if v_created >= v_limit then exit; end if;
    v_tz := bsdc.safe_timezone_name(v_profile.quiet_hours_tz);
    v_local_date := (v_at at time zone v_tz)::date;
    v_local_time := (v_at at time zone v_tz)::time;

    -- A meaningful action today is a better outcome than any reminder.
    if exists (
      select 1 from public.member_activity_events e
      where e.uid = v_profile.uid
        and (e.occurred_at at time zone v_tz)::date = v_local_date
    ) then
      continue;
    end if;

    select * into v_streak from bsdc.calculate_member_streak(v_profile.uid, v_tz, v_at);

    -- Window precedence in a catch-up pass: critical > evening > morning.
    -- At most one streak notification per member per pass.
    v_window := null;
    v_body := null;
    if v_local_time >= time '22:30' and v_streak.current_streak > 0 then
      v_window := 'critical';
      v_body := bsdc.bilingual(
        'Only 90 minutes left to save your ' || v_streak.current_streak || '-day BSDC streak!',
        'আপনার ' || v_streak.current_streak || '-দিনের বিএসডিসি স্ট্রীক বাঁচাতে মাত্র ৯০ মিনিট বাকি!'
      );
    elsif v_local_time >= time '19:00' then
      v_window := 'evening';
      if v_streak.current_streak > 0 then
        v_body := bsdc.bilingual(
          'Your ' || v_streak.current_streak || '-day streak is still waiting for today. One meaningful action keeps it alive.',
          'আপনার ' || v_streak.current_streak || '-দিনের স্ট্রীক আজকের জন্য এখনো অপেক্ষা করছে। একটি অর্থপূর্ণ কাজই যথেষ্ট।'
        );
      else
        v_body := bsdc.bilingual(
          'End your BSDC day with one meaningful action — a post, a comment, or a lesson keeps the habit alive.',
          'একটি পোস্ট, মন্তব্য বা পাঠ দিয়ে আজকের বিএসডিসি দিন শেষ করুন।'
        );
      end if;
    elsif v_local_time >= v_profile.streak_reminder_time::time then
      v_window := 'morning';
      if v_streak.current_streak > 0 then
        v_body := bsdc.bilingual(
          'Your ' || v_streak.current_streak || '-day streak is waiting. Do one meaningful thing today.',
          'আপনার ' || v_streak.current_streak || '-দিনের স্ট্রীক অপেক্ষা করছে। আজ একটি অর্থপূর্ণ কাজ করুন।'
        );
      else
        v_body := bsdc.bilingual(
          'Start your BSDC day with a post, comment, reaction, lesson, or profile update.',
          'পোস্ট, মন্তব্য, প্রতিক্রিয়া, পাঠ বা প্রোফাইল আপডেট দিয়ে আপনার বিএসডিসি দিন শুরু করুন।'
        );
      end if;
    end if;

    if v_window is null then continue; end if;

    if exists (select 1 from public.member_reminder_ledger l
               where l.uid = v_profile.uid and l.reminder_date = v_local_date
                 and l.kind = 'streak' and l."window" = v_window) then
      continue;
    end if;

    v_key := 'streak:' || v_profile.uid || ':' || to_char(v_local_date, 'YYYY-MM-DD') || ':' || v_window;

    insert into public.member_reminder_ledger (uid, reminder_date, kind, "window", created_at)
    values (v_profile.uid, v_local_date, 'streak', v_window, v_at)
    on conflict (uid, reminder_date, kind, "window") do nothing;
    if not found then continue; end if;

    v_notification_id := null;
    insert into public.notifications
      (uid, actor_uid, kind, body, target_url, subject_key, created_at)
    values
      (v_profile.uid, null, 'notice_reminder', v_body, '/streak', v_key, v_at)
    on conflict (uid, actor_uid, kind,
      coalesce(post_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(subject_key, ''))
    do nothing
    returning id into v_notification_id;
    if v_notification_id is null then continue; end if;
    v_created := v_created + 1;
  end loop;
  return v_created;
end;
$$;

revoke all on function public.create_due_streak_reminders(text, timestamptz, integer)
  from public, authenticated;
grant execute on function public.create_due_streak_reminders(text, timestamptz, integer)
  to anon, service_role;

comment on function public.create_due_streak_reminders(text, timestamptz, integer) is
  'Three local-time streak windows (morning pref time, 19:00 evening, 22:30 critical), ledger-deduped per window via member_reminder_ledger.window.';

-- ===========================================================================
-- 3. Daily engagement quota + spaced fallback synthesis
-- ===========================================================================

create table if not exists bsdc.daily_engagement_quotas (
  uid               text not null references public.profiles (uid) on delete cascade,
  local_date        date not null,
  delivered         integer not null default 0,
  fallback_created  integer not null default 0,
  quota_target      integer not null default 6,
  last_fallback_at  timestamptz,
  updated_at        timestamptz not null default now(),
  primary key (uid, local_date)
);

alter table bsdc.daily_engagement_quotas enable row level security;
revoke all on table bsdc.daily_engagement_quotas from public, anon, authenticated;
drop policy if exists daily_engagement_quotas_deny_direct_access on bsdc.daily_engagement_quotas;
create policy daily_engagement_quotas_deny_direct_access
  on bsdc.daily_engagement_quotas
  for all to public using (false) with check (false);

comment on table bsdc.daily_engagement_quotas is
  'Per-member local-day engagement ledger: delivered counts notifications created for the member that local day; fallback_created drives the spaced community-pulse synthesis in ensure_daily_engagement. Written only by that definer RPC.';

create or replace function public.ensure_daily_engagement(
  p_secret text,
  p_bucket integer default 0,
  p_of integer default 10,
  p_at timestamptz default now(),
  p_limit integer default 200,
  p_uid text default null
)
returns table (uid text, created integer, deferred boolean)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_of integer := greatest(1, least(coalesce(p_of, 10), 100));
  v_bucket integer := mod(greatest(coalesce(p_bucket, 0), 0), greatest(coalesce(p_of, 10), 1));
  v_limit integer := greatest(1, least(coalesce(p_limit, 200), 500));
  v_joins_today integer;
  v_trending_title text;
  v_trending_slug text;
  v_events_count integer;
  v_profile record;
  v_tz text;
  v_local_date date;
  v_local_time time;
  v_quota record;
  v_delivered integer;
  v_slot integer;
  v_body text;
  v_target text;
  v_notification_id uuid;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Community-pulse facts, computed once per invocation (not per member).
  select count(*) into v_joins_today
    from public.profiles p
   where (p.created_at at time zone 'Asia/Dhaka')::date = (v_at at time zone 'Asia/Dhaka')::date;
  select left(regexp_replace(coalesce(title, ''), '\s+', ' ', 'g'), 90), slug
    into v_trending_title, v_trending_slug
    from public.posts
   where status = 'published' and visibility = 'public'
   order by coalesce(published_at, created_at) desc
   limit 1;
  select count(*) into v_events_count
    from public.events e
   where e.starts_at >= v_at and e.starts_at < v_at + interval '7 days';

  for v_profile in
    select p.uid, p.timezone, p.quiet_hours_tz, p.quiet_hours_enabled,
           p.quiet_hours_start, p.quiet_hours_end, p.notification_digest_mode
      from public.profiles p
     where p.status = 'active'
       and (p_uid is null or p.uid = p_uid)
       and mod((hashtext(p.uid) & 2147483647), v_of) = v_bucket
     order by p.uid
     limit v_limit
  loop
    v_tz := bsdc.safe_timezone_name(coalesce(v_profile.timezone, v_profile.quiet_hours_tz));
    v_local_date := (v_at at time zone v_tz)::date;
    v_local_time := (v_at at time zone v_tz)::time;

    -- The ledger row is the serialization point: two overlapping passes
    -- (cron + GitHub fallback workflow) cannot both mint past the cap.
    insert into bsdc.daily_engagement_quotas (uid, local_date, delivered, updated_at)
    values (v_profile.uid, v_local_date, 0, v_at)
    on conflict do nothing;

    select * into v_quota
      from bsdc.daily_engagement_quotas
     where daily_engagement_quotas.uid = v_profile.uid and local_date = v_local_date
     for update;

    select count(*) into v_delivered
      from public.notifications n
     where n.uid = v_profile.uid
       and (n.created_at at time zone v_tz)::date = v_local_date;

    update bsdc.daily_engagement_quotas
       set delivered = v_delivered,
           quota_target = 6,
           updated_at = v_at
     where daily_engagement_quotas.uid = v_profile.uid and local_date = v_local_date;

    if v_profile.notification_digest_mode = 'off' then
      continue;
    end if;

    -- Quiet hours and the protected night window defer rather than drop:
    -- the row tells the caller to arm a coordinator alarm for the boundary.
    if v_profile.quiet_hours_enabled then
      if (v_profile.quiet_hours_start <= v_profile.quiet_hours_end
          and v_local_time >= v_profile.quiet_hours_start::time
          and v_local_time < v_profile.quiet_hours_end::time)
         or (v_profile.quiet_hours_start > v_profile.quiet_hours_end
          and (v_local_time >= v_profile.quiet_hours_start::time
               or v_local_time < v_profile.quiet_hours_end::time)) then
        uid := v_profile.uid; created := 0; deferred := true;
        return next;
        continue;
      end if;
    end if;
    if v_local_time < time '07:00' or v_local_time >= time '23:00' then
      uid := v_profile.uid; created := 0; deferred := true;
      return next;
      continue;
    end if;

    if v_delivered >= 6 then
      continue;
    end if;

    -- Spacing: at most one synthesized fallback per two hours per member.
    if v_quota.last_fallback_at is not null
       and v_quota.last_fallback_at > v_at - interval '2 hours' then
      uid := v_profile.uid; created := 0; deferred := true;
      return next;
      continue;
    end if;

    v_slot := mod(coalesce(v_quota.fallback_created, 0), 4);
    -- '' (app home) not '/': notifications_target_url_relative (0088)
    -- requires '^/[^/\\]' or empty, so a bare '/' fails the check.
    v_target := '';
    if v_slot = 0 then
      v_body := bsdc.bilingual(
        greatest(v_joins_today, 0) || ' developers joined BSDC today — see who is building, and say hello.',
        'আজ ' || greatest(v_joins_today, 0) || ' জন ডেভেলপার বিএসডিসিতে যোগ দিয়েছেন — দেখুন কারা তৈরি করছেন, স্বাগত জানান।'
      );
    elsif v_slot = 1 and v_trending_title is not null and v_trending_title <> '' then
      v_body := bsdc.bilingual(
        'Trending in the community: ' || v_trending_title,
        'কমিউনিটিতে ট্রেন্ডিং: ' || v_trending_title
      );
      if v_trending_slug is not null and v_trending_slug <> '' then
        v_target := '/p/' || v_trending_slug;
      end if;
    elsif v_slot = 2 then
      v_body := bsdc.bilingual(
        greatest(v_events_count, 0) || ' community events are coming up this week — meetups, workshops and demos await.',
        'এ সপ্তাহে ' || greatest(v_events_count, 0) || 'টি কমিউনিটি ইভেন্ট আসছে — মিটআপ, ওয়ার্কশপ আর ডেমো অপেক্ষা করছে।'
      );
      v_target := '/events';
    else
      v_body := bsdc.bilingual(
        'See what is new in the BSDC community — fresh posts, projects, jobs and gigs are waiting for you.',
        'বিএসডিসি কমিউনিটিতে নতুন কী আছে দেখুন — নতুন পোস্ট, প্রজেক্ট, চাকরি আর গিগ আপনার জন্য অপেক্ষা করছে।'
      );
    end if;

    v_notification_id := null;
    insert into public.notifications
      (uid, actor_uid, kind, body, target_url, subject_key, created_at)
    values
      (v_profile.uid, null, 'notice_reminder', v_body, v_target,
       'engagement:' || to_char(v_local_date, 'YYYY-MM-DD') || ':' ||
         coalesce(v_quota.fallback_created, 0)::text,
       v_at)
    -- Bare ON CONFLICT: the (uid, ...) target list is ambiguous with this
    -- function's `uid` OUT parameter (42702). The RETURNING guard below is
    -- what detects a skipped insert, so the bare form is equivalent here.
    on conflict do nothing
    returning id into v_notification_id;

    if v_notification_id is not null then
      update bsdc.daily_engagement_quotas
         set fallback_created = fallback_created + 1,
             delivered = delivered + 1,
             last_fallback_at = v_at,
             updated_at = v_at
       where daily_engagement_quotas.uid = v_profile.uid and local_date = v_local_date;
      uid := v_profile.uid; created := 1; deferred := false;
      return next;
    end if;
  end loop;
  return;
end;
$$;

drop function if exists public.ensure_daily_engagement(text, integer, integer, timestamptz, integer);
revoke all on function public.ensure_daily_engagement(text, integer, integer, timestamptz, integer, text)
  from public, authenticated;
grant execute on function public.ensure_daily_engagement(text, integer, integer, timestamptz, integer, text)
  to anon, service_role;

comment on function public.ensure_daily_engagement(text, integer, integer, timestamptz, int, text) is
  'Minimum-6-per-day engagement guarantee: deterministic (hashtext % p_of) bucketed pass that synthesizes one spaced community-pulse fallback per under-quota member, respecting quiet hours and the 07:00-23:00 local window. Returns created/deferred rows for coordinator arming.';

-- ===========================================================================
-- 4. Atomic device claims (lease-based, SKIP-LOCKED-equivalent)
-- ===========================================================================

create table if not exists bsdc.push_device_claims (
  notification_id uuid not null references public.notifications (id) on delete cascade,
  endpoint        text not null,
  claim_id        uuid not null default gen_random_uuid(),
  claimed_at      timestamptz not null default now(),
  claimed_until   timestamptz not null,
  primary key (notification_id, endpoint)
);
create index if not exists idx_push_device_claims_until
  on bsdc.push_device_claims (claimed_until);

create table if not exists bsdc.fcm_device_claims (
  notification_id uuid not null references public.notifications (id) on delete cascade,
  token_hash      text not null,
  claim_id        uuid not null default gen_random_uuid(),
  claimed_at      timestamptz not null default now(),
  claimed_until   timestamptz not null,
  primary key (notification_id, token_hash)
);
create index if not exists idx_fcm_device_claims_until
  on bsdc.fcm_device_claims (claimed_until);

alter table bsdc.push_device_claims enable row level security;
alter table bsdc.fcm_device_claims enable row level security;
revoke all on table bsdc.push_device_claims from public, anon, authenticated;
revoke all on table bsdc.fcm_device_claims from public, anon, authenticated;
drop policy if exists push_device_claims_deny_direct_access on bsdc.push_device_claims;
create policy push_device_claims_deny_direct_access
  on bsdc.push_device_claims for all to public using (false) with check (false);
drop policy if exists fcm_device_claims_deny_direct_access on bsdc.fcm_device_claims;
create policy fcm_device_claims_deny_direct_access
  on bsdc.fcm_device_claims for all to public using (false) with check (false);

comment on table bsdc.push_device_claims is
  'Lease rows for atomic push claiming (push_claim_devices). A pair appears here only while one pass owns it; delivery receipts remain the permanent ledger and expired claims are reclaimed by the next claim call.';
comment on table bsdc.fcm_device_claims is
  'FCM twin of push_device_claims, keyed by token_hash.';

create or replace function public.push_claim_devices(
  p_secret         text,
  p_limit          integer default 200,
  p_lookback_hours integer default 72,
  p_lease_seconds  integer default 300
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
  created_at      timestamptz,
  claim_id        uuid
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
-- The RETURNS TABLE column names (uid, notification_id, endpoint/token...)
-- collide with claim-table columns; prefer columns inside SQL statements.
#variable_conflict use_column
declare
  v_lookback integer := greatest(1, least(coalesce(p_lookback_hours, 72), 24 * 14));
  v_limit    integer := greatest(1, least(coalesce(p_limit, 200), 500));
  v_lease    integer := greatest(30, least(coalesce(p_lease_seconds, 300), 3600));
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Opportunistic bounded cleanup so expired leases cannot grow forever.
  delete from bsdc.push_device_claims
   where (notification_id, endpoint) in (
       select notification_id, endpoint from bsdc.push_device_claims
        where claimed_until < now() - interval '1 day'
        limit 200
     );

  return query
  with cand as (
    select
      n.id as notification_id,
      n.uid,
      s.endpoint,
      s.p256dh,
      s.auth,
      s.language,
      n.kind::text as kind,
      left(coalesce(n.body, ''), 280) as body,
      coalesce(actor.display_name, '') as actor_name,
      coalesce(actor.avatar_url, '') as actor_avatar,
      case
        when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\]'
          then n.target_url
        when n.kind = 'follow' and actor.username is not null
          then '/@' || actor.username
        else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, post.slug)
      end as url,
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
      and not exists (
        select 1
          from bsdc.push_device_claims c
         where c.notification_id = n.id
           and c.endpoint = s.endpoint
           and c.claimed_until > now()
      )
    order by n.created_at asc, s.endpoint asc
    limit v_limit
  ),
  ins as (
    insert into bsdc.push_device_claims
      (notification_id, endpoint, claim_id, claimed_at, claimed_until)
    select notification_id, endpoint, gen_random_uuid(), now(), now() + make_interval(secs => v_lease)
      from cand
    on conflict (notification_id, endpoint) do update
       set claim_id = excluded.claim_id,
           claimed_at = excluded.claimed_at,
           claimed_until = excluded.claimed_until
     where bsdc.push_device_claims.claimed_until < now()
    returning notification_id, endpoint, claim_id
  )
  select
    cand.notification_id, cand.uid, cand.endpoint, cand.p256dh, cand.auth,
    cand.language, cand.kind, cand.body, cand.actor_name, cand.actor_avatar,
    cand.url, cand.post_id, cand.conversation_id, cand.created_at, ins.claim_id
  from cand
  join ins using (notification_id, endpoint);
end;
$$;

revoke all on function public.push_claim_devices(text, integer, integer, integer) from public;
grant execute on function public.push_claim_devices(text, integer, integer, integer) to anon, authenticated;

comment on function public.push_claim_devices(text, integer, integer, integer) is
  'Atomic claim twin of push_pending_devices: identical filters, but each returned (notification, endpoint) pair is leased to this caller until claimed_until. Concurrent passes receive disjoint pairs.';

create or replace function public.fcm_claim_devices(
  p_secret         text,
  p_limit          integer default 200,
  p_lookback_hours integer default 72,
  p_lease_seconds  integer default 300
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
  created_at      timestamptz,
  claim_id        uuid
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
-- The RETURNS TABLE column names (uid, notification_id, endpoint/token...)
-- collide with claim-table columns; prefer columns inside SQL statements.
#variable_conflict use_column
declare
  v_lookback integer := greatest(1, least(coalesce(p_lookback_hours, 72), 24 * 14));
  v_limit    integer := greatest(1, least(coalesce(p_limit, 200), 500));
  v_lease    integer := greatest(30, least(coalesce(p_lease_seconds, 300), 3600));
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  delete from bsdc.fcm_device_claims
   where (notification_id, token_hash) in (
       select notification_id, token_hash from bsdc.fcm_device_claims
        where claimed_until < now() - interval '1 day'
        limit 200
     );

  return query
  with cand as (
    select
      n.id as notification_id,
      n.uid,
      t.token,
      t.token_hash,
      t.platform,
      t.language,
      n.kind::text as kind,
      left(coalesce(n.body, ''), 280) as body,
      coalesce(actor.display_name, '') as actor_name,
      coalesce(actor.avatar_url, '') as actor_avatar,
      case
        when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\]'
          then n.target_url
        when n.kind = 'follow' and actor.username is not null
          then '/@' || actor.username
        else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, post.slug)
      end as url,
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
      and not exists (
        select 1
          from bsdc.fcm_device_claims c
         where c.notification_id = n.id
           and c.token_hash = t.token_hash
           and c.claimed_until > now()
      )
    order by n.created_at asc, t.token_hash asc
    limit v_limit
  ),
  ins as (
    insert into bsdc.fcm_device_claims
      (notification_id, token_hash, claim_id, claimed_at, claimed_until)
    select notification_id, token_hash, gen_random_uuid(), now(), now() + make_interval(secs => v_lease)
      from cand
    on conflict (notification_id, token_hash) do update
       set claim_id = excluded.claim_id,
           claimed_at = excluded.claimed_at,
           claimed_until = excluded.claimed_until
     where bsdc.fcm_device_claims.claimed_until < now()
    returning notification_id, token_hash, claim_id
  )
  select
    cand.notification_id, cand.uid, cand.token, cand.platform, cand.language,
    cand.kind, cand.body, cand.actor_name, cand.actor_avatar, cand.url,
    cand.post_id, cand.conversation_id, cand.created_at, ins.claim_id
  from cand
  join ins using (notification_id, token_hash);
end;
$$;

revoke all on function public.fcm_claim_devices(text, integer, integer, integer) from public;
grant execute on function public.fcm_claim_devices(text, integer, integer, integer) to anon, authenticated;

comment on function public.fcm_claim_devices(text, integer, integer, integer) is
  'Atomic claim twin of fcm_pending_devices, keyed by token_hash. See push_claim_devices.';

-- ===========================================================================
-- 5. Claim release for gate-held rows
-- ===========================================================================

create or replace function public.push_release_claims(
  p_secret   text,
  p_claim_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_claim_ids is null or coalesce(array_length(p_claim_ids, 1), 0) = 0 then
    return 0;
  end if;
  delete from bsdc.push_device_claims
   where claim_id = any (p_claim_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.push_release_claims(text, uuid[]) from public;
grant execute on function public.push_release_claims(text, uuid[]) to anon, authenticated;

comment on function public.push_release_claims(text, uuid[]) is
  'Releases leases the cadence gate held back, so a later digest pass in the same tick can claim the same devices instead of waiting out the lease.';

create or replace function public.fcm_release_claims(
  p_secret   text,
  p_claim_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_claim_ids is null or coalesce(array_length(p_claim_ids, 1), 0) = 0 then
    return 0;
  end if;
  delete from bsdc.fcm_device_claims
   where claim_id = any (p_claim_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.fcm_release_claims(text, uuid[]) from public;
grant execute on function public.fcm_release_claims(text, uuid[]) to anon, authenticated;

comment on function public.fcm_release_claims(text, uuid[]) is
  'FCM twin of push_release_claims.';
