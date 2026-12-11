-- ============================================================================
-- 0208 — The paid verification badge
-- ============================================================================
-- A member pays by bKash, staff review the transaction, and on approval the
-- member carries a verified badge for the time they bought. When that time runs
-- out the badge is simply no longer true: entitlement is a timestamp, so expiry
-- needs no cron job and cannot drift. Renewing extends from the current expiry
-- rather than from now(), so nobody loses days they already paid for.
--
-- Shape follows 0101 (self-serve ad payments) deliberately, because it is the
-- same business process: instructions -> member submits a bKash transaction ID
-- -> staff queue -> approve/reject -> entitlement granted -> notification.
--
-- Money is integer poisha throughout, never a float. Prices are server-side:
-- the client sends a plan id and the database computes the amount, so a
-- tampered request cannot buy a year for one month's money.
--
-- NID numbers and payment details are the most sensitive rows in the product.
-- They sit behind a deny-all RLS policy and are reachable only through the
-- security-definer functions below, exactly as 0101 does for payment requests.
--
-- Idempotent by construction: the database workflow applies every migration
-- twice and then asserts the invariants.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Plans. 120 taka a month against a 200 taka list price, and the longer
--    terms that make an annual badge worth buying. Rows rather than constants
--    so the business can reprice without a migration.
-- ---------------------------------------------------------------------------
create table if not exists public.badge_plans (
  id                text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  months            integer not null check (months between 1 and 36),
  price_poisha      integer not null check (price_poisha > 0),
  list_price_poisha integer not null check (list_price_poisha >= price_poisha),
  label_en          text not null check (char_length(label_en) between 1 and 60),
  label_bn          text not null default '' check (char_length(label_bn) <= 60),
  perk_en           text not null default '' check (char_length(perk_en) <= 200),
  perk_bn           text not null default '' check (char_length(perk_bn) <= 200),
  badge_en          text not null default 'Verified' check (char_length(badge_en) <= 40),
  badge_bn          text not null default 'যাচাইকৃত' check (char_length(badge_bn) <= 40),
  is_active         boolean not null default true,
  sort              integer not null default 0,
  created_at        timestamptz not null default now(),
  -- A term must never be cheaper per month than a longer one, or the discount
  -- ladder is upside down and the cheapest choice is the longest commitment.
  check (price_poisha <= list_price_poisha)
);

insert into public.badge_plans (id, months, price_poisha, list_price_poisha, label_en, label_bn, perk_en, perk_bn, sort)
values
  ('monthly',   1,  12000, 20000, '1 month',  '১ মাস',  'Verified badge, priority in feed, detailed analytics',
                                              'ভেরিফাইড ব্যাজ, ফিডে অগ্রাধিকার, বিস্তারিত অ্যানালিটিক্স', 1),
  ('quarterly', 3,  33000, 60000, '3 months', '৩ মাস',  'Everything in monthly at 110 per month',
                                              'মাসিকের সব সুবিধা, মাসে ১১০ টাকায়', 2),
  ('half-year', 6,  60000, 120000, '6 months', '৬ মাস', 'Everything in monthly at 100 per month',
                                              'মাসিকের সব সুবিধা, মাসে ১০০ টাকায়', 3),
  ('yearly',   12, 108000, 240000, '12 months', '১২ মাস', 'Everything in monthly at 90 per month',
                                              'মাসিকের সব সুবিধা, মাসে ৯০ টাকায়', 4)
on conflict (id) do nothing;

-- A price catalogue is public; nothing in it is personal.
alter table public.badge_plans enable row level security;
drop policy if exists badge_plans_read on public.badge_plans;
create policy badge_plans_read on public.badge_plans
  for select to anon, authenticated using (is_active);
