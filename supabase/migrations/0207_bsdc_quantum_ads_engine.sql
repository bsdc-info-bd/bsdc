-- ---------------------------------------------------------------------------
-- 0207_bsdc_quantum_ads_engine.sql
--
-- BSDC Enterprise Algorithmic Ads Engine 2.0
--
-- Fixes & capabilities across PostgreSQL, Web, Admin Console, and Android:
--   1. Multi-placement creatives (`additional_placements`) + Advantage+
--      automatic placements (`auto_placements`) so campaigns reliably reach
--      `article`, `feed`, `sidebar`, `shop`, and `search` surfaces without
--      empty slots.
--   2. Normalized multi-tag contextual matching (`bsdc.ad_norm_token`,
--      `bsdc.ad_topic_score`) and boundary-aware Bangladesh city matching
--      (`bsdc.ad_city_matches`) so "Sylhet, Bangladesh" matches "Sylhet" and
--      "#ReactJS" / "kotlin-multiplatform" match "react" / "kotlin" without
--      weakening explicit mismatch rejection.
--   3. 3-tier enterprise auction in `public.serve_ads` (100% backwards
--      compatible with 2..8 positional callers):
--        - Bayesian Beta-Binomial smoothed predicted CTR + UCB1 cold-start
--          exploration bonus (`bsdc.ad_bayesian_pctr`)
--        - Unified eCPM auction (CPM vs CPC * pCTR * 1000) in integer poisha
--        - Quality Score 10..100 incorporating creative completeness, CTR lift,
--          and viewer negative-feedback rate (`bsdc.ad_quality_score`)
--        - PID smooth daily budget pacing on Asia/Dhaka day boundaries
--          (`bsdc.ad_pacing_multiplier`)
--        - BD-time dayparting (`daypart_hours`, `daypart_days`)
--        - Frequency-decay rotation + per-campaign `freq_cap_daily`
--        - Cross-slot creative deduplication (`p_exclude_creatives`) +
--          campaign diversity ordering
--        - Optional 3-tier backfill (`p_allow_fallback = true`):
--            Tier 1: Exact placement + strict targeting + under freq cap
--            Tier 2: Cross-placement platform match (eliminates blank article,
--                    shop, sidebar, and search slots!)
--            Tier 3: Bilingual en/bn or frequency-relaxed active/house backfill
--                    (always honors status, schedule, solvency, platform, user
--                    hides, and same-page exclusions!)
--        - Dual-language support (`p_content_language`) so English articles
--          read inside a Bangla UI (or vice versa) serve relevant ads.
--   4. Extended rich creative formats (`spotlight`, `inline_article`), dual
--      CTAs (`secondary_cta_label`, `secondary_cta_url`), advertiser branding
--      (`advertiser_name`, `verified_advertiser`, `sponsored_sublabel`), and
--      A/B multi-armed bandit variants (`variant_label`, `weight`, `ab_rotation`).
--   5. Viewer transparency & negative-feedback loop (`public.ad_viewer_feedback`
--      + `public.ad_submit_feedback`) feeding directly into ranking & quality.
--   6. Post-click conversion table (`public.ad_conversions`, integer poisha)
--      and upgraded `public.record_ad_event` tracking actual slot placement,
--      viewable impressions, and live quality score refresh while preserving
--      every 0093 anti-fraud spam guard and double-tap/hourly/daily cap.
--   7. Real-time advertiser RPCs (authenticated, full Web <-> Android parity):
--        - `public.ad_submit_feedback`
--        - `public.ad_delivery_diagnostics` (answers "why isn't my ad showing?")
--        - `public.ad_update_campaign_settings` (live targeting/pacing/placement)
--        - `public.ad_estimate_reach` (live Meta/Google style auction forecaster)
-- ---------------------------------------------------------------------------

set search_path = public, bsdc, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Campaign enterprise delivery columns
-- ---------------------------------------------------------------------------
alter table public.ad_campaigns
  add column if not exists objective              text      not null default 'traffic',
  add column if not exists bidding_strategy       text      not null default 'auto_ecpm',
  add column if not exists pacing_mode            text      not null default 'even',
  add column if not exists auto_placements        boolean   not null default false,
  add column if not exists freq_cap_daily         integer   not null default 8,
  add column if not exists freq_cap_window_hours  integer   not null default 24,
  add column if not exists daypart_hours          integer[] not null default '{}',
  add column if not exists daypart_days           integer[] not null default '{}',
  add column if not exists priority_weight        integer   not null default 100,
  add column if not exists target_devices         text[]    not null default '{}',
  add column if not exists utm_campaign           text      not null default '',
  add column if not exists is_house_ad            boolean   not null default false,
  add column if not exists ab_rotation            text      not null default 'bandit';

alter table public.ad_campaigns drop constraint if exists ad_campaigns_objective_check;
alter table public.ad_campaigns add constraint ad_campaigns_objective_check
  check (objective in ('awareness', 'traffic', 'engagement', 'conversions', 'app_installs'));

alter table public.ad_campaigns drop constraint if exists ad_campaigns_bidding_strategy_check;
alter table public.ad_campaigns add constraint ad_campaigns_bidding_strategy_check
  check (bidding_strategy in ('manual', 'auto_ecpm', 'maximize_clicks', 'target_cpc'));

alter table public.ad_campaigns drop constraint if exists ad_campaigns_pacing_mode_check;
alter table public.ad_campaigns add constraint ad_campaigns_pacing_mode_check
  check (pacing_mode in ('even', 'accelerated'));

alter table public.ad_campaigns drop constraint if exists ad_campaigns_freq_cap_daily_check;
alter table public.ad_campaigns add constraint ad_campaigns_freq_cap_daily_check
  check (freq_cap_daily between 1 and 50);

alter table public.ad_campaigns drop constraint if exists ad_campaigns_freq_cap_window_check;
alter table public.ad_campaigns add constraint ad_campaigns_freq_cap_window_check
  check (freq_cap_window_hours between 1 and 168);

alter table public.ad_campaigns drop constraint if exists ad_campaigns_priority_weight_check;
alter table public.ad_campaigns add constraint ad_campaigns_priority_weight_check
  check (priority_weight between 10 and 500);

alter table public.ad_campaigns drop constraint if exists ad_campaigns_utm_campaign_check;
alter table public.ad_campaigns add constraint ad_campaigns_utm_campaign_check
  check (utm_campaign = '' or (char_length(utm_campaign) <= 64 and utm_campaign ~ '^[a-zA-Z0-9_-]+$'));

alter table public.ad_campaigns drop constraint if exists ad_campaigns_ab_rotation_check;
alter table public.ad_campaigns add constraint ad_campaigns_ab_rotation_check
  check (ab_rotation in ('bandit', 'even', 'weighted'));

alter table public.ad_campaigns drop constraint if exists ad_campaigns_daypart_hours_check;
alter table public.ad_campaigns add constraint ad_campaigns_daypart_hours_check
  check (daypart_hours <@ array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23]::integer[]);

alter table public.ad_campaigns drop constraint if exists ad_campaigns_daypart_days_check;
alter table public.ad_campaigns add constraint ad_campaigns_daypart_days_check
  check (daypart_days <@ array[0,1,2,3,4,5,6]::integer[]);

alter table public.ad_campaigns drop constraint if exists ad_campaigns_target_devices_check;
alter table public.ad_campaigns add constraint ad_campaigns_target_devices_check
  check (target_devices <@ array['mobile', 'desktop', 'tablet']::text[]);

-- ---------------------------------------------------------------------------
-- 2. Creative multi-placement, rich layout, branding & quality columns
-- ---------------------------------------------------------------------------
alter table public.ad_creatives
  add column if not exists additional_placements bsdc_ad_placement[] not null default '{}',
  add column if not exists secondary_cta_label   text                not null default '',
  add column if not exists secondary_cta_url     text                not null default '',
  add column if not exists sponsored_sublabel    text                not null default '',
  add column if not exists advertiser_name       text                not null default '',
  add column if not exists verified_advertiser   boolean             not null default false,
  add column if not exists variant_label         text                not null default 'A',
  add column if not exists weight                integer             not null default 100,
  add column if not exists quality_score_cached  integer             not null default 75,
  add column if not exists viewable_impressions  bigint              not null default 0,
  add column if not exists hides                 bigint              not null default 0,
  add column if not exists conversions           bigint              not null default 0;

alter table public.ad_creatives drop constraint if exists ad_creatives_layout_check;
alter table public.ad_creatives add constraint ad_creatives_layout_check
  check (layout in ('banner', 'card', 'compact', 'native', 'spotlight', 'inline_article'));

alter table public.ad_creatives drop constraint if exists ad_creatives_secondary_cta_label_len;
alter table public.ad_creatives add constraint ad_creatives_secondary_cta_label_len
  check (char_length(secondary_cta_label) <= 32);

alter table public.ad_creatives drop constraint if exists ad_creatives_secondary_cta_url_check;
alter table public.ad_creatives add constraint ad_creatives_secondary_cta_url_check
  check (
    secondary_cta_url = ''
    or (char_length(secondary_cta_url) between 12 and 500 and secondary_cta_url ~ '^https://\S+$')
  );

alter table public.ad_creatives drop constraint if exists ad_creatives_sponsored_sublabel_len;
alter table public.ad_creatives add constraint ad_creatives_sponsored_sublabel_len
  check (char_length(sponsored_sublabel) <= 64);

alter table public.ad_creatives drop constraint if exists ad_creatives_advertiser_name_len;
alter table public.ad_creatives add constraint ad_creatives_advertiser_name_len
  check (char_length(advertiser_name) <= 64);

alter table public.ad_creatives drop constraint if exists ad_creatives_variant_label_len;
alter table public.ad_creatives add constraint ad_creatives_variant_label_len
  check (char_length(variant_label) between 1 and 24);

alter table public.ad_creatives drop constraint if exists ad_creatives_weight_check;
alter table public.ad_creatives add constraint ad_creatives_weight_check
  check (weight between 1 and 1000);

alter table public.ad_creatives drop constraint if exists ad_creatives_quality_score_check;
alter table public.ad_creatives add constraint ad_creatives_quality_score_check
  check (quality_score_cached between 10 and 100);

-- Telemetry dwell & viewability metadata on ad_events
alter table public.ad_events
  add column if not exists dwell_ms integer not null default 0,
  add column if not exists viewable boolean not null default true;

alter table public.ad_events drop constraint if exists ad_events_dwell_ms_check;
alter table public.ad_events add constraint ad_events_dwell_ms_check
  check (dwell_ms between 0 and 3600000);

