-- 0152: private IP evidence, appealable network restrictions, and durable account bans.
--
-- IP addresses and emails are sensitive identifiers. They are only available through
-- narrowly permissioned RPCs, never through direct table grants. IP collection is
-- authenticated-visit based (not a claim that every device or proxy can be identified).
-- The Pages edge signs the address with a secret shared with this database; browsers
-- cannot forge an observation or ask whether an arbitrary address is banned.

set search_path = public, bsdc, extensions, pg_temp;

create table if not exists public.security_edge_config (
  singleton boolean primary key default true check (singleton),
  signing_secret text not null check (char_length(signing_secret) >= 32),
  updated_at timestamptz not null default now(),
  updated_by text references public.profiles(uid) on delete set null
);

create table if not exists public.account_ip_observations (
  uid text not null references public.profiles(uid) on delete cascade,
  email citext,
  ip inet not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  visits bigint not null default 1 check (visits > 0),
  primary key (uid, ip),
  check (email is null or (char_length(email::text) between 3 and 320))
);
create index if not exists account_ip_observations_ip_idx
  on public.account_ip_observations (ip, last_seen_at desc);
create index if not exists account_ip_observations_uid_idx
  on public.account_ip_observations (uid, last_seen_at desc);

create table if not exists public.permanent_ip_bans (
  ip inet primary key,
  reason text not null check (char_length(btrim(reason)) between 12 and 2000),
  legal_notice text not null check (char_length(btrim(legal_notice)) between 12 and 3000),
  created_by text not null references public.profiles(uid) on delete restrict,
  created_at timestamptz not null default now(),
  revoked_by text references public.profiles(uid) on delete set null,
  revoked_at timestamptz,
  revoke_reason text,
  check ((revoked_at is null and revoked_by is null and revoke_reason is null)
      or (revoked_at is not null and revoked_by is not null
          and revoke_reason is not null and char_length(btrim(revoke_reason)) >= 12))
);

create table if not exists public.permanent_email_bans (
  normalized_email citext primary key,
  subject_uid text references public.profiles(uid) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 12 and 2000),
  legal_notice text not null check (char_length(btrim(legal_notice)) between 12 and 3000),
  created_by text not null references public.profiles(uid) on delete restrict,
  created_at timestamptz not null default now(),
  revoked_by text references public.profiles(uid) on delete set null,
  revoked_at timestamptz,
  revoke_reason text,
  check ((revoked_at is null and revoked_by is null and revoke_reason is null)
      or (revoked_at is not null and revoked_by is not null
          and revoke_reason is not null and char_length(btrim(revoke_reason)) >= 12))
);

alter table public.security_edge_config enable row level security;
alter table public.account_ip_observations enable row level security;
alter table public.permanent_ip_bans enable row level security;
alter table public.permanent_email_bans enable row level security;

-- These tables contain signing material, visit histories, and durable sanctions.
-- Access is exclusively through SECURITY DEFINER routines with explicit checks;
-- browser roles must never see rows even if somebody adds a broad grant later.
drop policy if exists security_edge_config_internal_deny on public.security_edge_config;
create policy security_edge_config_internal_deny
  on public.security_edge_config for all using (false) with check (false);
drop policy if exists account_ip_observations_internal_deny on public.account_ip_observations;
create policy account_ip_observations_internal_deny
  on public.account_ip_observations for all using (false) with check (false);
drop policy if exists permanent_ip_bans_internal_deny on public.permanent_ip_bans;
create policy permanent_ip_bans_internal_deny
  on public.permanent_ip_bans for all using (false) with check (false);
drop policy if exists permanent_email_bans_internal_deny on public.permanent_email_bans;
create policy permanent_email_bans_internal_deny
  on public.permanent_email_bans for all using (false) with check (false);

revoke all on public.security_edge_config, public.account_ip_observations,
  public.permanent_ip_bans, public.permanent_email_bans from public, anon, authenticated;

insert into public.permission_catalogue
  (permission, label, subject_kind, is_destructive, console, grant_rank)
values
  ('security.ip.read', 'Read account IP history', 'network', true, 'users-admin-site', 60),
  ('security.ip.manage', 'Create or revoke permanent IP bans', 'network', true, 'users-admin-site', 60),
  ('people.permanent_ban', 'Permanently restrict an account and its verified email', 'person', true, 'users-admin-site', 60)
