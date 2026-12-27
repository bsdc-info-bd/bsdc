-- 0216 — a complete, followed tag catalog with safe public feeds
--
-- Tags are public vocabulary, but a member's follows are private. The catalog
-- and follow table deliberately have different RLS policies. The seed is a
-- deterministic 12,000-row built-in namespace; existing member-created tags
-- are never renamed or have their descriptions replaced.

set search_path = public, bsdc, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- Catalog metadata. created_by lets the directory distinguish a member's tag
-- from the built-in vocabulary without exposing follow lists publicly.
-- ---------------------------------------------------------------------------
alter table public.tags
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists is_builtin boolean not null default false,
  add column if not exists created_by text references public.profiles (uid) on delete set null;

create or replace function bsdc.prepare_tag_row()
returns trigger
language plpgsql
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if btrim(coalesce(new.label_en, '')) = '' then
    new.label_en := initcap(replace(new.slug, '-', ' '));
  end if;
  if btrim(coalesce(new.description, '')) = '' then
    new.description := 'Posts, questions, code snippets and discussions tagged ' ||
      new.label_en || ' on BSDC. Follow this tag to receive alerts about new public posts.';
  end if;
  if tg_op = 'INSERT' and bsdc.current_uid() is not null and not bsdc.is_staff() then
    new.created_by := bsdc.current_uid();
    new.is_builtin := false;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists tags_prepare_row on public.tags;
create trigger tags_prepare_row
  before insert or update on public.tags
  for each row execute function bsdc.prepare_tag_row();

-- A member may create vocabulary through the existing composer policy, but may
-- not turn their row into a built-in catalog entry or attribute it to someone
-- else. Service-role seeds bypass RLS and explicitly set is_builtin.
drop policy if exists tags_insert_member on public.tags;
create policy tags_insert_member on public.tags
  for insert with check (
    bsdc.current_uid() is not null
    and not is_builtin
    and (created_by is null or created_by = bsdc.current_uid())
  );

-- Backfill only missing metadata. In particular, do not overwrite a curated or
-- member-written description on a replay of this migration.
update public.tags
   set label_en = initcap(replace(slug, '-', ' '))
 where btrim(coalesce(label_en, '')) = '';
update public.tags
   set description = 'Posts, questions, code snippets and discussions tagged ' || label_en ||
       ' on BSDC. Follow this tag to receive alerts about new public posts.'
 where btrim(coalesce(description, '')) = '';

-- Tags that existed before this migration have no reliable creator field. A
-- post author is not necessarily the person who typed a tag, so do not invent
-- that attribution from post_tags. Treat the pre-existing catalog as legacy
-- built-in vocabulary; rows created after this migration carry their actual
-- creator and remain member-created. This also keeps a replay from changing a
-- newly created member tag's classification.
update public.tags
   set is_builtin = true
 where created_by is null and not is_builtin;

-- ---------------------------------------------------------------------------
-- 12,000 deterministic built-in tags. The short codes keep every slug within
-- the existing 32-character database constraint. Labels and descriptions are
-- real catalog text, not empty placeholder rows.
-- ---------------------------------------------------------------------------
do $seed$
declare
  v_families text[][] := array[
    ['web', 'Web'], ['mobile', 'Mobile'], ['data', 'Data'], ['cloud', 'Cloud'],
    ['secure', 'Security'], ['devops', 'DevOps'], ['ai', 'AI'], ['game', 'Games'],
    ['db', 'Databases'], ['api', 'APIs'], ['qa', 'Quality'], ['oss', 'Open Source'],
    ['front', 'Frontend'], ['back', 'Backend'], ['lang', 'Languages'], ['linux', 'Linux'],
    ['network', 'Networking'], ['design', 'Design'], ['career', 'Careers'], ['bangla', 'Bangla Computing']
  ];
  v_topics text[][] := array[
    ['react', 'React'], ['vue', 'Vue'], ['angular', 'Angular'], ['svelte', 'Svelte'],
    ['nextjs', 'Next.js'], ['node', 'Node.js'], ['python', 'Python'], ['js', 'JavaScript'],
    ['ts', 'TypeScript'], ['php', 'PHP'], ['java', 'Java'], ['kotlin', 'Kotlin'],
    ['flutter', 'Flutter'], ['android', 'Android'], ['swift', 'Swift'], ['docker', 'Docker'],
    ['k8s', 'Kubernetes'], ['aws', 'AWS'], ['postgres', 'PostgreSQL'], ['mysql', 'MySQL'],
    ['mongo', 'MongoDB'], ['redis', 'Redis'], ['graphql', 'GraphQL'], ['tf', 'TensorFlow'],
    ['pytorch', 'PyTorch']
  ];
  v_modifiers text[][] := array[
    ['start', 'Beginner'], ['guide', 'Guide'], ['tips', 'Tips'], ['pro', 'Advanced'],
    ['test', 'Testing'], ['debug', 'Debugging'], ['deploy', 'Deployment'], ['secure', 'Security'],
    ['a11y', 'Accessibility'], ['docs', 'Documentation'], ['career', 'Career'], ['oss', 'Open Source'],
    ['community', 'Community'], ['bd', 'Bangladesh'], ['remote', 'Remote'], ['product', 'Product'],
    ['design', 'Design'], ['scale', 'Scale'], ['legacy', 'Legacy'], ['migration', 'Migration'],
    ['interview', 'Interviews'], ['showcase', 'Showcase'], ['learn', 'Learn'], ['expert', 'Expert']
  ];
  v_slug text;
  v_label text;
  v_description text;
  v_count integer := 0;
  v_i integer;
  v_j integer;
  v_k integer;