-- Daily conversions column on ad_daily_stats
alter table public.ad_daily_stats
  add column if not exists conversions integer not null default 0,
  add column if not exists hides       integer not null default 0;

-- ---------------------------------------------------------------------------
-- 3. Viewer negative-feedback table (hides / reports / ranking signals)
-- ---------------------------------------------------------------------------
create table if not exists public.ad_viewer_feedback (
  id          uuid        primary key default gen_random_uuid(),
  creative_id uuid        not null references public.ad_creatives(id) on delete cascade,
  campaign_id uuid        not null references public.ad_campaigns(id) on delete cascade,
  viewer_uid  text        not null references public.profiles(uid) on delete cascade,
  reason      text        not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '30 days'),
  constraint ad_viewer_feedback_reason_check
    check (reason in ('hide', 'not_relevant', 'seen_too_often', 'inappropriate', 'already_bought')),
  constraint ad_viewer_feedback_unique_viewer_creative unique (viewer_uid, creative_id)
);

alter table public.ad_viewer_feedback enable row level security;

drop policy if exists ad_viewer_feedback_select_own on public.ad_viewer_feedback;
create policy ad_viewer_feedback_select_own on public.ad_viewer_feedback
  for select to authenticated
  using (viewer_uid = bsdc.current_uid() or bsdc.is_staff());

drop policy if exists ad_viewer_feedback_insert_own on public.ad_viewer_feedback;
create policy ad_viewer_feedback_insert_own on public.ad_viewer_feedback
  for insert to authenticated
  with check (viewer_uid = bsdc.current_uid());

drop policy if exists ad_viewer_feedback_update_own on public.ad_viewer_feedback;
create policy ad_viewer_feedback_update_own on public.ad_viewer_feedback
  for update to authenticated
  using (viewer_uid = bsdc.current_uid())
  with check (viewer_uid = bsdc.current_uid());

drop policy if exists ad_viewer_feedback_delete_own on public.ad_viewer_feedback;
create policy ad_viewer_feedback_delete_own on public.ad_viewer_feedback
  for delete to authenticated
  using (viewer_uid = bsdc.current_uid() or bsdc.is_staff());

-- ---------------------------------------------------------------------------
-- 4. Post-click conversion attribution table (integer poisha)
-- ---------------------------------------------------------------------------
create table if not exists public.ad_conversions (
  id                  uuid        primary key default gen_random_uuid(),
  creative_id         uuid        not null references public.ad_creatives(id) on delete cascade,
  campaign_id         uuid        not null references public.ad_campaigns(id) on delete cascade,
  viewer_uid          text        references public.profiles(uid) on delete set null,
  event_name          text        not null default 'conversion',
  value_poisha        integer     not null default 0,
  created_at          timestamptz not null default now(),
  constraint ad_conversions_value_check check (value_poisha >= 0 and value_poisha <= 1000000000),
  constraint ad_conversions_event_name_len check (char_length(event_name) between 1 and 48)
);

alter table public.ad_conversions enable row level security;

drop policy if exists ad_conversions_select_owner_or_staff on public.ad_conversions;
create policy ad_conversions_select_owner_or_staff on public.ad_conversions
  for select to authenticated
  using (
    bsdc.is_staff()
    or exists (
      select 1 from public.ad_campaigns k
       where k.id = campaign_id and k.owner_uid = bsdc.current_uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Performance indexes for sub-5ms auction selection
-- ---------------------------------------------------------------------------
create index if not exists idx_ad_campaigns_active_window
  on public.ad_campaigns (status, starts_at, ends_at)
  where status = 'active';

create index if not exists idx_ad_creatives_campaign_enabled_placement
  on public.ad_creatives (campaign_id, placement)
  where is_enabled = true;

create index if not exists idx_ad_creatives_additional_placements_gin
  on public.ad_creatives using gin (additional_placements);

create index if not exists idx_ad_viewer_feedback_active
  on public.ad_viewer_feedback (viewer_uid, expires_at, creative_id);

create index if not exists idx_ad_events_creative_kind_recent
  on public.ad_events (creative_id, kind, created_at desc);

create index if not exists idx_ad_conversions_campaign_created
  on public.ad_conversions (campaign_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 6. Algorithmic helper functions (`bsdc.*`) & upgraded layout validator
-- ---------------------------------------------------------------------------

-- Extend 0089's creative field validator so staff_setup_campaign /
-- staff_add_creative / staff_update_creative also accept spotlight & inline_article.
create or replace function bsdc.validate_ad_creative_fields(
  p_headline     text,
  p_body         text,
  p_target_url   text,
  p_image_url    text,
  p_thumb_url    text,
  p_image_alt    text,
  p_cta_label    text,
  p_layout       text,
  p_accent_color text,
  p_badge_label  text,
  p_platforms    text[]
)
returns void
language plpgsql
immutable
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_img   text := btrim(coalesce(p_image_url, ''));
  v_thumb text := btrim(coalesce(p_thumb_url, ''));
  v_color text := btrim(coalesce(p_accent_color, ''));
begin
  if char_length(btrim(coalesce(p_headline, ''))) not between 3 and 80 then
    raise exception 'A creative headline must be between 3 and 80 characters' using errcode = '22023';
  end if;
  if char_length(coalesce(p_body, '')) > 240 then
    raise exception 'Creative body copy cannot exceed 240 characters' using errcode = '22023';
  end if;
  if char_length(coalesce(p_cta_label, '')) > 32 then
    raise exception 'Button label cannot exceed 32 characters' using errcode = '22023';
  end if;
  if char_length(coalesce(p_image_alt, '')) > 200 then
    raise exception 'Image description cannot exceed 200 characters' using errcode = '22023';
  end if;
  if char_length(coalesce(p_badge_label, '')) > 32 then
    raise exception 'Badge label cannot exceed 32 characters' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_target_url, ''))) not between 12 and 500
     or btrim(coalesce(p_target_url, '')) !~ '^https://[^\s]+$' then
    raise exception 'Destination must be an https URL' using errcode = '22023';
  end if;
  if char_length(v_img) > 500 or char_length(v_thumb) > 500 then
    raise exception 'Image URL is too long' using errcode = '22023';
  end if;
  if v_img <> '' and bsdc.media_host_of(v_img) <> 'imgbb' then
    raise exception 'Ad images must be hosted on ImgBB' using errcode = '22023';
  end if;
  if v_thumb <> '' and bsdc.media_host_of(v_thumb) <> 'imgbb' then
    raise exception 'Ad thumbnails must be hosted on ImgBB' using errcode = '22023';
  end if;
  if coalesce(p_layout, 'card') not in ('banner', 'card', 'compact', 'native', 'spotlight', 'inline_article') then
    raise exception 'Invalid creative layout' using errcode = '22023';
  end if;
  if v_color <> '' and v_color !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Accent color must be a 6-digit hex color such as #15803d' using errcode = '22023';
  end if;
  if p_platforms is null or cardinality(p_platforms) = 0 or not (p_platforms <@ array['web', 'android']::text[]) then
    raise exception 'Select at least one delivery platform (web or android)' using errcode = '22023';
  end if;
end;
$$;

-- Canonical lowercase token: strips leading '#', removes common punctuation
-- separators so '#React.js' / 'react-js' / 'reactjs' normalize smoothly.
create or replace function bsdc.ad_norm_token(p_raw text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    regexp_replace(lower(btrim(coalesce(p_raw, ''))), '^#+', ''),
    E'[^a-z0-9\u0980-\u09ff]+',
    '',
    'g'
  );
$$;

-- Boundary-aware city matching: 'Sylhet, Bangladesh' and 'Sylhet Division'
-- match target 'Sylhet', while 'Dhaka' never false-matches 'Sylhet'.
create or replace function bsdc.ad_city_matches(
  p_target_cities text[],
  p_viewer_city   text
)
returns boolean
language sql
immutable
as $$
  select
    coalesce(cardinality(p_target_cities), 0) = 0
    or (
      btrim(coalesce(p_viewer_city, '')) <> ''
      and exists (
        select 1
          from unnest(p_target_cities) as tc
         where btrim(tc) <> ''
           and (
             lower(btrim(tc)) = lower(btrim(p_viewer_city))
             or lower(btrim(p_viewer_city)) like lower(btrim(tc)) || ',%'
             or lower(btrim(p_viewer_city)) like lower(btrim(tc)) || ' %'
             or lower(btrim(p_viewer_city)) like '% ' || lower(btrim(tc))
             or lower(btrim(p_viewer_city)) like '%, ' || lower(btrim(tc))
           )
      )
    );
$$;

-- Multi-tag contextual match count (supports exact normalized match plus
-- safe family-prefix match for >= 4-char tags like 'kotlin' <-> 'kotlinmultiplatform'
-- or 'react' <-> 'reactjs', keeping unrelated tags like 'rust' strictly at 0).
create or replace function bsdc.ad_topic_score(
  p_target_topics text[],
  p_viewer_topics text[]
)
returns integer
language sql
immutable
as $$
  select coalesce((
    select count(distinct tn)::integer
      from (
        select bsdc.ad_norm_token(t) as tn
          from unnest(coalesce(p_target_topics, '{}'::text[])) as t
      ) tgt
      join (
        select bsdc.ad_norm_token(v) as vn
          from unnest(coalesce(p_viewer_topics, '{}'::text[])) as v
      ) vwr
        on tgt.tn <> ''
       and vwr.vn <> ''
       and (
         tgt.tn = vwr.vn
         or (char_length(tgt.tn) >= 4 and vwr.vn like tgt.tn || '%')
         or (char_length(vwr.vn) >= 4 and tgt.tn like vwr.vn || '%')
       )
  ), 0);
$$;

-- Empirical Bayes Beta-Binomial smoothed predicted CTR + UCB1 cold-start
-- exploration bonus per placement prior (basis: integer math / 100000 ratio).
create or replace function bsdc.ad_bayesian_pctr(
  p_impressions bigint,
  p_clicks      bigint,
  p_placement   bsdc_ad_placement
)
returns numeric
language sql
immutable
as $$
  select least(
    0.250000::numeric,
    greatest(
      0.002000::numeric,
      (
        (
          greatest(0, coalesce(p_clicks, 0))::numeric
          + case p_placement
              when 'search'  then 4.8::numeric  -- 2.4% prior * 200
              when 'shop'    then 4.4::numeric  -- 2.2% prior * 200
              when 'article' then 3.6::numeric  -- 1.8% prior * 200
              when 'feed'    then 2.8::numeric  -- 1.4% prior * 200
              else                1.8::numeric  -- 0.9% sidebar prior * 200
            end
        ) / (greatest(0, coalesce(p_impressions, 0))::numeric + 200.0::numeric)
      )
      -- UCB1 exploration lift that decays smoothly as impressions accumulate
      + (0.006::numeric * sqrt(ln((greatest(0, coalesce(p_impressions, 0)) + 10)::numeric)
          / (greatest(0, coalesce(p_impressions, 0)) + 5)::numeric))
    )
  );