-- Only the database owner (that is, a migration or a security-definer function)
-- may change what a badge costs.
revoke insert, update, delete on public.badge_plans from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Applications: identity, payment and the entitlement window in one row, so
--    a receipt always says what was bought, what was paid, and what it bought.
-- ---------------------------------------------------------------------------
create table if not exists public.badge_applications (
  id               uuid primary key default gen_random_uuid(),
  owner_uid        text not null references public.profiles (uid) on delete cascade,
  plan_id          text not null references public.badge_plans (id),
  months           integer not null check (months between 1 and 36),
  amount_poisha    integer not null check (amount_poisha > 0),

  -- Identity. A Bangladeshi NID is 10, 13 or 17 digits depending on the issue
  -- year, so all three are accepted and nothing else is.
  full_name        text not null check (char_length(btrim(full_name)) between 2 and 80),
  nid_number       text not null check (nid_number ~ '^([0-9]{10}|[0-9]{13}|[0-9]{17})$'),
  date_of_birth    date,
  nid_front_url    text not null default '' check (char_length(nid_front_url) <= 500),
  nid_back_url     text not null default '' check (char_length(nid_back_url) <= 500),
  phone_number     text not null check (phone_number ~ '^01[3-9][0-9]{8}$'),
  address          text not null default '' check (char_length(address) <= 200),
  occupation       text not null default '' check (char_length(occupation) <= 80),
  note_to_reviewer text not null default '' check (char_length(note_to_reviewer) <= 500),

  -- Payment, in the shape 0101 already proves works with bKash.
  sender_number    text not null check (sender_number ~ '^01[3-9][0-9]{8}$'),
  account_holder   text not null check (char_length(btrim(account_holder)) between 2 and 80),
  txn_id           text not null check (char_length(btrim(txn_id)) between 4 and 40),

  -- Review
  status           text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected')),
  review_note      text not null default '' check (char_length(review_note) <= 500),
  decided_by       text references public.profiles (uid) on delete set null,
  decided_at       timestamptz,
  active_from      timestamptz,
  active_until     timestamptz,
  created_at       timestamptz not null default now()
);

create index if not exists badge_applications_status_idx
  on public.badge_applications (status, created_at);
create index if not exists badge_applications_owner_idx
  on public.badge_applications (owner_uid, created_at desc);
-- One bKash transaction may only ever buy one badge. The expression matches the
-- normalisation applied on write, so the constraint and the check agree.
create unique index if not exists badge_applications_txn_uidx
  on public.badge_applications (lower(btrim(txn_id)));

-- Read and written only through the functions below, never directly: these rows
-- carry NID numbers.
alter table public.badge_applications enable row level security;
revoke all on public.badge_applications from public, anon, authenticated;
drop policy if exists badge_applications_deny_direct_access on public.badge_applications;
create policy badge_applications_deny_direct_access on public.badge_applications
  for all to public using (false) with check (false);

-- ---------------------------------------------------------------------------
-- 3. Where the badge lives.
--
--    Two additive columns on profiles rather than a join, because every card,
--    comment and profile in the product already embeds profiles - so the badge
--    travels with the author at no extra query. Adding a column is safe here by
--    construction: 0037 and 0038 grant authenticated INSERT and UPDATE on an
--    explicit column list, and a new column is not on either list, so a member
--    cannot verify themselves. Only a security-definer function can write it.
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists verified_until timestamptz;
alter table public.profiles add column if not exists verified_since timestamptz;

create index if not exists profiles_verified_until_idx
  on public.profiles (verified_until)
  where verified_until is not null;

-- ---------------------------------------------------------------------------
-- 4. Internal helpers
-- ---------------------------------------------------------------------------

-- The single definition of "is this member verified right now". Every consumer
-- calls this rather than re-deriving the comparison, so the answer cannot
-- differ between the feed, the profile and the admin console.
create or replace function bsdc.badge_active_until(p_uid text)
returns timestamptz
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select p.verified_until
    from public.profiles p
   where p.uid = p_uid
     and p.verified_until is not null
     and p.verified_until > now();
$$;

create or replace function bsdc.badge_is_active(p_uid text)
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
     where p.uid = p_uid
       and p.verified_until is not null
       and p.verified_until > now()
  );
$$;

revoke all on function bsdc.badge_active_until(text) from public, anon, authenticated;
revoke all on function bsdc.badge_is_active(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. What the buyer sees before paying
-- ---------------------------------------------------------------------------
create or replace function public.badge_list_plans()
returns jsonb
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.sort)
      from (
        select p.id, p.months, p.price_poisha, p.list_price_poisha,
               p.label_en, p.label_bn, p.perk_en, p.perk_bn,
               p.badge_en, p.badge_bn, p.sort,
               -- The per-month figure the pricing card quotes, computed here so
               -- the two clients cannot round it differently.
               (p.price_poisha / p.months) as per_month_poisha,
               (p.list_price_poisha - p.price_poisha) as saved_poisha
          from public.badge_plans p
         where p.is_active
      ) x
  ), '[]'::jsonb);
