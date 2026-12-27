-- 0219 — Forem-inspired articles, organizations, series and governance.
--
-- This migration is additive. It extends the existing posts, post_revisions,
-- profiles, tags, moderation_actions and audit_log records rather than replacing
-- them. Durable community data remains in Postgres; no new external service is
-- required.
--
-- PostgreSQL enum labels added here are deliberately not used in this file. The
-- migration runner wraps each file in a transaction, and a newly added enum
-- label cannot be read until a later transaction. 0220 contains the reaction
-- schema and routines that use those labels.

set search_path = public, bsdc, extensions, pg_temp;

alter type bsdc_reaction add value if not exists 'unicorn';
alter type bsdc_reaction add value if not exists 'exploding_head';
alter type bsdc_reaction add value if not exists 'raised_hands';
alter type bsdc_reaction add value if not exists 'fire';

-- ---------------------------------------------------------------------------
-- Organizations
-- ---------------------------------------------------------------------------
create table if not exists public.organizations (
  id              uuid primary key default gen_random_uuid(),
  slug            citext not null unique
                  check (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  name            text not null check (char_length(btrim(name)) between 2 and 80),
  summary         text not null default '' check (char_length(summary) <= 500),
  description     text not null default '' check (char_length(description) <= 10000),
  url             text not null default '' check (char_length(url) <= 500),
  logo_url        text not null default '' check (char_length(logo_url) <= 500),
  cover_url       text not null default '' check (char_length(cover_url) <= 500),
  location        text not null default '' check (char_length(location) <= 80),
  owner_uid       text not null references public.profiles(uid) on delete cascade,
  status          text not null default 'active'
                  check (status in ('pending', 'active', 'suspended')),
  verification    text not null default 'unverified'
                  check (verification in ('unverified', 'pending', 'verified')),
  members_count   integer not null default 0 check (members_count >= 0),
  followers_count integer not null default 0 check (followers_count >= 0),
  articles_count  integer not null default 0 check (articles_count >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint organizations_https_urls check (
    (url = '' or url ~* '^https://[^[:space:]]+$')
    and (logo_url = '' or logo_url ~* '^https://[^[:space:]]+$')
    and (cover_url = '' or cover_url ~* '^https://[^[:space:]]+$')
  )
);

create index if not exists organizations_active_idx
  on public.organizations (status, created_at desc);
create index if not exists organizations_owner_idx
  on public.organizations (owner_uid, created_at desc);
create index if not exists organizations_name_trgm
  on public.organizations using gin (name gin_trgm_ops);

drop trigger if exists organizations_touch on public.organizations;
create trigger organizations_touch before update on public.organizations
  for each row execute function bsdc.touch_updated_at();

create table if not exists public.organization_memberships (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  uid             text not null references public.profiles(uid) on delete cascade,
  role            text not null default 'member'
                  check (role in ('owner', 'admin', 'member')),
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected')),
  invited_by      text references public.profiles(uid) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, uid),
  constraint organization_memberships_one_owner check (role <> 'owner' or status = 'approved')
);

create index if not exists organization_memberships_uid_idx
  on public.organization_memberships (uid, status, organization_id);
create index if not exists organization_memberships_pending_idx
  on public.organization_memberships (organization_id, created_at)
  where status = 'pending';

drop trigger if exists organization_memberships_touch on public.organization_memberships;
create trigger organization_memberships_touch before update on public.organization_memberships
  for each row execute function bsdc.touch_updated_at();

create table if not exists public.organization_followers (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  uid             text not null references public.profiles(uid) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (organization_id, uid)
);

create index if not exists organization_followers_uid_idx
  on public.organization_followers (uid, created_at desc);

create or replace function bsdc.validate_organization_follower()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if new.uid = (select o.owner_uid from public.organizations o where o.id = new.organization_id) then
    raise exception 'the organization owner already follows the organization' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists organization_followers_validate on public.organization_followers;
create trigger organization_followers_validate before insert or update on public.organization_followers
  for each row execute function bsdc.validate_organization_follower();

create or replace function bsdc.sync_organization_member_count()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  update public.organizations o
     set members_count = (
       select count(*)::integer from public.organization_memberships m
        where m.organization_id = coalesce(new.organization_id, old.organization_id)
          and m.status = 'approved'
     )
    where o.id = coalesce(new.organization_id, old.organization_id);
  if tg_op = 'UPDATE' and old.organization_id is distinct from new.organization_id then
    update public.organizations o
       set members_count = (
         select count(*)::integer from public.organization_memberships m
          where m.organization_id = old.organization_id and m.status = 'approved'
       )
      where o.id = old.organization_id;
  end if;
  return null;
end;
$$;

drop trigger if exists organization_memberships_sync_count on public.organization_memberships;
create trigger organization_memberships_sync_count
  after insert or update or delete on public.organization_memberships
  for each row execute function bsdc.sync_organization_member_count();

create or replace function bsdc.sync_organization_follower_count()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    update public.organizations o
       set followers_count = (select count(*)::integer from public.organization_followers f where f.organization_id = old.organization_id)
     where o.id = old.organization_id;
  else
    update public.organizations o
       set followers_count = (select count(*)::integer from public.organization_followers f where f.organization_id = new.organization_id)
     where o.id = new.organization_id;
  end if;
  return null;
end;
$$;

drop trigger if exists organization_followers_sync_count on public.organization_followers;
create trigger organization_followers_sync_count
  after insert or delete on public.organization_followers
  for each row execute function bsdc.sync_organization_follower_count();

-- ---------------------------------------------------------------------------
-- Series and article metadata
-- ---------------------------------------------------------------------------
create table if not exists public.article_series (
  id          uuid primary key default gen_random_uuid(),
  slug        citext not null unique
              check (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  title       text not null check (char_length(btrim(title)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 4000),
  cover_url   text not null default '' check (char_length(cover_url) <= 500),
  owner_uid   text not null references public.profiles(uid) on delete cascade,
  posts_count integer not null default 0 check (posts_count >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint article_series_cover_https check (cover_url = '' or cover_url ~* '^https://[^[:space:]]+$')
);

create index if not exists article_series_owner_idx
  on public.article_series (owner_uid, created_at desc);

drop trigger if exists article_series_touch on public.article_series;
create trigger article_series_touch before update on public.article_series
  for each row execute function bsdc.touch_updated_at();

alter table public.posts add column if not exists frontmatter jsonb not null default '{}'::jsonb;
alter table public.posts add column if not exists organization_id uuid references public.organizations(id) on delete set null;
alter table public.posts add column if not exists series_id uuid references public.article_series(id) on delete set null;
alter table public.posts add column if not exists series_position integer;
alter table public.posts add column if not exists scheduled_for timestamptz;
alter table public.posts add column if not exists canonical_url text not null default '';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'posts_frontmatter_object') then
    alter table public.posts add constraint posts_frontmatter_object
      check (jsonb_typeof(frontmatter) = 'object');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'posts_series_position_positive') then
    alter table public.posts add constraint posts_series_position_positive
      check (series_position is null or series_position > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'posts_canonical_https') then
    alter table public.posts add constraint posts_canonical_https
      check (canonical_url = '' or canonical_url ~* '^https://[^[:space:]]+$');
  end if;
end
$$;

create index if not exists posts_organization_idx
  on public.posts (organization_id, published_at desc nulls last)
  where organization_id is not null;
create index if not exists posts_series_idx
  on public.posts (series_id, series_position, published_at)
  where series_id is not null;
create index if not exists posts_scheduled_idx
  on public.posts (scheduled_for, author_uid)
  where scheduled_for is not null and status = 'draft';
create index if not exists posts_frontmatter_idx
  on public.posts using gin (frontmatter);

create or replace function bsdc.sync_series_post_count()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'DELETE' or old.series_id is distinct from new.series_id then
    update public.article_series s
       set posts_count = (select count(*)::integer from public.posts p where p.series_id = old.series_id)
     where s.id = old.series_id;
  end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or old.series_id is distinct from new.series_id) then
    update public.article_series s
       set posts_count = (select count(*)::integer from public.posts p where p.series_id = new.series_id)
     where s.id = new.series_id;
  end if;
  return null;
end;
$$;

drop trigger if exists posts_sync_series_count on public.posts;
create trigger posts_sync_series_count
  after insert or update of series_id or delete on public.posts
  for each row execute function bsdc.sync_series_post_count();

create or replace function bsdc.sync_organization_post_count()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'DELETE' or old.organization_id is distinct from new.organization_id then
    update public.organizations o
       set articles_count = (select count(*)::integer from public.posts p where p.organization_id = old.organization_id and p.status = 'published' and p.deleted_at is null)
     where o.id = old.organization_id;
  end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or old.organization_id is distinct from new.organization_id or old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at) then
    update public.organizations o
       set articles_count = (select count(*)::integer from public.posts p where p.organization_id = new.organization_id and p.status = 'published' and p.deleted_at is null)
     where o.id = new.organization_id;
  end if;
  return null;
