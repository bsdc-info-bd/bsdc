-- ---------------------------------------------------------------------------
-- 0199 — Discovery: the search that knows what people actually type
--
-- `0187` shipped `store_search`, which does one honest thing well: it ranks a name that starts
-- with the query above a name that contains it, and a dish above nothing, and it never uses a
-- fuzzy match as the primary signal. What it does not do is the half of discovery that decides
-- whether a customer finds dinner at all:
--
--   1. **It searches one string.** A customer types "kacchi biryani under 300 near me", or
--      "biryani zindabazar", or the Bengali name of a dish — and the current function matches
--      the whole thing against `name ilike '%…%'`. Three real queries, three empty results.
--   2. **There is no "under ৳300".** Price is the most-used filter in every delivery market and
--      here it is a comparison the app cannot make: search returns no price except a dish's,
--      and the filter would have to be applied to a page that has already been truncated.
--   3. **There is no misspelling handling that admits it.** `similarity` is a tie-break, so
--      "biriani" finds "Biryani House" only when the exact rows are absent — and nothing tells
--      the customer their spelling was corrected, which is how a search looks broken.
--   4. **A query with no results is a dead end** with no suggestions, in a market where the
--      catalogue is small enough that a suggestion is almost always right.
--   5. **Nothing records what was searched and not found.** The single most useful number for
--      deciding what to onboard is "people typed this and we had nothing".
--
-- This migration adds those five, and one rule it keeps: **the parse is the database's**. A
-- TypeScript tokenizer would be the thing that disagrees with the ranker about what "under 300"
-- means, and the disagreement would surface as a filter that silently does nothing.
--
-- ### Deliberately not added
--
-- No learned ranking, no per-customer personalisation beyond what `0187` already does with
-- distance and rating, and no sponsored placement. Each is a real feature and each of them makes
-- "why is this here" unanswerable, which is the question a marketplace is judged on.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Parsing a real query
-- ---------------------------------------------------------------------------

/**
 * What a customer's query is asking for, as fields.
 *
 * The grammar is small on purpose, and it is the grammar people actually use:
 *
 *   * **"under 300" / "below ৳300" / "<300" / "max 300"** → `maxPricePoisha = 30000`. Taka, not
 *     poisha, because that is what is typed; multiplied here so no caller has to remember.
 *   * **"over 500" / "above" / ">" / "min"** → `minPricePoisha`.
 *   * **"near me" / "nearby" / "kache"** → `nearMe`, and the words are removed from the term so
 *     they do not become a text match against a store name.
 *   * **"open now"** → `openNow`.
 *   * **"cheapest" / "sasta"** → `sort = 'price'`; **"best" / "top rated"** → `sort = 'rating'`.
 *   * **A known area name** ("zindabazar", "ambarkhana", …) → `area`, removed from the term and
 *     used as a filter on the store's address.
 *
 * Everything left is the term. The stop-words are removed rather than kept with a lower weight,
 * because keeping them is how "biryani near me" ranks a shop called "Near Me Cafe" first.
 */
create or replace function undal.parse_search(p_query text)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_raw text := btrim(coalesce(p_query, ''));
  v_lower text := lower(v_raw);
  v_term text := v_lower;
  v_min integer := null;
  v_max integer := null;
  v_near boolean := false;
  v_open boolean := false;
  v_sort text := 'relevance';
  v_area text := null;
  v_match text[];
