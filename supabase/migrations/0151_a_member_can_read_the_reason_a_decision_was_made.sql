-- ============================================================================
-- 0151 — a member can read the full, reasoned outcome of their own case
-- ============================================================================
--
-- Report outcomes already notify the reporter, but the notification was only a
-- short line in the inbox and its target was `/notifications`. This migration
-- keeps the notification compact and makes it open a private, durable case page.
-- The same history is available to the person whose own post, comment or profile
-- was actioned; reporter identity and their private narrative never cross that
-- boundary.
--
-- A decision is not public just because its reason is visible to the member it
-- concerns. Both reads below derive the caller from the verified JWT and return
-- only reports they filed or decisions about content they own. No caller UID is
-- accepted from the client.

-- A legacy moderation notification with no explicit destination belongs in the
-- member's own history, not the staff-only `/moderation` queue.
create or replace function bsdc.notification_target(
  p_kind            bsdc_notification_kind,
  p_post_id         uuid,
  p_conversation_id uuid,
  p_post_slug       text default null
)
returns text
language sql
immutable
set search_path = public, bsdc, extensions, pg_temp
as $$
  select case
    when p_kind = 'message' and p_conversation_id is not null
      then '/messages/' || p_conversation_id::text
    when p_kind = 'message' then '/messages'
    when p_kind = 'moderation' then '/u/moderation'
    when p_kind = 'follow' then '/people'
    when p_kind = 'order' then '/orders'
    when p_kind in ('review', 'payout') then '/vendor'
    when p_kind = 'course' then '/learn'
    when p_kind = 'job' then '/jobs'
    when p_kind = 'event' then '/events'
    when p_kind = 'certificate' then '/verify'
    when p_kind = 'group_invite' then '/groups'
    when p_kind = 'feedback' and p_post_id is not null and coalesce(p_post_slug, '') <> ''
      then '/p/' || p_post_slug
    when p_kind = 'feedback' and p_post_id is not null
      then '/p/' || p_post_id::text
    when p_kind = 'feedback' then '/notifications'
    when p_post_id is null then '/notifications'
    when coalesce(p_post_slug, '') <> '' then '/p/' || p_post_slug
    else '/p/' || p_post_id::text
  end;
$$;

-- Existing report-outcome notices can be opened at the user's history. New ones
-- below carry a deep link to the exact report. Staff's "new report" inbox lines
-- say `Report (...)` and keep their `/moderation` destination.
-- Older focused database fixtures intentionally omit 0088, which adds this
-- column. Guard the cleanup so replaying a later migration against that older
-- fixture remains possible without hiding errors on the current schema.
do $$
begin
  if exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'notifications'
       and column_name = 'target_url'
  ) then
    execute $update$
      update public.notifications n
         set target_url = '/u/moderation'
       where (n.kind = 'moderation'
              and n.target_url in ('', '/notifications', '/moderation', '/admin/moderation'))
          or (n.kind = 'feedback'
              and n.body ~ '^Report (actioned|dismissed):'
              and n.target_url in ('', '/notifications'))
    $update$;
  end if;
end;
$$;

create index if not exists reports_reporter_created_idx
  on public.reports (reporter_uid, created_at desc);
create index if not exists moderation_actions_report_created_idx
  on public.moderation_actions (report_id, created_at desc)
  where report_id is not null;