end;
$$;

drop trigger if exists posts_sync_organization_count on public.posts;
create trigger posts_sync_organization_count
  after insert or update of organization_id, status, deleted_at or delete on public.posts
  for each row execute function bsdc.sync_organization_post_count();

-- Co-authors are invitations until the invited member accepts. The primary
-- author remains the row owner; collaborators cannot transfer or delete it.
create table if not exists public.post_collaborators (
  post_id    uuid not null references public.posts(id) on delete cascade,
  uid        text not null references public.profiles(uid) on delete cascade,
  role       text not null default 'editor' check (role in ('author', 'editor', 'translator')),
  status     text not null default 'pending' check (status in ('pending', 'active', 'declined')),
  invited_by text not null references public.profiles(uid) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (post_id, uid)
);

create index if not exists post_collaborators_uid_idx
  on public.post_collaborators (uid, status, post_id);
create index if not exists post_collaborators_post_idx
  on public.post_collaborators (post_id, status);

create or replace function bsdc.validate_post_collaborator()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if new.uid = (select p.author_uid from public.posts p where p.id = new.post_id) then
    raise exception 'the primary author is not a collaborator' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists post_collaborators_validate on public.post_collaborators;
create trigger post_collaborators_validate before insert or update on public.post_collaborators
  for each row execute function bsdc.validate_post_collaborator();

drop trigger if exists post_collaborators_touch on public.post_collaborators;
create trigger post_collaborators_touch before update on public.post_collaborators
  for each row execute function bsdc.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Tag aliases. Aliases are names, not second taxonomy rows; post_tags always
-- stores the preferred tag slug.
-- ---------------------------------------------------------------------------
create table if not exists public.tag_aliases (
  alias_slug     citext primary key
                 check (alias_slug ~ '^[a-z0-9][a-z0-9-]{0,31}$'),
  preferred_slug citext not null references public.tags(slug) on delete cascade,
  created_by     text not null references public.profiles(uid) on delete cascade,
  created_at     timestamptz not null default now(),
  constraint tag_aliases_different check (alias_slug <> preferred_slug)
);

create index if not exists tag_aliases_preferred_idx
  on public.tag_aliases (preferred_slug, alias_slug);

create or replace function bsdc.resolve_tag_alias(p_slug text)
returns text
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_current text := lower(btrim(coalesce(p_slug, '')));
  v_next    text;
  v_seen    text[] := '{}';
  v_hop     integer;
begin
  if v_current = '' then return null; end if;
  for v_hop in 1..8 loop
    if v_current = any(v_seen) then return null; end if;
    v_seen := array_append(v_seen, v_current);
    select a.preferred_slug::text into v_next
      from public.tag_aliases a where a.alias_slug = v_current;
    if v_next is null then
      if exists (select 1 from public.tags t where t.slug = v_current) then
        return v_current;
      end if;
      return null;
    end if;
    v_current := lower(v_next);
  end loop;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Spam evidence, account suspensions and trusted-user grants. These tables are