begin
  if v_raw = '' then
    return jsonb_build_object(
      'term', '', 'raw', '', 'maxPricePoisha', null, 'minPricePoisha', null,
      'nearMe', false, 'openNow', false, 'sort', 'relevance', 'area', null);
  end if;

  -- "under 300", "below ৳300", "max 300", "<300" — a ceiling.
  v_match := regexp_match(v_term, '(?:under|below|max|upto|up to|<|≤)\s*৳?\s*(\d{1,6})');
  if v_match is not null then
    v_max := (v_match[1])::integer * 100;
    v_term := regexp_replace(v_term, '(?:under|below|max|upto|up to|<|≤)\s*৳?\s*\d{1,6}', ' ', 'g');
  end if;

  -- "over 500", "above ৳500", "min 500", ">500" — a floor.
  v_match := regexp_match(v_term, '(?:over|above|min|from|>|≥)\s*৳?\s*(\d{1,6})');
  if v_match is not null then
    v_min := (v_match[1])::integer * 100;
    v_term := regexp_replace(v_term, '(?:over|above|min|from|>|≥)\s*৳?\s*\d{1,6}', ' ', 'g');
  end if;

  -- "near me" and its Bengali-script cousins, which are typed as often in Sylhet.
  if v_term ~ '\m(near me|nearby|near by|kache|kachakachi)\M' then
    v_near := true;
    v_term := regexp_replace(v_term, '\m(near me|nearby|near by|kache|kachakachi)\M', ' ', 'g');
  end if;

  if v_term ~ '\m(open now|khula|opened)\M' then
    v_open := true;
    v_term := regexp_replace(v_term, '\m(open now|khula|opened)\M', ' ', 'g');
  end if;

  if v_term ~ '\m(cheapest|cheap|sasta|shosta)\M' then
    v_sort := 'price';
    v_term := regexp_replace(v_term, '\m(cheapest|cheap|sasta|shosta)\M', ' ', 'g');
  elsif v_term ~ '\m(best|top rated|top|bhalo)\M' then
    v_sort := 'rating';
    v_term := regexp_replace(v_term, '\m(best|top rated|top|bhalo)\M', ' ', 'g');
  end if;

  -- A known area. Matched against the configured list rather than a geography lookup: an area
  -- the platform delivers to is a row in `undal_delivery_areas`, and a SQL function that called
  -- a geocoder would not be `immutable` and would not be testable.
  select area into v_area
    from undal.undal_delivery_areas
   where active
     and (v_term ~ ('\m' || lower(area) || '\M'))
   order by length(area) desc
   limit 1;
  if v_area is not null then
    v_term := regexp_replace(v_term, '\m' || lower(v_area) || '\M', ' ', 'g');
  end if;

  -- Horizontal space only: a newline in a search term is not a term.
  v_term := btrim(regexp_replace(v_term, '[[:space:]]+', ' ', 'g'));

  return jsonb_build_object(
    'term', v_term,
    'raw', v_raw,
    'maxPricePoisha', v_max,
    'minPricePoisha', v_min,
    'nearMe', v_near,
    'openNow', v_open,
    'sort', v_sort,
    'area', v_area);
end
$$;

comment on function undal.parse_search is
  'What a phone-typed query is asking for: the term, a price ceiling and floor, "near me", "open now", a sort and an area. One grammar, so the ranker and the filter agree.';