create or replace function public.my_moderation_history(p_limit integer default 200)
returns table (
  id           uuid,
  created_at   timestamptz,
  subject_type text,
  subject_id   text,
  event_type   text,
  reason       text,
  details      text,
  status       bsdc_report_status,
  action       text,
  resolution   text,
  handled_at   timestamptz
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
    raise exception 'Sign in to read your moderation history' using errcode = '42501';
  end if;

  return query
  select r.id,
         r.created_at,
         r.subject_type,
         r.subject_id,
         case when r.reporter_uid = v_uid then 'reporter' else 'subject' end,
         case when r.reporter_uid = v_uid then r.reason else '' end,
         case when r.reporter_uid = v_uid then r.details else '' end,
         r.status,
         decision.action,
         r.resolution,
         r.handled_at
    from public.reports r
    left join lateral (
      select ma.action
        from public.moderation_actions ma
       where ma.report_id = r.id
       order by ma.created_at desc, ma.id desc
       limit 1
    ) decision on true
   where r.reporter_uid = v_uid
      or exists (
        select 1
          from public.moderation_actions ma
         where ma.report_id = r.id
           and ma.action in ('warn', 'hide_content', 'restore_content')
           and (
             (r.subject_type = 'post'
               and r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               and exists (select 1 from public.posts p
                            where p.id = (case when r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then r.subject_id::uuid end) and p.author_uid = v_uid))
             or (r.subject_type = 'comment'
               and r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               and exists (select 1 from public.comments c
                            where c.id = (case when r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then r.subject_id::uuid end) and c.author_uid = v_uid))
             or (r.subject_type in ('profile', 'user') and r.subject_id = v_uid)
           )
      )
   order by coalesce(r.handled_at, r.created_at) desc, r.id desc
   limit greatest(1, least(coalesce(p_limit, 200), 200));
end;
$$;

create or replace function public.my_moderation_case(
  p_report_id uuid,
  p_utc_date  date
)
returns table (
  id           uuid,
  created_at   timestamptz,
  subject_type text,
  subject_id   text,
  event_type   text,
  reason       text,
  details      text,
  status       bsdc_report_status,
  action       text,
  resolution   text,
  handled_at   timestamptz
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
    raise exception 'Sign in to read this moderation case' using errcode = '42501';
  end if;
  if p_report_id is null or p_utc_date is null then
    raise exception 'A case id and date are required' using errcode = '22023';
  end if;

  return query
  select r.id,
         r.created_at,
         r.subject_type,
         r.subject_id,
         case when r.reporter_uid = v_uid then 'reporter' else 'subject' end,
         case when r.reporter_uid = v_uid then r.reason else '' end,
         case when r.reporter_uid = v_uid then r.details else '' end,
         r.status,
         decision.action,
         r.resolution,
         r.handled_at
    from public.reports r
    left join lateral (
      select ma.action
        from public.moderation_actions ma
       where ma.report_id = r.id
       order by ma.created_at desc, ma.id desc
       limit 1
    ) decision on true
   where r.id = p_report_id
     and (r.created_at at time zone 'UTC')::date = p_utc_date
     and (
       r.reporter_uid = v_uid
       or exists (
         select 1
           from public.moderation_actions ma
          where ma.report_id = r.id
            and ma.action in ('warn', 'hide_content', 'restore_content')
            and (
              (r.subject_type = 'post'
                and r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                and exists (select 1 from public.posts p
                             where p.id = (case when r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then r.subject_id::uuid end) and p.author_uid = v_uid))
              or (r.subject_type = 'comment'
                and r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                and exists (select 1 from public.comments c
                             where c.id = (case when r.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then r.subject_id::uuid end) and c.author_uid = v_uid))
              or (r.subject_type in ('profile', 'user') and r.subject_id = v_uid)
            )
       )
     );
end;
$$;

revoke all on function public.my_moderation_history(integer) from public, anon;
revoke all on function public.my_moderation_case(uuid, date) from public, anon;
grant execute on function public.my_moderation_history(integer) to authenticated;
grant execute on function public.my_moderation_case(uuid, date) to authenticated;

-- `resolve_report` is the transaction boundary every moderator UI uses. Enforce
-- the public explanation contract here, not only in a browser form, so no old or
-- alternate console can write a thin decision.
create or replace function public.resolve_report(
  p_report_id uuid,
  p_action    text,
  p_reason    text default ''
)
returns bsdc_report_status
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_actor       text := bsdc.current_uid();
  v_report      public.reports%rowtype;
  v_status      bsdc_report_status;
  v_post_id     uuid := null;
  v_subject_uid text := null;
  v_reason      text := btrim(coalesce(p_reason, ''));
  v_target_url  text;
begin
  perform bsdc.require_permission('moderation.resolve');

  select * into v_report from public.reports where id = p_report_id for update;
  if not found then
    raise exception 'No such report' using errcode = 'P0002';
  end if;
  if v_report.status <> 'open' then
    raise exception 'That report has already been handled' using errcode = '22023';
  end if;
  if v_report.assigned_to is not null and v_report.assigned_to <> v_actor then
    raise exception 'Another moderator is handling this' using errcode = '42501';
  end if;
  if p_action not in ('dismiss', 'warn', 'hide_content', 'restore_content') then
    raise exception 'Unknown moderation action' using errcode = '22023';
  end if;
  if p_action in ('hide_content', 'restore_content')
     and not bsdc.has_permission('content.hide') then
    raise exception 'Permission content.hide is required' using errcode = '42501';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'A moderation explanation must be at most 500 characters' using errcode = '22023';
  end if;
  if char_length(regexp_replace(v_reason, '[[:space:]]', '', 'g')) < 300 then
    raise exception 'A moderation explanation must contain at least 300 non-whitespace characters' using errcode = '22023';
  end if;

  if v_report.subject_type = 'post' and v_report.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_post_id := v_report.subject_id::uuid;
    select author_uid into v_subject_uid from public.posts where id = v_post_id;
  elsif v_report.subject_type = 'comment' and v_report.subject_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select author_uid, post_id into v_subject_uid, v_post_id
      from public.comments where id = v_report.subject_id::uuid;
  elsif v_report.subject_type in ('profile', 'user') then
    v_subject_uid := v_report.subject_id;
  end if;

  if p_action = 'hide_content' and v_report.subject_type = 'post' then
    update public.posts set status = 'removed' where id = v_post_id;
  elsif p_action = 'restore_content' and v_report.subject_type = 'post' then
    update public.posts set status = 'published' where id = v_post_id;
  end if;

  v_status := case when p_action = 'dismiss' then 'dismissed' else 'actioned' end;
  v_target_url := '/u/moderation/'
    || to_char(v_report.created_at at time zone 'UTC', 'YYYY-MM-DD')
    || '/' || v_report.id::text;

  update public.reports
     set status = v_status,
         handled_by = v_actor,
         handled_at = now(),
         assigned_to = v_actor,
         resolution = v_reason
   where id = p_report_id;

  insert into public.moderation_actions
    (actor_uid, report_id, subject_type, subject_id, action, reason)
  values
    (v_actor, p_report_id, v_report.subject_type, v_report.subject_id, p_action, v_reason);

  perform bsdc.notify_path(
    v_report.reporter_uid,
    v_actor,
    'feedback',
    null,
    null,
    left('Report ' || v_status::text || ': ' || v_reason, 280),
    null,
    v_target_url
  );

  if p_action in ('warn', 'hide_content', 'restore_content') and v_subject_uid is not null then
    perform bsdc.notify_path(
      v_subject_uid,
      v_actor,
      'moderation',
      case when p_action = 'restore_content' then v_post_id else null end,
      null,
      left('Moderation (' || p_action || '): ' || v_reason, 280),
      null,
      v_target_url
    );
  end if;

  perform bsdc.audit('moderation.resolve', p_report_id::text,
    jsonb_build_object('action', p_action, 'status', v_status));

  return v_status;
end;
$$;

revoke all on function public.resolve_report(uuid, text, text) from public, anon;
grant execute on function public.resolve_report(uuid, text, text) to authenticated, service_role;