-- written only by the permission-checked routines below.
-- ---------------------------------------------------------------------------
create table if not exists public.spam_signals (
  id           uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('post', 'comment', 'profile')),
  subject_id   text not null check (char_length(subject_id) between 1 and 100),
  reporter_uid text not null references public.profiles(uid) on delete cascade,
  kind         text not null default 'spam' check (kind in ('spam', 'harassment', 'misinformation', 'other')),
  reason       text not null default '' check (char_length(reason) <= 1000),
  severity     integer not null default 1 check (severity between 1 and 5),
  status       text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  handled_by   text references public.profiles(uid) on delete set null,
  handled_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists spam_signals_queue_idx
  on public.spam_signals (status, severity desc, created_at);
create index if not exists spam_signals_subject_idx
  on public.spam_signals (subject_type, subject_id, created_at desc);
create index if not exists spam_signals_reporter_idx
  on public.spam_signals (reporter_uid, created_at desc);

drop trigger if exists spam_signals_touch on public.spam_signals;
create trigger spam_signals_touch before update on public.spam_signals
  for each row execute function bsdc.touch_updated_at();

create table if not exists public.account_suspensions (
  id         uuid primary key default gen_random_uuid(),
  uid        text not null references public.profiles(uid) on delete cascade,
  reason     text not null check (char_length(btrim(reason)) between 1 and 1000),
  starts_at  timestamptz not null default now(),
  ends_at    timestamptz,
  created_by text not null references public.profiles(uid) on delete cascade,
  status     text not null default 'active' check (status in ('active', 'revoked', 'expired')),
  created_at timestamptz not null default now(),
  constraint account_suspensions_end_order check (ends_at is null or ends_at > starts_at)
);

create index if not exists account_suspensions_uid_idx
  on public.account_suspensions (uid, status, starts_at desc);
create index if not exists account_suspensions_active_idx
  on public.account_suspensions (ends_at) where status = 'active';

create table if not exists public.trusted_user_grants (
  uid        text primary key references public.profiles(uid) on delete cascade,
  granted_by text not null references public.profiles(uid) on delete cascade,
  reason     text not null default '' check (char_length(reason) <= 500),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint trusted_user_grants_expiry check (expires_at is null or expires_at > created_at)
);

create index if not exists trusted_user_grants_expiry_idx
  on public.trusted_user_grants (expires_at) where expires_at is not null;

-- Revision columns are added before policies that reference them. The sequence
-- backfill and trigger replacement below remain in their original section.
alter table public.post_revisions add column if not exists excerpt text not null default '';
alter table public.post_revisions add column if not exists frontmatter jsonb not null default '{}'::jsonb;
alter table public.post_revisions add column if not exists revision_number integer;
alter table public.post_revisions add column if not exists is_public boolean not null default false;

-- ---------------------------------------------------------------------------
-- RLS: public catalogs are readable; every mutation has an explicit RPC and
-- no direct table-write grant. Private evidence is owner/staff only.
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.organizations force row level security;
alter table public.organization_memberships enable row level security;
alter table public.organization_memberships force row level security;
alter table public.organization_followers enable row level security;
alter table public.organization_followers force row level security;
alter table public.article_series enable row level security;
alter table public.article_series force row level security;
alter table public.post_collaborators enable row level security;
alter table public.post_collaborators force row level security;
alter table public.tag_aliases enable row level security;
alter table public.tag_aliases force row level security;
alter table public.spam_signals enable row level security;
alter table public.spam_signals force row level security;
alter table public.account_suspensions enable row level security;
alter table public.account_suspensions force row level security;
alter table public.trusted_user_grants enable row level security;
alter table public.trusted_user_grants force row level security;
alter table public.post_revisions enable row level security;
alter table public.post_revisions force row level security;

drop policy if exists organizations_public_read on public.organizations;
create policy organizations_public_read on public.organizations
  for select to anon, authenticated using (
    status = 'active' or owner_uid = bsdc.current_uid() or bsdc.is_staff()
  );
drop policy if exists organizations_no_direct_write on public.organizations;
create policy organizations_no_direct_write on public.organizations
  for all to public using (false) with check (false);

drop policy if exists organization_memberships_read on public.organization_memberships;
create policy organization_memberships_read on public.organization_memberships
  for select to anon, authenticated using (
    (status = 'approved' and exists (select 1 from public.organizations o where o.id = organization_id and o.status = 'active'))
    or uid = bsdc.current_uid() or bsdc.is_staff()
  );
drop policy if exists organization_memberships_no_direct_write on public.organization_memberships;
create policy organization_memberships_no_direct_write on public.organization_memberships
  for all to public using (false) with check (false);

drop policy if exists organization_followers_read on public.organization_followers;
create policy organization_followers_read on public.organization_followers
  for select to anon, authenticated using (true);
drop policy if exists organization_followers_no_direct_write on public.organization_followers;
create policy organization_followers_no_direct_write on public.organization_followers
  for all to public using (false) with check (false);

drop policy if exists article_series_public_read on public.article_series;
create policy article_series_public_read on public.article_series
  for select to anon, authenticated using (true);
drop policy if exists article_series_no_direct_write on public.article_series;
create policy article_series_no_direct_write on public.article_series
  for all to public using (false) with check (false);

drop policy if exists post_collaborators_read on public.post_collaborators;
create policy post_collaborators_read on public.post_collaborators
  for select to anon, authenticated using (
    uid = bsdc.current_uid() or invited_by = bsdc.current_uid() or bsdc.is_staff()
    or (status = 'active' and exists (
      select 1 from public.posts p
       where p.id = post_id and p.status = 'published' and p.deleted_at is null
         and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
    ))
  );
drop policy if exists post_collaborators_no_direct_write on public.post_collaborators;
create policy post_collaborators_no_direct_write on public.post_collaborators
  for all to public using (false) with check (false);

drop policy if exists tag_aliases_public_read on public.tag_aliases;
create policy tag_aliases_public_read on public.tag_aliases
  for select to anon, authenticated using (true);
drop policy if exists tag_aliases_no_direct_write on public.tag_aliases;
create policy tag_aliases_no_direct_write on public.tag_aliases
  for all to public using (false) with check (false);

drop policy if exists spam_signals_read on public.spam_signals;
create policy spam_signals_read on public.spam_signals
  for select to authenticated using (reporter_uid = bsdc.current_uid() or bsdc.is_staff());