begin
  for v_i in 1 .. array_length(v_families, 1) loop
    for v_j in 1 .. array_length(v_topics, 1) loop
      for v_k in 1 .. array_length(v_modifiers, 1) loop
        v_slug := 'bsd-' || v_families[v_i][1] || '-' || v_topics[v_j][1] || '-' || v_modifiers[v_k][1];
        if char_length(v_slug) > 32 then
          raise exception 'built-in tag slug is too long: %', v_slug;
        end if;
        v_label := v_families[v_i][2] || ': ' || v_topics[v_j][2] || ' ' || v_modifiers[v_k][2];
        v_description := 'A built-in BSDC topic for ' || v_label ||
          '. Find public posts, questions, code snippets and discussions about this topic, ' ||
          'or follow the tag to receive alerts about new posts.';
        insert into public.tags (slug, label_en, label_bn, description, is_builtin, created_by)
        values (v_slug, v_label, '', v_description, true, null)
        on conflict (slug) do update set
          is_builtin = true,
          label_en = case when btrim(tags.label_en) = '' then excluded.label_en else tags.label_en end,
          description = case when btrim(tags.description) = '' then excluded.description else tags.description end,
          updated_at = case when btrim(tags.description) = '' then now() else tags.updated_at end
        where tags.created_by is null;
        v_count := v_count + 1;
      end loop;
    end loop;
  end loop;

  if v_count < 10000 then
    raise exception 'built-in tag seed is incomplete: %', v_count;
  end if;
  if (select count(*) from public.tags where is_builtin) < 10000 then
    raise exception 'built-in tag catalog did not reach 10,000 rows';
  end if;
end;
$seed$;

-- ---------------------------------------------------------------------------
-- Private follows. There are no public follow lists and no client INSERT/DELETE
-- grants: the toggle RPC is the only write path and always uses current_uid().
-- ---------------------------------------------------------------------------
create table if not exists public.tag_follows (
  uid       text        not null references public.profiles (uid) on delete cascade,
  tag_slug  citext      not null references public.tags (slug) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (uid, tag_slug)
);
create index if not exists tag_follows_tag_idx on public.tag_follows (tag_slug, uid);
alter table public.tag_follows enable row level security;
drop policy if exists tag_follows_own_read on public.tag_follows;
create policy tag_follows_own_read on public.tag_follows
  for select using (uid = bsdc.current_uid());
revoke all on public.tag_follows from public, anon;
grant select on public.tag_follows to authenticated;

create or replace function public.toggle_tag_follow(p_tag_slug text)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_slug text := lower(btrim(coalesce(p_tag_slug, '')));
  v_deleted text;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_slug = '' or not exists (select 1 from public.tags t where t.slug = v_slug) then
    raise exception 'tag not found' using errcode = 'P0002';
  end if;

  delete from public.tag_follows f
   where f.uid = v_uid and f.tag_slug = v_slug
  returning f.tag_slug::text into v_deleted;
  if v_deleted is not null then
    return false;
  end if;

  insert into public.tag_follows (uid, tag_slug)
  values (v_uid, v_slug)
  on conflict (uid, tag_slug) do nothing;
  return true;
