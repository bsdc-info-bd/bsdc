-- 0215 — deterministic Mini AI, meaningful-activity streaks and local reminders
--
-- There is deliberately no model call, external AI API, paid API or client-owned
-- streak counter in this migration. Postgres is the self-hosted rule engine:
-- activity triggers write an immutable fact, the streak RPC reads distinct local
-- dates, and the Mini AI RPC evaluates a small, editable rule catalogue for the
-- signed-in member only.
--
-- A day is counted once no matter how many posts, comments, reactions, completed
-- lessons or profile edits a member makes. The current streak remains alive
-- through the member's current local day when their last activity was yesterday;
-- it resets only after a complete local day without activity.

set search_path = public, bsdc, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- Member-owned local preferences. quiet_hours_tz is already the platform's
-- IANA timezone column; keeping one timezone avoids Web/Android drift.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists timezone_source text not null default 'fallback',
  add column if not exists timezone_detected_at timestamptz,
  add column if not exists streak_reminders_enabled boolean not null default true,
  add column if not exists streak_reminder_time text not null default '09:00',
  add column if not exists mini_ai_enabled boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_timezone_source_chk'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_timezone_source_chk
      check (timezone_source in ('device', 'manual', 'fallback'));
  end if;
  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_streak_reminder_time_chk'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_streak_reminder_time_chk
      check (streak_reminder_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- A progress row is not necessarily a completed lesson. 0015 gave every new
-- row a default completion timestamp, which made progress-only writes look
-- complete to streaks and achievements. Keep existing timestamps as the
-- historical completion facts, but require complete_lesson() to opt in from
-- now on. A row inserted by an internal progress writer can therefore remain
-- incomplete without manufacturing a meaningful activity day.
-- ---------------------------------------------------------------------------
alter table public.lesson_progress
  alter column completed_at drop not null,
  alter column completed_at drop default;

create or replace function public.complete_lesson(
  p_lesson_id uuid,
  p_seconds   integer default 0
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid     text := bsdc.current_uid();
  v_course  uuid;
  v_progress integer;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select course_id into v_course from public.lessons where id = p_lesson_id;
  if not found then
    raise exception 'lesson not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.enrollments where course_id = v_course and uid = v_uid
  ) then
    raise exception 'enrol in the course first' using errcode = '42501';
  end if;

  insert into public.lesson_progress
    (lesson_id, course_id, uid, seconds_spent, completed_at)
    values (
      p_lesson_id, v_course, v_uid, greatest(coalesce(p_seconds, 0), 0), now()
    )
    on conflict (lesson_id, uid)
    do update set seconds_spent = public.lesson_progress.seconds_spent
                                  + greatest(coalesce(p_seconds, 0), 0),
                  completed_at = coalesce(public.lesson_progress.completed_at, now());

  select progress into v_progress
    from public.enrollments where course_id = v_course and uid = v_uid;
  return coalesce(v_progress, 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- Delivery policy for the new reminder kind. 0205 predates this column, so the
-- function is replaced here rather than editing that historical migration.
-- Only an explicitly stored daily reminder bypasses digest/off/quiet filtering;
-- every pre-existing notification kind keeps its original policy.
-- ---------------------------------------------------------------------------
create or replace function bsdc.notification_should_push(
  p_uid        text,
  p_kind       text,
  p_target_url text,
  p_at         timestamptz default now()
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_profile       record;
  v_url           text := coalesce(p_target_url, '');
  v_kind          text := lower(coalesce(p_kind, ''));
  v_is_order_ring boolean;
  v_is_security   boolean;
begin
  select
    quiet_hours_enabled,
    quiet_hours_start,
    quiet_hours_end,
    quiet_hours_tz,
    bypass_order_alarm,
    bypass_security,
    notification_digest_mode,
    streak_reminders_enabled
  into v_profile
  from public.profiles
  where uid = p_uid;

  if not found then
    return false;
  end if;

  -- The exception is deliberately path-scoped. Other reminder-shaped rows and
  -- every pre-existing kind continue through the original quiet/digest policy.
  if v_kind = 'notice_reminder' and v_url ~ '^/streak([/?#]|$)' then
    return coalesce(v_profile.streak_reminders_enabled, true);
  end if;

  v_is_order_ring :=
    v_url ~ '[?&]alarm=new(&|#|$)'
    or v_kind in ('order_alarm', 'mk_vendor_order', 'vendor_order_new');

  v_is_security :=
    v_kind in ('security', 'moderation', 'account_warning', 'system_alert', 'report')
    or v_url like '/u/moderation%'
    or v_url like '/settings/security%';

  if v_profile.notification_digest_mode = 'off' then
    if v_is_order_ring and coalesce(v_profile.bypass_order_alarm, true) then
      return true;
    end if;
    if v_is_security and coalesce(v_profile.bypass_security, true) then
      return true;
    end if;
    return false;
  end if;

  if not bsdc.is_in_quiet_hours(
    v_profile.quiet_hours_enabled,
    v_profile.quiet_hours_start,
    v_profile.quiet_hours_end,
    v_profile.quiet_hours_tz,
    p_at
  ) then
    return true;
  end if;

  if v_is_order_ring and coalesce(v_profile.bypass_order_alarm, true) then
    return true;
  end if;

  if v_is_security and coalesce(v_profile.bypass_security, true) then
    return true;
  end if;

  return false;
end;
$$;

-- ---------------------------------------------------------------------------
-- Immutable activity facts and the once-per-local-day reminder ledger.
-- ---------------------------------------------------------------------------
create table if not exists public.member_activity_events (
  id          bigint generated always as identity primary key,
  uid         text not null references public.profiles (uid) on delete cascade,
  kind        text not null check (kind in ('post', 'comment', 'reaction', 'learning', 'profile')),
  source_id   text not null check (char_length(source_id) between 1 and 240),
  occurred_at timestamptz not null,
  created_at  timestamptz not null default now()
);

create unique index if not exists member_activity_events_unique_idx
  on public.member_activity_events (uid, kind, source_id, occurred_at);
create index if not exists member_activity_events_member_time_idx
  on public.member_activity_events (uid, occurred_at desc);

alter table public.member_activity_events enable row level security;
revoke all on public.member_activity_events from public, anon, authenticated;
grant select on public.member_activity_events to authenticated;
drop policy if exists member_activity_events_own_read on public.member_activity_events;
create policy member_activity_events_own_read on public.member_activity_events
  for select using (uid = bsdc.current_uid());

create table if not exists public.member_reminder_ledger (
  uid           text not null references public.profiles (uid) on delete cascade,
  reminder_date date not null,
  kind          text not null check (kind in ('streak', 'mini_ai')),
  created_at    timestamptz not null default now(),
  primary key (uid, reminder_date, kind)
);

alter table public.member_reminder_ledger enable row level security;
revoke all on public.member_reminder_ledger from public, anon, authenticated;
-- The ledger is written only by definer-side reminder routines. Make the
-- default-deny intent explicit for the schema's every-table-policy invariant.
drop policy if exists member_reminder_ledger_deny_direct_access on public.member_reminder_ledger;
create policy member_reminder_ledger_deny_direct_access on public.member_reminder_ledger
  for all to public using (false) with check (false);

-- Rules live on BSDC infrastructure. They are not readable or writable by a
-- member through PostgREST; the member-facing RPC evaluates them definer-side.
create table if not exists public.mini_ai_rules (
  rule_key     text primary key,
  enabled      boolean not null default true,
  priority     integer not null default 100 check (priority between 0 and 1000),
  condition_key text not null check (condition_key in (
    'always', 'no_activity_today', 'streak_at_risk', 'learning_idle',
    'community_idle', 'profile_incomplete'
  )),
  title_en     text not null check (char_length(title_en) between 1 and 120),
  title_bn     text not null check (char_length(title_bn) between 1 and 120),
  body_en      text not null check (char_length(body_en) between 1 and 240),
  body_bn      text not null check (char_length(body_bn) between 1 and 240),
  target_url   text not null check (target_url = '/' or target_url ~ '^/[^/\\]'),
  updated_at   timestamptz not null default now()
);

alter table public.mini_ai_rules enable row level security;
revoke all on public.mini_ai_rules from public, anon, authenticated;
-- Like the reminder ledger, rule rows are infrastructure-only. An explicit
-- deny policy keeps direct PostgREST access closed and satisfies the schema
-- invariant without granting a new client read or write path.
drop policy if exists mini_ai_rules_deny_direct_access on public.mini_ai_rules;
create policy mini_ai_rules_deny_direct_access on public.mini_ai_rules
  for all to public using (false) with check (false);

insert into public.mini_ai_rules
  (rule_key, priority, condition_key, title_en, title_bn, body_en, body_bn, target_url)
values
  ('streak-at-risk', 5, 'streak_at_risk',
   'Keep your streak alive', 'আপনার স্ট্রীক বাঁচিয়ে রাখুন',
   'You have not checked in today. One meaningful action keeps your streak going.',
   'আজ এখনো কিছু করা হয়নি। একটি অর্থপূর্ণ কাজ আপনার স্ট্রীক বজায় রাখবে।', '/streak'),
  ('make-today-count', 10, 'no_activity_today',
   'Make today count', 'আজকে কিছু অর্থপূর্ণ কাজ করুন',
   'Write a post, leave a comment, react, or continue a lesson.',
   'একটি পোস্ট লিখুন, মন্তব্য করুন, প্রতিক্রিয়া জানান বা পাঠ চালিয়ে যান।', '/compose'),
  ('continue-learning', 20, 'learning_idle',
   'Continue learning', 'শেখা চালিয়ে যান',
   'Pick up your next lesson and make a little progress today.',
   'আপনার পরবর্তী পাঠ শুরু করুন এবং আজ একটু অগ্রগতি করুন।', '/learn'),
  ('reconnect-community', 30, 'community_idle',
   'Reconnect with the community', 'কমিউনিটির সঙ্গে আবার যুক্ত হন',
   'A group or event is a good place to share what you are building.',
   'আপনি যা বানাচ্ছেন তা শেয়ার করতে একটি গ্রুপ বা ইভেন্ট ভালো জায়গা।', '/groups'),
  ('complete-profile', 40, 'profile_incomplete',
   'Make your profile useful', 'আপনার প্রোফাইলকে আরও তথ্যবহুল করুন',
   'Add your skills, location and a short bio so others can find your work.',
   'অন্যরা আপনার কাজ খুঁজে পায় এমন দক্ষতা, অবস্থান ও সংক্ষিপ্ত বায়ো যোগ করুন।', '/settings/account'),
  ('daily-navigation', 100, 'always',
   'Your BSDC day', 'আপনার বিএসডিসি দিন',
   'Explore the feed, learn something new, or join a community conversation.',
   'ফিড দেখুন, নতুন কিছু শিখুন বা কমিউনিটির আলোচনায় যোগ দিন।', '/')
on conflict (rule_key) do nothing;

-- ---------------------------------------------------------------------------
-- Activity writer. The unique key makes retries and duplicate triggers safe;
-- distinct local dates, not row count, determine the streak.
-- ---------------------------------------------------------------------------
create or replace function bsdc.record_member_activity(
  p_uid        text,
  p_kind       text,
  p_source_id  text,
  p_occurred_at timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if p_uid is null or p_kind is null or p_source_id is null then return; end if;
  if p_kind not in ('post', 'comment', 'reaction', 'learning', 'profile') then return; end if;
  insert into public.member_activity_events (uid, kind, source_id, occurred_at)
  values (p_uid, p_kind, left(p_source_id, 240), coalesce(p_occurred_at, now()))
  on conflict (uid, kind, source_id, occurred_at) do nothing;
end;
$$;
revoke all on function bsdc.record_member_activity(text, text, text, timestamptz)
  from public, anon, authenticated;

-- Internal streak calculator. It is not granted to clients: arbitrary member
-- aggregates are never exposed by a public RPC.
create or replace function bsdc.calculate_member_streak(
  p_uid       text,
  p_timezone  text default null,
  p_at        timestamptz default now()
)
returns table (
  current_streak integer,
  longest_streak integer,
  active_today boolean,
  last_active_date date
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tz       text := bsdc.safe_timezone_name(coalesce(p_timezone, 'Asia/Dhaka'));
  v_today    date := (coalesce(p_at, now()) at time zone v_tz)::date;
  v_days     date[] := '{}'::date[];
  v_day      date;
  v_previous date;
  v_anchor   date;
  v_run      integer := 0;
  v_longest  integer := 0;
  v_current  integer := 0;
  v_active   boolean := false;
  v_last     date;
begin
  if p_uid is null then
    return query select 0, 0, false, null::date;
    return;
  end if;

  select coalesce(array_agg(day order by day), '{}'::date[])
    into v_days
  from (
    select distinct (e.occurred_at at time zone v_tz)::date as day
    from public.member_activity_events e
    where e.uid = p_uid
  ) local_days;

  if v_days is null or cardinality(v_days) = 0 then
    return query select 0, 0, false, null::date;
    return;
  end if;

  select max(day) into v_last from unnest(v_days) as d(day);
  v_active := exists (select 1 from unnest(v_days) as d(day) where d.day = v_today);

  -- Longest run is computed from sorted distinct dates, never from events.
  for v_day in select unnest(v_days) loop
    if v_previous is not null and v_day = v_previous + 1 then
      v_run := v_run + 1;
    else
      v_run := 1;
    end if;
    v_longest := greatest(v_longest, v_run);
    v_previous := v_day;
  end loop;

  -- Today anchors the current run. If today is still in progress, yesterday
  -- is the anchor so a member is not punished before their local day ends.
  if v_active then
    v_anchor := v_today;
  elsif exists (select 1 from unnest(v_days) as d(day) where d.day = v_today - 1) then
    v_anchor := v_today - 1;
  end if;
  while v_anchor is not null and exists (
    select 1 from unnest(v_days) as d(day) where d.day = v_anchor
  ) loop
    v_current := v_current + 1;
    v_anchor := v_anchor - 1;
  end loop;

  return query select v_current, v_longest, v_active, v_last;
end;
$$;
revoke all on function bsdc.calculate_member_streak(text, text, timestamptz)
  from public, anon, authenticated;

-- Evaluate the editable rule catalogue against only the member's own facts.
create or replace function bsdc.mini_ai_suggestions_for(
  p_uid       text,
  p_timezone  text,
  p_at        timestamptz,
  p_current   integer,
  p_active    boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_today date := (coalesce(p_at, now()) at time zone bsdc.safe_timezone_name(p_timezone))::date;
  v_result jsonb := '[]'::jsonb;
begin
  -- Defense in depth for every internal caller, not just my_member_insights.
  -- A disabled preference means no Mini AI payload is produced at all.
  if not exists (
    select 1 from public.profiles p
    where p.uid = p_uid and p.mini_ai_enabled
  ) then
    return v_result;
  end if;

  select coalesce(jsonb_agg(s.payload order by s.priority, s.payload->>'key'), '[]'::jsonb)
  into v_result
  from (
    select r.priority,
      jsonb_build_object(
        'key', r.rule_key,
        'condition', r.condition_key,
        'title', jsonb_build_object('en', r.title_en, 'bn', r.title_bn),
        'body', jsonb_build_object('en', r.body_en, 'bn', r.body_bn),
        'url', r.target_url
      ) as payload
    from public.mini_ai_rules r
    where r.enabled
      and case r.condition_key
        when 'always' then true
        when 'no_activity_today' then not exists (
          select 1 from public.member_activity_events e
          where e.uid = p_uid
            and (e.occurred_at at time zone bsdc.safe_timezone_name(p_timezone))::date = v_today
        )
        when 'streak_at_risk' then p_current > 0 and not p_active
        when 'learning_idle' then not exists (
          select 1 from public.lesson_progress lp
          where lp.uid = p_uid and lp.completed_at >= coalesce(p_at, now()) - interval '7 days'
        )
        when 'community_idle' then not exists (
          select 1 from public.member_activity_events e
          where e.uid = p_uid and e.kind in ('post', 'comment', 'reaction')
            and e.occurred_at >= coalesce(p_at, now()) - interval '7 days'
        )
        when 'profile_incomplete' then exists (
          select 1 from public.profiles p
          where p.uid = p_uid and (
            not p.onboarding_complete or btrim(p.bio) = '' or btrim(p.location) = ''
            or cardinality(p.skills) = 0
          )
        )
        else false
      end
    order by r.priority, r.rule_key
    limit 3
  ) s;
  return v_result;
end;
$$;
revoke all on function bsdc.mini_ai_suggestions_for(text, text, timestamptz, integer, boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Authenticated member API. All responses are JSON so Web and Android consume
-- exactly the same shape without maintaining two rule implementations.
-- ---------------------------------------------------------------------------
create or replace function public.sync_member_timezone(p_timezone text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_tz text := btrim(coalesce(p_timezone, ''));
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_tz = '' or char_length(v_tz) > 64 or not exists (
    select 1 from pg_timezone_names where name = v_tz
  ) then
    raise exception 'invalid IANA timezone' using errcode = '22023';
  end if;
  update public.profiles
    set quiet_hours_tz = v_tz,
        timezone_source = 'device',
        timezone_detected_at = now()
    where uid = v_uid;
end;
$$;
revoke all on function public.sync_member_timezone(text) from public, anon;
grant execute on function public.sync_member_timezone(text) to authenticated;

create or replace function public.update_member_reminder_preferences(
  p_streak_reminders_enabled boolean default null,
  p_reminder_time text default null,
  p_mini_ai_enabled boolean default null
)
returns void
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
  if p_reminder_time is not null and p_reminder_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'invalid reminder time' using errcode = '22023';
  end if;
  update public.profiles
    set streak_reminders_enabled = coalesce(p_streak_reminders_enabled, streak_reminders_enabled),
        streak_reminder_time = coalesce(p_reminder_time, streak_reminder_time),
        mini_ai_enabled = coalesce(p_mini_ai_enabled, mini_ai_enabled)
    where uid = v_uid;
end;
$$;
revoke all on function public.update_member_reminder_preferences(boolean, text, boolean)
  from public, anon;
grant execute on function public.update_member_reminder_preferences(boolean, text, boolean)
  to authenticated;

create or replace function public.my_member_insights(p_timezone text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_profile public.profiles%rowtype;
  v_tz text;
  v_at timestamptz := now();
  v_streak record;
  v_suggestions jsonb;
  v_active_dates jsonb;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles where uid = v_uid;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  v_tz := bsdc.safe_timezone_name(coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), v_profile.quiet_hours_tz));
  select * into v_streak from bsdc.calculate_member_streak(v_uid, v_tz, v_at);
  if v_profile.mini_ai_enabled then
    v_suggestions := bsdc.mini_ai_suggestions_for(
      v_uid, v_tz, v_at, v_streak.current_streak, v_streak.active_today
    );
  else
    v_suggestions := '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(to_char(day, 'YYYY-MM-DD') order by day), '[]'::jsonb)
    into v_active_dates
  from (
    select distinct (e.occurred_at at time zone v_tz)::date as day
    from public.member_activity_events e
    where e.uid = v_uid
      and (e.occurred_at at time zone v_tz)::date >= (v_at at time zone v_tz)::date - 29
      and (e.occurred_at at time zone v_tz)::date <= (v_at at time zone v_tz)::date
  ) recent_days;

  return jsonb_build_object(
    'timezone', v_tz,
    'timezone_source', v_profile.timezone_source,
    'current_streak', v_streak.current_streak,
    'longest_streak', v_streak.longest_streak,
    'active_today', v_streak.active_today,
    'last_active_date', v_streak.last_active_date,
    'active_dates', v_active_dates,
    'reminder_enabled', v_profile.streak_reminders_enabled,
    'reminder_time', v_profile.streak_reminder_time,
    'mini_ai_enabled', v_profile.mini_ai_enabled,
    'suggestions', v_suggestions
  );
end;
$$;
revoke all on function public.my_member_insights(text) from public, anon;
grant execute on function public.my_member_insights(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Course outlines expose completion only for rows with a real completion
-- timestamp; a progress-only row must not look like a finished lesson.
-- ---------------------------------------------------------------------------
create or replace function public.course_outline(p_slug text)
returns table (
  lesson_id        uuid,
  lesson_slug      text,
  title            text,
  kind             bsdc_lesson_kind,
  duration_minutes integer,
  "position"       integer,
  module_title     text,
  is_preview       boolean,
  body             text,
  completed        boolean
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select
    l.id, l.slug::text, l.title, l.kind, l.duration_minutes, l.position,
    coalesce(m.title, ''), l.is_preview,
    case
      when l.is_preview then l.body
      when exists (
        select 1 from public.enrollments e
        where e.course_id = c.id and e.uid = bsdc.current_uid()
      ) then l.body
      else ''
    end,
    exists (
      select 1 from public.lesson_progress lp
      where lp.lesson_id = l.id and lp.uid = bsdc.current_uid()
        and lp.completed_at is not null
    )
  from public.lessons l
  join public.courses c on c.id = l.course_id
  left join public.course_modules m on m.id = l.module_id
  where c.slug = p_slug::citext and c.status = 'published'
  order by l.position;
$$;

-- ---------------------------------------------------------------------------
-- Keep enrollment progress and course completion aligned with the same
-- completed_at fact used by streaks and achievements. In particular, an
-- update that completes an existing progress row must recalculate progress.
-- ---------------------------------------------------------------------------
create or replace function bsdc.sync_enrollment_progress()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_target record;
  v_course uuid;
  v_uid    text;
  v_total  integer;
  v_done   integer;
  v_pct    integer;
begin
  -- Recalculate both sides of a move. Updating only NEW leaves the old
  -- course's progress and completion state pointing at a row it no longer has.
  -- UNION also makes an ordinary INSERT/DELETE/UPDATE a single recalculation.
  for v_target in
    select course_id, uid
    from (
      select old.course_id, old.uid
      where tg_op in ('UPDATE', 'DELETE')
      union
      select new.course_id, new.uid
      where tg_op in ('INSERT', 'UPDATE')
    ) affected
  loop
    v_course := v_target.course_id;
    v_uid := v_target.uid;
    if v_course is null or v_uid is null then continue; end if;

    select lesson_count into v_total from public.courses where id = v_course;
    select count(*)::integer into v_done
      from public.lesson_progress
     where course_id = v_course and uid = v_uid and completed_at is not null;

    v_pct := case when coalesce(v_total, 0) = 0 then 0
                  else least(100, (v_done * 100) / v_total) end;

    update public.enrollments e
      set progress = v_pct,
          status = case
            when v_pct >= 100 then 'completed'::bsdc_enrollment_status
            when e.status = 'completed' then 'active'::bsdc_enrollment_status
            else e.status
          end,
          completed_at = case when v_pct >= 100 then coalesce(e.completed_at, now())
                              else null end,
          -- Derive the pointer from the rows that remain. In particular, a
          -- DELETE must not retain a lesson id that no longer exists.
          last_lesson_id = (
            select lp.lesson_id
            from public.lesson_progress lp
            where lp.course_id = v_course and lp.uid = v_uid
            order by lp.completed_at desc nulls last, lp.id desc
            limit 1
          )
      where e.course_id = v_course and e.uid = v_uid;
  end loop;
  return null;
end;
$$;

drop trigger if exists lesson_progress_sync on public.lesson_progress;
create trigger lesson_progress_sync
  after insert or update of completed_at, course_id, uid, lesson_id or delete
  on public.lesson_progress
  for each row execute function bsdc.sync_enrollment_progress();

-- ---------------------------------------------------------------------------
-- Triggers: only meaningful writes become facts. Counter updates, edits that
-- do not change a profile field, and removing a reaction do not manufacture a
-- new day of activity.
-- ---------------------------------------------------------------------------
create or replace function bsdc.streak_post_activity()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if new.status = 'published' and new.deleted_at is null
     and (tg_op = 'INSERT' or old.status <> 'published' or old.deleted_at is not null) then
    perform bsdc.record_member_activity(
      new.author_uid, 'post', 'post:' || new.id::text,
      coalesce(new.published_at, new.created_at, now())
    );
  end if;
  return null;
end;
$$;
drop trigger if exists posts_streak_activity on public.posts;
create trigger posts_streak_activity
  after insert or update of status, deleted_at, published_at on public.posts
  for each row execute function bsdc.streak_post_activity();

create or replace function bsdc.streak_comment_activity()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if new.status = 'published' and new.deleted_at is null
     and (tg_op = 'INSERT' or old.status <> 'published' or old.deleted_at is not null) then
    perform bsdc.record_member_activity(
      new.author_uid, 'comment', 'comment:' || new.id::text,
      case when tg_op = 'INSERT' then new.created_at else coalesce(new.updated_at, now()) end
    );
  end if;
  return null;
end;
$$;
drop trigger if exists comments_streak_activity on public.comments;
create trigger comments_streak_activity
  after insert or update of status, deleted_at on public.comments
  for each row execute function bsdc.streak_comment_activity();

create or replace function bsdc.streak_reaction_activity()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    perform bsdc.record_member_activity(
      new.uid, 'reaction', 'post-reaction:' || new.post_id::text || ':' || new.uid,
      new.created_at
    );
  end if;
  return null;
end;
$$;
drop trigger if exists post_reactions_streak_activity on public.post_reactions;
create trigger post_reactions_streak_activity
  after insert on public.post_reactions
  for each row execute function bsdc.streak_reaction_activity();

create or replace function bsdc.streak_comment_reaction_activity()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    perform bsdc.record_member_activity(
      new.uid, 'reaction', 'comment-reaction:' || new.comment_id::text || ':' || new.uid,
      new.created_at
    );
  end if;
  return null;
end;
$$;
drop trigger if exists comment_reactions_streak_activity on public.comment_reactions;
create trigger comment_reactions_streak_activity
  after insert on public.comment_reactions
  for each row execute function bsdc.streak_comment_reaction_activity();

create or replace function bsdc.streak_learning_activity()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  -- Time spent on an unfinished lesson is progress, not a completed-learning
  -- activity. Once completed, retain the original idempotent activity behavior.
  if new.completed_at is not null
     and (tg_op = 'INSERT'
          or new.seconds_spent > old.seconds_spent
          or new.completed_at is distinct from old.completed_at) then
    perform bsdc.record_member_activity(
      new.uid, 'learning', 'lesson-progress:' || new.id::text,
      new.completed_at
    );
  end if;
  return null;
end;
$$;
drop trigger if exists lesson_progress_streak_activity on public.lesson_progress;
create trigger lesson_progress_streak_activity
  after insert or update of seconds_spent, completed_at on public.lesson_progress
  for each row execute function bsdc.streak_learning_activity();

create or replace function bsdc.streak_profile_activity()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if (new.display_name, new.bio, new.avatar_url, new.cover_url, new.location,
      new.website, new.skills, new.interests, new.language, new.onboarding_complete)
     is distinct from
     (old.display_name, old.bio, old.avatar_url, old.cover_url, old.location,
      old.website, old.skills, old.interests, old.language, old.onboarding_complete) then
    perform bsdc.record_member_activity(
      new.uid, 'profile', 'profile:' || new.uid, new.updated_at
    );
  end if;
  return null;
end;
$$;
drop trigger if exists profiles_streak_activity on public.profiles;
create trigger profiles_streak_activity
  after update of display_name, bio, avatar_url, cover_url, location, website,
                  skills, interests, language, onboarding_complete on public.profiles
  for each row execute function bsdc.streak_profile_activity();

-- Import existing content/learning/reaction facts once. Profiles are not
-- backfilled because their updated_at also changes for server-owned counters.
insert into public.member_activity_events (uid, kind, source_id, occurred_at)
select p.author_uid, 'post', 'post:' || p.id::text, coalesce(p.published_at, p.created_at, now())
from public.posts p
where p.status = 'published' and p.deleted_at is null
on conflict (uid, kind, source_id, occurred_at) do nothing;

insert into public.member_activity_events (uid, kind, source_id, occurred_at)
select c.author_uid, 'comment', 'comment:' || c.id::text, c.created_at
from public.comments c
where c.status = 'published' and c.deleted_at is null
on conflict (uid, kind, source_id, occurred_at) do nothing;

insert into public.member_activity_events (uid, kind, source_id, occurred_at)
select r.uid, 'reaction', 'post-reaction:' || r.post_id::text || ':' || r.uid, r.created_at
from public.post_reactions r
on conflict (uid, kind, source_id, occurred_at) do nothing;

insert into public.member_activity_events (uid, kind, source_id, occurred_at)
select r.uid, 'reaction', 'comment-reaction:' || r.comment_id::text || ':' || r.uid, r.created_at
from public.comment_reactions r
on conflict (uid, kind, source_id, occurred_at) do nothing;

insert into public.member_activity_events (uid, kind, source_id, occurred_at)
select lp.uid, 'learning', 'lesson-progress:' || lp.id::text, lp.completed_at
from public.lesson_progress lp
where lp.completed_at is not null
on conflict (uid, kind, source_id, occurred_at) do nothing;

-- ---------------------------------------------------------------------------
-- Secret-gated scheduler entry point used by the existing push Worker cron.
-- The ledger is independent of notifications, so deleting an inbox row cannot
-- cause a second reminder for the same member and local date.
-- ---------------------------------------------------------------------------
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
    if v_local_time < v_profile.streak_reminder_time::time then continue; end if;

    -- A meaningful action today is a better outcome than a reminder.
    if exists (
      select 1 from public.member_activity_events e
      where e.uid = v_profile.uid
        and (e.occurred_at at time zone v_tz)::date = v_local_date
    ) then
      continue;
    end if;

    v_key := 'streak:' || v_profile.uid || ':' || to_char(v_local_date, 'YYYY-MM-DD');
    if exists (select 1 from public.member_reminder_ledger l
               where l.uid = v_profile.uid and l.reminder_date = v_local_date and l.kind = 'streak') then
      continue;
    end if;

    select * into v_streak from bsdc.calculate_member_streak(v_profile.uid, v_tz, v_at);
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

    insert into public.member_reminder_ledger (uid, reminder_date, kind, created_at)
    values (v_profile.uid, v_local_date, 'streak', v_at)
    on conflict (uid, reminder_date, kind) do nothing;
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
    -- The ledger remains the idempotency record even when an existing inbox
    -- row wins the dedupe race. Only an actually inserted notification counts
    -- towards the scheduler's creation limit.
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

comment on function public.my_member_insights(text) is
  'Self-hosted deterministic Mini AI guidance and a timezone-correct meaningful-activity streak for the signed-in member.';
comment on function public.create_due_streak_reminders(text, timestamptz, integer) is
  'Secret-gated, idempotent daily reminder writer for the existing Web Push and FCM mesh.';