drop policy if exists spam_signals_no_direct_write on public.spam_signals;
create policy spam_signals_no_direct_write on public.spam_signals
  for all to public using (false) with check (false);

drop policy if exists account_suspensions_read on public.account_suspensions;
create policy account_suspensions_read on public.account_suspensions
  for select to authenticated using (uid = bsdc.current_uid() or bsdc.is_staff());
drop policy if exists account_suspensions_no_direct_write on public.account_suspensions;
create policy account_suspensions_no_direct_write on public.account_suspensions
  for all to public using (false) with check (false);

drop policy if exists trusted_user_grants_read on public.trusted_user_grants;
create policy trusted_user_grants_read on public.trusted_user_grants
  for select to authenticated using (bsdc.is_staff() or uid = bsdc.current_uid());
drop policy if exists trusted_user_grants_no_direct_write on public.trusted_user_grants;
create policy trusted_user_grants_no_direct_write on public.trusted_user_grants
  for all to public using (false) with check (false);

drop policy if exists post_revisions_public_read on public.post_revisions;
create policy post_revisions_public_read on public.post_revisions
  for select to anon, authenticated using (
    is_public and exists (
      select 1 from public.posts p
       where p.id = post_id and p.status = 'published' and p.deleted_at is null
         and bsdc.can_read_post(p.author_uid, p.status, p.visibility)
         and bsdc.can_read_channel(p.channel_id)
         and not exists (
           select 1 from public.blocks b
            where (b.blocker_uid = bsdc.current_uid() and b.blocked_uid = p.author_uid)
               or (b.blocker_uid = p.author_uid and b.blocked_uid = bsdc.current_uid())
         )
    )
  );

revoke all on public.organizations, public.organization_memberships,
  public.organization_followers, public.article_series, public.post_collaborators,
  public.tag_aliases, public.spam_signals, public.account_suspensions,
  public.trusted_user_grants from public, anon, authenticated;
grant select on public.organizations, public.organization_memberships,
  public.organization_followers, public.article_series, public.post_collaborators,
  public.tag_aliases to anon, authenticated;
grant select on public.spam_signals, public.account_suspensions,
  public.trusted_user_grants to authenticated;
grant select on public.post_revisions to anon, authenticated;
grant all on public.organizations, public.organization_memberships,
  public.organization_followers, public.article_series, public.post_collaborators,
  public.tag_aliases, public.spam_signals, public.account_suspensions,
  public.trusted_user_grants to service_role;

-- ---------------------------------------------------------------------------
-- Revisions retain the old published snapshot and gain frontmatter, excerpt,
-- public/private visibility and a stable sequence number.
-- ---------------------------------------------------------------------------
-- Only rows that have not yet received a sequence are legacy backfill rows.
-- Their old schema had no visibility snapshot, so fail closed. Numbered rows
-- are left untouched on subsequent idempotent replays.
update public.post_revisions set is_public = false where revision_number is null;
with numbered as (
  select id, row_number() over (partition by post_id order by created_at, id) as n
    from public.post_revisions where revision_number is null
)
update public.post_revisions r set revision_number = numbered.n
  from numbered where r.id = numbered.id;
-- Existing rows predate visibility metadata. The newly added column defaults
-- to false; do not invent a public snapshot during backfill. Authors and staff
-- retain access through the existing revision policy, while anonymous readers
-- must wait for an explicitly recorded public revision. This is intentionally
-- not an update on every replay: a later public revision must stay public.
alter table public.post_revisions alter column revision_number set default 1;
alter table public.post_revisions alter column revision_number set not null;
create unique index if not exists post_revisions_post_revision_uidx
  on public.post_revisions (post_id, revision_number);
create index if not exists post_revisions_public_idx
  on public.post_revisions (post_id, revision_number desc) where is_public;

create or replace function bsdc.record_post_revision()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_next integer;
begin
  if old.status = 'published' and (
    old.title is distinct from new.title or old.body is distinct from new.body
    or old.excerpt is distinct from new.excerpt or old.frontmatter is distinct from new.frontmatter
  ) then
    select coalesce(max(r.revision_number), 0) + 1 into v_next
      from public.post_revisions r where r.post_id = old.id;
    insert into public.post_revisions (
      post_id, editor_uid, title, body, excerpt, frontmatter, revision_number, is_public
    ) values (
      old.id, coalesce(bsdc.current_uid(), old.author_uid), old.title, old.body,
      old.excerpt, old.frontmatter, v_next, old.visibility = 'public'
    );
    new.edited_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists posts_record_revision on public.posts;
create trigger posts_record_revision before update on public.posts
  for each row execute function bsdc.record_post_revision();

create or replace function bsdc.ensure_post_revision(
  p_post_id uuid,
  p_editor_uid text,
  p_public boolean default false
)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_next integer;
begin
  select coalesce(max(r.revision_number), 0) + 1 into v_next
    from public.post_revisions r where r.post_id = p_post_id;
  insert into public.post_revisions (
    post_id, editor_uid, title, body, excerpt, frontmatter, revision_number, is_public
  )
  select p.id, coalesce(nullif(p_editor_uid, ''), p.author_uid), p.title, p.body,
         p.excerpt, p.frontmatter, v_next, p_public and p.visibility = 'public'
    from public.posts p where p.id = p_post_id;
end;
$$;

-- This helper is called inside other definer routines; it is not a client RPC.
-- PostgreSQL functions otherwise grant EXECUTE to PUBLIC by default.
revoke all on function bsdc.ensure_post_revision(uuid, text, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Permission vocabulary for the new trusted operations. Existing permissions
-- remain unchanged; these grants are additive and owner remains the final
-- authority through role_rank and the existing permission spine.
-- ---------------------------------------------------------------------------
insert into public.role_permissions (role, permission) values
  ('moderator', 'moderation.spam'),
  ('manager', 'moderation.spam'),
  ('admin', 'moderation.spam'),
  ('owner', 'moderation.spam'),
  ('moderator', 'tags.manage'),
  ('manager', 'tags.manage'),
  ('admin', 'tags.manage'),
  ('owner', 'tags.manage'),
  ('admin', 'community.trusted'),
  ('owner', 'community.trusted')
on conflict do nothing;

create or replace function bsdc.is_trusted(p_uid text)
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
     where p.uid = p_uid and p.status = 'active'
       and (
         bsdc.role_rank(p.role) >= bsdc.role_rank('moderator'::bsdc_role)
         or exists (
           select 1 from public.trusted_user_grants g
            where g.uid = p.uid and (g.expires_at is null or g.expires_at > now())
         )
       )
  );