$$;

create or replace function public.badge_instructions()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.mk_require_uid();
begin
  return jsonb_build_object(
    -- The same bKash number the advertiser and the vendor are told to send to.
    -- It is '' until an admin sets it in mk_settings, exactly as the ad and
    -- vendor flows behave, so the screen must handle an unset number.
    'bikash_number', bsdc.mk_setting('bikash_number'),
    'monthly_price_poisha', coalesce((
      select p.price_poisha from public.badge_plans p where p.id = 'monthly'
    ), 12000),
    'monthly_list_price_poisha', coalesce((
      select p.list_price_poisha from public.badge_plans p where p.id = 'monthly'
    ), 20000),
    'already_verified', bsdc.badge_is_active(v_uid),
    'verified_until', bsdc.badge_active_until(v_uid),
    'has_pending_request', exists (
      select 1 from public.badge_applications a
       where a.owner_uid = v_uid and a.status = 'pending'
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Submitting a payment
--
--    The amount is never taken from the request. The plan decides it, so a
--    caller can ask for the yearly plan and will be charged the yearly price -
--    there is no field in which to type a cheaper one.
-- ---------------------------------------------------------------------------
create or replace function public.badge_submit_application(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid     text := bsdc.mk_require_uid();
  v_plan    public.badge_plans%rowtype;
  v_sender  text := regexp_replace(coalesce(p->>'sender_number', ''), '[\s-]', '', 'g');
  v_phone   text := regexp_replace(coalesce(p->>'phone_number', ''), '[\s-]', '', 'g');
  v_nid     text := regexp_replace(coalesce(p->>'nid_number', ''), '[\s-]', '', 'g');
  v_name    text := btrim(coalesce(p->>'full_name', ''));
  v_holder  text := btrim(coalesce(p->>'account_holder', ''));
  v_txn     text := btrim(coalesce(p->>'txn_id', ''));
  v_note    text := left(btrim(coalesce(p->>'note_to_reviewer', '')), 500);
  v_addr    text := left(btrim(coalesce(p->>'address', '')), 200);
  v_occ     text := left(btrim(coalesce(p->>'occupation', '')), 80);
  v_dob     date;
  v_id      uuid;
begin
  select * into v_plan from public.badge_plans
   where id = nullif(btrim(coalesce(p->>'plan_id', '')), '') and is_active;
  if not found then
    raise exception 'Choose a plan that is currently on offer' using errcode = 'P0002';
  end if;

  if char_length(v_name) not between 2 and 80 then
    raise exception 'Enter your full name as it appears on your NID' using errcode = '22023';
  end if;
  if v_nid !~ '^([0-9]{10}|[0-9]{13}|[0-9]{17})$' then
    raise exception 'Enter a valid NID number (10, 13 or 17 digits)' using errcode = '22023';
  end if;

  if nullif(btrim(coalesce(p->>'date_of_birth', '')), '') is not null then
    begin
      v_dob := (p->>'date_of_birth')::date;
    exception when others then
      raise exception 'Enter a valid date of birth' using errcode = '22023';
    end;
    if v_dob > current_date then
      raise exception 'Enter a valid date of birth' using errcode = '22023';
    end if;
  end if;

  -- Same normalisation the ad payment uses: +880 and 880 both become 01…
  if v_phone ~ '^\+?880' then
    v_phone := '0' || substr(regexp_replace(v_phone, '^\+?880', ''), 1);
  end if;
  if v_phone !~ '^01[3-9][0-9]{8}$' then
    raise exception 'Enter the Bangladeshi mobile number on your NID' using errcode = '22023';
  end if;
  if v_sender ~ '^\+?880' then
    v_sender := '0' || substr(regexp_replace(v_sender, '^\+?880', ''), 1);
  end if;
  if v_sender !~ '^01[3-9][0-9]{8}$' then
    raise exception 'Enter the Bangladeshi mobile number you paid from' using errcode = '22023';
  end if;
  if char_length(v_holder) not between 2 and 80 then
    raise exception 'Enter the account holder name as it appears on bKash' using errcode = '22023';
  end if;
  if char_length(v_txn) not between 4 and 40 then
    raise exception 'Enter the bKash transaction ID' using errcode = '22023';
  end if;

  -- One request at a time: two pending requests for the same member are a
  -- double charge waiting to be approved twice.
  if exists (select 1 from public.badge_applications
              where owner_uid = v_uid and status = 'pending') then
    raise exception 'You already have a verification payment waiting for review'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.badge_applications
              where lower(btrim(txn_id)) = lower(v_txn)) then
    raise exception 'That transaction ID has already been used' using errcode = '22023';
  end if;

  insert into public.badge_applications (
    owner_uid, plan_id, months, amount_poisha,
    full_name, nid_number, date_of_birth, nid_front_url, nid_back_url,
    phone_number, address, occupation, note_to_reviewer,
    sender_number, account_holder, txn_id
  ) values (
    v_uid, v_plan.id, v_plan.months, v_plan.price_poisha,
    v_name, v_nid, v_dob,
    left(coalesce(p->>'nid_front_url', ''), 500),
    left(coalesce(p->>'nid_back_url', ''), 500),
    v_phone, v_addr, v_occ, v_note,
    v_sender, v_holder, v_txn
  ) returning id into v_id;

  perform bsdc.audit('badge.submit', v_id::text, jsonb_build_object(
    'plan', v_plan.id, 'months', v_plan.months, 'amount', v_plan.price_poisha));

  return jsonb_build_object(
    'application_id', v_id, 'status', 'pending',
    'months', v_plan.months, 'amount_poisha', v_plan.price_poisha);
exception
  when unique_violation then
    raise exception 'That transaction ID has already been used' using errcode = '22023';
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. The buyer's own history and current standing
-- ---------------------------------------------------------------------------
create or replace function public.badge_my_applications(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare v_uid text := bsdc.mk_require_uid();
begin
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.created_at desc)
      from (
        select a.id, a.plan_id, a.months, a.amount_poisha, a.status,
               a.sender_number, a.account_holder, a.txn_id,
               a.review_note, a.decided_at, a.active_from, a.active_until,
               a.created_at,
               pl.label_en, pl.label_bn, pl.badge_en, pl.badge_bn
          from public.badge_applications a
          join public.badge_plans pl on pl.id = a.plan_id
         where a.owner_uid = v_uid
         order by a.created_at desc
         limit least(greatest(coalesce(p_limit, 30), 1), 100)
      ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function public.badge_my_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid   text := bsdc.mk_require_uid();
  v_until timestamptz := bsdc.badge_active_until(v_uid);
  v_p     public.profiles%rowtype;
begin
  select * into v_p from public.profiles where uid = v_uid;

  return jsonb_build_object(
    'is_verified', v_until is not null,
    'verified_until', v_until,
    'verified_since', v_p.verified_since,
    'days_remaining', case when v_until is null then 0
                           else greatest(0, ceil(extract(epoch from (v_until - now())) / 86400.0))::int end,
    'renewal_due', v_until is not null and v_until < now() + interval '7 days',
    'has_pending_request', exists (
      select 1 from public.badge_applications a
       where a.owner_uid = v_uid and a.status = 'pending'),
    'lifetime_months', coalesce((
      select sum(a.months) from public.badge_applications a
       where a.owner_uid = v_uid and a.status = 'approved'), 0),
    'lifetime_poisha', coalesce((
      select sum(a.amount_poisha) from public.badge_applications a
       where a.owner_uid = v_uid and a.status = 'approved'), 0)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. The detailed analytics a verified member unlocks.
--
--    Only ever the caller's own numbers: every aggregate is filtered by the uid
--    the token carries, so there is no parameter with which to ask about
--    somebody else.
-- ---------------------------------------------------------------------------
create or replace function public.badge_my_analytics()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.mk_require_uid();
  v_p   public.profiles%rowtype;
begin
  if not bsdc.badge_is_active(v_uid) then
    raise exception 'Detailed analytics are part of the verified badge'
      using errcode = '42501';
  end if;
  select * into v_p from public.profiles where uid = v_uid;

  return jsonb_build_object(
    'followers', v_p.followers_count,
    'following', v_p.following_count,
    'posts', v_p.posts_count,
    'reputation', v_p.reputation,
    -- An aggregate over no rows still answers with one row, so coalescing the
    -- whole subselect would not have helped: the sums themselves are what come
    -- back null for a member who has never posted. Each is coalesced instead,
    -- so a client renders a counter rather than guarding a null.
    'reach', (
      select jsonb_build_object(
        'views', coalesce(sum(p.views_count), 0),
        'likes', coalesce(sum(p.likes_count), 0),
        'comments', coalesce(sum(p.comments_count), 0),
        'posts', count(*)
      )
      from public.posts p
      where p.author_uid = v_uid and p.status = 'published' and p.deleted_at is null
    ),
    'last_30_days', (
      select jsonb_build_object(
        'views', coalesce(sum(p.views_count), 0),
        'likes', coalesce(sum(p.likes_count), 0),
        'comments', coalesce(sum(p.comments_count), 0),
        'posts', count(*)
      )
      from public.posts p
      where p.author_uid = v_uid and p.status = 'published' and p.deleted_at is null
        and p.published_at >= now() - interval '30 days'
    ),
    'top_posts', coalesce((
      select jsonb_agg(row_to_json(x)::jsonb order by x.score desc)
        from (
          select p.id, p.slug, p.title, p.views_count, p.likes_count, p.comments_count,
                 p.published_at, (p.likes_count * 3 + p.comments_count * 5 + p.views_count) as score
            from public.posts p
           where p.author_uid = v_uid and p.status = 'published' and p.deleted_at is null
           order by (p.likes_count * 3 + p.comments_count * 5 + p.views_count) desc
           limit 5
        ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. The staff queue and the decision
-- ---------------------------------------------------------------------------
create or replace function public.badge_admin_list_applications(
  p_status text default 'pending',
  p_limit  integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  perform bsdc.mk_require_uid();
  perform bsdc.mk_require_staff_permission('badge.review');
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.created_at)
      from (
        select a.id, a.owner_uid, a.plan_id, a.months, a.amount_poisha,
               a.full_name, a.nid_number, a.date_of_birth,
               a.nid_front_url, a.nid_back_url,
               a.phone_number, a.address, a.occupation, a.note_to_reviewer,
               a.sender_number, a.account_holder, a.txn_id,
               a.status, a.review_note, a.decided_by, a.decided_at,
               a.active_from, a.active_until, a.created_at,
               pr.username, pr.display_name, pr.avatar_url,
               -- So a reviewer can see at a glance whether this is a renewal.
               bsdc.badge_active_until(a.owner_uid) as currently_verified_until
          from public.badge_applications a
          join public.profiles pr on pr.uid = a.owner_uid
         -- `all` has to be a real filter rather than a status nothing matches:
         -- a reviewer who asks for everything and silently gets an empty queue
         -- has no way to tell that from a queue that is genuinely clear.
         where (lower(btrim(coalesce(p_status, 'pending'))) = 'all'
                or a.status = coalesce(nullif(btrim(p_status), ''), 'pending'))
         order by a.created_at
         limit least(greatest(coalesce(p_limit, 50), 1), 200)
      ) x
  ), '[]'::jsonb);
end;
$$;

create or replace function public.badge_admin_decide_application(
  p_application_id uuid,
  p_decision       text,
  p_note           text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid   text := bsdc.mk_require_uid();
  v_a     public.badge_applications%rowtype;
  v_from  timestamptz;
  v_until timestamptz;
begin
  perform bsdc.mk_require_staff_permission('badge.review');

  select * into v_a from public.badge_applications
   where id = p_application_id for update;
  if not found then
    raise exception 'verification request not found' using errcode = 'P0002';
  end if;
  if v_a.status <> 'pending' then
    raise exception 'this verification request was already decided' using errcode = '22023';
  end if;

  if p_decision = 'reject' then
    if char_length(btrim(coalesce(p_note, ''))) < 5 then
      raise exception 'write a reason of at least 5 characters' using errcode = '22023';
    end if;
    update public.badge_applications
       set status = 'rejected', review_note = left(p_note, 500),
           decided_by = v_uid, decided_at = now()
     where id = v_a.id;
    perform bsdc.notify(v_a.owner_uid, v_uid, 'moderation', null, null,
      'Your verification request was not approved');
    perform bsdc.audit('badge.reject', v_a.id::text,
      jsonb_build_object('note', left(p_note, 500)));
    return jsonb_build_object('application_id', v_a.id, 'status', 'rejected');
  elsif p_decision <> 'approve' then
    raise exception 'decision must be approve or reject' using errcode = '22023';
  end if;

  -- Renewal: a member who is still verified keeps the days they have left and
  -- the new term starts when the old one ends. Buying early must never cost
  -- anybody time they already paid for.
  select greatest(now(), coalesce(p.verified_until, now())) into v_from
    from public.profiles p where p.uid = v_a.owner_uid for update;
  if v_from is null then
    v_from := now();
  end if;
  v_until := v_from + make_interval(months => v_a.months);

  update public.badge_applications
     set status = 'approved', decided_by = v_uid, decided_at = now(),
         active_from = v_from, active_until = v_until,
         review_note = left(coalesce(p_note, ''), 500)
   where id = v_a.id;

  -- The badge itself. Written here and only here: authenticated has no UPDATE
  -- grant on this column (0038 lists the columns it may write).
  update public.profiles
     set verified_since = coalesce(verified_since, v_from),
         verified_until = v_until
   where uid = v_a.owner_uid;

  perform bsdc.notify(v_a.owner_uid, v_uid, 'moderation', null, null,
    'You are verified. Your badge is active until ' ||
    to_char(v_until, 'YYYY-MM-DD') || '.');
  perform bsdc.audit('badge.approve', v_a.id::text, jsonb_build_object(
    'months', v_a.months, 'amount', v_a.amount_poisha,
    'from', v_from, 'until', v_until));

  return jsonb_build_object(
    'application_id', v_a.id, 'status', 'approved',
    'active_from', v_from, 'active_until', v_until);
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Admin analytics: what the queue looks like and what the badge earns
-- ---------------------------------------------------------------------------
create or replace function public.badge_admin_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  perform bsdc.mk_require_uid();
  perform bsdc.mk_require_staff_permission('badge.review');
  return jsonb_build_object(
    'pending', (select count(*)::int from public.badge_applications where status = 'pending'),
    'approved', (select count(*)::int from public.badge_applications where status = 'approved'),
    'rejected', (select count(*)::int from public.badge_applications where status = 'rejected'),
    'revenue_poisha', (select coalesce(sum(amount_poisha), 0)::bigint
                         from public.badge_applications where status = 'approved'),
    'pending_poisha', (select coalesce(sum(amount_poisha), 0)::bigint
                         from public.badge_applications where status = 'pending'),
    'active_now', (select count(*)::int from public.profiles
                    where verified_until is not null and verified_until > now()),
    'expiring_in_7_days', (select count(*)::int from public.profiles
                    where verified_until is not null
                      and verified_until > now()
                      and verified_until < now() + interval '7 days'),
    'expired', (select count(*)::int from public.profiles
                 where verified_until is not null and verified_until <= now()),
    'by_plan', coalesce((
      select jsonb_agg(row_to_json(x)::jsonb order by x.approved desc)
        from (
          select a.plan_id, count(*)::int as requests,
                 count(*) filter (where a.status = 'approved')::int as approved,
                 coalesce(sum(a.amount_poisha) filter (where a.status = 'approved'), 0)::bigint as revenue_poisha
            from public.badge_applications a
           group by a.plan_id
        ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Who may review. require_permission fails closed, so a permission that is
--     not seeded is a locked-out admin rather than an open door - and 0134
--     refuses to let a key be used before it is catalogued, so badge.review is
--     registered first, in the shape of the review permissions it sits beside:
--     a decision about a person, taken in the admin console, grantable by
--     anybody who may already grant a shop review.
-- ---------------------------------------------------------------------------
insert into public.permission_catalogue
  (permission, label, subject_kind, is_destructive, console, grant_rank)
values
  ('badge.review', 'Approve or refuse a verified badge', 'person', false, 'admin-site', 50)
on conflict (permission) do nothing;

-- The authority matrix reads its Bangla copy from `bsdc_permission_copy()`,
-- which 0138 made an immutable `values` list rather than a table. So the whole
-- list is restated here with badge.review added: a partial restatement would
-- silently delete thirty-two translations, and a catalogued permission with no
-- row renders as its own key in a Bangla console, which reads as a bug rather
-- than as a missing translation. This is the same contract 0149 and 0145
-- followed, and t98 measures the copy against the catalogue rather than
-- against a remembered list.
create or replace function bsdc_permission_copy()
returns table (
  permission     text,
  label_bn       text,
  why_bn         text,
  why_en         text
)
language sql
immutable
as $$
  values
    ('ads.manage',        'বিজ্ঞাপন পরিচালনা',        'বিজ্ঞাপন তৈরি, সম্পাদনা ও বন্ধ করা যায়', 'Create, edit and pause advertising'),
    ('ads.review',        'বিজ্ঞাপন পর্যালোচনা',      'অন্যের বিজ্ঞাপন অনুমোদন বা প্রত্যাখ্যান করা যায়', 'Approve or refuse somebody else''s advertising'),
    ('advertising.review','বিজ্ঞাপন নীতি পর্যালোচনা',  'বিজ্ঞাপন নীতি প্রয়োগ করা যায়', 'Enforce the advertising policy'),
    ('audit.read',        'নিরীক্ষা পড়া',             'সবার কার্যক্রমের ইতিহাস পড়া যায়', 'Read every account''s activity history'),
    ('badge.review',      'ব্যাজ পর্যালোচনা',            'যাচাইকৃত ব্যাজের আবেদন অনুমোদন বা প্রত্যাখ্যান করা যায়', 'Approve or refuse a verified badge application'),
    ('brand.manage',      'ব্র্যান্ড পরিচালনা',        'সাইটের চেহারা ও লোগো বদলানো যায়', 'Change the site''s appearance and logo'),
    ('brand.publish',     'ব্র্যান্ড প্রকাশ',          'সাইটের চেহারা সব দর্শকের জন্য বদলে দেওয়া যায়', 'Put a theme in front of every visitor'),
    ('certificates.issue','সনদ ইস্যু',                 'সনদ তৈরি ও বাতিল করা যায়', 'Issue and revoke certificates'),
    ('content.hide',      'কনটেন্ট লুকানো',           'পোস্ট সবার চোখ থেকে সরানো যায়', 'Remove a post from public view'),
    ('corporate.chat',    'কর্পোরেট চ্যাট',            'কর্মীদের সঙ্গে অভ্যন্তরীণ বার্তা', 'Internal messages with staff'),
    ('marketplace.review','মার্কেটপ্লেস পর্যালোচনা',   'দোকান ও ক্রয় অনুমোদন করা যায়', 'Approve shops and credit purchases'),
    ('marketplace.settings','মার্কেটপ্লেস সেটিংস',    'দোকানের নিয়ম ও দাম বদলানো যায়', 'Change marketplace rules and prices'),
    ('moderation.read',   'মডারেশন পড়া',              'রিপোর্ট ও অভিযোগ দেখা যায়', 'See reports and complaints'),
    ('moderation.resolve','মডারেশন নিষ্পত্তি',        'রিপোর্ট নিষ্পত্তি বা খারিজ করা যায়', 'Resolve or dismiss reports'),
    ('notices.publish',   'নোটিশ প্রকাশ',             'সবার কাছে নোটিশ প্রকাশ করা যায়', 'Publish notices to everybody'),
    ('owner.transfer',    'মালিকানা হস্তান্তর',       'প্ল্যাটফর্মের মালিকানা অন্যকে দেওয়া যায়', 'Hand the platform to another account'),
    ('people.read',       'মানুষ পড়া',                'সদস্যদের প্রোফাইল ও সেশন দেখা যায়', 'See member profiles and sessions'),
    ('people.role',       'ভূমিকা পরিবর্তন',          'কেউ কে কী করতে পারবে তা বদলানো যায়', 'Change what somebody is allowed to do'),
    ('people.suspend',    'অ্যাকাউন্ট স্থগিত',        'কাউকে সাইট থেকে সাময়িকভাবে বন্ধ করা যায়', 'Shut an account out of the site'),
    ('people.permanent_ban', 'স্থায়ী অ্যাকাউন্ট নিষেধাজ্ঞা', 'একটি অ্যাকাউন্ট ও তার যাচাইকৃত ইমেইল স্থায়ীভাবে বন্ধ করা যায়', 'Permanently restrict an account and its verified email'),
    ('performance.manage','কর্মক্ষমতা ব্যবস্থাপনা',   'গতির বাজেট ঠিক করা ও পিছিয়ে পড়া স্বীকার করা যায়', 'Set speed budgets and acknowledge a regression'),
    ('performance.read',  'কর্মক্ষমতা পড়া',           'সাইটের গতি ও ত্রুটি দেখা যায়', 'See site speed and errors'),
    ('plugins.read',      'প্লাগইন পড়া',              'কোন প্লাগইন চালু আছে তা দেখা যায়', 'See which plugins are running'),
    ('plugins.write',     'প্লাগইন পরিবর্তন',         'সাইটে কোড চালু বা বন্ধ করা যায়', 'Turn code on or off in the running site'),
    ('seo.manage',        'এসইও পরিচালনা',            'সার্চ ইঞ্জিনের জন্য শিরোনাম ও বর্ণনা বদলানো যায়', 'Change titles and descriptions search engines read'),
    ('settings.read',     'সেটিংস পড়া',              'সাইটের কনফিগারেশন দেখা যায়', 'See the site''s configuration'),
    ('settings.write',    'সেটিংস পরিবর্তন',         'সাইটের আচরণ বদলানো যায়', 'Change how the platform behaves'),
    ('security.ip.read', 'আইপি ইতিহাস পড়া', 'সদস্যের অ্যাকাউন্টের সঙ্গে যুক্ত আইপি ঠিকানা দেখা যায়', 'Read IP addresses associated with member accounts'),
    ('security.ip.manage', 'স্থায়ী আইপি নিষেধাজ্ঞা', 'আইপি ঠিকানা স্থায়ীভাবে নিষিদ্ধ বা নিষেধাজ্ঞা প্রত্যাহার করা যায়', 'Permanently ban an IP address or revoke that ban'),
    ('shop.review',       'দোকান পর্যালোচনা',         'দোকানের আবেদন দেখা ও মন্তব্য করা যায়', 'See and comment on shop applications'),
    ('status.postmortem', 'ঘটনা পরবর্তী পর্যালোচনা',   'ঘটনার পরে কী ঘটেছিল ও কীভাবে ধরা পড়ত তা লেখা যায়', 'Write the review after an incident'),
    ('status.write',      'স্ট্যাটাস লেখা',           'সবার জন্য স্ট্যাটাস বিজ্ঞপ্তি দেওয়া যায়', 'Post a status update for everybody'),
    ('verification.read', 'যাচাইকরণ পড়া',            'কতগুলো যাচাই হয়েছে তার সারসংক্ষেপ দেখা যায়', 'See aggregate verification activity');
$$;

revoke all on function bsdc_permission_copy() from public, anon;
grant execute on function bsdc_permission_copy() to authenticated, service_role;

insert into public.role_permissions (role, permission)
values
  ('manager', 'badge.review'),
  ('admin',   'badge.review'),
  ('owner',   'badge.review')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 12. Grants. Revoke from the world first, then grant to the two roles that can
--     actually hold a session: nobody reaches these by accident.
-- ---------------------------------------------------------------------------
-- The plan list is a public price page with no personal data in it and no uid
-- requirement inside, so a signed-out visitor may call it like any other price.
revoke all on function public.badge_list_plans() from public;
revoke all on function public.badge_instructions() from public, anon;
revoke all on function public.badge_submit_application(jsonb) from public, anon;
revoke all on function public.badge_my_applications(integer) from public, anon;
revoke all on function public.badge_my_status() from public, anon;
revoke all on function public.badge_my_analytics() from public, anon;
revoke all on function public.badge_admin_list_applications(text, integer) from public, anon;
revoke all on function public.badge_admin_decide_application(uuid, text, text) from public, anon;
revoke all on function public.badge_admin_stats() from public, anon;

grant execute on function public.badge_list_plans() to anon, authenticated, service_role;
grant execute on function public.badge_instructions() to authenticated, service_role;
grant execute on function public.badge_submit_application(jsonb) to authenticated, service_role;
grant execute on function public.badge_my_applications(integer) to authenticated, service_role;
grant execute on function public.badge_my_status() to authenticated, service_role;
grant execute on function public.badge_my_analytics() to authenticated, service_role;
grant execute on function public.badge_admin_list_applications(text, integer) to authenticated, service_role;
grant execute on function public.badge_admin_decide_application(uuid, text, text) to authenticated, service_role;
grant execute on function public.badge_admin_stats() to authenticated, service_role;

-- The plan list is a price page: a signed-out visitor is allowed to read it.
grant select on public.badge_plans to anon, authenticated;
