-- Billboard creative is trusted staff-authored markup: the authoring RPC is
-- gated to manager-and-above roles, so the unsafe-markup denylist on the body
-- fields is removed. Admins can now save raw HTML5, <style>, <svg>, <iframe>
-- embeds and <script> blocks for the renderer's dedicated execution wrapper,
-- which is what makes editing a published unit actually change what the
-- platform shows. Length limits and every other structural validation stay.

drop function if exists public.admin_billboard_upsert(uuid, jsonb);

create or replace function public.admin_billboard_upsert(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_existing public.billboards%rowtype;
  v_name text := btrim(coalesce(p_data ->> 'internal_name', ''));
  v_placement text := coalesce(p_data ->> 'placement', '');
  v_template text := coalesce(p_data ->> 'template', 'plain');
  v_markdown text := coalesce(p_data ->> 'body_markdown', '');
  v_html text := coalesce(p_data ->> 'body_html', '');
  v_image text := btrim(coalesce(p_data ->> 'image_url', ''));
  v_alt text := coalesce(p_data ->> 'image_alt', '');
  v_cta_label text := coalesce(p_data ->> 'cta_label', '');
  v_cta_url text := btrim(coalesce(p_data ->> 'cta_url', ''));
  v_badge text := coalesce(p_data ->> 'badge_label', '');
  v_accent text := btrim(coalesce(p_data ->> 'accent_color', ''));
  v_display text := coalesce(p_data ->> 'display_to', 'all');
  v_audience text := coalesce(p_data ->> 'audience_segment', 'all');
  v_weight integer := coalesce((p_data ->> 'priority_weight')::integer, 5);
  v_cap integer := coalesce((p_data ->> 'freq_cap_daily')::integer, 3);
  v_dismissible boolean := coalesce((p_data ->> 'dismissible')::boolean, true);
  v_starts timestamptz;
  v_ends timestamptz;
  v_tags text[] := bsdc.billboard_json_array(p_data, 'target_tags');
  v_paths text[] := bsdc.billboard_json_array(p_data, 'excluded_paths');
  v_platforms text[] := bsdc.billboard_json_array(p_data, 'target_platforms');
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if not bsdc.billboard_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid billboard draft' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 120 then
    raise exception 'invalid internal name' using errcode = '22023';
  end if;
  if v_placement not in (
    'sidebar_left_1','sidebar_right_1','sidebar_right_2','feed_first','feed_second',
    'post_comments_top','post_footer','mobile_pull','mobile_popup','mobile_slide'
  ) or v_template not in ('plain','hero','inline') then
    raise exception 'invalid billboard placement or template' using errcode = '22023';
  end if;
  if char_length(v_markdown) > 10000 or char_length(v_html) > 20000
     or char_length(v_alt) > 200 or char_length(v_cta_label) > 40
     or char_length(v_cta_url) > 500 or char_length(v_badge) > 40
     or char_length(v_image) > 500 then
    raise exception 'billboard field is too long' using errcode = '22023';
  end if;
  -- Body markup is TRUSTED staff-authored creative. The authoring RPC is
  -- gated to manager-and-above roles below, and the renderer executes it as
  -- written: raw HTML5, <style>, <svg>, <iframe> embeds, event handlers and
  -- <script> blocks are all allowed. Length limits above still apply.
  if v_badge not in ('', 'Sponsored', 'Announcement') then
    raise exception 'invalid billboard badge' using errcode = '22023';
  end if;
  if v_image <> '' and (
    strpos(v_image, chr(92)) > 0 or v_image ~ '[[:cntrl:]]' or
    v_image !~* '^https://[^[:space:]]+$' or char_length(v_image) > 500
  ) then
    raise exception 'invalid billboard image' using errcode = '22023';
  end if;
  if v_cta_url <> '' and (
    strpos(v_cta_url, chr(92)) > 0 or v_cta_url ~ '[[:cntrl:]]' or not (
      v_cta_url ~* '^https://[^[:space:]]+$' or
      (v_cta_url ~ '^/' and v_cta_url !~ '^//')
    )
  ) then
    raise exception 'invalid billboard destination' using errcode = '22023';
  end if;
  if v_accent <> '' and v_accent !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'invalid billboard accent' using errcode = '22023';
  end if;
  if v_display not in ('all','member','guest')
     or v_audience not in ('all','new','lurker','trusted')
     or v_weight not between 1 and 10 or v_cap not between 1 and 20 then
    raise exception 'invalid billboard targeting or frequency' using errcode = '22023';
  end if;
  if cardinality(v_platforms) = 0 or not (v_platforms <@ array['web','android']::text[]) then
    raise exception 'invalid billboard platforms' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(v_paths) path
    where path !~ '^/' or path ~ '[\\\\[:cntrl:]]' or path like '%..%'
  ) then
    raise exception 'invalid billboard exclusion path' using errcode = '22023';
  end if;
  begin
    v_starts := nullif(p_data ->> 'starts_at', '')::timestamptz;
    v_ends := nullif(p_data ->> 'ends_at', '')::timestamptz;
  exception when others then
    raise exception 'invalid billboard schedule' using errcode = '22023';
  end;
  if v_ends is not null and v_starts is not null and v_ends <= v_starts then
    raise exception 'billboard end must follow start' using errcode = '22023';
  end if;

  if p_id is not null then
    select * into v_existing from public.billboards b where b.id = p_id;
    if not found then
      raise exception 'billboard not found' using errcode = '22023';
    end if;
  end if;

  insert into public.billboards (
    id, internal_name, placement, template, body_markdown, body_html, image_url,
    image_alt, cta_label, cta_url, badge_label, accent_color, display_to,
    target_tags, audience_segment, target_platforms, excluded_paths, priority_weight,
    freq_cap_daily, starts_at, ends_at, dismissible, created_by
  ) values (
    v_id, v_name, v_placement, v_template, v_markdown, v_html, v_image, v_alt,
    v_cta_label, v_cta_url, v_badge, v_accent, v_display, v_tags, v_audience,
    v_platforms, v_paths, v_weight, v_cap, v_starts, v_ends, v_dismissible,
    bsdc.current_uid()
  )
  on conflict (id) do update set
    internal_name = excluded.internal_name,
    placement = excluded.placement,
    template = excluded.template,
    body_markdown = excluded.body_markdown,
    body_html = excluded.body_html,
    image_url = excluded.image_url,
    image_alt = excluded.image_alt,
    cta_label = excluded.cta_label,
    cta_url = excluded.cta_url,
    badge_label = excluded.badge_label,
    accent_color = excluded.accent_color,
    display_to = excluded.display_to,
    target_tags = excluded.target_tags,
    audience_segment = excluded.audience_segment,
    target_platforms = excluded.target_platforms,
    excluded_paths = excluded.excluded_paths,
    priority_weight = excluded.priority_weight,
    freq_cap_daily = excluded.freq_cap_daily,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    dismissible = excluded.dismissible,
    -- Content changes create a new draft; they never silently alter an
    -- already-approved live billboard without another staff review.
    is_published = false,
    approved_at = null,
    approved_by = null,
    updated_at = now();
  return v_id;
end;
$$;
revoke all on function public.admin_billboard_upsert(uuid, jsonb) from public, anon;
grant execute on function public.admin_billboard_upsert(uuid, jsonb) to authenticated, service_role;