$$;

create or replace function bsdc.can_use_liquid_tag(p_tag text)
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select case lower(btrim(coalesce(p_tag, '')))
    when 'quote' then true
    when 'details' then true
    when 'link' then true
    when 'post' then true
    when 'user' then true
    when 'organization' then true
    when 'event' then true
    when 'podcast' then true
    when 'youtube' then true
    when 'github' then bsdc.is_trusted(bsdc.current_uid())
    when 'gist' then bsdc.is_trusted(bsdc.current_uid())
    when 'codesandbox' then bsdc.is_trusted(bsdc.current_uid())
    when 'stackblitz' then bsdc.is_trusted(bsdc.current_uid())
    when 'poll' then bsdc.is_trusted(bsdc.current_uid())
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- Organization and series write routines. All authorization is repeated inside
-- these definer functions because they intentionally bypass table RLS.
-- ---------------------------------------------------------------------------
create or replace function public.create_organization(
  p_slug text,
  p_name text,
  p_summary text default '',
  p_description text default '',
  p_url text default '',
  p_logo_url text default '',
  p_cover_url text default '',
  p_location text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_id uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_slug !~ '^[a-z0-9][a-z0-9-]{1,59}$' then
    raise exception 'invalid organization slug' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 80 then
    raise exception 'invalid organization name' using errcode = '22023';
  end if;
  if (coalesce(p_url, '') <> '' and p_url !~* '^https://[^[:space:]]+$')
    or (coalesce(p_logo_url, '') <> '' and p_logo_url !~* '^https://[^[:space:]]+$')
    or (coalesce(p_cover_url, '') <> '' and p_cover_url !~* '^https://[^[:space:]]+$') then
    raise exception 'organization URLs must use HTTPS' using errcode = '22023';
  end if;
  insert into public.organizations (
    id, slug, name, summary, description, url, logo_url, cover_url, location, owner_uid
  ) values (
    v_id, lower(btrim(p_slug)), btrim(p_name), left(btrim(coalesce(p_summary, '')), 500),
    left(coalesce(p_description, ''), 10000), coalesce(p_url, ''), coalesce(p_logo_url, ''),
    coalesce(p_cover_url, ''), left(coalesce(p_location, ''), 80), v_uid
  );
  insert into public.organization_memberships (organization_id, uid, role, status, invited_by)
  values (v_id, v_uid, 'owner', 'approved', v_uid);
  perform bsdc.audit('organization.create', v_id::text, jsonb_build_object('slug', lower(btrim(p_slug))));
  return v_id;
end;
$$;

create or replace function public.update_organization(
  p_id uuid,
  p_name text default null,
  p_summary text default null,
  p_description text default null,
  p_url text default null,
  p_logo_url text default null,
  p_cover_url text default null,
  p_location text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_id and (o.owner_uid = v_uid or bsdc.is_staff())) then
    raise exception 'organization not available' using errcode = 'P0002';
  end if;
  if p_name is not null and char_length(btrim(p_name)) not between 2 and 80 then
    raise exception 'invalid organization name' using errcode = '22023';
  end if;
  if (p_url is not null and p_url <> '' and p_url !~* '^https://[^[:space:]]+$')
    or (p_logo_url is not null and p_logo_url <> '' and p_logo_url !~* '^https://[^[:space:]]+$')
    or (p_cover_url is not null and p_cover_url <> '' and p_cover_url !~* '^https://[^[:space:]]+$') then
    raise exception 'organization URLs must use HTTPS' using errcode = '22023';
  end if;
  update public.organizations o set
    name = case when p_name is null then o.name else btrim(p_name) end,
    summary = case when p_summary is null then o.summary else left(btrim(p_summary), 500) end,
    description = case when p_description is null then o.description else left(p_description, 10000) end,
    url = coalesce(p_url, o.url), logo_url = coalesce(p_logo_url, o.logo_url),
    cover_url = coalesce(p_cover_url, o.cover_url),
    location = case when p_location is null then o.location else left(p_location, 80) end
  where o.id = p_id;
  perform bsdc.audit('organization.update', p_id::text);
  return true;
end;
$$;

create or replace function public.join_organization(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_id and o.status = 'active') then
    raise exception 'organization not available' using errcode = 'P0002';
  end if;
  insert into public.organization_memberships (organization_id, uid, role, status, invited_by)
  values (p_id, v_uid, 'member', 'approved', v_uid)
  on conflict (organization_id, uid) do update set status = 'approved', role = 'member', invited_by = v_uid;
  perform bsdc.audit('organization.join', p_id::text);
  return 'approved';
end;
$$;

create or replace function public.leave_organization(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if exists (select 1 from public.organization_memberships m where m.organization_id = p_id and m.uid = v_uid and m.role = 'owner') then
    raise exception 'the organization owner cannot leave' using errcode = '42501';
  end if;
  delete from public.organization_memberships m where m.organization_id = p_id and m.uid = v_uid;
  delete from public.organization_followers f where f.organization_id = p_id and f.uid = v_uid;
  perform bsdc.audit('organization.leave', p_id::text);
  return true;
end;
$$;

create or replace function public.follow_organization(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_id and o.status = 'active') then
    raise exception 'organization not available' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.organization_followers f where f.organization_id = p_id and f.uid = v_uid) then
    delete from public.organization_followers f where f.organization_id = p_id and f.uid = v_uid;
    return false;
  end if;
  insert into public.organization_followers (organization_id, uid) values (p_id, v_uid);
  return true;
end;
$$;

create or replace function public.invite_organization_member(
  p_id uuid,
  p_uid text,
  p_role text default 'member'
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_memberships m
     where m.organization_id = p_id and m.uid = v_uid and m.status = 'approved' and m.role in ('owner', 'admin')
  ) and not bsdc.is_staff() then
    raise exception 'organization administration required' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'member') or not exists (select 1 from public.profiles p where p.uid = p_uid and p.status = 'active') then
    raise exception 'invalid invitation' using errcode = '22023';
  end if;
  insert into public.organization_memberships (organization_id, uid, role, status, invited_by)
  values (p_id, p_uid, p_role, 'pending', v_uid)
  on conflict (organization_id, uid) do update set role = excluded.role, status = 'pending', invited_by = v_uid;
  perform bsdc.audit('organization.invite', p_id::text, jsonb_build_object('uid', p_uid, 'role', p_role));
  return true;