on conflict (permission) do nothing;

insert into public.role_permissions (role, permission) values
  ('admin', 'security.ip.read'), ('owner', 'security.ip.read'),
  ('admin', 'security.ip.manage'), ('owner', 'security.ip.manage'),
  ('admin', 'people.permanent_ban'), ('owner', 'people.permanent_ban')
on conflict do nothing;

create or replace function public.configure_edge_ip_signing_secret(p_secret text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid();
begin
  if session_user not in ('postgres', 'service_role') and bsdc.actor_role() <> 'owner' then
    raise exception 'Only a platform owner may configure the edge signing secret' using errcode = '42501';
  end if;
  if char_length(coalesce(p_secret, '')) < 32 or char_length(p_secret) > 512 then
    raise exception 'The edge signing secret must contain between 32 and 512 characters' using errcode = '22023';
  end if;
  insert into public.security_edge_config(singleton, signing_secret, updated_by)
  values (true, p_secret, v_actor)
  on conflict (singleton) do update
    set signing_secret = excluded.signing_secret, updated_at = now(), updated_by = excluded.updated_by;
  perform bsdc.audit('security.edge_secret.configure', 'network', 'edge-ip-signature', '{}'::jsonb);
end;
$$;
revoke all on function public.configure_edge_ip_signing_secret(text) from public, anon;
grant execute on function public.configure_edge_ip_signing_secret(text) to authenticated, service_role;

-- Current untrusted clients pass through the same database endpoint, so only
-- signatures freshly produced by the Pages Function are accepted as evidence.
create or replace function bsdc.valid_edge_ip_signature(p_payload text, p_timestamp bigint, p_signature text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_secret text; v_expected text; v_now bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if p_timestamp is null or abs(v_now - p_timestamp) > 120
     or p_signature !~ '^[0-9a-f]{64}$' then return false; end if;
  select signing_secret into v_secret from public.security_edge_config where singleton;
  if v_secret is null then return false; end if;
  v_expected := encode(extensions.hmac(convert_to(p_payload, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex');
  return lower(p_signature) = v_expected;
end;
$$;
revoke all on function bsdc.valid_edge_ip_signature(text, bigint, text) from public, anon, authenticated;

create or replace function public.edge_check_ip(p_ip text, p_timestamp bigint, p_signature text)
returns table (banned boolean, reason text, legal_notice text)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_ip inet; v_payload text;
begin
  begin v_ip := p_ip::inet; exception when others then return query select false, null::text, null::text; return; end;
  if host(v_ip) <> p_ip then return query select false, null::text, null::text; return; end if;
  v_payload := 'check' || E'\n' || host(v_ip) || E'\n' || p_timestamp::text;
  if not bsdc.valid_edge_ip_signature(v_payload, p_timestamp, p_signature) then
    return query select false, null::text, null::text; return;
  end if;
  return query
    select true, b.reason, b.legal_notice
      from public.permanent_ip_bans b
     where b.ip = v_ip and b.revoked_at is null
    union all
    select false, null::text, null::text
     where not exists (select 1 from public.permanent_ip_bans b where b.ip = v_ip and b.revoked_at is null)
    limit 1;
end;
$$;
revoke all on function public.edge_check_ip(text, bigint, text) from public;
grant execute on function public.edge_check_ip(text, bigint, text) to anon, authenticated;

create or replace function public.edge_record_account_ip(
  p_uid text, p_email text, p_ip text, p_timestamp bigint, p_signature text
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_ip inet; v_email citext; v_payload text;
begin
  if p_uid is null or p_uid <> nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '') then
    raise exception 'The observed account must match the signed-in identity' using errcode = '42501';
  end if;
  v_email := nullif(lower(btrim(coalesce(p_email, ''))), '')::citext;
  if v_email is distinct from nullif(lower(btrim(current_setting('request.jwt.claims', true)::jsonb ->> 'email')), '')::citext then
    raise exception 'The observed email must match the verified identity token' using errcode = '42501';
  end if;
  v_ip := p_ip::inet;
  if host(v_ip) <> p_ip then raise exception 'Expected one IP address, not a network range' using errcode = '22023'; end if;
  v_payload := 'record' || E'\n' || p_uid || E'\n' || coalesce(v_email::text, '') || E'\n' || host(v_ip) || E'\n' || p_timestamp::text;
  if not bsdc.valid_edge_ip_signature(v_payload, p_timestamp, p_signature) then
    raise exception 'The edge observation signature is invalid or expired' using errcode = '42501';
  end if;
  insert into public.account_ip_observations(uid, email, ip)
  values (p_uid, v_email, v_ip)
  on conflict (uid, ip) do update
    set email = coalesce(excluded.email, account_ip_observations.email),
        last_seen_at = now(), visits = account_ip_observations.visits + 1;
  return true;
end;
$$;
revoke all on function public.edge_record_account_ip(text, text, text, bigint, text) from public, anon;
grant execute on function public.edge_record_account_ip(text, text, text, bigint, text) to authenticated;

create or replace function public.my_security_access()
returns table (allowed boolean, reason text, legal_notice text)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '');
        v_email citext := nullif(lower(btrim(current_setting('request.jwt.claims', true)::jsonb ->> 'email')), '')::citext;
begin
  if v_uid is null then return query select false, 'Sign in is required to check account access.', 'This request could not be tied to a verified BSDC account. Sign in again or contact support.'; return; end if;
  if exists (select 1 from public.profiles p where p.uid = v_uid and p.status <> 'active') then
    return query select false, b.reason, b.legal_notice from public.permanent_email_bans b where b.subject_uid = v_uid and b.revoked_at is null limit 1;
    if found then return; end if;
    return query select false, 'Account access is disabled.', 'Your BSDC account is currently disabled. If you believe this is a mistake, contact support to request a review.';
    return;
  end if;
  if v_email is not null then
    return query select false, b.reason, b.legal_notice from public.permanent_email_bans b
      where b.normalized_email = v_email and b.revoked_at is null limit 1;
    if found then return; end if;
  end if;
  return query select true, null::text, null::text;
end;
$$;
revoke all on function public.my_security_access() from public;
grant execute on function public.my_security_access() to anon, authenticated;

-- A banned account/email has no usable database identity. Accounts without a
-- profile remain eligible for the normal first-profile bootstrap, unless their
-- verified email is permanently banned.
create or replace function bsdc.current_uid()
returns text
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '');
        v_email citext := nullif(lower(btrim(current_setting('request.jwt.claims', true)::jsonb ->> 'email')), '')::citext;
        v_status public.bsdc_account_status;
begin
  if v_uid is null then return null; end if;
  select status into v_status from public.profiles where uid = v_uid;
  if found and v_status <> 'active' then return null; end if;
  if v_email is not null and exists (
    select 1 from public.permanent_email_bans b where b.normalized_email = v_email and b.revoked_at is null
  ) then return null; end if;
  return v_uid;
end;
$$;
revoke all on function bsdc.current_uid() from public;
grant execute on function bsdc.current_uid() to anon, authenticated;

create or replace function public.admin_person_ip_addresses(p_uid text)
returns table (ip_address text, first_seen_at timestamptz, last_seen_at timestamptz, visits bigint, is_banned boolean, ip_ban_reason text)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  perform bsdc.require_permission('security.ip.read');
  if not exists (select 1 from public.profiles where uid = p_uid) then
    raise exception 'No such account' using errcode = 'P0002';
  end if;
  return query select host(o.ip), o.first_seen_at, o.last_seen_at, o.visits,
      (b.ip is not null), b.reason
    from public.account_ip_observations o
    left join public.permanent_ip_bans b on b.ip = o.ip and b.revoked_at is null
   where o.uid = p_uid order by o.last_seen_at desc limit 100;
end;
$$;
revoke all on function public.admin_person_ip_addresses(text) from public, anon;
grant execute on function public.admin_person_ip_addresses(text) to authenticated, service_role;

create or replace function public.permanently_ban_ip(p_ip text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid(); v_ip inet; v_notice text;
begin
  perform bsdc.require_permission('security.ip.manage');
  v_ip := p_ip::inet;
  if host(v_ip) <> p_ip then raise exception 'Enter one exact IP address, not a network range' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 12 and 2000 then
    raise exception 'A permanent network restriction needs a specific 12–2000 character reason' using errcode = '22023';
  end if;
  v_notice := 'Access to BSDC has been restricted because this network address was associated with activity that violated the platform rules. Reason: ' || btrim(p_reason) || ' If you believe this is an error, contact support and include the time of this notice.';
  insert into public.permanent_ip_bans(ip, reason, legal_notice, created_by)
  values (v_ip, btrim(p_reason), v_notice, v_actor)
  on conflict (ip) do update set reason = excluded.reason, legal_notice = excluded.legal_notice,
    created_by = excluded.created_by, created_at = now(), revoked_by = null, revoked_at = null, revoke_reason = null;
  perform bsdc.audit('security.ip.ban', host(v_ip), jsonb_build_object('reason', btrim(p_reason)));
end;
$$;
revoke all on function public.permanently_ban_ip(text, text) from public, anon;
grant execute on function public.permanently_ban_ip(text, text) to authenticated, service_role;

create or replace function public.revoke_permanent_ip_ban(p_ip text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid(); v_ip inet;
begin
  perform bsdc.require_permission('security.ip.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 12 then raise exception 'A review explanation of at least 12 characters is required' using errcode = '22023'; end if;
  v_ip := p_ip::inet;
  update public.permanent_ip_bans set revoked_by = v_actor, revoked_at = now(), revoke_reason = btrim(p_reason)
   where ip = v_ip and revoked_at is null;
  if not found then raise exception 'No active permanent ban exists for that address' using errcode = 'P0002'; end if;
  perform bsdc.audit('security.ip.unban', host(v_ip), jsonb_build_object('reason', btrim(p_reason)));
end;
$$;
revoke all on function public.revoke_permanent_ip_ban(text, text) from public, anon;
grant execute on function public.revoke_permanent_ip_ban(text, text) to authenticated, service_role;

create or replace function public.permanently_ban_account(p_uid text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid(); v_rank integer := bsdc.role_rank(bsdc.actor_role());
        v_target public.profiles%rowtype; v_email citext; v_notice text;
begin
  perform bsdc.require_permission('people.permanent_ban');
  if p_uid = v_actor then raise exception 'You cannot permanently ban your own account' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 12 and 500 then raise exception 'A permanent ban needs a specific 12–500 character reason' using errcode = '22023'; end if;
  select * into v_target from public.profiles where uid = p_uid for update;
  if not found then raise exception 'No such account' using errcode = 'P0002'; end if;
  if bsdc.role_rank(v_target.role) >= v_rank then raise exception 'That account outranks you' using errcode = '42501'; end if;
  select email into v_email from public.account_ip_observations where uid = p_uid and email is not null order by last_seen_at desc limit 1;
  if v_email is null then
    raise exception 'No verified sign-in email has been captured for this account yet; the member must complete a BSDC sign-in after security enrollment before an email-wide ban can be guaranteed' using errcode = '22023';
  end if;
  v_notice := 'Your BSDC account has been permanently restricted for a platform-rules violation. Reason: ' || btrim(p_reason) || ' If you believe this is an error, contact support to request a review.';
  update public.profiles set status = 'deactivated' where uid = p_uid;
  if v_email is not null then
    insert into public.permanent_email_bans(normalized_email, subject_uid, reason, legal_notice, created_by)
    values (v_email, p_uid, btrim(p_reason), v_notice, v_actor)
    on conflict (normalized_email) do update set subject_uid = excluded.subject_uid, reason = excluded.reason,
      legal_notice = excluded.legal_notice, created_by = excluded.created_by, created_at = now(),
      revoked_by = null, revoked_at = null, revoke_reason = null;
  end if;
  insert into public.moderation_actions(actor_uid, subject_type, subject_id, action, reason)
  values (v_actor, 'account', p_uid, 'ban_account', btrim(p_reason));
  perform bsdc.audit('people.permanent_ban', p_uid, jsonb_build_object('email_banned', v_email is not null, 'reason', btrim(p_reason)));
end;
$$;
revoke all on function public.permanently_ban_account(text, text) from public, anon;
grant execute on function public.permanently_ban_account(text, text) to authenticated, service_role;

comment on table public.account_ip_observations is
  'IP addresses seen when a verified account visits through the BSDC Pages edge. Restricted to security.ip.read; not a device fingerprint or proof of a person.';
comment on table public.permanent_ip_bans is
  'Exact-address edge bans. Shared networks may affect multiple unrelated people; each decision requires a recorded reason and is reversible by authorized review.';
comment on table public.permanent_email_bans is
  'Private normalized email bans. Prevents BSDC database identity creation and access; does not delete the external Firebase identity.';