$$;

-- Composite integer Quality Score (10..100): creative richness + CTR lift vs
-- placement benchmark - negative viewer hide rate penalty.
create or replace function bsdc.ad_quality_score(
  p_impressions bigint,
  p_clicks      bigint,
  p_hides       bigint,
  p_has_image   boolean,
  p_has_body    boolean,
  p_has_cta     boolean,
  p_placement   bsdc_ad_placement
)
returns integer
language sql
immutable
as $$
  select least(
    100,
    greatest(
      10,
      round(
        58.0
        + (case when p_has_image then 10.0 else 0.0 end)
        + (case when p_has_body  then 6.0  else 0.0 end)
        + (case when p_has_cta   then 4.0  else 0.0 end)
        -- CTR performance delta once Bayesian smoothed
        + least(22.0, greatest(-22.0,
            (
              bsdc.ad_bayesian_pctr(p_impressions, p_clicks, p_placement)
              - case p_placement
                  when 'search'  then 0.024
                  when 'shop'    then 0.022
                  when 'article' then 0.018
                  when 'feed'    then 0.014
                  else                0.009
                end
            ) * 900.0
          ))
        -- Negative feedback penalty (hides / impressions + 25 smoothing)
        - least(40.0,
            (greatest(0, coalesce(p_hides, 0))::numeric
              / (greatest(0, coalesce(p_impressions, 0)) + 25)::numeric) * 450.0
          )
      )::integer
    )
  );
$$;

-- PID-inspired smooth daily budget pacing multiplier on Asia/Dhaka day.
create or replace function bsdc.ad_pacing_multiplier(
  p_daily_budget integer,
  p_spend_today  integer,
  p_pacing_mode  text,
  p_now          timestamptz default now()
)
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(p_daily_budget, 0) <= 0 or coalesce(p_pacing_mode, 'even') = 'accelerated' then
      1.000::numeric
    when greatest(0, coalesce(p_spend_today, 0)) >= p_daily_budget then
      0.000::numeric
    else
      least(
        1.300::numeric,
        greatest(
          0.350::numeric,
          1.000::numeric
          + (
              greatest(
                0.04::numeric,
                (
                  extract(epoch from ((p_now at time zone 'Asia/Dhaka')
                    - date_trunc('day', p_now at time zone 'Asia/Dhaka')))
                )::numeric / 86400.0::numeric
              )
              - (greatest(0, coalesce(p_spend_today, 0))::numeric / p_daily_budget::numeric)
            ) * 1.15::numeric
        )
      )
  end;
$$;

-- BD-time (Asia/Dhaka) daypart eligibility check.
create or replace function bsdc.ad_daypart_open(
  p_hours integer[],
  p_days  integer[],
  p_now   timestamptz default now()
)
returns boolean
language sql
immutable
as $$
  select
    (
      coalesce(cardinality(p_hours), 0) = 0
      or extract(hour from (p_now at time zone 'Asia/Dhaka'))::integer = any(p_hours)
    )
    and (
      coalesce(cardinality(p_days), 0) = 0
      or extract(dow from (p_now at time zone 'Asia/Dhaka'))::integer = any(p_days)
    );
$$;

-- ---------------------------------------------------------------------------
-- 7. Upgraded 3-tier enterprise auction: public.serve_ads(...)
--    Fully backwards-compatible with 2..8 positional parameters!
-- ---------------------------------------------------------------------------
drop function if exists public.serve_ads(
  bsdc_ad_placement, integer, text, text, text, text, text[], text
);
drop function if exists public.serve_ads(
  bsdc_ad_placement, integer, text, text, text, text, text[], text,
  uuid[], boolean, text, text
);