end;
$$;

create or replace function public.respond_organization_invitation(
  p_id uuid,
  p_accept boolean
)
returns text
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_memberships m where m.organization_id = p_id and m.uid = v_uid and m.status = 'pending') then
    raise exception 'invitation not available' using errcode = 'P0002';
  end if;
  update public.organization_memberships m
     set status = case when p_accept then 'approved' else 'rejected' end
   where m.organization_id = p_id and m.uid = v_uid and m.status = 'pending';
  perform bsdc.audit('organization.invitation responded', p_id::text, jsonb_build_object('accepted', p_accept));
  return case when p_accept then 'approved' else 'rejected' end;
end;
$$;

create or replace function public.create_article_series(
  p_slug text,
  p_title text,
  p_description text default '',
  p_cover_url text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_id uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_slug !~ '^[a-z0-9][a-z0-9-]{1,59}$' or char_length(btrim(coalesce(p_title, ''))) not between 2 and 120 then
    raise exception 'invalid series' using errcode = '22023';
  end if;
  if coalesce(p_cover_url, '') <> '' and p_cover_url !~* '^https://[^[:space:]]+$' then
    raise exception 'series cover must use HTTPS' using errcode = '22023';
  end if;
  insert into public.article_series (id, slug, title, description, cover_url, owner_uid)
  values (v_id, lower(btrim(p_slug)), btrim(p_title), left(coalesce(p_description, ''), 4000), coalesce(p_cover_url, ''), v_uid);
  perform bsdc.audit('series.create', v_id::text);
  return v_id;
end;
$$;

create or replace function public.add_article_to_series(
  p_series_id uuid,
  p_post_id uuid,
  p_position integer default 1
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_position < 1 or p_position > 10000 then raise exception 'invalid series position' using errcode = '22023'; end if;
  if not exists (select 1 from public.article_series s where s.id = p_series_id and (s.owner_uid = v_uid or bsdc.is_staff())) then
    raise exception 'series not available' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.posts p where p.id = p_post_id and (
      p.author_uid = v_uid or bsdc.is_staff() or exists (
        select 1 from public.post_collaborators c where c.post_id = p.id and c.uid = v_uid and c.status = 'active' and c.role in ('author', 'editor')
      )
    )
  ) then raise exception 'article not available' using errcode = 'P0002'; end if;
  update public.posts p set series_id = p_series_id, series_position = p_position where p.id = p_post_id;
  perform bsdc.audit('series.article added', p_series_id::text, jsonb_build_object('post_id', p_post_id, 'position', p_position));
  return true;
end;
$$;

create or replace function public.remove_article_from_series(p_series_id uuid, p_post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.article_series s where s.id = p_series_id and (s.owner_uid = v_uid or bsdc.is_staff())) then
    raise exception 'series not available' using errcode = 'P0002';
  end if;
  update public.posts p set series_id = null, series_position = null where p.id = p_post_id and p.series_id = p_series_id;
  return true;
end;
$$;

create or replace function public.invite_post_collaborator(
  p_post_id uuid,
  p_uid text,
  p_role text default 'editor'
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_role not in ('author', 'editor', 'translator') or p_uid = v_uid then
    raise exception 'invalid collaborator' using errcode = '22023';
  end if;
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.author_uid = v_uid) then
    raise exception 'only the primary author can invite collaborators' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.uid = p_uid and p.status = 'active') then
    raise exception 'member not available' using errcode = 'P0002';
  end if;
  insert into public.post_collaborators (post_id, uid, role, status, invited_by)
  values (p_post_id, p_uid, p_role, 'pending', v_uid)
  on conflict (post_id, uid) do update set role = excluded.role, status = 'pending', invited_by = v_uid;
  perform bsdc.audit('article.collaborator invited', p_post_id::text, jsonb_build_object('uid', p_uid, 'role', p_role));
  return true;
end;
$$;

create or replace function public.respond_post_collaboration(p_post_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.post_collaborators c where c.post_id = p_post_id and c.uid = v_uid and c.status = 'pending') then
    raise exception 'invitation not available' using errcode = 'P0002';
  end if;
  update public.post_collaborators c
     set status = case when p_accept then 'active' else 'declined' end
   where c.post_id = p_post_id and c.uid = v_uid and c.status = 'pending';
  return case when p_accept then 'active' else 'declined' end;
end;
$$;

create or replace function public.remove_post_collaborator(p_post_id uuid, p_uid text)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.author_uid = v_uid) then
    raise exception 'only the primary author can remove collaborators' using errcode = '42501';
  end if;
  delete from public.post_collaborators c where c.post_id = p_post_id and c.uid = p_uid;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Scheduling. A scheduled article remains a draft and is invisible publicly
-- until the secret-gated release routine publishes it at its due time.
-- ---------------------------------------------------------------------------
create or replace function public.schedule_article(p_post_id uuid, p_scheduled_for timestamptz)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_scheduled_for <= now() or p_scheduled_for > now() + interval '365 days' then
    raise exception 'schedule must be in the future and within one year' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.posts p where p.id = p_post_id and (
      p.author_uid = v_uid or bsdc.is_staff() or exists (
        select 1 from public.post_collaborators c where c.post_id = p.id and c.uid = v_uid and c.status = 'active' and c.role in ('author', 'editor')
      )
    )
  ) then raise exception 'article not available' using errcode = 'P0002'; end if;
  update public.posts p
     set status = 'draft', published_at = null, scheduled_for = p_scheduled_for
   where p.id = p_post_id;
  perform bsdc.audit('article.scheduled', p_post_id::text, jsonb_build_object('scheduled_for', p_scheduled_for));
  return true;