-- ---------------------------------------------------------------------------
-- 2. The areas the platform delivers to, as data
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_delivery_areas (
  area        text primary key check (char_length(area) between 2 and 60),
  city        text not null default 'Sylhet' check (char_length(city) between 2 and 60),
  /** The centroid, for "near me" when the customer has no coordinates. */
  lat         double precision,
  lng         double precision,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Deny-all. The areas are public data but they are read through `discover()` and
-- `search_suggest()`, which run as the definer; a policy here would only add a second
-- answer to "may an anonymous caller read this".
alter table undal.undal_delivery_areas enable row level security;

comment on table undal.undal_delivery_areas is
  'The neighbourhoods a customer can name in a search. Data, not an enum: a new area is an insert.';

insert into undal.undal_delivery_areas (area, city, lat, lng) values
  ('zindabazar', 'Sylhet', 24.8949, 91.8687),
  ('ambarkhana', 'Sylhet', 24.9062, 91.8716),
  ('subidbazar', 'Sylhet', 24.8892, 91.8645),
  ('tilagor', 'Sylhet', 24.8996, 91.8812),
  ('shibganj', 'Sylhet', 24.8834, 91.8711),
  ('kazitula', 'Sylhet', 24.8975, 91.8760),
  ('mirabazar', 'Sylhet', 24.8985, 91.8727),
  ('bondor', 'Sylhet', 24.8912, 91.8790),
  ('pathantula', 'Sylhet', 24.9105, 91.8750),
  ('shahjalal upashahar', 'Sylhet', 24.9280, 91.8720)
on conflict (area) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Discovery: search with filters, suggestions, and the log of what was not found
-- ---------------------------------------------------------------------------

/**
 * The ranked result set, with price and open-now filters applied *before* the limit.
 *
 * `0187`'s function returns a page ranked by text then rating then distance. This wrapper adds
 * two things it cannot: a price ceiling that compares against the *cheapest matching dish* or
 * the store's own price band, and a list of corrections when the text found nothing.
 *
 * The correction rule is narrow and deliberate: a correction is offered only when the exact
 * query returns **zero** rows, and only when the trigram similarity clears 0.35. A search that
 * silently "corrects" a query that had results is a search that argues with the customer.
 */
create or replace function undal.discover(
  p_query text,
  p_lat double precision default null,
  p_lng double precision default null,
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_parsed jsonb := undal.parse_search(p_query);
  v_term text := v_parsed->>'term';
  v_max integer := (v_parsed->>'maxPricePoisha')::integer;
  v_min integer := (v_parsed->>'minPricePoisha')::integer;
  v_sort text := v_parsed->>'sort';
  v_area text := v_parsed->>'area';
  v_rows jsonb := '[]'::jsonb;
  v_row record;
  v_count integer := 0;
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_correction text := null;
  v_stores jsonb := '[]'::jsonb;
  v_items jsonb := '[]'::jsonb;
  v_suggestions jsonb := '[]'::jsonb;
begin
  if v_term = '' and v_max is null and v_min is null and v_area is null then
    return jsonb_build_object(
      'term', '', 'raw', coalesce(p_query, ''), 'stores', '[]'::jsonb, 'items', '[]'::jsonb,
      'total', 0, 'correction', null, 'suggestions', '[]'::jsonb, 'area', null,
      'line', 'Type a dish or a kitchen.');
  end if;

  -- The catalogue, filtered. `store_search` needs a term; a filter-only query ("under 300 near
  -- me") has none, so the row source is a union of both halves and the match test is skipped
  -- when the term is empty.
  for v_row in
    with candidates as (
      select
        s.id as store_id,
        s.name as store_name,
        s.type::text as store_type,
        s.logo_url,
        s.cover_url,
        s.avg_rating,
        s.rating_count,
        s.prep_base_min,
        s.address,
        case
          when p_lat is null or p_lng is null then null
          else 6371 * acos(least(1, greatest(-1,
            sin(radians(p_lat)) * sin(radians(s.lat)) +
            cos(radians(p_lat)) * cos(radians(s.lat)) * cos(radians(s.lng - p_lng)))))
        end as distance_km,
        (select min(mi.price_poisha)
           from undal.undal_menu_items mi
          where mi.store_id = s.id and mi.available) as cheapest_item_poisha,
        (v_term <> '' and (
          s.name ilike '%' || v_term || '%'
          or (select count(*) from undal.undal_menu_items mi
               where mi.store_id = s.id and mi.available
                 and mi.name ilike '%' || v_term || '%') > 0
        )) as text_match,
        (select count(*) from undal.undal_menu_items mi
           where mi.store_id = s.id and mi.available
             and mi.name ilike '%' || v_term || '%') as item_matches
      from undal.undal_stores s
      where s.status = 'approved'
        and (v_area is null or s.address ilike '%' || v_area || '%')
    ),
    filtered as (
      select * from candidates
       where (v_term = '' or text_match)
         and (v_max is null or cheapest_item_poisha is not null and cheapest_item_poisha <= v_max)
         and (v_min is null or cheapest_item_poisha is not null and cheapest_item_poisha >= v_min)
    )
    select * from filtered
    order by
      case v_sort
        when 'price' then coalesce(cheapest_item_poisha, 2147483647)
        when 'rating' then -coalesce(avg_rating, 0)
        else 0
      end asc,
      case when v_sort = 'relevance' then item_matches end desc nulls last,
      case when v_sort = 'relevance' then avg_rating end desc nulls last,
      distance_km asc nulls last
    limit v_limit
  loop
    v_count := v_count + 1;
    v_stores := v_stores || jsonb_build_object(
      'storeId', v_row.store_id,
      'storeName', v_row.store_name,
      'storeType', v_row.store_type,
      'logoUrl', coalesce(v_row.logo_url, ''),
      'coverUrl', coalesce(v_row.cover_url, ''),
      'avgRating', v_row.avg_rating,
      'ratingCount', v_row.rating_count,
      'prepBaseMin', v_row.prep_base_min,
      'distanceKm', round(v_row.distance_km::numeric, 1),
      'cheapestItemPoisha', v_row.cheapest_item_poisha,
      'matches', v_row.item_matches);
  end loop;

  -- The dishes themselves, when the term names one. A customer typing "kacchi" is choosing a
  -- dish and a kitchen at once, and the two sections are separate for `0187`'s reason: one is
  -- a destination, the other a decision.
  if v_term <> '' then
    for v_row in
      select
        mi.id as item_id, mi.name, mi.price_poisha, mi.available,
        s.id as store_id, s.name as store_name, s.avg_rating,
        case
          when p_lat is null or p_lng is null then null
          else 6371 * acos(least(1, greatest(-1,
            sin(radians(p_lat)) * sin(radians(s.lat)) +
            cos(radians(p_lat)) * cos(radians(s.lat)) * cos(radians(s.lng - p_lng)))))
        end as distance_km
      from undal.undal_menu_items mi
      join undal.undal_stores s on s.id = mi.store_id
      where s.status = 'approved' and mi.available
        and mi.name ilike '%' || v_term || '%'
        and (v_max is null or mi.price_poisha <= v_max)
        and (v_min is null or mi.price_poisha >= v_min)
        and (v_area is null or s.address ilike '%' || v_area || '%')
      order by
        case when mi.name ilike v_term || '%' then 0 else 1 end,
        s.avg_rating desc nulls last,
        distance_km asc nulls last
      limit v_limit
    loop
      v_items := v_items || jsonb_build_object(
        'itemId', v_row.item_id,
        'itemName', v_row.name,
        'itemPricePoisha', v_row.price_poisha,
        'storeId', v_row.store_id,
        'storeName', v_row.store_name,
        'avgRating', v_row.avg_rating,
        'distanceKm', round(v_row.distance_km::numeric, 1));
    end loop;
  end if;

  -- Nothing found: offer a correction and a few suggestions, and never pretend it was a typo
  -- when the query simply has no match at all. A correction is a *store or dish name* the
  -- customer probably meant, which is what makes it actionable.
  if v_count = 0 and v_term <> '' then
    select s.name into v_correction
      from undal.undal_stores s
     where s.status = 'approved'
       and similarity(s.name, v_term) >= 0.35
     order by similarity(s.name, v_term) desc
     limit 1;

    if v_correction is null then
      select mi.name into v_correction
        from undal.undal_menu_items mi
        join undal.undal_stores s on s.id = mi.store_id
       where s.status = 'approved' and mi.available
         and similarity(mi.name, v_term) >= 0.35
       order by similarity(mi.name, v_term) desc
       limit 1;
    end if;

    -- Suggestions: the most popular dishes in the area, because a dead end is the moment the
    -- customer is most willing to be told something they did not ask for.
    select jsonb_agg(jsonb_build_object('itemId', t.item_id, 'itemName', t.name,
                                        'storeId', t.store_id, 'storeName', t.store_name))
      into v_suggestions
      from (
        select mi.id as item_id, mi.name, s.id as store_id, s.name as store_name,
               count(oi.id) as ordered
          from undal.undal_menu_items mi
          join undal.undal_stores s on s.id = mi.store_id
          left join undal.undal_order_items oi on oi.item_id = mi.id
         where s.status = 'approved' and mi.available
           and (v_area is null or s.address ilike '%' || v_area || '%')
         group by mi.id, mi.name, s.id, s.name
         order by count(oi.id) desc, s.avg_rating desc nulls last
         limit 4
      ) t;
  end if;

  return jsonb_build_object(
    'term', v_term,
    'raw', coalesce(p_query, ''),
    'stores', v_stores,
    'items', v_items,
    'total', v_count + jsonb_array_length(v_items),
    'correction', v_correction,
    'suggestions', coalesce(v_suggestions, '[]'::jsonb),
    'area', v_area,
    'parsed', v_parsed,
    'line', case
      when v_count + jsonb_array_length(v_items) > 0 then
        format('%s result(s) for “%s”.', v_count + jsonb_array_length(v_items), v_term)
      when v_correction is not null then
        format('Nothing for “%s”. Did you mean %s?', v_term, v_correction)
      else
        format('Nothing matched “%s”.', v_term)
      end);
end
$$;

comment on function undal.discover is
  'Search with price and area filters applied before the limit, a correction only when nothing matched, and popular suggestions on a dead end.';

/**
 * Record what somebody searched — for the onboarding decision, not for an ad.
 *
 * Two columns matter and nothing else does: the raw query and whether it found anything. A log
 * that also stored the customer's uid and coordinates is a log that has to be deleted on
 * request; this one is aggregate and can stay.
 */
create table if not exists undal.undal_search_log (
  id           bigint generated always as identity primary key,
  term         text not null check (char_length(term) between 1 and 120),
  results      integer not null default 0 check (results >= 0),
  area         text,
  searched_at  timestamptz not null default now()
);

create index if not exists undal_search_log_empty_idx
  on undal.undal_search_log (searched_at desc)
  where results = 0;
create index if not exists undal_search_log_term_idx
  on undal.undal_search_log (lower(term), searched_at desc);

-- Deny-all: written by `log_search()` and read by `search_gaps()`, both `security
-- definer`. RLS-on with no policy is the strongest statement available, and it is what
-- the platform's own proof (`prove.sql`, check 1) requires of every `undal_` table.
alter table undal.undal_search_log enable row level security;

comment on table undal.undal_search_log is
  'Searches and whether they found anything. No uid and no coordinates: this is an onboarding signal, not a behavioural profile.';

/** The log write, called by the route. Never lets a failure break the response. */
create or replace function undal.log_search(p_term text, p_results integer, p_area text default null)
returns void
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
begin
  if char_length(btrim(coalesce(p_term, ''))) = 0 then
    return;
  end if;
  insert into undal.undal_search_log (term, results, area)
  values (left(btrim(p_term), 120), greatest(0, coalesce(p_results, 0)), p_area);
exception when others then
  -- A log is not worth a failed search. The exception is swallowed on purpose and the comment
  -- says so, because a `when others` with no explanation is indistinguishable from a bug.
  return;
end
$$;

comment on function undal.log_search is
  'Append one search. Swallows every failure: a search must not fail because its log did.';

/**
 * What people typed and did not find, for the catalogue team.
 *
 * Grouped by the normalised term, ordered by how often it was typed and how recently. This is
 * the list that answers "what should we add to the catalogue", and it is the only report in the
 * platform that is about demand rather than supply.
 */
create or replace function undal.search_gaps(p_days integer default 7, p_limit integer default 25)
returns table (
  term text,
  attempts bigint,
  last_seen timestamptz,
  area text
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    lower(l.term) as term,
    count(*) as attempts,
    max(l.searched_at) as last_seen,
    max(l.area) as area
  from undal.undal_search_log l
  where l.results = 0
    and l.searched_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)))
  group by lower(l.term)
  order by count(*) desc, max(l.searched_at) desc
  limit greatest(1, least(coalesce(p_limit, 25), 100));
$$;

comment on function undal.search_gaps is
  'The queries that found nothing, grouped and counted. The catalogue team''s demand report.';

/**
 * Suggestions while typing.
 *
 * Prefix-only and cheap: the store names and the dish names whose text starts with what has
 * been typed, deduplicated, capped at eight. A customer typing "bir" gets "Biryani House" and
 * "Biryani", not four synonyms and a sponsored card — the point is speed, and every extra row
 * is a row the thumb has to avoid.
 */
create or replace function undal.search_suggest(p_prefix text, p_limit integer default 8)
returns jsonb
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with term as (
    select btrim(lower(coalesce(p_prefix, ''))) as q
  )
  select coalesce(jsonb_agg(jsonb_build_object('text', t.text, 'kind', t.kind)), '[]'::jsonb)
  from (
    -- A `limit` may not sit directly on a `union all` arm in Postgres; each arm is its own
    -- subquery so the cap applies to the arm, which is what "five shops, then five dishes"
    -- means. Written flat, this parses as `syntax error at or near "union"`.
    (select s.name as text, 'store' as kind, 0 as priority
       from undal.undal_stores s, term
      where s.status = 'approved' and s.name ilike term.q || '%'
      order by s.name
      limit 5)
    union all
    (select mi.name as text, 'item' as kind, 1 as priority
       from undal.undal_menu_items mi
       join undal.undal_stores s on s.id = mi.store_id, term
      where s.status = 'approved' and mi.available and mi.name ilike term.q || '%'
      group by mi.name
      limit 5)
    order by 3
    limit greatest(1, least(coalesce(p_limit, 8), 12))
  ) t;
$$;

comment on function undal.search_suggest is
  'Prefix suggestions for a typing field: stores first, then dishes, eight rows at most.';

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.parse_search(text) from public;
revoke all on function undal.discover(text, double precision, double precision, integer) from public;
revoke all on function undal.log_search(text, integer, text) from public;
revoke all on function undal.search_gaps(integer, integer) from public;
revoke all on function undal.search_suggest(text, integer) from public;

grant execute on function undal.parse_search(text) to service_role;
grant execute on function undal.discover(text, double precision, double precision, integer) to service_role;
grant execute on function undal.log_search(text, integer, text) to service_role;
grant execute on function undal.search_gaps(integer, integer) to service_role;
grant execute on function undal.search_suggest(text, integer) to service_role;

set search_path = public, extensions, pg_temp;