end;
$$;
revoke all on function public.toggle_tag_follow(text) from public, anon, authenticated;
grant execute on function public.toggle_tag_follow(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Followed-tag alerts reuse the existing post_published inbox/push pipeline.
-- A recipient gets at most one alert for a post. Tag alerts deliberately use
-- the same NULL subject_key as author-follow alerts: the existing unique index
-- then collapses either trigger order instead of allowing a second buzz. Public
-- and visible follower posts retain the same channel/privacy checks as author
-- follows.
-- ---------------------------------------------------------------------------
create or replace function bsdc.notify_tag_followers(p_post_id uuid, p_tag_slug text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_post public.posts%rowtype;
  v_follower text;
  v_tag text;
  v_preview text;
  v_body text;
begin
  select * into v_post from public.posts p where p.id = p_post_id;
  if not found or v_post.status <> 'published' or v_post.deleted_at is not null then
    return;
  end if;
  if v_post.visibility not in ('public', 'followers') then
    return;
  end if;
  select coalesce(nullif(btrim(t.label_en), ''), t.slug::text) into v_tag
    from public.tags t where t.slug = p_tag_slug;
  if v_tag is null then
    return;
  end if;
  v_preview := left(coalesce(nullif(btrim(v_post.title), ''), v_post.excerpt, ''), 180);

  for v_follower in
    select f.uid
      from public.tag_follows f
      join public.profiles p on p.uid = f.uid
     where f.tag_slug = p_tag_slug
       and p.status = 'active'
       and f.uid <> v_post.author_uid
  loop
    if v_post.channel_id is not null and not exists (
      select 1
        from public.channels c
        join public.groups g on g.id = c.group_id
       where c.id = v_post.channel_id
         and (g.privacy = 'public' or bsdc.is_group_member(g.id, v_follower))
    ) then
      continue;
    end if;
    -- `followers` is an author-follow boundary, not a tag-follow boundary.
    -- A tag follower who does not follow the author must not receive the
    -- post preview (or even learn that the post exists).
    if v_post.visibility = 'followers' and not exists (
      select 1 from public.follows f
       where f.followee_uid = v_post.author_uid and f.follower_uid = v_follower
    ) then
      continue;
    end if;
    if exists (
      select 1 from public.blocks b
       where (b.blocker_uid = v_follower and b.blocked_uid = v_post.author_uid)
          or (b.blocker_uid = v_post.author_uid and b.blocked_uid = v_follower)
    ) then
      continue;
    end if;
    if not coalesce(bsdc.notification_allowed(v_follower, 'post_published'), true) then
      continue;
    end if;
    -- The author-follow trigger may already have written this exact post alert.
    if exists (
      select 1 from public.notifications n
       where n.uid = v_follower and n.actor_uid = v_post.author_uid
         and n.kind = 'post_published' and n.post_id = v_post.id
    ) then
      continue;
    end if;

    v_body := bsdc.bilingual(
      'New post in #' || v_tag || ': ' || v_preview,
      'নতুন পোস্ট #' || v_tag || ': ' || v_preview
    );
    insert into public.notifications
      (uid, actor_uid, kind, post_id, body, target_url)
    values
      (v_follower, v_post.author_uid, 'post_published', v_post.id,
       left(v_body, 280), '/p/' || v_post.slug)
    on conflict (
      uid, actor_uid, kind,
      coalesce(post_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(subject_key, '')
    ) do nothing;
  end loop;
end;
$$;
revoke all on function bsdc.notify_tag_followers(uuid, text) from public, anon, authenticated;

create or replace function bsdc.tag_follow_post_tags_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  perform bsdc.notify_tag_followers(new.post_id, new.tag_slug);
  return null;
end;
$$;

drop trigger if exists post_tags_notify_tag_followers on public.post_tags;
create trigger post_tags_notify_tag_followers
  after insert on public.post_tags
  for each row execute function bsdc.tag_follow_post_tags_trigger();

create or replace function bsdc.tag_follow_post_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tag text;
begin
  -- Do not even reference `old` on an INSERT: PL/pgSQL has no old row in that
  -- case, and a trigger must not depend on boolean-expression evaluation order.
  if tg_op = 'INSERT' then
    if new.status = 'published' and new.deleted_at is null then
      for v_tag in select pt.tag_slug::text from public.post_tags pt where pt.post_id = new.id loop
        perform bsdc.notify_tag_followers(new.id, v_tag);
      end loop;
    end if;
  elsif new.status = 'published' and new.deleted_at is null
        and (old.status <> 'published' or old.deleted_at is not null) then
    for v_tag in select pt.tag_slug::text from public.post_tags pt where pt.post_id = new.id loop
      perform bsdc.notify_tag_followers(new.id, v_tag);
    end loop;
  end if;
  return null;
end;
$$;

drop trigger if exists posts_notify_tag_followers on public.posts;
create trigger posts_notify_tag_followers
  after insert or update of status, deleted_at on public.posts
  for each row execute function bsdc.tag_follow_post_trigger();

-- ---------------------------------------------------------------------------
-- Public RSS rows. This security-definer read has explicit public predicates;
-- it never relies on RLS alone and never returns private-channel content.
-- ---------------------------------------------------------------------------
create or replace function public.rss_posts(
  p_limit integer default 50,
  p_tag text default ''
)
returns table(
  slug text,
  title text,
  excerpt text,
  body text,
  cover_url text,
  published_at timestamptz,
  updated_at timestamptz,
  language text,
  author_name text,
  author_username text,
  tags text[],
  comments_count integer
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select p.slug::text, p.title, p.excerpt, p.body, p.cover_url,
         p.published_at, p.updated_at, p.language,
         pr.display_name, pr.username,
         coalesce((
           select array_agg(pt.tag_slug::text order by pt.tag_slug::text)
             from public.post_tags pt where pt.post_id = p.id
         ), '{}'::text[]) as tags,
         p.comments_count
    from public.posts p
    join public.profiles pr on pr.uid = p.author_uid
   where p.status = 'published' and p.visibility = 'public' and p.deleted_at is null
     and (
       p.channel_id is null or exists (
         select 1 from public.channels ch
         join public.groups g on g.id = ch.group_id
          where ch.id = p.channel_id and g.privacy = 'public' and not g.is_archived
       )
     )
     and (
       btrim(coalesce(p_tag, '')) = '' or exists (
         select 1 from public.post_tags pt
          where pt.post_id = p.id and pt.tag_slug = lower(btrim(p_tag))
       )
     )
   order by p.published_at desc nulls last, p.id
   limit least(100, greatest(1, coalesce(p_limit, 50)));
$$;
revoke all on function public.rss_posts(integer, text) from public;
grant execute on function public.rss_posts(integer, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- The edge uses these for its existing `tags` sitemap section. Keeping this
-- separate avoids rewriting every other sitemap section in a historical file.
-- ---------------------------------------------------------------------------
create or replace function public.tag_sitemap_urls(
  p_page integer default 1,
  p_size integer default 1000
)
returns table(loc text, lastmod timestamptz, changefreq text, priority numeric)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with page as (
    select greatest(1, coalesce(p_page, 1)) as n,
           least(5000, greatest(1, coalesce(p_size, 1000))) as size
  )
  select '/tag/' || t.slug::text as loc,
         greatest(t.updated_at, t.created_at) as lastmod,
         coalesce(o.changefreq, 'weekly') as changefreq,
         coalesce(o.priority, 0.5::numeric) as priority
    from public.tags t
    left join public.seo_overrides o on o.path = '/tag/' || t.slug::text
   where t.posts_count > 0
     and coalesce(o.robots, 'index') = 'index'
   order by lastmod desc, loc
   offset (select (n - 1) * size from page)
   limit (select size from page);
$$;

create or replace function public.tag_sitemap_sections(p_size integer default 1000)
returns table(section text, urls integer, pages integer, lastmod timestamptz)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with counted as (
    select count(*)::integer as url_count, max(greatest(t.updated_at, t.created_at)) as max_lastmod
      from public.tags t
      left join public.seo_overrides o on o.path = '/tag/' || t.slug::text
     where t.posts_count > 0
       and coalesce(o.robots, 'index') = 'index'
  )
  select 'tags'::text, url_count,
         greatest(1, ceil(url_count::numeric / least(5000, greatest(1, coalesce(p_size, 1000))))::integer),
         max_lastmod
    from counted
   where url_count > 0;
$$;
revoke all on function public.tag_sitemap_urls(integer, integer) from public;
revoke all on function public.tag_sitemap_sections(integer) from public;
grant execute on function public.tag_sitemap_urls(integer, integer) to anon, authenticated;
grant execute on function public.tag_sitemap_sections(integer) to anon, authenticated;