end;
$$;

create or replace function public.my_scheduled_articles(p_limit integer default 50)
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
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'slug', x.slug, 'title', x.title, 'scheduledFor', x.scheduled_for,
      'updatedAt', x.updated_at
    ) order by x.scheduled_for)
      from (
        select p.id, p.slug, p.title, p.scheduled_for, p.updated_at from public.posts p
         where p.status = 'draft' and p.scheduled_for is not null
           and (p.author_uid = v_uid or bsdc.is_staff() or exists (
             select 1 from public.post_collaborators c
              where c.post_id = p.id and c.uid = v_uid and c.status = 'active' and c.role in ('author', 'editor')
           ))
         order by p.scheduled_for limit least(greatest(p_limit, 1), 100)
      ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function public.release_scheduled_articles(
  p_secret text,
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_count integer := 0; v_row record;
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'scheduler authentication required' using errcode = '42501';
  end if;
  for v_row in
    select p.id, p.author_uid, p.scheduled_for from public.posts p
     where p.status = 'draft' and p.scheduled_for is not null and p.scheduled_for <= p_now
     order by p.scheduled_for, p.id for update skip locked limit 100
  loop
    update public.posts p
       set status = 'published', published_at = v_row.scheduled_for, scheduled_for = null
     where p.id = v_row.id;
    perform bsdc.ensure_post_revision(v_row.id, v_row.author_uid, true);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Governance routines. Role rank prevents a manager from suspending a peer or
-- an owner; every decision is appended to both audit trails.
-- ---------------------------------------------------------------------------
create or replace function public.create_tag_alias(p_alias text, p_preferred text)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_alias text := lower(btrim(coalesce(p_alias, ''))); v_preferred text := lower(btrim(coalesce(p_preferred, '')));
begin
  perform bsdc.require_permission('tags.manage');
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if v_alias !~ '^[a-z0-9][a-z0-9-]{0,31}$' or v_alias = v_preferred then
    raise exception 'invalid tag alias' using errcode = '22023';
  end if;
  if exists (select 1 from public.tags t where t.slug = v_alias)
    or exists (select 1 from public.tag_aliases a where a.alias_slug = v_alias) then
    raise exception 'alias already exists' using errcode = '23505';
  end if;
  if bsdc.resolve_tag_alias(v_preferred) is distinct from v_preferred
    or not exists (select 1 from public.tags t where t.slug = v_preferred) then
    raise exception 'preferred tag does not exist' using errcode = 'P0002';
  end if;
  insert into public.tag_aliases (alias_slug, preferred_slug, created_by)
  values (v_alias, v_preferred, v_uid);
  perform bsdc.audit('tag.alias created', v_alias, jsonb_build_object('preferred', v_preferred));
  return true;
end;
$$;

create or replace function public.report_spam(
  p_subject_type text,
  p_subject_id text,
  p_kind text default 'spam',
  p_reason text default '',
  p_severity integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_id uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_subject_type not in ('post', 'comment', 'profile') or p_kind not in ('spam', 'harassment', 'misinformation', 'other') then
    raise exception 'invalid spam report' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_subject_id, ''))) not between 1 and 100 then
    raise exception 'invalid report subject' using errcode = '22023';
  end if;
  insert into public.spam_signals (id, subject_type, subject_id, reporter_uid, kind, reason, severity)
  values (v_id, p_subject_type, btrim(p_subject_id), v_uid, p_kind, left(btrim(coalesce(p_reason, '')), 1000), least(greatest(p_severity, 1), 5));
  perform bsdc.audit('spam.reported', v_id::text);
  return v_id;
end;
$$;