create or replace function public.serve_ads(
  p_placement         bsdc_ad_placement,
  p_limit             integer  default 2,
  p_platform          text     default 'web',
  p_language          text     default 'any',
  p_topic             text     default '',
  p_city              text     default '',
  p_topics            text[]   default '{}',
  p_viewer_token      text     default '',
  p_exclude_creatives uuid[]   default '{}',
  p_allow_fallback    boolean  default false,
  p_content_language  text     default '',
  p_slot_context      text     default ''
)
returns table (
  creative_id         uuid,
  campaign_id         uuid,
  headline            text,
  body                text,
  image_url           text,
  thumb_url           text,
  image_alt           text,
  cta_label           text,
  target_url          text,
  placement           bsdc_ad_placement,
  layout              text,
  accent_color        text,
  badge_label         text,
  match_reason        text,
  why_shown           text,
  quality_score       integer,
  effective_ecpm      integer,
  is_fallback         boolean,
  objective           text,
  secondary_cta_label text,
  secondary_cta_url   text,
  advertiser_name     text,
  verified_advertiser boolean,
  sponsored_sublabel  text
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with viewer as (
    select
      bsdc.current_uid() as uid,
      left(btrim(coalesce(p_viewer_token, '')), 80) as token,
      lower(btrim(coalesce(nullif(p_language, ''), 'any'))) as lang,
      lower(btrim(coalesce(p_content_language, ''))) as content_lang,
      lower(btrim(coalesce(nullif(p_platform, ''), 'web'))) as plat,
      coalesce(
        nullif(btrim(coalesce(p_city, '')), ''),
        (select p.location from public.profiles p where p.uid = bsdc.current_uid()),
        ''
      ) as city,
      (
        coalesce((select p.interests from public.profiles p where p.uid = bsdc.current_uid()), '{}'::text[])
        || coalesce(p_topics, '{}'::text[])
        || case
             when btrim(coalesce(p_topic, '')) <> '' then
               regexp_split_to_array(btrim(p_topic), '[\s,/]+')
               || array[btrim(p_topic)]::text[]
             else '{}'::text[]
           end
      ) as topics,
      coalesce(p_exclude_creatives, '{}'::uuid[]) as excluded_ids
  ),
  wallets as (
    select we.owner_uid, coalesce(sum(we.amount), 0)::bigint as balance
      from public.ad_wallet_entries we
     group by we.owner_uid
  ),
  today_spend as (
    select ds.campaign_id, coalesce(sum(ds.spend), 0)::integer as spend_today
      from public.ad_daily_stats ds
     where ds.day = current_date
     group by ds.campaign_id
  ),
  creative_perf as (
    select
      ds2.creative_id,
      coalesce(sum(ds2.impressions), 0)::bigint as imps,
      coalesce(sum(ds2.clicks), 0)::bigint as clks
      from public.ad_daily_stats ds2
     where ds2.day >= current_date - 30
     group by ds2.creative_id
  ),
  viewer_freq as (
    select
      ae.creative_id,
      count(*)::integer as seen_24h,
      count(*) filter (where ae.created_at >= now() - interval '1 hour')::integer as seen_1h
      from public.ad_events ae
      cross join viewer v
     where ae.kind = 'impression'
       and ae.created_at >= now() - interval '24 hours'
       and (
         (v.uid is not null and ae.uid = v.uid)
         or (v.uid is null and char_length(v.token) >= 8 and ae.uid is null and ae.viewer_token = v.token)
       )
     group by ae.creative_id
  ),
  hidden_creatives as (
    select fb.creative_id
      from public.ad_viewer_feedback fb
      cross join viewer v
     where v.uid is not null
       and fb.viewer_uid = v.uid
       and fb.expires_at > now()
  ),
  evaluated as (
    select
      c.id as creative_id,
      k.id as campaign_id,
      c.headline,
      c.body,
      c.image_url,
      c.thumb_url,
      c.image_alt,
      c.cta_label,
      c.target_url,
      c.placement,
      c.layout,
      c.accent_color,
      c.badge_label,
      k.objective,
      c.secondary_cta_label,
      c.secondary_cta_url,
      c.advertiser_name,
      c.verified_advertiser,
      c.sponsored_sublabel,
      k.is_house_ad,
      k.auto_placements,
      k.target_language,
      k.target_cities,
      k.target_topics,
      k.ab_rotation,
      c.weight,
      k.priority_weight,
      -- Placement match flag (exact, additional multi-placement, or Advantage+ auto)
      (
        c.placement = p_placement
        or p_placement = any(c.additional_placements)
        or k.auto_placements = true
      ) as placement_ok,
      (c.placement = p_placement) as exact_placement,
      -- Language match flag (honors both UI language and article/content language!)
      (
        k.target_language = 'any'
        or v.lang in ('', 'any')
        or lower(k.target_language) = v.lang
        or (v.content_lang in ('bn', 'en') and lower(k.target_language) = v.content_lang)
      ) as lang_ok,
      -- City match flag (boundary-aware!)
      bsdc.ad_city_matches(k.target_cities, v.city) as city_ok,
      -- Topic match count & flag
      bsdc.ad_topic_score(k.target_topics, v.topics) as topic_hits,
      (
        coalesce(cardinality(k.target_topics), 0) = 0
        or bsdc.ad_topic_score(k.target_topics, v.topics) > 0
      ) as topic_ok,
      -- Daypart & frequency cap flags
      bsdc.ad_daypart_open(k.daypart_hours, k.daypart_days, now()) as daypart_ok,
      coalesce(vf.seen_24h, 0) as seen_24h,
      coalesce(vf.seen_1h, 0) as seen_1h,
      (coalesce(vf.seen_24h, 0) < greatest(1, k.freq_cap_daily)) as under_freq_cap,
      -- Predicted CTR, Quality Score, Pacing, Unified eCPM (integer poisha / 1k imps)
      bsdc.ad_bayesian_pctr(coalesce(cp.imps, 0), coalesce(cp.clks, 0), p_placement) as pctr,
      bsdc.ad_quality_score(
        coalesce(cp.imps, 0),
        coalesce(cp.clks, 0),
        c.hides,
        c.image_url <> '',
        c.body <> '',
        c.cta_label <> '',
        p_placement
      ) as q_score,
      bsdc.ad_pacing_multiplier(
        k.daily_budget,
        coalesce(ts.spend_today, 0),
        k.pacing_mode,
        now()
      ) as pacing_mult,
      case
        when k.is_house_ad then 100::numeric
        when k.pricing = 'cpm' then greatest(1, k.bid)::numeric
        else greatest(
          10::numeric,
          k.bid::numeric * bsdc.ad_bayesian_pctr(coalesce(cp.imps, 0), coalesce(cp.clks, 0), p_placement) * 1000.0::numeric
        )
      end as base_ecpm
    from public.ad_creatives c
    join public.ad_campaigns k on k.id = c.campaign_id
    cross join viewer v
    left join wallets wb on wb.owner_uid = k.owner_uid
    left join today_spend ts on ts.campaign_id = k.id
    left join creative_perf cp on cp.creative_id = c.id
    left join viewer_freq vf on vf.creative_id = c.id
    where c.is_enabled = true
      and k.status = 'active'
      and k.starts_at <= now()
      and (k.ends_at is null or k.ends_at > now())
      -- Always enforce platform match (web vs android)
      and v.plat = any(c.platforms)
      -- Always exclude creatives already rendered in another slot on the page
      and not (c.id = any(v.excluded_ids))
      -- Always honor signed-in viewer hide / mute feedback
      and not exists (select 1 from hidden_creatives hc where hc.creative_id = c.id)
      -- Always enforce financial solvency (house ads may serve at 0 cost)
      and (
        k.is_house_ad = true
        or (
          k.spent < k.total_budget
          and (k.daily_budget = 0 or coalesce(ts.spend_today, 0) < k.daily_budget)
          and coalesce(wb.balance, 0) > 0
        )
      )
      -- Safety check: require valid https destination URL
      and c.target_url ~ '^https://\S+$'
  ),
  tiered as (
    select
      ev.*,
      case
        when not ev.is_house_ad
          and ev.placement_ok and ev.lang_ok and ev.city_ok and ev.topic_ok
          and ev.daypart_ok and ev.under_freq_cap
          then 1
        when p_allow_fallback = true
          and not ev.is_house_ad
          and ev.lang_ok and ev.city_ok and ev.topic_ok
          and ev.daypart_ok and ev.under_freq_cap
          then 2
        when p_allow_fallback = true
          and not ev.is_house_ad
          and ev.daypart_ok
          and (
            (ev.placement_ok and (ev.lang_ok or v.lang in ('bn', 'en')))
            or (coalesce(cardinality(ev.target_topics), 0) = 0 and coalesce(cardinality(ev.target_cities), 0) = 0)
            or ev.topic_hits > 0
            or not ev.under_freq_cap
          )
          then 3
        when p_allow_fallback = true
          and not ev.is_house_ad
          then 4
        when ev.is_house_ad and (ev.placement_ok or p_allow_fallback = true)
          then 5
        else 0
      end as tier
    from evaluated ev
    cross join viewer v
  ),
  scored as (
    select
      tr.*,
      -- Match reason code & human-readable transparency explanation
      case
        when tr.tier = 5 then 'house_fill'
        when tr.tier = 1 and tr.topic_hits > 0 then 'contextual_topic'
        when tr.tier = 1 and tr.exact_placement then 'exact_targeted'
        when tr.tier = 1 then 'auto_placement'
        when tr.tier = 2 then 'cross_placement_fill'
        else 'broad_fill'
      end as calc_match_reason,
      case
        when tr.tier = 5 then 'BSDC community announcement'
        when tr.tier = 1 and tr.topic_hits > 0 and coalesce(cardinality(tr.target_cities), 0) > 0
          then 'Matched article topics and region'
        when tr.tier = 1 and tr.topic_hits > 0
          then 'Matched page topics and your interests'
        when tr.tier = 1 and coalesce(cardinality(tr.target_cities), 0) > 0
          then 'Relevant to your location'
        when tr.tier = 1 and tr.auto_placements and not tr.exact_placement
          then 'Selected by smart placement delivery'
        when tr.tier = 2
          then 'Active BSDC sponsor adapted for this page'
        else 'Popular active campaign on BSDC'
      end as calc_why_shown,
      greatest(
        1,
        round(
          tr.base_ecpm
          * (tr.q_score::numeric / 75.0::numeric)
          * greatest(0.20::numeric, tr.pacing_mult)
          * (1.0::numeric + least(0.60::numeric, tr.topic_hits::numeric * 0.22::numeric))
          * (case when tr.exact_placement then 1.18::numeric else 1.0::numeric end)
          * (case when tr.lang_ok then 1.12::numeric else 0.78::numeric end)
          * (1.0::numeric / (1.0::numeric + (tr.seen_24h::numeric * 0.35::numeric) + (tr.seen_1h::numeric * 0.65::numeric)))
          * (tr.priority_weight::numeric / 100.0::numeric)
          * case tr.ab_rotation
              when 'even'     then (0.80::numeric + random()::numeric * 0.40::numeric)
              when 'weighted' then (greatest(1, tr.weight)::numeric / 100.0::numeric) * (0.85::numeric + random()::numeric * 0.30::numeric)
              else                 (0.84::numeric + random()::numeric * 0.32::numeric)
            end
        )
      )::integer as calc_ecpm
    from tiered tr
    where tr.tier > 0
  ),
  diversified as (
    select
      sc.*,
      -- Prefer distinct campaigns when serving multiple slots on one request
      row_number() over (partition by sc.campaign_id order by sc.tier asc, sc.calc_ecpm desc) as per_campaign_rank
    from scored sc
  )
  select
    d.creative_id,
    d.campaign_id,
    d.headline,
    d.body,
    d.image_url,
    d.thumb_url,
    d.image_alt,
    d.cta_label,
    d.target_url,
    d.placement,
    d.layout,
    d.accent_color,
    d.badge_label,
    d.calc_match_reason as match_reason,
    d.calc_why_shown as why_shown,
    d.q_score as quality_score,
    d.calc_ecpm as effective_ecpm,
    (d.tier >= 2) as is_fallback,
    d.objective,
    d.secondary_cta_label,
    d.secondary_cta_url,
    d.advertiser_name,
    d.verified_advertiser,
    d.sponsored_sublabel
  from diversified d
  order by d.per_campaign_rank asc, d.tier asc, d.calc_ecpm desc
  limit least(greatest(coalesce(p_limit, 1), 1), 12);
$$;

revoke all on function public.serve_ads(
  bsdc_ad_placement, integer, text, text, text, text, text[], text,
  uuid[], boolean, text, text
) from public;
grant execute on function public.serve_ads(
  bsdc_ad_placement, integer, text, text, text, text, text[], text,
  uuid[], boolean, text, text
) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Upgraded public.record_ad_event(...)
--    Preserves 100% of 0093 anti-fraud spam guards & atomic ledger billing,
--    adds actual slot placement attribution, viewability, dwell time, and
--    live quality_score_cached refresh.
-- ---------------------------------------------------------------------------
drop function if exists public.record_ad_event(uuid, bsdc_ad_event_kind, text);
drop function if exists public.record_ad_event(
  uuid, bsdc_ad_event_kind, text, bsdc_ad_placement, integer, boolean
);

create or replace function public.record_ad_event(
  p_creative_id    uuid,
  p_kind           bsdc_ad_event_kind,
  p_viewer_token   text              default '',
  p_slot_placement bsdc_ad_placement default null,
  p_dwell_ms       integer           default 0,
  p_viewable       boolean           default true
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid             text := bsdc.current_uid();
  v_token           text := case
    when bsdc.current_uid() is null then left(btrim(coalesce(p_viewer_token, '')), 80)
    else ''
  end;
  v_creative        public.ad_creatives%rowtype;
  v_campaign        public.ad_campaigns%rowtype;
  v_bucket          timestamptz;
  v_cost            integer;
  v_remaining       integer;
  v_daily_remaining integer;
  v_balance         bigint;
  v_last_click      timestamptz;
  v_hour_clicks     integer;
  v_day_clicks      integer;
  v_reject          text;
  v_effective_slot  bsdc_ad_placement;
  v_dwell           integer := least(3600000, greatest(0, coalesce(p_dwell_ms, 0)));
  v_imps            bigint;
  v_clks            bigint;
begin
  select * into v_creative from public.ad_creatives where id = p_creative_id;
  if not found or not v_creative.is_enabled then
    return false;
  end if;

  select * into v_campaign from public.ad_campaigns
   where id = v_creative.campaign_id
   for update;

  if not found or v_campaign.status <> 'active' or v_campaign.starts_at > now()
     or (v_campaign.ends_at is not null and v_campaign.ends_at <= now()) then
    return false;
  end if;

  -- Identity: a signed-in member, or a guest whose viewer token is long enough.
  if v_uid is null and char_length(v_token) < 8 then
    return false;
  end if;

  if p_kind = 'click' then
    -- A click must follow a recent impression for the same identity.
    if v_uid is not null then
      if not exists (
        select 1 from public.ad_events e
         where e.creative_id = p_creative_id and e.uid = v_uid and e.kind = 'impression'
           and e.created_at >= now() - interval '2 hours'
      ) then
        return false;
      end if;
    else
      if not exists (
        select 1 from public.ad_events e
         where e.creative_id = p_creative_id and e.uid is null and e.viewer_token = v_token
           and e.kind = 'impression' and e.created_at >= now() - interval '2 hours'
      ) then
        return false;
      end if;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(
      'bsdc.ad_click:' || p_creative_id::text || ':' || coalesce(v_uid, 'guest:' || v_token), 0
    ));

    if v_uid is not null then
      select max(e.created_at),
             count(*) filter (where e.created_at >= now() - interval '1 hour')
        into v_last_click, v_hour_clicks
        from public.ad_events e
       where e.creative_id = p_creative_id and e.uid = v_uid and e.kind = 'click'
         and e.created_at >= now() - interval '1 hour';
      select count(*) into v_day_clicks
        from public.ad_events e
       where e.uid = v_uid and e.kind = 'click'
         and e.created_at >= date_trunc('day', now());
    else
      select max(e.created_at),
             count(*) filter (where e.created_at >= now() - interval '1 hour')
        into v_last_click, v_hour_clicks
        from public.ad_events e
       where e.creative_id = p_creative_id and e.uid is null
         and e.viewer_token = v_token and e.kind = 'click'
         and e.created_at >= now() - interval '1 hour';
      select count(*) into v_day_clicks
        from public.ad_events e
       where e.uid is null and e.viewer_token = v_token and e.kind = 'click'
         and e.created_at >= date_trunc('day', now());
    end if;

    v_reject := null;
    if v_last_click is not null and now() - v_last_click < interval '2 seconds' then
      v_reject := 'double_tap';
    elsif v_hour_clicks >= 30 then
      v_reject := 'hourly_cap';
    elsif v_day_clicks >= 300 then
      v_reject := 'daily_cap';
    end if;

    if v_reject is not null then
      insert into public.ad_event_rejections (
        creative_id, uid, viewer_token, kind, reason
      ) values (
        p_creative_id, v_uid,
        case when v_uid is null then v_token else '' end,
        p_kind, v_reject
      );
      return false;
    end if;

    v_bucket := clock_timestamp();
  else
    v_bucket := date_trunc('hour', now());
  end if;

  if v_campaign.is_house_ad then
    v_cost := 0;
  else
    perform pg_advisory_xact_lock(hashtextextended('bsdc.ad_wallet:' || v_campaign.owner_uid, 0));
    select coalesce(sum(amount), 0) into v_balance from public.ad_wallet_entries
     where owner_uid = v_campaign.owner_uid;
    v_remaining := v_campaign.total_budget - v_campaign.spent;
    v_daily_remaining := case when v_campaign.daily_budget = 0 then v_remaining
      else greatest(0, v_campaign.daily_budget - bsdc.ad_spend_today(v_campaign.id)) end;

    if v_remaining <= 0 or v_daily_remaining <= 0 or v_balance <= 0 then
      return false;
    end if;

    v_cost := least(
      bsdc.ad_event_cost(v_campaign.pricing, v_campaign.bid, p_kind),
      v_remaining,
      v_daily_remaining,
      v_balance
    )::integer;
  end if;

  v_effective_slot := coalesce(p_slot_placement, v_creative.placement);

  begin
    insert into public.ad_events (
      creative_id, campaign_id, uid, viewer_token, kind, placement, cost, bucket, dwell_ms, viewable
    ) values (
      p_creative_id, v_campaign.id, v_uid,
      case when v_uid is null and char_length(v_token) >= 8 then v_token else '' end,
      p_kind, v_effective_slot, v_cost, v_bucket, v_dwell, coalesce(p_viewable, true)
    );
  exception
    when unique_violation then
      return false;
  end;

  insert into public.ad_daily_stats (campaign_id, creative_id, day, impressions, clicks, spend)
  values (
    v_campaign.id, p_creative_id, current_date,
    case when p_kind = 'impression' then 1 else 0 end,
    case when p_kind = 'click' then 1 else 0 end,
    v_cost
  )
  on conflict (campaign_id, creative_id, day) do update
  set impressions = public.ad_daily_stats.impressions + excluded.impressions,
      clicks      = public.ad_daily_stats.clicks + excluded.clicks,
      spend       = public.ad_daily_stats.spend + excluded.spend;

  -- Update viewable impressions + smoothed quality score cache
  select coalesce(sum(s.impressions), 0)::bigint, coalesce(sum(s.clicks), 0)::bigint
    into v_imps, v_clks
    from public.ad_daily_stats s
   where s.creative_id = p_creative_id and s.day >= current_date - 30;

  update public.ad_creatives
     set viewable_impressions = viewable_impressions
           + case when p_kind = 'impression' and coalesce(p_viewable, true) then 1 else 0 end,
         quality_score_cached = bsdc.ad_quality_score(
           v_imps, v_clks, hides,
           image_url <> '', body <> '', cta_label <> '', placement
         )
   where id = p_creative_id;

  if v_cost > 0 then
    insert into public.ad_wallet_entries (owner_uid, campaign_id, kind, amount, memo)
    values (v_campaign.owner_uid, v_campaign.id, 'spend', -v_cost, v_campaign.name);

    update public.ad_campaigns
       set spent = spent + v_cost,
           status = case when spent + v_cost >= total_budget then 'completed' else status end
     where id = v_campaign.id;
  end if;

  return true;
end;
$$;

revoke all on function public.record_ad_event(
  uuid, bsdc_ad_event_kind, text, bsdc_ad_placement, integer, boolean
) from public;
grant execute on function public.record_ad_event(
  uuid, bsdc_ad_event_kind, text, bsdc_ad_placement, integer, boolean
) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Upgrade public.ad_create_campaign(p jsonb) with enterprise options
--    (100% backwards-compatible with existing 0101 callers & t67.mjs!)
-- ---------------------------------------------------------------------------
create or replace function public.ad_create_campaign(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid           text := bsdc.mk_require_uid();
  v_name          text := btrim(coalesce(p->>'name', ''));
  v_pricing       text := coalesce(p->>'pricing', '');
  v_bid           integer := (p->>'bid')::integer;
  v_budget        integer := (p->>'total_budget')::integer;
  v_daily         integer := coalesce(nullif(p->>'daily_budget', '')::integer, 0);
  v_min_bid       integer;
  v_starts        timestamptz;
  v_ends          timestamptz := nullif(p->>'ends_at', '')::timestamptz;
  v_language      text := coalesce(nullif(btrim(coalesce(p->>'language', '')), ''), 'any');
  v_placement     text := coalesce(p->>'placement', '');
  v_headline      text := btrim(coalesce(p->>'headline', ''));
  v_body          text := coalesce(p->>'body', '');
  v_target        text := btrim(coalesce(p->>'target_url', ''));
  v_image         text := btrim(coalesce(p->>'image_url', ''));
  v_thumb         text := btrim(coalesce(p->>'thumb_url', ''));
  v_cta           text := btrim(coalesce(p->>'cta_label', ''));
  v_layout        text := coalesce(nullif(btrim(coalesce(p->>'layout', '')), ''), 'card');
  v_accent        text := btrim(coalesce(p->>'accent_color', ''));
  v_badge         text := btrim(coalesce(p->>'badge_label', ''));
  v_objective     text := coalesce(nullif(btrim(coalesce(p->>'objective', '')), ''), 'traffic');
  v_bidding       text := coalesce(nullif(btrim(coalesce(p->>'bidding_strategy', '')), ''), 'auto_ecpm');
  v_pacing        text := coalesce(nullif(btrim(coalesce(p->>'pacing_mode', '')), ''), 'even');
  v_auto_place    boolean := coalesce((p->>'auto_placements')::boolean, false);
  v_freq_cap      integer := coalesce(nullif(p->>'freq_cap_daily', '')::integer, 8);
  v_ab_rotation   text := coalesce(nullif(btrim(coalesce(p->>'ab_rotation', '')), ''), 'bandit');
  v_utm           text := btrim(coalesce(p->>'utm_campaign', ''));
  v_sec_cta_lbl   text := btrim(coalesce(p->>'secondary_cta_label', ''));
  v_sec_cta_url   text := btrim(coalesce(p->>'secondary_cta_url', ''));
  v_adv_name      text := btrim(coalesce(p->>'advertiser_name', ''));
  v_sublabel      text := btrim(coalesce(p->>'sponsored_sublabel', ''));
  v_variant       text := coalesce(nullif(btrim(coalesce(p->>'variant_label', '')), ''), 'A');
  v_add_places    bsdc_ad_placement[];
  v_daypart_hrs   integer[];
  v_platforms     text[];
  v_cities        text[];
  v_topics        text[];
  v_id            uuid;
  v_drafts        integer;
begin
  select count(*) into v_drafts from public.ad_campaigns
   where owner_uid = v_uid and status = 'draft';
  if v_drafts >= 20 then
    raise exception 'You already have 20 unfinished campaigns; fund or remove one first'
      using errcode = '22023';
  end if;

  if char_length(v_name) not between 3 and 80 then
    raise exception 'The campaign name must be between 3 and 80 characters' using errcode = '22023';
  end if;
  if v_pricing not in ('cpm', 'cpc') then
    raise exception 'Choose pricing per 1,000 views or per click' using errcode = '22023';
  end if;

  select coalesce((select value::text::integer from public.site_config where key = 'ads.min_bid'), 100)
    into v_min_bid;
  if v_bid is null or v_bid < v_min_bid or v_bid > 1000000 then
    raise exception 'The bid is outside the allowed range' using errcode = '22023';
  end if;
  if v_budget is null or v_budget < 10000 or v_budget > 10000000 then
    raise exception 'The budget must be between ৳100 and ৳100,000' using errcode = '22023';
  end if;
  if v_daily <> 0 and (v_daily < 1000 or v_daily > v_budget) then
    raise exception 'The daily cap must be at least ৳10 and no more than the budget'
      using errcode = '22023';
  end if;

  v_starts := greatest(coalesce(nullif(p->>'starts_at', '')::timestamptz, now()), now() - interval '5 minutes');
  if v_ends is not null and (v_ends <= v_starts or v_ends > v_starts + interval '366 days') then
    raise exception 'The campaign must end after it starts and within a year' using errcode = '22023';
  end if;

  if v_language not in ('any', 'bn', 'en') then
    raise exception 'Choose any, Bangla, or English for the audience language' using errcode = '22023';
  end if;
  if v_placement not in ('feed', 'sidebar', 'shop', 'search', 'article') then
    raise exception 'Choose one of the standard ad placements' using errcode = '22023';
  end if;
  if v_layout not in ('card', 'banner', 'compact', 'native', 'spotlight', 'inline_article') then
    raise exception 'Choose one of the standard creative layouts' using errcode = '22023';
  end if;
  if v_accent <> '' and v_accent !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Accent color must be a six-digit hex value' using errcode = '22023';
  end if;
  if char_length(v_badge) > 32 then
    raise exception 'Badge label must be 32 characters or fewer' using errcode = '22023';
  end if;
  if v_objective not in ('awareness', 'traffic', 'engagement', 'conversions', 'app_installs') then
    raise exception 'Choose a valid campaign objective' using errcode = '22023';
  end if;
  if v_bidding not in ('manual', 'auto_ecpm', 'maximize_clicks', 'target_cpc') then
    raise exception 'Choose a valid bidding strategy' using errcode = '22023';
  end if;
  if v_pacing not in ('even', 'accelerated') then
    raise exception 'Choose even or accelerated pacing' using errcode = '22023';
  end if;
  if v_freq_cap not between 1 and 50 then
    raise exception 'Daily frequency cap must be between 1 and 50' using errcode = '22023';
  end if;
  if v_ab_rotation not in ('bandit', 'even', 'weighted') then
    raise exception 'Choose a valid A/B rotation mode' using errcode = '22023';
  end if;
  if v_utm <> '' and (char_length(v_utm) > 64 or v_utm !~ '^[a-zA-Z0-9_-]+$') then
    raise exception 'UTM campaign tag may contain only letters, digits, hyphens, and underscores'
      using errcode = '22023';
  end if;
  if char_length(v_headline) not between 3 and 80 then
    raise exception 'The headline must be between 3 and 80 characters' using errcode = '22023';
  end if;
  if char_length(v_body) > 240 then
    raise exception 'The ad body must be 240 characters or fewer' using errcode = '22023';
  end if;
  if char_length(v_cta) > 32 then
    raise exception 'The button label must be 32 characters or fewer' using errcode = '22023';
  end if;
  if char_length(v_target) not between 12 and 500 or v_target !~ '^https://\S+$' then
    raise exception 'The link must be a valid https address' using errcode = '22023';
  end if;
  if v_image <> '' and bsdc.media_host_of(v_image) <> 'imgbb' then
    raise exception 'Images must be hosted on ImgBB' using errcode = '22023';
  end if;
  if v_thumb <> '' and bsdc.media_host_of(v_thumb) <> 'imgbb' then
    raise exception 'Thumbnail images must be hosted on ImgBB' using errcode = '22023';
  end if;
  if v_sec_cta_url <> '' and (char_length(v_sec_cta_url) not between 12 and 500 or v_sec_cta_url !~ '^https://\S+$') then
    raise exception 'Secondary link must be a valid https address' using errcode = '22023';
  end if;
  if char_length(v_sec_cta_lbl) > 32 or char_length(v_adv_name) > 64
     or char_length(v_sublabel) > 64 or char_length(v_variant) > 24 then
    raise exception 'Creative metadata exceeds maximum allowed length' using errcode = '22023';
  end if;

  if jsonb_typeof(p->'platforms') = 'array' then
    select coalesce(array_agg(distinct lower(btrim(val))), '{}') into v_platforms
      from jsonb_array_elements_text(p->'platforms') as val
     where lower(btrim(val)) in ('web', 'android');
  else
    v_platforms := array['web', 'android']::text[];
  end if;
  if coalesce(cardinality(v_platforms), 0) = 0 then
    raise exception 'Select at least one platform (web or android)' using errcode = '22023';
  end if;

  if jsonb_typeof(p->'additional_placements') = 'array' then
    select coalesce(array_agg(distinct val::bsdc_ad_placement), '{}'::bsdc_ad_placement[])
      into v_add_places
      from (
        select lower(btrim(x)) as val
          from jsonb_array_elements_text(p->'additional_placements') as x
         where lower(btrim(x)) in ('feed', 'sidebar', 'shop', 'search', 'article')
           and lower(btrim(x)) <> v_placement
      ) s;
  else
    v_add_places := '{}'::bsdc_ad_placement[];
  end if;

  if jsonb_typeof(p->'daypart_hours') = 'array' then
    select coalesce(array_agg(distinct h order by h), '{}'::integer[])
      into v_daypart_hrs
      from (
        select (x)::integer as h
          from jsonb_array_elements_text(p->'daypart_hours') as x
         where x ~ '^[0-9]{1,2}$' and (x)::integer between 0 and 23
      ) s;
  else
    v_daypart_hrs := '{}'::integer[];
  end if;

  if jsonb_typeof(p->'cities') = 'array' then
    select coalesce(array_agg(distinct left(btrim(val), 48)), '{}') into v_cities
      from (
        select val from jsonb_array_elements_text(p->'cities') as val
         where btrim(val) <> '' limit 15
      ) s;
  else
    v_cities := '{}'::text[];
  end if;

  if jsonb_typeof(p->'topics') = 'array' then
    select coalesce(array_agg(distinct left(btrim(val), 48)), '{}') into v_topics
      from (
        select val from jsonb_array_elements_text(p->'topics') as val
         where btrim(val) <> '' limit 20
      ) s;
  else
    v_topics := '{}'::text[];
  end if;

  insert into public.ad_campaigns (
    owner_uid, name, status, pricing, bid, total_budget, daily_budget,
    starts_at, ends_at, target_cities, target_topics, target_language,
    objective, bidding_strategy, pacing_mode, auto_placements,
    freq_cap_daily, daypart_hours, utm_campaign, ab_rotation
  ) values (
    v_uid, v_name, 'draft', v_pricing::bsdc_ad_pricing, v_bid, v_budget, v_daily,
    v_starts, v_ends, v_cities, v_topics, v_language,
    v_objective, v_bidding, v_pacing, v_auto_place,
    v_freq_cap, v_daypart_hrs, v_utm, v_ab_rotation
  )
  returning id into v_id;

  insert into public.ad_creatives (
    campaign_id, placement, additional_placements, headline, body, target_url,
    image_url, cta_label, thumb_url, image_alt, layout, accent_color, badge_label,
    platforms, secondary_cta_label, secondary_cta_url, advertiser_name,
    sponsored_sublabel, variant_label
  ) values (
    v_id, v_placement::bsdc_ad_placement, v_add_places, v_headline, v_body, v_target,
    v_image, v_cta, v_thumb, left(btrim(coalesce(p->>'image_alt', '')), 200),
    v_layout, v_accent, v_badge, v_platforms, v_sec_cta_lbl, v_sec_cta_url,
    v_adv_name, v_sublabel, v_variant
  );

  perform bsdc.audit('campaign.self_create', v_id::text, jsonb_build_object(
    'owner', v_uid, 'budget', v_budget, 'bid', v_bid, 'pricing', v_pricing,
    'objective', v_objective, 'auto_placements', v_auto_place,
    'additional_placements', v_add_places
  ));

  return jsonb_build_object(
    'campaign_id', v_id,
    'status', 'draft',
    'objective', v_objective,
    'auto_placements', v_auto_place
  );
end;
$$;

revoke all on function public.ad_create_campaign(jsonb) from public, anon;
grant execute on function public.ad_create_campaign(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Viewer Ad Feedback RPC (`authenticated` only — zero anon writes)
-- ---------------------------------------------------------------------------
create or replace function public.ad_submit_feedback(
  p_creative_id uuid,
  p_reason      text default 'hide'
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid      text := bsdc.mk_require_uid();
  v_reason   text := lower(btrim(coalesce(p_reason, 'hide')));
  v_creative public.ad_creatives%rowtype;
  v_inserted boolean := false;
  v_imps     bigint;
  v_clks     bigint;
begin
  if v_reason not in ('hide', 'not_relevant', 'seen_too_often', 'inappropriate', 'already_bought') then
    raise exception 'Invalid feedback reason' using errcode = '22023';
  end if;

  select * into v_creative from public.ad_creatives where id = p_creative_id;
  if not found then
    return false;
  end if;

  insert into public.ad_viewer_feedback (
    creative_id, campaign_id, viewer_uid, reason, created_at, expires_at
  ) values (
    v_creative.id, v_creative.campaign_id, v_uid, v_reason, now(), now() + interval '30 days'
  )
  on conflict (viewer_uid, creative_id) do update
  set reason = excluded.reason,
      expires_at = now() + interval '30 days'
  returning (xmax = 0) into v_inserted;

  if v_inserted then
    insert into public.ad_daily_stats (campaign_id, creative_id, day, impressions, clicks, spend, hides)
    values (v_creative.campaign_id, v_creative.id, current_date, 0, 0, 0, 1)
    on conflict (campaign_id, creative_id, day) do update
    set hides = public.ad_daily_stats.hides + 1;

    select coalesce(sum(s.impressions), 0)::bigint, coalesce(sum(s.clicks), 0)::bigint
      into v_imps, v_clks
      from public.ad_daily_stats s
     where s.creative_id = v_creative.id and s.day >= current_date - 30;

    update public.ad_creatives
       set hides = hides + 1,
           quality_score_cached = bsdc.ad_quality_score(
             v_imps, v_clks, hides + 1,
             image_url <> '', body <> '', cta_label <> '', placement
           )
     where id = v_creative.id;
  end if;

  return true;
end;
$$;

revoke all on function public.ad_submit_feedback(uuid, text) from public, anon;
grant execute on function public.ad_submit_feedback(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. Live Advertiser Delivery Diagnostics RPC (owner or staff)
--     Answers "Why isn't my ad showing on articles / feed / shop?" instantly!
-- ---------------------------------------------------------------------------
create or replace function public.ad_delivery_diagnostics(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid           text := bsdc.mk_require_uid();
  v_k             public.ad_campaigns%rowtype;
  v_balance       bigint;
  v_spend_today   integer;
  v_remaining     integer;
  v_enabled_cnt   integer;
  v_total_cnt     integer;
  v_imps_24h      bigint;
  v_clicks_24h    bigint;
  v_hides_total   bigint;
  v_rejects_24h   bigint;
  v_avg_quality   integer;
  v_places        text[];
  v_platforms     text[];
  v_has_images    boolean;
  v_daypart_ok    boolean;
  v_pacing_mult   numeric;
  v_health        integer := 100;
  v_verdict       text := 'delivering';
  v_checks        jsonb := '[]'::jsonb;
  v_recs          jsonb := '[]'::jsonb;
  v_pctr          numeric;
  v_ecpm          integer;
begin
  select * into v_k from public.ad_campaigns where id = p_campaign_id;
  if not found or (v_k.owner_uid <> v_uid and not bsdc.is_staff()) then
    raise exception 'No such campaign' using errcode = 'P0002';
  end if;

  select coalesce(sum(amount), 0)::bigint into v_balance
    from public.ad_wallet_entries where owner_uid = v_k.owner_uid;
  v_spend_today := bsdc.ad_spend_today(v_k.id);
  v_remaining := greatest(0, v_k.total_budget - v_k.spent);
  v_daypart_ok := bsdc.ad_daypart_open(v_k.daypart_hours, v_k.daypart_days, now());
  v_pacing_mult := bsdc.ad_pacing_multiplier(v_k.daily_budget, v_spend_today, v_k.pacing_mode, now());

  select
    count(*)::integer,
    count(*) filter (where is_enabled)::integer,
    coalesce(round(avg(quality_score_cached))::integer, 75),
    coalesce(sum(hides), 0)::bigint,
    coalesce(bool_or(image_url <> ''), false)
    into v_total_cnt, v_enabled_cnt, v_avg_quality, v_hides_total, v_has_images
    from public.ad_creatives
   where campaign_id = v_k.id;

  select coalesce(array_agg(distinct p order by p), '{}'::text[])
    into v_places
    from (
      select c.placement::text as p
        from public.ad_creatives c where c.campaign_id = v_k.id and c.is_enabled
      union all
      select ap::text as p
        from public.ad_creatives c, unnest(c.additional_placements) as ap
       where c.campaign_id = v_k.id and c.is_enabled
    ) s;

  if v_k.auto_placements then
    v_places := array['article', 'feed', 'search', 'shop', 'sidebar']::text[];
  end if;

  select coalesce(array_agg(distinct pl order by pl), '{}'::text[])
    into v_platforms
    from public.ad_creatives c, unnest(c.platforms) as pl
   where c.campaign_id = v_k.id and c.is_enabled;

  select
    count(*) filter (where kind = 'impression')::bigint,
    count(*) filter (where kind = 'click')::bigint
    into v_imps_24h, v_clicks_24h
    from public.ad_events
   where campaign_id = v_k.id and created_at >= now() - interval '24 hours';

  select count(*)::bigint into v_rejects_24h
    from public.ad_event_rejections r
    join public.ad_creatives c on c.id = r.creative_id
   where c.campaign_id = v_k.id and r.created_at >= now() - interval '24 hours';

  -- Check 1: status
  if v_k.status = 'active' then
    v_checks := v_checks || jsonb_build_object('code', 'status', 'level', 'pass', 'label', 'Campaign is active');
  elsif v_k.status in ('paused', 'draft', 'pending_review') then
    v_health := v_health - 50;
    v_verdict := case when v_k.status = 'paused' then 'paused' else 'pending' end;
    v_checks := v_checks || jsonb_build_object('code', 'status', 'level', 'fail', 'label', 'Status is ' || v_k.status);
  else
    v_health := v_health - 70;
    v_verdict := 'blocked';
    v_checks := v_checks || jsonb_build_object('code', 'status', 'level', 'fail', 'label', 'Status is ' || v_k.status);
  end if;

  -- Check 2: schedule window
  if v_k.starts_at > now() then
    v_health := v_health - 30;
    v_verdict := case when v_verdict = 'delivering' then 'pending' else v_verdict end;
    v_checks := v_checks || jsonb_build_object('code', 'schedule', 'level', 'warn', 'label', 'Scheduled to start later');
  elsif v_k.ends_at is not null and v_k.ends_at <= now() then
    v_health := v_health - 60;
    v_verdict := 'blocked';
    v_checks := v_checks || jsonb_build_object('code', 'schedule', 'level', 'fail', 'label', 'Campaign schedule has ended');
  else
    v_checks := v_checks || jsonb_build_object('code', 'schedule', 'level', 'pass', 'label', 'Inside active schedule window');
  end if;

  -- Check 3: wallet & budget solvency
  if not v_k.is_house_ad and (v_balance <= 0 or v_remaining <= 0) then
    v_health := v_health - 60;
    v_verdict := 'blocked';
    v_checks := v_checks || jsonb_build_object('code', 'budget', 'level', 'fail', 'label', 'Wallet balance or total budget exhausted');
    v_recs := v_recs || to_jsonb('Top up your ad wallet or raise total budget to resume delivery.'::text);
  elsif not v_k.is_house_ad and v_k.daily_budget > 0 and v_spend_today >= v_k.daily_budget then
    v_health := v_health - 25;
    v_verdict := case when v_verdict = 'delivering' then 'limited' else v_verdict end;
    v_checks := v_checks || jsonb_build_object('code', 'budget', 'level', 'warn', 'label', 'Daily spend cap reached for today');
    v_recs := v_recs || to_jsonb('Switch pacing to Even or increase daily cap to stay visible all evening.'::text);
  else
    v_checks := v_checks || jsonb_build_object('code', 'budget', 'level', 'pass', 'label', 'Wallet and budget funded');
  end if;

  -- Check 4: enabled creatives
  if v_enabled_cnt = 0 then
    v_health := v_health - 55;
    v_verdict := 'blocked';
    v_checks := v_checks || jsonb_build_object('code', 'creatives', 'level', 'fail', 'label', 'No enabled creatives in this campaign');
  else
    v_checks := v_checks || jsonb_build_object('code', 'creatives', 'level', 'pass', 'label', v_enabled_cnt::text || ' enabled creative(s)');
  end if;

  -- Check 5: article & multi-placement coverage
  if v_k.auto_placements or cardinality(v_places) >= 3 then
    v_checks := v_checks || jsonb_build_object('code', 'placements', 'level', 'pass', 'label', 'Multi-placement coverage active');
  elsif not ('article' = any(v_places)) then
    v_health := v_health - 12;
    v_checks := v_checks || jsonb_build_object('code', 'placements', 'level', 'warn', 'label', 'Not targeting article slots directly');
    v_recs := v_recs || to_jsonb('Enable Advantage+ Smart Placements to reach Article, Feed, Shop, Sidebar, and Search slots.'::text);
  else
    v_checks := v_checks || jsonb_build_object('code', 'placements', 'level', 'pass', 'label', 'Article placement enabled');
  end if;

  -- Check 6: targeting narrowness
  if cardinality(v_k.target_cities) > 0 and cardinality(v_k.target_topics) > 0 and v_k.target_language <> 'any' then
    v_health := v_health - 15;
    v_verdict := case when v_verdict = 'delivering' then 'limited' else v_verdict end;
    v_checks := v_checks || jsonb_build_object('code', 'targeting', 'level', 'warn', 'label', 'Narrow intersection of city + topic + language');
    v_recs := v_recs || to_jsonb('Set language to Any (Bangla + English) or broaden tags for higher fill rate.'::text);
  else
    v_checks := v_checks || jsonb_build_object('code', 'targeting', 'level', 'pass', 'label', 'Healthy audience targeting breadth');
  end if;

  -- Check 7: daypart
  if not v_daypart_ok then
    v_health := v_health - 10;
    v_verdict := case when v_verdict = 'delivering' then 'limited' else v_verdict end;
    v_checks := v_checks || jsonb_build_object('code', 'daypart', 'level', 'warn', 'label', 'Outside scheduled Dhaka daypart hours right now');
  end if;

  -- Check 8: creative artwork boost
  if not v_has_images then
    v_health := v_health - 8;
    v_recs := v_recs || to_jsonb('Add a sharp ImgBB banner/card image to boost Quality Score by +10 points and CTR.'::text);
  end if;

  v_pctr := bsdc.ad_bayesian_pctr(v_imps_24h, v_clicks_24h, 'feed');
  v_ecpm := case
    when v_k.pricing = 'cpm' then v_k.bid
    else round(v_k.bid * v_pctr * 1000)::integer
  end;

  return jsonb_build_object(
    'campaign_id', v_k.id,
    'health_score', greatest(0, least(100, v_health)),
    'status_verdict', v_verdict,
    'objective', v_k.objective,
    'bidding_strategy', v_k.bidding_strategy,
    'pacing_mode', v_k.pacing_mode,
    'pacing_multiplier', round(v_pacing_mult, 3),
    'auto_placements', v_k.auto_placements,
    'freq_cap_daily', v_k.freq_cap_daily,
    'ab_rotation', v_k.ab_rotation,
    'daypart_hours', v_k.daypart_hours,
    'utm_campaign', v_k.utm_campaign,
    'target_language', v_k.target_language,
    'target_cities', v_k.target_cities,
    'target_topics', v_k.target_topics,
    'covered_placements', v_places,
    'covered_platforms', v_platforms,
    'enabled_creatives', v_enabled_cnt,
    'total_creatives', v_total_cnt,
    'avg_quality_score', v_avg_quality,
    'predicted_ctr_bps', round(v_pctr * 10000)::integer,
    'effective_ecpm_poisha', v_ecpm,
    'wallet_balance_poisha', v_balance,
    'budget_remaining_poisha', v_remaining,
    'spend_today_poisha', v_spend_today,
    'impressions_24h', v_imps_24h,
    'clicks_24h', v_clicks_24h,
    'hides_total', v_hides_total,
    'spam_rejections_24h', v_rejects_24h,
    'checks', v_checks,
    'recommendations', v_recs
  );
end;
$$;

revoke all on function public.ad_delivery_diagnostics(uuid) from public, anon;
grant execute on function public.ad_delivery_diagnostics(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. Live Advertiser Campaign Optimization Settings RPC (owner or staff)
-- ---------------------------------------------------------------------------
create or replace function public.ad_update_campaign_settings(
  p_campaign_id uuid,
  p             jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid           text := bsdc.mk_require_uid();
  v_k             public.ad_campaigns%rowtype;
  v_objective     text;
  v_bidding       text;
  v_pacing        text;
  v_auto_place    boolean;
  v_freq_cap      integer;
  v_ab_rotation   text;
  v_language      text;
  v_utm           text;
  v_cities        text[];
  v_topics        text[];
  v_daypart_hrs   integer[];
  v_add_places    bsdc_ad_placement[];
begin
  select * into v_k from public.ad_campaigns where id = p_campaign_id for update;
  if not found or (v_k.owner_uid <> v_uid and not bsdc.is_staff()) then
    raise exception 'No such campaign' using errcode = 'P0002';
  end if;
  if v_k.status in ('completed', 'rejected') and not bsdc.is_staff() then
    raise exception 'Finished or rejected campaigns cannot be modified' using errcode = '22023';
  end if;

  v_objective := case when p ? 'objective' then btrim(coalesce(p->>'objective', '')) else v_k.objective end;
  v_bidding := case when p ? 'bidding_strategy' then btrim(coalesce(p->>'bidding_strategy', '')) else v_k.bidding_strategy end;
  v_pacing := case when p ? 'pacing_mode' then btrim(coalesce(p->>'pacing_mode', '')) else v_k.pacing_mode end;
  v_auto_place := case when p ? 'auto_placements' then coalesce((p->>'auto_placements')::boolean, false) else v_k.auto_placements end;
  v_freq_cap := case when p ? 'freq_cap_daily' then (p->>'freq_cap_daily')::integer else v_k.freq_cap_daily end;
  v_ab_rotation := case when p ? 'ab_rotation' then btrim(coalesce(p->>'ab_rotation', '')) else v_k.ab_rotation end;
  v_language := case when p ? 'target_language' then lower(btrim(coalesce(p->>'target_language', ''))) else v_k.target_language end;
  v_utm := case when p ? 'utm_campaign' then btrim(coalesce(p->>'utm_campaign', '')) else v_k.utm_campaign end;

  if v_objective not in ('awareness', 'traffic', 'engagement', 'conversions', 'app_installs') then
    raise exception 'Choose a valid campaign objective' using errcode = '22023';
  end if;
  if v_bidding not in ('manual', 'auto_ecpm', 'maximize_clicks', 'target_cpc') then
    raise exception 'Choose a valid bidding strategy' using errcode = '22023';
  end if;
  if v_pacing not in ('even', 'accelerated') then
    raise exception 'Choose even or accelerated pacing' using errcode = '22023';
  end if;
  if v_freq_cap is null or v_freq_cap not between 1 and 50 then
    raise exception 'Daily frequency cap must be between 1 and 50' using errcode = '22023';
  end if;
  if v_ab_rotation not in ('bandit', 'even', 'weighted') then
    raise exception 'Choose a valid A/B rotation mode' using errcode = '22023';
  end if;
  if v_language not in ('any', 'bn', 'en') then
    raise exception 'Language must be any, bn, or en' using errcode = '22023';
  end if;
  if v_utm <> '' and (char_length(v_utm) > 64 or v_utm !~ '^[a-zA-Z0-9_-]+$') then
    raise exception 'Invalid UTM campaign tag' using errcode = '22023';
  end if;

  if p ? 'target_cities' and jsonb_typeof(p->'target_cities') = 'array' then
    select coalesce(array_agg(distinct left(btrim(val), 48)), '{}') into v_cities
      from (select val from jsonb_array_elements_text(p->'target_cities') as val where btrim(val) <> '' limit 15) s;
  else
    v_cities := v_k.target_cities;
  end if;

  if p ? 'target_topics' and jsonb_typeof(p->'target_topics') = 'array' then
    select coalesce(array_agg(distinct left(btrim(val), 48)), '{}') into v_topics
      from (select val from jsonb_array_elements_text(p->'target_topics') as val where btrim(val) <> '' limit 20) s;
  else
    v_topics := v_k.target_topics;
  end if;

  if p ? 'daypart_hours' and jsonb_typeof(p->'daypart_hours') = 'array' then
    select coalesce(array_agg(distinct h order by h), '{}'::integer[]) into v_daypart_hrs
      from (
        select (x)::integer as h
          from jsonb_array_elements_text(p->'daypart_hours') as x
         where x ~ '^[0-9]{1,2}$' and (x)::integer between 0 and 23
      ) s;
  else
    v_daypart_hrs := v_k.daypart_hours;
  end if;

  update public.ad_campaigns
     set objective        = v_objective,
         bidding_strategy = v_bidding,
         pacing_mode      = v_pacing,
         auto_placements  = v_auto_place,
         freq_cap_daily   = v_freq_cap,
         ab_rotation      = v_ab_rotation,
         target_language  = v_language,
         target_cities    = v_cities,
         target_topics    = v_topics,
         daypart_hours    = v_daypart_hrs,
         utm_campaign     = v_utm
   where id = v_k.id;

  if p ? 'additional_placements' and jsonb_typeof(p->'additional_placements') = 'array' then
    select coalesce(array_agg(distinct val::bsdc_ad_placement), '{}'::bsdc_ad_placement[])
      into v_add_places
      from (
        select lower(btrim(x)) as val
          from jsonb_array_elements_text(p->'additional_placements') as x
         where lower(btrim(x)) in ('feed', 'sidebar', 'shop', 'search', 'article')
      ) s;
    update public.ad_creatives
       set additional_placements = array_remove(v_add_places, placement)
     where campaign_id = v_k.id;
  end if;

  perform bsdc.audit('campaign.settings_update', v_k.id::text, jsonb_build_object(
    'actor', v_uid, 'auto_placements', v_auto_place, 'pacing_mode', v_pacing,
    'bidding_strategy', v_bidding, 'freq_cap_daily', v_freq_cap
  ));

  return jsonb_build_object(
    'campaign_id', v_k.id,
    'objective', v_objective,
    'bidding_strategy', v_bidding,
    'pacing_mode', v_pacing,
    'auto_placements', v_auto_place,
    'freq_cap_daily', v_freq_cap,
    'ab_rotation', v_ab_rotation,
    'target_language', v_language,
    'target_cities', v_cities,
    'target_topics', v_topics,
    'daypart_hours', v_daypart_hrs,
    'utm_campaign', v_utm
  );
end;
$$;

revoke all on function public.ad_update_campaign_settings(uuid, jsonb) from public, anon;
grant execute on function public.ad_update_campaign_settings(uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. Live Auction Forecaster & Audience Reach Estimator RPC (read-only)
--     Returns aggregated estimates only (never exposes competitor identities).
-- ---------------------------------------------------------------------------
create or replace function public.ad_estimate_reach(
  p_placement       text    default 'feed',
  p_auto_placements boolean default true,
  p_platforms       text[]  default array['web', 'android']::text[],
  p_language        text    default 'any',
  p_cities          text[]  default '{}',
  p_topics          text[]  default '{}',
  p_pricing         text    default 'cpc',
  p_bid             integer default 200,
  p_daily_budget    integer default 10000
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid             text := bsdc.mk_require_uid();
  v_place           bsdc_ad_placement;
  v_active_members  integer;
  v_comp_count      integer;
  v_median_ecpm     integer;
  v_pctr            numeric;
  v_bid_ecpm        integer;
  v_breadth         numeric := 1.0;
  v_win_rate        integer;
  v_pool_imps       integer;
  v_budget_imps     integer;
  v_est_imps_low    integer;
  v_est_imps_high   integer;
  v_est_clicks_low  integer;
  v_est_clicks_high integer;
  v_competition     text;
  v_audience_band   text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_place := case
    when lower(coalesce(p_placement, 'feed')) in ('feed', 'sidebar', 'shop', 'search', 'article')
      then lower(p_placement)::bsdc_ad_placement
    else 'feed'::bsdc_ad_placement
  end;

  select greatest(120, count(*)::integer) into v_active_members
    from public.profiles where status = 'active';

  select
    count(distinct k.id)::integer,
    coalesce(
      round(percentile_cont(0.5) within group (order by
        case when k.pricing = 'cpm' then k.bid::numeric else k.bid::numeric * 16.0 end
      ))::integer,
      2400
    )
    into v_comp_count, v_median_ecpm
    from public.ad_campaigns k
    join public.ad_creatives c on c.campaign_id = k.id and c.is_enabled
   where k.status = 'active'
     and not k.is_house_ad
     and k.starts_at <= now()
     and (k.ends_at is null or k.ends_at > now());

  -- Placement multiplier
  v_breadth := v_breadth * case
    when coalesce(p_auto_placements, false) then 2.65
    when v_place = 'feed'    then 1.35
    when v_place = 'article' then 1.15
    when v_place = 'shop'    then 0.90
    when v_place = 'search'  then 0.75
    else 0.85
  end;

  -- Platform multiplier
  if coalesce(cardinality(p_platforms), 0) = 1 then
    v_breadth := v_breadth * 0.58;
  end if;

  -- Language / city / topic narrowing factors
  if lower(coalesce(p_language, 'any')) in ('bn', 'en') then
    v_breadth := v_breadth * 0.68;
  end if;
  if coalesce(cardinality(p_cities), 0) > 0 then
    v_breadth := v_breadth * least(0.92, 0.28 + cardinality(p_cities) * 0.14);
  end if;
  if coalesce(cardinality(p_topics), 0) > 0 then
    v_breadth := v_breadth * least(0.95, 0.30 + cardinality(p_topics) * 0.10);
  end if;

  v_pctr := bsdc.ad_bayesian_pctr(0, 0, v_place);
  v_bid_ecpm := case
    when lower(coalesce(p_pricing, 'cpc')) = 'cpm' then greatest(100, coalesce(p_bid, 200))
    else greatest(100, round(coalesce(p_bid, 200)::numeric * v_pctr * 1000.0)::integer)
  end;

  v_win_rate := least(96, greatest(14, round((v_bid_ecpm::numeric / greatest(400, v_median_ecpm)::numeric) * 62.0)::integer));
  v_pool_imps := greatest(60, round(v_active_members * 4.5 * v_breadth * (v_win_rate::numeric / 100.0))::integer);

  v_budget_imps := case
    when coalesce(p_daily_budget, 0) <= 0 then v_pool_imps
    when lower(coalesce(p_pricing, 'cpc')) = 'cpm'
      then greatest(100, round((p_daily_budget::numeric / greatest(100, coalesce(p_bid, 200))::numeric) * 1000.0)::integer)
    else
      greatest(100, round((p_daily_budget::numeric / greatest(100, coalesce(p_bid, 200))::numeric) / greatest(0.005, v_pctr))::integer)
  end;

  v_est_imps_low := greatest(40, round(least(v_pool_imps, v_budget_imps) * 0.72)::integer);
  v_est_imps_high := greatest(v_est_imps_low + 25, round(least(v_pool_imps, v_budget_imps) * 1.28)::integer);
  v_est_clicks_low := greatest(1, round(v_est_imps_low * v_pctr * 0.75)::integer);
  v_est_clicks_high := greatest(v_est_clicks_low + 2, round(v_est_imps_high * v_pctr * 1.25)::integer);

  v_competition := case
    when v_comp_count >= 10 then 'high'
    when v_comp_count >= 4 then 'medium'
    else 'low'
  end;

  v_audience_band := case
    when v_breadth < 0.35 then 'narrow'
    when v_breadth > 1.80 then 'broad'
    else 'balanced'
  end;

  return jsonb_build_object(
    'audience_band', v_audience_band,
    'competition', v_competition,
    'active_competitors', v_comp_count,
    'win_rate_pct', v_win_rate,
    'predicted_ctr_bps', round(v_pctr * 10000)::integer,
    'your_ecpm_poisha', v_bid_ecpm,
    'median_ecpm_poisha', v_median_ecpm,
    'recommended_bid_min_poisha', greatest(100, round(
      case when lower(coalesce(p_pricing, 'cpc')) = 'cpm' then v_median_ecpm * 0.80
           else (v_median_ecpm * 0.80) / greatest(8.0, v_pctr * 1000.0) end
    )::integer),
    'recommended_bid_max_poisha', greatest(200, round(
      case when lower(coalesce(p_pricing, 'cpc')) = 'cpm' then v_median_ecpm * 1.35
           else (v_median_ecpm * 1.35) / greatest(8.0, v_pctr * 1000.0) end
    )::integer),
    'est_daily_impressions_low', v_est_imps_low,
    'est_daily_impressions_high', v_est_imps_high,
    'est_daily_clicks_low', v_est_clicks_low,
    'est_daily_clicks_high', v_est_clicks_high
  );
end;
$$;

revoke all on function public.ad_estimate_reach(
  text, boolean, text[], text, text[], text[], text, integer, integer
) from public, anon;
grant execute on function public.ad_estimate_reach(
  text, boolean, text[], text, text[], text[], text, integer, integer
) to authenticated, service_role;