create or replace function public.moderate_spam(
  p_signal_id uuid,
  p_action text,
  p_reason text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.current_uid(); v_subject record;
begin
  perform bsdc.require_permission('moderation.resolve');
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_action not in ('dismiss', 'reviewing', 'resolve') then raise exception 'invalid moderation action' using errcode = '22023'; end if;
  select * into v_subject from public.spam_signals s where s.id = p_signal_id for update;
  if not found then raise exception 'spam signal not found' using errcode = 'P0002'; end if;
  update public.spam_signals s set status = case p_action when 'dismiss' then 'dismissed' when 'reviewing' then 'reviewing' else 'resolved' end,
    handled_by = v_uid, handled_at = now(), reason = case when btrim(coalesce(p_reason, '')) = '' then s.reason else left(btrim(p_reason), 1000) end
   where s.id = p_signal_id;
  insert into public.moderation_actions (actor_uid, subject_type, subject_id, action, reason)
  values (v_uid, v_subject.subject_type, v_subject.subject_id, case when p_action = 'dismiss' then 'dismiss' else 'hide_content' end, left(coalesce(p_reason, ''), 500));
  perform bsdc.audit('spam.moderated', p_signal_id::text, jsonb_build_object('action', p_action));
  return true;
end;
$$;

create or replace function public.suspend_account(
  p_uid text,
  p_reason text,
  p_ends_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid(); v_id uuid := gen_random_uuid(); v_target public.profiles%rowtype;
begin
  perform bsdc.require_permission('people.suspend');
  if v_actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_uid = v_actor or char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'invalid suspension' using errcode = '22023'; end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception 'suspension end must be future' using errcode = '22023'; end if;
  select * into v_target from public.profiles p where p.uid = p_uid for update;
  if not found or v_target.status <> 'active' then raise exception 'account not available' using errcode = 'P0002'; end if;
  if bsdc.role_rank(v_target.role) >= bsdc.role_rank(bsdc.actor_role()) then
    raise exception 'cannot suspend an equal or higher role' using errcode = '42501';
  end if;
  insert into public.account_suspensions (id, uid, reason, ends_at, created_by)
  values (v_id, p_uid, left(btrim(p_reason), 1000), p_ends_at, v_actor);
  update public.profiles p set status = 'suspended' where p.uid = p_uid;
  insert into public.moderation_actions (actor_uid, subject_type, subject_id, action, reason)
  values (v_actor, 'profile', p_uid, 'suspend_account', left(p_reason, 500));
  perform bsdc.audit('account.suspended', p_uid, jsonb_build_object('ends_at', p_ends_at));
  return v_id;
end;
$$;

create or replace function public.restore_account(p_uid text, p_reason text default '')
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid();
begin
  perform bsdc.require_permission('people.suspend');
  if v_actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  update public.account_suspensions s set status = 'revoked'
   where s.uid = p_uid and s.status = 'active';
  if not found then raise exception 'active suspension not found' using errcode = 'P0002'; end if;
  update public.profiles p set status = 'active' where p.uid = p_uid;
  insert into public.moderation_actions (actor_uid, subject_type, subject_id, action, reason)
  values (v_actor, 'profile', p_uid, 'restore_account', left(coalesce(p_reason, ''), 500));
  perform bsdc.audit('account.restored', p_uid);
  return true;
end;
$$;

create or replace function public.grant_trusted_user(
  p_uid text,
  p_reason text default '',
  p_expires_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_actor text := bsdc.current_uid(); v_target public.profiles%rowtype;
begin
  perform bsdc.require_permission('community.trusted');
  if v_actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_uid = v_actor or p_expires_at is not null and p_expires_at <= now() then
    raise exception 'invalid trusted-user grant' using errcode = '22023';
  end if;
  select * into v_target from public.profiles p where p.uid = p_uid;
  if not found or v_target.status <> 'active' then raise exception 'member not available' using errcode = 'P0002'; end if;
  if bsdc.role_rank(v_target.role) >= bsdc.role_rank(bsdc.actor_role()) then
    raise exception 'cannot grant a equal or higher role' using errcode = '42501';
  end if;
  insert into public.trusted_user_grants (uid, granted_by, reason, expires_at)
  values (p_uid, v_actor, left(coalesce(p_reason, ''), 500), p_expires_at)
  on conflict (uid) do update set granted_by = excluded.granted_by, reason = excluded.reason, expires_at = excluded.expires_at;
  perform bsdc.audit('trusted.user granted', p_uid, jsonb_build_object('expires_at', p_expires_at));
  return true;
end;
$$;

-- Function grants are explicit. Public read routines are added in 0220; the
-- write routines here require a verified Firebase subject and, where applicable,
-- the database permission spine.
revoke all on function public.create_organization(text, text, text, text, text, text, text, text) from public, anon;
revoke all on function public.update_organization(uuid, text, text, text, text, text, text, text) from public, anon;
revoke all on function public.join_organization(uuid) from public, anon;
revoke all on function public.leave_organization(uuid) from public, anon;
revoke all on function public.follow_organization(uuid) from public, anon;
revoke all on function public.invite_organization_member(uuid, text, text) from public, anon;
revoke all on function public.respond_organization_invitation(uuid, boolean) from public, anon;
revoke all on function public.create_article_series(text, text, text, text) from public, anon;
revoke all on function public.add_article_to_series(uuid, uuid, integer) from public, anon;
revoke all on function public.remove_article_from_series(uuid, uuid) from public, anon;
revoke all on function public.invite_post_collaborator(uuid, text, text) from public, anon;
revoke all on function public.respond_post_collaboration(uuid, boolean) from public, anon;
revoke all on function public.remove_post_collaborator(uuid, text) from public, anon;
revoke all on function public.schedule_article(uuid, timestamptz) from public, anon;
revoke all on function public.my_scheduled_articles(integer) from public, anon;
revoke all on function public.create_tag_alias(text, text) from public, anon;
revoke all on function public.report_spam(text, text, text, text, integer) from public, anon;
revoke all on function public.moderate_spam(uuid, text, text) from public, anon;
revoke all on function public.suspend_account(text, text, timestamptz) from public, anon;
revoke all on function public.restore_account(text, text) from public, anon;
revoke all on function public.grant_trusted_user(text, text, timestamptz) from public, anon;

grant execute on function public.create_organization(text, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.update_organization(uuid, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.join_organization(uuid) to authenticated;
grant execute on function public.leave_organization(uuid) to authenticated;
grant execute on function public.follow_organization(uuid) to authenticated;
grant execute on function public.invite_organization_member(uuid, text, text) to authenticated;
grant execute on function public.respond_organization_invitation(uuid, boolean) to authenticated;
grant execute on function public.create_article_series(text, text, text, text) to authenticated;
grant execute on function public.add_article_to_series(uuid, uuid, integer) to authenticated;
grant execute on function public.remove_article_from_series(uuid, uuid) to authenticated;
grant execute on function public.invite_post_collaborator(uuid, text, text) to authenticated;
grant execute on function public.respond_post_collaboration(uuid, boolean) to authenticated;
grant execute on function public.remove_post_collaborator(uuid, text) to authenticated;
grant execute on function public.schedule_article(uuid, timestamptz) to authenticated;
grant execute on function public.my_scheduled_articles(integer) to authenticated;
grant execute on function public.create_tag_alias(text, text) to authenticated;
grant execute on function public.report_spam(text, text, text, text, integer) to authenticated;
grant execute on function public.moderate_spam(uuid, text, text) to authenticated;
grant execute on function public.suspend_account(text, text, timestamptz) to authenticated;
grant execute on function public.restore_account(text, text) to authenticated;
grant execute on function public.grant_trusted_user(text, text, timestamptz) to authenticated;

-- The scheduler secret is checked inside the database. It is not a member
-- authority and cannot be used to read or write any other table.
revoke all on function public.release_scheduled_articles(text, timestamptz) from public, anon, authenticated;
grant execute on function public.release_scheduled_articles(text, timestamptz) to anon, authenticated, service_role;

revoke all on function bsdc.resolve_tag_alias(text) from public;
grant execute on function bsdc.resolve_tag_alias(text) to anon, authenticated, service_role;
revoke all on function bsdc.can_use_liquid_tag(text) from public;
grant execute on function bsdc.can_use_liquid_tag(text) to anon, authenticated, service_role;
revoke all on function bsdc.is_trusted(text) from public;
grant execute on function bsdc.is_trusted(text) to authenticated, service_role;
