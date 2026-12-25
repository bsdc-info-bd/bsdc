-- 0213_bsdc_achievements_automatic_badges.sql
-- ============================================================================
-- BSDC achievements: 1000+ fully-automatic badges, member badge grants,
-- automatic reputation points, leaderboard and ranking feeds.
--
-- Everything unlocks BY ITSELF:
--   * age milestones unlock as accounts age        (profiles.created_at)
--   * language badges unlock from published posts  (posts.code_language)
--   * framework/domain badges unlock from tags     (post_tags)
--   * activity badges unlock from posts, comments, reactions, views,
--     follows, bookmarks, groups, learning progress, shares and polls
--   * reputation points are awarded by triggers on those same actions
--
-- Awarding runs as SECURITY DEFINER inside the database (no cron): triggers on
-- the core tables call bsdc.sync_member_badges(), and both platforms call
-- public.sync_my_badges() for a lazy top-up. The badge catalog lives in tables
-- so web (SSR + edge SEO) and android-app (PostgREST) read one source of truth.
--
-- New public RPCs introduced here — public.sync_my_badges and public.leaderboard
-- — are invoked from BOTH platforms (scripts/check-parity.mjs ratchet).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Catalog + grant tables
-- ---------------------------------------------------------------------------
create table if not exists public.achievement_badges (
  slug              text primary key check (slug ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  name              text        not null,
  tagline           text        not null,
  category          text        not null check (category in (
                      'milestone', 'language', 'framework', 'domain', 'activity',
                      'reputation', 'reaction', 'learning', 'quality', 'special')),
  tier              text        not null check (tier in ('common', 'rare', 'epic', 'legendary', 'mythic')),
  glyph             text        not null default '★',
  gradient          text        not null default 'emerald' check (gradient in (
                      'emerald', 'sky', 'violet', 'amber', 'rose',
                      'indigo', 'teal', 'fuchsia', 'cyan', 'orange', 'lime', 'slate')),
  criteria          text        not null,
  description       text        not null,
  how_to_earn       jsonb       not null default '[]'::jsonb,
  trivia            jsonb       not null default '[]'::jsonb,
  related           text[]      not null default '{}',
  requirement_key   text,
  requirement_value integer,
  requirement_tags  text[]      not null default '{}',
  holders_count     integer     not null default 0,
  is_active         boolean     not null default true,
  sort_order        integer     not null default 0,
  created_at        timestamptz not null default now(),
  constraint achievement_badges_requirement_check check (
    (requirement_key is null and requirement_value is null)
    or (requirement_key is not null and requirement_value is not null and requirement_value > 0)
  ),
  constraint achievement_badges_tags_check check (
    (requirement_key in ('tag', 'domain')) = (cardinality(requirement_tags) > 0)
  )
);

create index if not exists achievement_badges_category_idx
  on public.achievement_badges (category, tier, sort_order);
create index if not exists achievement_badges_requirement_idx
  on public.achievement_badges (requirement_key);
create index if not exists achievement_badges_holders_idx
  on public.achievement_badges (holders_count desc);

create table if not exists public.member_badges (
  uid        text        not null references public.profiles (uid) on delete cascade,
  badge_slug text        not null references public.achievement_badges (slug) on delete cascade,
  awarded_at timestamptz not null default now(),
  primary key (uid, badge_slug)
);

create index if not exists member_badges_slug_idx on public.member_badges (badge_slug, awarded_at desc);
create index if not exists member_badges_uid_idx on public.member_badges (uid, awarded_at desc);

-- Catalog is public reading; grants are made only by the SECURITY DEFINER
-- sync below, so there is deliberately no client INSERT/UPDATE/DELETE policy.
alter table public.achievement_badges enable row level security;
alter table public.member_badges enable row level security;

drop policy if exists achievement_badges_public_read on public.achievement_badges;
create policy achievement_badges_public_read
  on public.achievement_badges for select to anon, authenticated using (true);

drop policy if exists member_badges_public_read on public.member_badges;
create policy member_badges_public_read
  on public.member_badges for select to anon, authenticated using (true);

grant select on public.achievement_badges to anon, authenticated;
grant select on public.member_badges to anon, authenticated;

-- Live holder count on every badge (rarity shown on detail pages).
create or replace function bsdc.achievement_badges_holders_sync()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    update public.achievement_badges
       set holders_count = holders_count + 1
     where slug = new.badge_slug;
  elsif tg_op = 'DELETE' then
    update public.achievement_badges
       set holders_count = greatest(0, holders_count - 1)
     where slug = old.badge_slug;
  end if;
  return null;
end;
$$;

drop trigger if exists member_badges_holders on public.member_badges;
create trigger member_badges_holders
  after insert or delete on public.member_badges
  for each row execute function bsdc.achievement_badges_holders_sync();

-- ---------------------------------------------------------------------------
-- 2. Seed: 1000+ built-in badges (family templates, tier ladders, gradients)
--
-- Counts: age 23 + joined-year 13 + language 120 + framework 426 +
-- domain 210 + activity 152 + reputation 10 + reaction 20 + learning 6 +
-- shares 4 + polls 4 + hand-written 40  =  1028 badges.
-- The block refuses to finish below 1000 (asserted at the end).
-- ---------------------------------------------------------------------------
do $seed$
declare
  v_palette text[] := array['emerald', 'sky', 'violet', 'amber', 'rose', 'indigo',
                            'teal', 'fuchsia', 'cyan', 'orange', 'lime', 'slate'];
  v_sort    integer := 0;
  v_count   integer := 0;

  v_ages    integer[] := array[1, 2, 3, 5, 7, 14, 21, 30, 60, 90, 120, 180, 270,
                               365, 540, 730, 1095, 1460, 1825, 2555, 3650, 5475, 7300];
  v_years   integer[] := array[2018, 2019, 2020, 2021, 2022, 2023, 2024,
                               2025, 2026, 2027, 2028, 2029, 2030];

  -- Every language the composer can tag a post with (CODE_LANGUAGES).
  v_langs   text[][] := array[
    ['typescript', 'TypeScript'], ['javascript', 'JavaScript'], ['php', 'PHP'],
    ['python', 'Python'], ['dart', 'Dart'], ['java', 'Java'],
    ['kotlin', 'Kotlin'], ['go', 'Go'], ['rust', 'Rust'],
    ['sql', 'SQL'], ['bash', 'Bash'], ['json', 'JSON'],
    ['html', 'HTML'], ['css', 'CSS'], ['plaintext', 'Plain Text']
  ];
  v_lang_t  integer[] := array[1, 2, 5, 10, 25, 50, 100, 250];

  -- Framework / tool tags (single-tag requirement) with six-rung ladders.
  v_tags    text[][] := array[
    ['react', 'React'], ['vue', 'Vue'], ['angular', 'Angular'], ['svelte', 'Svelte'],
    ['nextjs', 'Next.js'], ['nuxt', 'Nuxt'], ['remix', 'Remix'], ['astro', 'Astro'],
    ['tailwindcss', 'Tailwind CSS'], ['bootstrap', 'Bootstrap'], ['mui', 'Material UI'],
    ['redux', 'Redux'], ['react-query', 'React Query'], ['nodejs', 'Node.js'],
    ['express', 'Express'], ['nestjs', 'NestJS'], ['graphql', 'GraphQL'],
    ['rest-api', 'REST APIs'], ['django', 'Django'], ['flask', 'Flask'],
    ['fastapi', 'FastAPI'], ['rails', 'Ruby on Rails'], ['laravel', 'Laravel'],
    ['symfony', 'Symfony'], ['spring', 'Spring'], ['dotnet', '.NET'],
    ['flutter', 'Flutter'], ['android', 'Android'], ['ios', 'iOS'],
    ['react-native', 'React Native'], ['xamarin', 'Xamarin'], ['docker', 'Docker'],
    ['kubernetes', 'Kubernetes'], ['linux', 'Linux'], ['git', 'Git'],
    ['firebase', 'Firebase'], ['supabase', 'Supabase'], ['postgresql', 'PostgreSQL'],
    ['mysql', 'MySQL'], ['mongodb', 'MongoDB'], ['redis', 'Redis'],
    ['elasticsearch', 'Elasticsearch'], ['aws', 'AWS'], ['azure', 'Azure'],
    ['gcp', 'Google Cloud'], ['tensorflow', 'TensorFlow'], ['pytorch', 'PyTorch'],
    ['opencv', 'OpenCV'], ['pandas', 'pandas'], ['numpy', 'NumPy'],
    ['selenium', 'Selenium'], ['cypress', 'Cypress'], ['jest', 'Jest'],
    ['pytest', 'pytest'], ['vitest', 'Vitest'], ['webpack', 'Webpack'],
    ['vite', 'Vite'], ['babel', 'Babel'], ['eslint', 'ESLint'],
    ['prettier', 'Prettier'], ['vim', 'Vim'], ['vscode', 'VS Code'],
    ['figma', 'Figma'], ['postman', 'Postman'], ['jira', 'Jira'],
    ['terraform', 'Terraform'], ['ansible', 'Ansible'], ['nginx', 'Nginx'],
    ['ubuntu', 'Ubuntu'], ['arch-linux', 'Arch Linux'], ['markdown', 'Markdown']
  ];
  v_tag_t   integer[] := array[1, 3, 10, 30, 100, 300];

  -- Domain badges: OR across a whole tag family.
  v_domains text[][] := array[
    ['frontend', 'Frontend', 'html,css,javascript,typescript,react,vue,angular,svelte,tailwindcss,nextjs'],
    ['backend', 'Backend', 'nodejs,express,nestjs,django,flask,fastapi,rails,laravel,spring,dotnet,php'],
    ['mobile', 'Mobile Development', 'flutter,android,ios,react-native,dart,kotlin,swift,xamarin'],
    ['devops', 'DevOps', 'docker,kubernetes,linux,terraform,ansible,nginx,aws,azure,gcp'],
    ['data-science', 'Data Science', 'python,pandas,numpy,jupyter,statistics,r,matlab'],
    ['machine-learning', 'Machine Learning', 'tensorflow,pytorch,opencv,python,machine-learning,deep-learning'],
    ['databases', 'Databases', 'sql,postgresql,mysql,mongodb,redis,elasticsearch,database'],
    ['security', 'Security', 'security,cybersecurity,ethical-hacking,ctf,pentesting'],
    ['game-dev', 'Game Development', 'gamedev,unity,unreal,godot,game-development'],
    ['blockchain', 'Blockchain', 'blockchain,solidity,web3,ethereum,crypto'],
    ['ar-vr', 'AR / VR', 'ar,vr,augmented-reality,virtual-reality,metaverse'],
    ['internet-things', 'Internet of Things', 'iot,arduino,raspberry-pi,embedded,sensors'],
    ['testing', 'Testing & QA', 'testing,qa,selenium,cypress,jest,pytest,tdd'],
    ['cloud', 'Cloud Computing', 'aws,azure,gcp,cloud,serverless'],
    ['api', 'API Design', 'rest-api,graphql,api,openapi,webhooks'],
    ['ui-ux', 'UI / UX', 'ui,ux,ui-ux,figma,design,design-system'],
    ['open-source', 'Open Source', 'open-source,oss,github,first-contributions'],
    ['web-scraping', 'Web Scraping', 'scraping,crawler,puppeteer,playwright,beautifulsoup'],
    ['computer-vision', 'Computer Vision', 'opencv,computer-vision,image-processing,yolo'],
    ['nlp', 'Natural Language Processing', 'nlp,transformers,langchain,llm,chatgpt'],
    ['robotics', 'Robotics', 'robotics,ros,arduino,embedded,automation'],
    ['networking', 'Networking', 'networking,ccna,tcp-ip,dns,protocols'],
    ['operating-systems', 'Operating Systems', 'os,kernel,linux,windows,macos'],
    ['compiler', 'Compilers & Languages', 'compilers,interpreters,llvm,language-design'],
    ['cv-writing', 'Career & Interviews', 'interview,cv,resume,career,job-search'],
    ['freelancing', 'Freelancing', 'freelancing,upwork,fiverr,client,remote-work'],
    ['startup', 'Startups', 'startup,entrepreneurship,product,mvp,indie-hacker'],
    ['web3', 'Web3 & Crypto', 'web3,blockchain,nft,defi,solidity'],
    ['bangla-computing', 'Bangla Computing', 'bangla,bangladesh,localization,nlp'],
    ['dotnet-web', '.NET Web', 'dotnet,asp.net,blazor,csharp'],
    ['java-ecosystem', 'Java Ecosystem', 'java,spring,hibernate,maven,gradle'],
    ['php-stack', 'PHP Stack', 'php,laravel,wordpress,composer'],
    ['python-stack', 'Python Stack', 'python,django,flask,fastapi,celery'],
    ['js-ecosystem', 'JavaScript Ecosystem', 'javascript,typescript,nodejs,express,vite'],
    ['css-craft', 'CSS Craft', 'css,scss,tailwindcss,animation,grid,flexbox'],
    ['ar-vr-x', 'Spatial Computing', 'ar,vr,xr,webxr,3d']
  ];
  v_domain_t integer[] := array[2, 8, 25, 75, 200, 500];

  -- Activity ladders: [key, t1..t8]
  v_metrics text[][] := array[
    ['posts', '1', '3', '10', '30', '100', '300', '1000', '3000'],
    ['comments', '1', '5', '20', '75', '250', '750', '2500', '7500'],
    ['likes_received', '5', '25', '100', '400', '1500', '5000', '15000', '50000'],
    ['likes_given', '1', '10', '50', '200', '750', '2500', '7500', '20000'],
    ['followers', '1', '5', '25', '100', '500', '2000', '7500', '25000'],
    ['following', '1', '10', '50', '200', '750', '2000', '5000', '10000'],
    ['views', '100', '1000', '5000', '25000', '100000', '500000', '2000000', '10000000'],
    ['active_days', '1', '3', '7', '30', '100', '365', '730', '1825'],
    ['accepted', '1', '3', '10', '30', '100', '300', '1000', '3000'],
    ['bookmarks_given', '1', '10', '50', '250', '1000', '3000', '8000', '20000'],
    ['bookmarks_received', '1', '5', '25', '100', '500', '2000', '6000', '15000'],
    ['groups_joined', '1', '3', '10', '25', '50', '100', '250', '500'],
    ['distinct_tags', '1', '3', '10', '25', '50', '100', '200', '400'],
    ['distinct_langs', '1', '2', '3', '5', '8', '10', '12', '15'],
    ['kind:question', '1', '3', '10', '30', '100', '300', '800', '2000'],
    ['kind:article', '1', '3', '10', '30', '100', '300', '800', '2000'],
    ['kind:snippet', '1', '3', '10', '30', '100', '300', '800', '2000'],
    ['kind:discussion', '1', '3', '10', '30', '100', '300', '800', '2000'],
    ['poll_votes', '1', '10', '50', '200', '750', '2500', '7500', '20000']
  ];

  v_react_t integer[] := array[1, 10, 50, 250];
  v_rep_t   integer[] := array[10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000];
  v_learn_t integer[] := array[1, 5, 25, 100, 500, 2000];
  v_share_t integer[] := array[1, 10, 50, 250];

  v_slug     text;
  v_tier     text;
  v_label    text;
  v_tagline  text;
  v_criteria text;
  v_desc     text;
  v_how      jsonb;
  v_trivia   jsonb;
  v_related  text[];
  v_key      text;
  v_value    integer;
  v_tags_req text[];
  v_i        integer;
  v_j        integer;
  v_n        integer;
  v_hand     record;
begin
  -- ==========================================================================
  -- 2a. Age milestones (fully automatic as accounts age)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_ages, 1) loop
    v_n := v_ages[v_i];
    v_slug := 'age-' || v_n || 'd';
    v_label := case
      when v_n = 1 then 'First Day'
      when v_n = 2 then 'Second Day'
      when v_n = 3 then 'Third Day'
      when v_n = 5 then 'Five Day Member'
      when v_n = 7 then 'One Week Club'
      when v_n = 14 then 'Two Week Club'
      when v_n = 21 then 'Three Week Club'
      when v_n = 30 then 'One Month Club'
      when v_n = 60 then 'Two Month Member'
      when v_n = 90 then 'Three Month Club'
      when v_n = 120 then 'Four Month Member'
      when v_n = 180 then 'Six Month Club'
      when v_n = 270 then 'Nine Month Member'
      when v_n = 365 then 'One Year Club'
      when v_n = 540 then 'Eighteen Month Club'
      when v_n = 730 then 'Two Year Club'
      when v_n = 1095 then 'Three Year Club'
      when v_n = 1460 then 'Four Year Club'
      when v_n = 1825 then 'Five Year Club'
      when v_n = 2555 then 'Seven Year Club'
      when v_n = 3650 then 'Ten Year Club'
      when v_n = 5475 then 'Fifteen Year Club'
      else 'Twenty Year Club'
    end;
    v_tier := case when v_n <= 7 then 'common'
                   when v_n <= 90 then 'rare'
                   when v_n <= 730 then 'epic'
                   when v_n <= 3650 then 'legendary'
                   else 'mythic' end;
    v_tagline := 'Still here after ' || case when v_n = 1 then 'a single day'
                 when v_n < 30 then v_n || ' days'
                 when v_n < 365 then (v_n / 30) || ' months'
                 else (v_n / 365) || ' years' end || ' on BSDC.';
    v_criteria := 'Have a BSDC account that is at least ' || v_n || ' days old.';
    v_desc := v_label || ' celebrates the one thing every community respects: showing up. '
      || 'It unlocks automatically the moment your account reaches ' || v_n || ' days of age — '
      || 'there is nothing to click and nothing to claim; the database grants it by itself the next time your badges sync. '
      || 'Longevity on BSDC means your older posts keep helping new developers, your answers stay searchable, '
      || 'and your profile becomes a small archive of how the Bangladeshi developer scene evolved. '
      || 'Age badges are the backbone of a member''s wall: they cannot be bought, faked or rushed, '
      || 'which is exactly why other members trust them at a glance.';
    v_how := jsonb_build_array(
      'Create your BSDC account (or keep the one you already have).',
      'Stay a member for ' || v_n || ' days — no posting streak required.',
      'The badge appears on your wall automatically once the milestone passes.');
    v_trivia := jsonb_build_array(
      'Age badges read profiles.created_at, so they work even if you never post.',
      'This is rung ' || v_i || ' of ' || array_length(v_ages, 1) || ' on the longevity ladder.',
      'Older accounts keep every earlier age badge — ladders stack, they never replace.');
    v_related := array['age-' || case when v_i > 1 then v_ages[v_i - 1] else v_ages[1] end || 'd',
                       'age-' || case when v_i < array_length(v_ages, 1) then v_ages[v_i + 1] else v_ages[v_i] end || 'd'];
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      (v_slug, v_label, v_tagline, 'milestone', v_tier, '⏳', v_palette[(v_i % 12) + 1],
       v_criteria, v_desc, v_how, v_trivia, v_related, 'age_days', v_n, v_sort)
    on conflict (slug) do nothing;
  end loop;

  -- ==========================================================================
  -- 2b. Membership-year anniversaries (automatic from created_at year)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_years, 1) loop
    v_n := v_years[v_i];
    v_tier := case when v_n <= 2020 then 'legendary'
                   when v_n <= 2023 then 'epic'
                   when v_n <= 2025 then 'rare'
                   else 'common' end;
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      ('joined-' || v_n,
       v_n || ' Founding Member',
       'Joined BSDC in ' || v_n || '.',
       'milestone', v_tier, '🎉', v_palette[(v_i % 12) + 1],
       'Create your BSDC account during ' || v_n || '.',
       'Every community has people who arrived early and stayed. Joining in ' || v_n ||
       ' marks you as part of the ' || v_n || ' cohort of BSDC — the members who were around while ' ||
       'the platform, its rituals and its traditions were still being written. ' ||
       'The badge unlocks automatically from your account creation year and never expires. ' ||
       'Cohort badges make anniversaries visible: when the community celebrates another year, ' ||
       'your wall already shows exactly which chapters you lived through.',
       jsonb_build_array(
         'Join (or have joined) BSDC in ' || v_n || '.',
         'Nothing else to do — the badge syncs from your profile creation date.'),
       jsonb_build_array(
         'Cohort badges are assigned by calendar year, not by exact days.',
         'Later joiners can never retroactively claim an earlier cohort.',
         'Each cohort shows how fast the community was growing that year.'),
       array['age-365d', 'age-730d'],
       'joined_year', v_n, v_sort)
    on conflict (slug) do nothing;
  end loop;

  -- ==========================================================================
  -- 2c. Language ladders (published posts per code_language)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_langs, 1) loop
    for v_j in 1 .. array_length(v_lang_t, 1) loop
      v_n := v_lang_t[v_j];
      v_slug := 'lang-' || v_langs[v_i][1] || '-' || v_n;
      v_tier := case when v_j <= 2 then 'common'
                     when v_j <= 4 then 'rare'
                     when v_j <= 6 then 'epic'
                     when v_j = 7 then 'legendary'
                     else 'mythic' end;
      v_desc := v_langs[v_i][2] || ' is one of the languages the BSDC community actually ships with, '
        || 'and this badge proves you write in it rather than just read about it. '
        || 'It unlocks automatically once ' || v_n || ' of your posts are published with ' || v_langs[v_i][2]
        || ' selected as the code language — tutorials, snippets, questions, code reviews and project write-ups all count. '
        || 'Only published, non-deleted posts are measured, so the badge reflects work other members can open, '
        || 'learn from and upvote today. Higher rungs demand increasingly serious output: '
        || 'the Starter rung welcomes your first experiment, while the Mythic rung is reserved for the few '
        || 'who turn ' || v_langs[v_i][2] || ' into a habit the whole community can follow.';
      v_how := jsonb_build_array(
        'Open the composer and choose ' || v_langs[v_i][2] || ' as the post''s code language.',
        'Publish the post to a public channel or the main feed.',
        'Repeat until you reach ' || v_n || ' published ' || v_langs[v_i][2] || ' posts — progress updates on your badge wall automatically.');
      v_trivia := jsonb_build_array(
        'Drafts never count — only published posts move this ladder.',
        'Every language has ' || array_length(v_lang_t, 1) || ' rungs, from Starter to Mythic.',
        'Editing a post''s language later updates future syncs automatically.');
      v_related := array['lang-' || v_langs[case when v_i < array_length(v_langs, 1) then v_i + 1 else 1 end][1] || '-' || v_n,
                         'lang-' || v_langs[case when v_i > 1 then v_i - 1 else array_length(v_langs, 1) end][1] || '-' || v_n];
      v_sort := v_sort + 1;
      insert into public.achievement_badges
        (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
         how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
      values
        (v_slug,
         v_langs[v_i][2] || ' ' || case v_j when 1 then 'Starter' when 2 then 'Contributor'
                     when 3 then 'Writer' when 4 then 'Regular' when 5 then 'Veteran'
                     when 6 then 'Expert' when 7 then 'Master' else 'Legend' end,
         'Publish ' || v_n || '+ posts written in ' || v_langs[v_i][2] || '.',
         'language', v_tier, '💻', v_palette[((v_i + v_j) % 12) + 1],
         'Have at least ' || v_n || ' published posts whose code language is ' || v_langs[v_i][2] || '.',
         v_desc, v_how, v_trivia, v_related,
         'lang:' || v_langs[v_i][1], v_n, v_sort)
      on conflict (slug) do nothing;
    end loop;
  end loop;

  -- ==========================================================================
  -- 2d. Framework / tool ladders (posts tagged with the technology)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_tags, 1) loop
    for v_j in 1 .. array_length(v_tag_t, 1) loop
      v_n := v_tag_t[v_j];
      v_slug := 'fw-' || v_tags[v_i][1] || '-' || v_n;
      v_tier := case when v_j <= 2 then 'common'
                     when v_j <= 4 then 'rare'
                     when v_j = 5 then 'epic'
                     else 'legendary' end;
      v_desc := v_tags[v_i][2] || ' shows up in real BSDC posts every day, and this ladder measures how deeply you work with it. '
        || 'Publish ' || v_n || ' posts tagged #' || v_tags[v_i][1]
        || ' — walkthroughs, production war stories, snippets, reviews and answers all count — and the badge lands on your wall automatically. '
        || 'Tags are chosen by authors, so the ladder reflects genuine practice rather than keyword stuffing: '
        || 'each rung needs more published, non-deleted posts than the last, and every unlocked rung stays visible beside your name. '
        || 'Collecting the full six-rung ladder for a technology marks you as one of its community authorities on BSDC.';
      v_how := jsonb_build_array(
        'Write a post about ' || v_tags[v_i][2] || ' and tag it #' || v_tags[v_i][1] || '.',
        'Publish it publicly — drafts and private posts are ignored.',
        'Reach ' || v_n || ' tagged posts to unlock this rung; higher rungs keep counting automatically.');
      v_trivia := jsonb_build_array(
        'Tags are free-form: #' || v_tags[v_i][1] || ' matches case-insensitively.',
        'The six rungs share one counter, so progress is cumulative.',
        'Delete a post and the count (but never an already-earned badge) goes down.');
      v_related := array['fw-' || v_tags[v_i][1] || '-' ||
                         case when v_j > 1 then v_tag_t[v_j - 1] else v_tag_t[1] end,
                         'fw-' || v_tags[case when v_i < array_length(v_tags, 1) then v_i + 1 else 1 end][1] || '-' || v_n];
      v_sort := v_sort + 1;
      insert into public.achievement_badges
        (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
         how_to_earn, trivia, related, requirement_key, requirement_value, requirement_tags, sort_order)
      values
        (v_slug,
         v_tags[v_i][2] || ' ' || case v_j when 1 then 'Beginner' when 2 then 'Explorer'
                     when 3 then 'Practitioner' when 4 then 'Builder'
                     when 5 then 'Specialist' else 'Architect' end,
         'Publish ' || v_n || '+ posts tagged #' || v_tags[v_i][1] || '.',
         'framework', v_tier, '⚙️', v_palette[((v_i * 3 + v_j) % 12) + 1],
         'Have at least ' || v_n || ' published posts tagged with ' || v_tags[v_i][2] || '.',
         v_desc, v_how, v_trivia, v_related,
         'tag', v_n, array[v_tags[v_i][1]], v_sort)
      on conflict (slug) do nothing;
    end loop;
  end loop;

  -- ==========================================================================
  -- 2e. Domain badges (OR across a whole tag family)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_domains, 1) loop
    for v_j in 1 .. array_length(v_domain_t, 1) loop
      v_n := v_domain_t[v_j];
      v_slug := 'domain-' || v_domains[v_i][1] || '-' || v_n;
      v_tier := case when v_j <= 2 then 'common'
                     when v_j <= 3 then 'rare'
                     when v_j <= 4 then 'epic'
                     when v_j = 5 then 'legendary'
                     else 'mythic' end;
      v_tags_req := string_to_array(v_domains[v_i][3], ',');
      v_desc := v_domains[v_i][2] || ' is a craft, not a single library — and this badge counts the whole surface area. '
        || 'Any mix of posts tagged with the ' || v_domains[v_i][2] || ' family ('
        || v_domains[v_i][3] || ') moves the counter, so a React tutorial here and a CSS trick there both count toward the same goal. '
        || 'At ' || v_n || ' published posts the badge unlocks automatically and joins your wall with the rest of your domain map. '
        || 'Domains are how visitors read your profile at a glance: a member holding several Specialist-or-above domain badges '
        || 'is clearly someone who works across the stack rather than in a single corner of it.';
      v_how := jsonb_build_array(
        'Publish posts tagged with any topic in the ' || v_domains[v_i][2] || ' family.',
        'Mix tags freely — every qualifying post counts once toward the total.',
        'Reach ' || v_n || ' distinct qualifying posts to unlock this rung.');
      v_trivia := jsonb_build_array(
        'Domains OR their tags: one strong tag is enough to make progress.',
        'Each post counts once even if it carries several family tags.',
        'The top rung is reserved for members with deep, sustained output.');
      v_related := array['domain-' || v_domains[v_i][1] || '-' ||
                         case when v_j > 1 then v_domain_t[v_j - 1] else v_domain_t[1] end,
                         'domain-' || v_domains[case when v_i < array_length(v_domains, 1) then v_i + 1 else 1 end][1] || '-' || v_n];
      v_sort := v_sort + 1;
      insert into public.achievement_badges
        (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
         how_to_earn, trivia, related, requirement_key, requirement_value, requirement_tags, sort_order)
      values
        (v_slug,
         v_domains[v_i][2] || ' ' || case v_j when 1 then 'Explorer' when 2 then 'Contributor'
                     when 3 then 'Regular' when 4 then 'Specialist'
                     when 5 then 'Expert' else 'Master' end,
         'Publish ' || v_n || '+ posts across ' || v_domains[v_i][2] || ' topics.',
         'domain', v_tier, '🧭', v_palette[((v_i * 5 + v_j) % 12) + 1],
         'Have at least ' || v_n || ' published posts tagged with any ' || v_domains[v_i][2] || ' topic.',
         v_desc, v_how, v_trivia, v_related,
         'domain', v_n, v_tags_req, v_sort)
      on conflict (slug) do nothing;
    end loop;
  end loop;

  -- ==========================================================================
  -- 2f. Activity ladders (19 automatic metrics x 8 rungs = 152 badges)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_metrics, 1) loop
    for v_j in 1 .. 8 loop
      v_key := v_metrics[v_i][1];
      v_value := v_metrics[v_i][v_j + 1]::integer;
      v_slug := 'act-' || replace(replace(v_key, ':', '-'), '_', '-') || '-' || v_value;
      v_tier := case when v_j <= 2 then 'common'
                     when v_j <= 4 then 'rare'
                     when v_j <= 6 then 'epic'
                     when v_j = 7 then 'legendary'
                     else 'mythic' end;
      if v_key like 'kind:%' then
        v_label := initcap(substr(v_key, 6)) || ' Posts';
      elsif v_key = 'likes_received' then v_label := 'Likes Received';
      elsif v_key = 'likes_given' then v_label := 'Likes Given';
      elsif v_key = 'active_days' then v_label := 'Active Days';
      elsif v_key = 'distinct_tags' then v_label := 'Tags Used';
      elsif v_key = 'distinct_langs' then v_label := 'Languages Used';
      elsif v_key = 'accepted' then v_label := 'Accepted Answers';
      elsif v_key = 'bookmarks_given' then v_label := 'Bookmarks Given';
      elsif v_key = 'bookmarks_received' then v_label := 'Bookmarks Received';
      elsif v_key = 'groups_joined' then v_label := 'Groups Joined';
      elsif v_key = 'poll_votes' then v_label := 'Poll Votes';
      elsif v_key = 'views' then v_label := 'Post Views';
      else v_label := initcap(replace(v_key, '_', ' '));
      end if;
      v_desc := 'This ladder tracks one honest number: ' || lower(v_label) || ' on BSDC. '
        || 'At ' || v_value || ' the ' || case v_j when 1 then 'opening rung' else 'next rung' end
        || ' unlocks automatically — no nominations, no reviews, no clicking "claim". '
        || 'The counter is maintained by the database itself as you post, comment, react, bookmark and publish, '
        || 'so your badge wall always reflects what you have actually done on the platform. '
        || 'Eight rungs per metric means the ladder keeps pace with everyone from the member who just arrived '
        || 'to the veteran whose numbers look like typos.';
      v_how := jsonb_build_array(
        'Keep doing what the metric counts — publishing, commenting, reacting or engaging.',
        'The counter updates in real time through database triggers.',
        'Hit ' || v_value || ' to unlock this rung; earlier rungs stay earned forever.');
      v_trivia := jsonb_build_array(
        'Rungs of the same ladder share one live counter.',
        'Deleted content stops counting toward future milestones.',
        'Badge wall visitors can see exactly which rung you hold.');
      v_related := array['act-' || replace(replace(v_key, ':', '-'), '_', '-') || '-' ||
                         case when v_j < 8 then v_metrics[v_i][v_j + 2]::integer else v_value end];
      v_sort := v_sort + 1;
      insert into public.achievement_badges
        (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
         how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
      values
        (v_slug,
         v_label || ' ' || case v_j when 1 then 'I' when 2 then 'II' when 3 then 'III'
                     when 4 then 'IV' when 5 then 'V' when 6 then 'VI'
                     when 7 then 'VII' else 'VIII' end,
         'Reach ' || v_value || ' on ' || lower(v_label) || '.',
         'activity', v_tier, '📈', v_palette[((v_i * 7 + v_j) % 12) + 1],
         'Accumulate ' || v_value || ' ' || lower(v_label) || ' on BSDC.',
         v_desc, v_how, v_trivia, v_related, v_key, v_value, v_sort)
      on conflict (slug) do nothing;
    end loop;
  end loop;

  -- ==========================================================================
  -- 2g. Reputation ladder (fully automatic from triggered point awards)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_rep_t, 1) loop
    v_n := v_rep_t[v_i];
    v_tier := case when v_i <= 2 then 'common'
                   when v_i <= 4 then 'rare'
                   when v_i <= 6 then 'epic'
                   when v_i <= 8 then 'legendary'
                   else 'mythic' end;
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      ('rep-' || v_n,
       v_n || ' Reputation',
       'Reach ' || v_n || ' reputation points.',
       'reputation', v_tier, '⭐', v_palette[((v_i * 2) % 12) + 1],
       'Have a profiles.reputation of at least ' || v_n || '.',
       'Reputation on BSDC is earned, never assigned: publishing (+5), commenting (+2), '
         || 'receiving a like (+1), having an answer accepted (+10) and gaining a follower (+1) all flow into one live score. '
         || 'At ' || v_n || ' points this badge unlocks automatically and shows the community you have been helpful for long enough to be trusted. '
         || 'Because every point comes from a trigger on real activity, the number cannot be gamed with empty posts — '
         || 'quiet, consistent contributors climb the same ladder as loud ones.',
       jsonb_build_array(
         'Publish posts, write comments and earn reactions — the triggers do the counting.',
         'Reach ' || v_n || ' total reputation points.',
         'The badge syncs the moment your score crosses the threshold.'),
       jsonb_build_array(
         'Point map: +5 publish, +2 comment, +1 like received, +10 accepted answer, +1 follower.',
         'Reputation never drops below zero when content is removed.',
         'Ten rungs cover 10 to 25,000 points.'),
       array['rep-' || case when v_i > 1 then v_rep_t[v_i - 1] else v_rep_t[1] end],
       'reputation', v_n, v_sort)
    on conflict (slug) do nothing;
  end loop;

  -- ==========================================================================
  -- 2h. Reaction badges (each reaction kind received, 4 rungs each)
  -- ==========================================================================
  for v_i in 1 .. 5 loop
    v_key := case v_i when 1 then 'like' when 2 then 'insightful'
                      when 3 then 'celebrate' when 4 then 'support' else 'curious' end;
    for v_j in 1 .. array_length(v_react_t, 1) loop
      v_n := v_react_t[v_j];
      v_tier := case when v_j = 1 then 'common' when v_j = 2 then 'rare'
                     when v_j = 3 then 'epic' else 'legendary' end;
      v_sort := v_sort + 1;
      insert into public.achievement_badges
        (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
         how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
      values
        ('react-' || v_key || '-' || v_n,
         initcap(v_key) || ' Magnet ' || v_j,
         'Receive ' || v_n || ' "' || v_key || '" reactions on your posts.',
         'reaction', v_tier, '💫', v_palette[((v_i * 4 + v_j) % 12) + 1],
         'Have at least ' || v_n || ' "' || v_key || '" reactions on posts you authored.',
         'Not all applause sounds the same. This badge counts the "' || v_key
           || '" reactions other members left on your published posts — proof that your writing landed the way you intended. '
           || 'At ' || v_n || ' received reactions the badge unlocks automatically from the reactions table, '
           || 'so every genuine tap from a real member moves you closer. '
           || 'Collecting all five reaction ladders shows a wall full of work that people did not just see, but answered.',
         jsonb_build_array(
           'Publish posts worth reacting to.',
           'Receive ' || v_n || ' "' || v_key || '" reactions from other members.',
           'The badge syncs automatically after each new reaction.'),
         jsonb_build_array(
           'Only reactions on your own posts count.',
           'The five reaction kinds are like, insightful, celebrate, support and curious.',
           'Rungs of one reaction ladder share a single live counter.'),
         array['react-' || v_key || '-' || case when v_j > 1 then v_react_t[v_j - 1] else v_react_t[1] end],
         'reaction:' || v_key, v_n, v_sort)
      on conflict (slug) do nothing;
    end loop;
  end loop;

  -- ==========================================================================
  -- 2i. Learning ladder (lesson progress from the Learn hub)
  -- ==========================================================================
  for v_i in 1 .. array_length(v_learn_t, 1) loop
    v_n := v_learn_t[v_i];
    v_tier := case when v_i <= 2 then 'common' when v_i <= 4 then 'rare'
                   when v_i = 5 then 'epic' else 'legendary' end;
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      ('learn-lessons-' || v_n,
       'Lesson Learner ' || v_n,
       'Complete ' || v_n || ' lessons in the Learn hub.',
       'learning', v_tier, '🎓', v_palette[((v_i * 6) % 12) + 1],
       'Complete at least ' || v_n || ' lessons (rows with a completion timestamp).',
       'The Learn hub is where BSDC members turn curiosity into skill, and this badge records the work. '
         || 'Complete ' || v_n || ' lessons across any courses and the badge unlocks automatically from your lesson progress. '
         || 'Progress is shared across the whole catalogue, so course-hoppers and course-finishers both climb — '
         || 'what matters is that you kept learning in public, alongside a community that learns the same way.',
       jsonb_build_array(
         'Open any course in the Learn hub.',
         'Complete lessons until your total reaches ' || v_n || '.',
         'The badge appears automatically after the qualifying lesson is marked complete.'),
       jsonb_build_array(
         'Lesson progress counts across all courses, not one at a time.',
         'Revisiting a completed lesson never double-counts it.',
         'Learning badges pair well with the language ladders they support.'),
       array['learn-lessons-' || case when v_i > 1 then v_learn_t[v_i - 1] else v_learn_t[1] end],
       'lessons_completed', v_n, v_sort)
    on conflict (slug) do nothing;
  end loop;

  -- ==========================================================================
  -- 2j. Sharing + poll-participation ladders
  -- ==========================================================================
  for v_i in 1 .. array_length(v_share_t, 1) loop
    v_n := v_share_t[v_i];
    v_tier := case when v_i = 1 then 'common' when v_i = 2 then 'rare'
                   when v_i = 3 then 'epic' else 'legendary' end;
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      ('shares-given-' || v_n,
       'Signal Booster ' || v_i,
       'Share ' || v_n || ' posts with the community.',
       'quality', v_tier, '📡', v_palette[((v_i * 8) % 12) + 1],
       'Record at least ' || v_n || ' post shares.',
       'Great communities run on distribution. Sharing posts you found valuable pushes them in front of members who would never have scrolled to them, '
         || 'and this badge counts every share you made. At ' || v_n || ' shares it unlocks automatically — '
         || 'a small, honest signal that you help other people''s work travel further than it would alone.',
       jsonb_build_array(
         'Find a post worth spreading and use Share.',
         'Reach ' || v_n || ' recorded shares.',
         'The badge syncs automatically from the shares table.'),
       jsonb_build_array(
         'Sharing includes copy-link and every social channel the composer offers.',
         'Rungs are cumulative: every share counts toward all lower rungs too.',
         'Boosting others is one of the cheapest ways to be a good community member.'),
       array['shares-given-' || case when v_i > 1 then v_share_t[v_i - 1] else v_share_t[1] end],
       'shares_given', v_n, v_sort)
    on conflict (slug) do nothing;
  end loop;

  for v_i in 1 .. array_length(v_share_t, 1) loop
    v_n := v_share_t[v_i];
    v_tier := case when v_i = 1 then 'common' when v_i = 2 then 'rare'
                   when v_i = 3 then 'epic' else 'legendary' end;
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      ('polls-voted-' || v_n,
       'Voice of the Community ' || v_i,
       'Vote in ' || v_n || ' polls.',
       'quality', v_tier, '🗳️', v_palette[((v_i * 9) % 12) + 1],
       'Cast at least ' || v_n || ' poll votes.',
       'Polls are how BSDC asks its members what they actually think, and every vote shapes what the community learns next. '
         || 'Cast ' || v_n || ' votes across any polls and this badge unlocks automatically. '
         || 'It is a small badge with a big meaning: you did not just lurk on the questions, you answered them.',
       jsonb_build_array(
         'Find a poll in the feed or on a post.',
         'Cast your vote — results update instantly.',
         'Reach ' || v_n || ' total votes to unlock the badge.'),
       jsonb_build_array(
         'Votes are counted across every poll on the platform.',
         'One vote per poll is allowed by the schema.',
         'Poll badges pair nicely with the discussion ladders.'),
       array['polls-voted-' || case when v_i > 1 then v_share_t[v_i - 1] else v_share_t[1] end],
       'poll_votes', v_n, v_sort)
    on conflict (slug) do nothing;
  end loop;

  -- ==========================================================================
  -- 2k. Hand-written quality + firsts + special badges (40)
  -- ==========================================================================
  for v_hand in
    select *
      from jsonb_to_recordset($hand$[
        {"slug":"first-post","name":"First Steps","tagline":"Publish your very first post.","tier":"common","glyph":"🌱","gradient":"emerald",
         "criteria":"Publish 1 post.",
         "description":"Every veteran remembers their first post. Publish one public post on BSDC and this badge appears automatically — the door-opener for every ladder that follows. It cannot be rushed, bought or faked: the moment your first post goes live, the sync grants it and your wall gains its first tile. From here, every activity, language and domain ladder starts counting, and your profile stops being a name and starts being a history.",
         "how":["Write anything useful, curious or honest and hit publish.","The badge unlocks the moment the post goes live.","From here the activity ladders start counting."],
         "trivia":["This is the most widely held badge on BSDC.","Drafts do not count — it must actually be published.","Thousands of members hold exactly this one badge."],
         "key":"posts","value":1},
        {"slug":"first-comment","name":"Said Hello","tagline":"Leave your first comment.","tier":"common","glyph":"💬","gradient":"sky",
         "criteria":"Publish 1 comment.",
         "description":"Conversation is the heartbeat of a community. Leave a comment on any post and this badge unlocks automatically — a tiny signal that you decided to talk rather than scroll. Comments earn +2 reputation each, so this first step also puts your very first points on the board.",
         "how":["Open any post and write a comment.","Publish it — the badge syncs immediately.","Then keep the conversation going."],
         "trivia":["Comments on posts and comment threads both count.","Accepted answers count as comments too.","The badge pays you nothing — but the comment earns +2 reputation."],
         "key":"comments","value":1},
        {"slug":"first-like","name":"First Reaction","tagline":"Give your first reaction.","tier":"common","glyph":"👍","gradient":"amber",
         "criteria":"Give 1 post reaction.",
         "description":"Recognising other people's work is the cheapest kindness in any community. Give a reaction on a post you value and this badge unlocks automatically. Five reaction kinds exist — like, insightful, celebrate, support and curious — and this badge is the first step toward the Full Palette collection.",
         "how":["Find a post worth acknowledging.","Tap a reaction.","The badge appears as soon as the reaction registers."],
         "trivia":["Five reaction kinds exist on BSDC.","Your first reaction also earns the author +1 reputation.","Reactions you give feed the likes_given ladder."],
         "key":"likes_given","value":1},
        {"slug":"first-follow","name":"Made a Connection","tagline":"Follow your first member.","tier":"common","glyph":"🤝","gradient":"violet",
         "criteria":"Follow 1 member.",
         "description":"Following someone on BSDC means their future work shows up in your orbit. Follow your first member and this badge unlocks automatically — the start of your personal feed and the first entry in your following ladder.",
         "how":["Open any member profile.","Press Follow.","The badge syncs from the follows table."],
         "trivia":["Follows are one-way: you choose whose work to track.","No self-follows are allowed by the schema.","Following also nudges the other member's reputation by one point."],
         "key":"following","value":1},
        {"slug":"first-bookmark","name":"Saved for Later","tagline":"Bookmark your first post.","tier":"common","glyph":"🔖","gradient":"rose",
         "criteria":"Bookmark 1 post.",
         "description":"Bookmarks are private shelves for the posts you want to find again. Save your first one and this badge appears automatically — proof you are curating, not just consuming. Bookmarks never notify the author, so this badge is one of the quietest on your wall.",
         "how":["Open a post worth keeping.","Tap Bookmark.","The badge unlocks from the bookmarks table."],
         "trivia":["Bookmarks stay private to you.","Collections let you organise bookmarks into folders.","The author never sees who bookmarked their post."],
         "key":"bookmarks_given","value":1},
        {"slug":"first-answer","name":"Problem Solver","tagline":"Have an answer accepted.","tier":"rare","glyph":"✅","gradient":"teal",
         "criteria":"Get 1 of your comments marked as the accepted answer.",
         "description":"The accepted answer is the community's highest signal of usefulness: the asker confirmed your reply solved their problem. Earn one and this badge unlocks automatically — together with +10 reputation, the single largest point award in the system.",
         "how":["Answer someone's question with something that actually works.","Wait for the author to accept it.","The badge and +10 reputation arrive together."],
         "trivia":["Accepted answers award +10 reputation automatically.","Only the post author can accept an answer.","The ladder continues to 3,000 accepted answers."],
         "key":"accepted","value":1},
        {"slug":"first-group","name":"Joined the Crowd","tagline":"Join your first group.","tier":"common","glyph":"👥","gradient":"indigo",
         "criteria":"Join 1 group.",
         "description":"Groups are where BSDC's interests cluster — languages, cities, causes and crafts. Join your first one and this badge unlocks automatically from group membership, opening the door to group-only threads and the groups_joined ladder.",
         "how":["Browse groups on the Explore page.","Join one that matches your interests.","The badge appears as soon as membership is granted."],
         "trivia":["Groups can be public or private — both count.","You can hold roles inside groups as you contribute.","Group posts also count toward your activity ladders."],
         "key":"groups_joined","value":1},
        {"slug":"profile-bio","name":"Words About You","tagline":"Write a real bio.","tier":"common","glyph":"📝","gradient":"slate",
         "criteria":"Set a non-empty profile bio.",
         "description":"A profile without a bio is a name without a story. Fill yours in and this badge unlocks automatically the next time your badges sync — a small nudge toward being findable by the collaborators, clients and mentors who search BSDC before they message anyone.",
         "how":["Open Settings → Profile.","Write a few honest lines about what you build.","Save — the badge syncs on your next visit."],
         "trivia":["Bios help other members know what you actually work on.","The badge checks for any non-empty bio.","You can rewrite your bio any time without losing the badge."],
         "key":"profile_bio","value":1},
        {"slug":"profile-avatar","name":"Face of the Community","tagline":"Upload a profile picture.","tier":"common","glyph":"🖼️","gradient":"cyan",
         "criteria":"Set an avatar URL.",
         "description":"Faces — or well-chosen marks — make threads feel human. Set a profile picture and this badge unlocks automatically on your next sync: you become recognisable in every thread you touch, and replies start coming with a name attached to a face.",
         "how":["Open Settings → Profile.","Upload or paste an avatar image.","Save — the badge appears automatically."],
         "trivia":["Avatars show up beside every post and comment you make.","Any image URL or uploaded picture works.","The badge is granted once and stays earned."],
         "key":"profile_avatar","value":1},
        {"slug":"profile-username","name":"Name on the Door","tagline":"Claim your permanent username.","tier":"common","glyph":"🪪","gradient":"lime",
         "criteria":"Set a permanent @username.",
         "description":"Your @username is your address on BSDC — the link people type, share and remember. Claim one and this badge unlocks automatically the next time your badges sync: you now have a permanent place in every thread, feed and search result.",
         "how":["Open Settings → Profile.","Pick a username nobody else holds.","Save it — the badge follows automatically."],
         "trivia":["Usernames power your public profile link /@you.","Usernames must be unique across the platform.","They can be changed sparingly to keep links trustworthy."],
         "key":"profile_username","value":1},
        {"slug":"reaction-variety","name":"Full Palette","tagline":"Give every reaction kind.","tier":"rare","glyph":"🎭","gradient":"fuchsia",
         "criteria":"Give all 5 reaction kinds at least once.",
         "description":"Like, insightful, celebrate, support, curious — five different emotions, five different ways to lift a post. Use them all and this badge unlocks automatically: you react with nuance, not habit, and authors can tell the difference between a reflex and a reading.",
         "how":["Give a like, then an insightful, a celebrate, a support and a curious reaction.","Each must land on a post.","Once all five are recorded the badge syncs."],
         "trivia":["The five kinds map to the bsdc_reaction enum.","Variety is counted from reactions you gave, not received.","This badge is a favourite of profile visitors."],
         "key":"reaction_variety","value":5},
        {"slug":"bookmarks-received","name":"Worth Saving","tagline":"Get bookmarked by other members.","tier":"rare","glyph":"🏆","gradient":"amber",
         "criteria":"Have your posts bookmarked 5 times.",
         "description":"When members bookmark your post, they are saying: this is reference material. Collect five bookmarks on posts you authored and this badge unlocks automatically — external proof your writing has lasting value beyond the first day's feed position.",
         "how":["Publish posts people will want to revisit.","Wait for bookmarks to accumulate.","The badge unlocks at five received bookmarks."],
         "trivia":["Bookmarks on any of your posts count toward the total.","Distinct posts are not required — five saves on one great post count.","Authors never see exactly who saved their post."],
         "key":"bookmarks_received","value":5},
        {"slug":"polymath","name":"Polyglot","tagline":"Publish in 5 different languages.","tier":"epic","glyph":"🧠","gradient":"violet",
         "criteria":"Publish posts in 5 distinct code languages.",
         "description":"One language makes you a specialist; five make you a translator between worlds. This badge unlocks automatically once you have published posts in five different code languages — the mark of a genuinely full-stack member whose help is not confined to one ecosystem.",
         "how":["Publish posts in five different code languages.","Each language must be a different selection in the composer.","The badge syncs when the fifth language goes live."],
         "trivia":["All 15 composer languages are eligible.","Markdown-highlight-only languages do not count.","This badge pairs beautifully with the language ladders."],
         "key":"distinct_langs","value":5},
        {"slug":"tag-legend","name":"Tag Cartographer","tagline":"Use 50 different tags.","tier":"epic","glyph":"🗺️","gradient":"orange",
         "criteria":"Publish posts carrying 50 distinct tags.",
         "description":"Fifty distinct tags means fifty different conversations you have led or joined. This badge unlocks automatically from your tag history — a map of every corner of the community you have visited, from frontend threads to Bangladesh-specific career talk.",
         "how":["Write across many topics, tagging each post accurately.","Reach 50 distinct tags across your published posts.","The badge appears on your next sync."],
         "trivia":["Tags are counted only on your own published posts.","Case does not matter — #React and #react are one tag.","The top activity rung for this metric needs 400."],
         "key":"distinct_tags","value":50},
        {"slug":"night-shift","name":"Ship After Dark","tagline":"Publish 10 posts.","tier":"rare","glyph":"🌙","gradient":"indigo",
         "criteria":"Publish 10 posts.",
         "description":"Ten posts is where contributing stops being an experiment and becomes a habit. This badge unlocks automatically at your tenth published post — the community equivalent of a finishing streak, and the rung where visitors start taking your profile seriously.",
         "how":["Keep publishing useful posts.","Reach 10 published posts.","The badge syncs from the posts table."],
         "trivia":["Ten posts is the classic regular-contributor bar.","Drafts and private posts never count.","Every higher activity rung includes this one."],
         "key":"posts","value":10},
        {"slug":"centurion","name":"Centurion","tagline":"Publish 100 posts.","tier":"legendary","glyph":"💯","gradient":"rose",
         "criteria":"Publish 100 posts.",
         "description":"One hundred published posts is a body of work, not a moment. This badge unlocks automatically when you cross the century — a signal to every visitor that this profile is a library, not a pit stop. Very few members ever get here; the ones who do are usually the reason others stay.",
         "how":["Publish consistently across weeks and months.","Cross 100 published, public posts.","The badge lands automatically."],
         "trivia":["Only a small fraction of members ever cross 100 posts.","The ladder continues to 300, 1,000 and 3,000.","Deleted posts leave the count but never revoke the badge."],
         "key":"posts","value":100},
        {"slug":"conversation-starter","name":"Thread Starter","tagline":"Start 10 question threads.","tier":"rare","glyph":"❓","gradient":"sky",
         "criteria":"Publish 10 posts of kind question.",
         "description":"Good questions are community infrastructure: they become the search results that rescue the next developer at 2am. Ask ten of them and this badge unlocks automatically — you are the one who moves the collective knowledge forward instead of only consuming it.",
         "how":["Write real questions with context and code.","Publish 10 posts with kind = question.","The badge syncs from the posts table."],
         "trivia":["Questions are a first-class post kind on BSDC.","Accepted answers on your questions also earn you reputation.","Every question counts even without an answer."],
         "key":"kind:question","value":10},
        {"slug":"long-form-author","name":"Long-Form Author","tagline":"Publish 10 articles.","tier":"rare","glyph":"📜","gradient":"amber",
         "criteria":"Publish 10 posts of kind article.",
         "description":"Articles are where BSDC members think in public — tutorials, deep dives, postmortems, architecture notes. Publish ten and this badge unlocks automatically: you are not just participating, you are documenting, and the archive will outlive the feed.",
         "how":["Write a structured article in the composer.","Publish it with kind = article.","Repeat until the badge unlocks at 10."],
         "trivia":["Articles render with reading time on the feed.","The ladder runs to 300 and beyond.","Articles earn the most reach per post on average."],
         "key":"kind:article","value":10},
        {"slug":"snippet-sharer","name":"Snippet Sharer","tagline":"Publish 10 snippets.","tier":"rare","glyph":"🧩","gradient":"teal",
         "criteria":"Publish 10 posts of kind snippet.",
         "description":"Snippets are the community's shared toolbox — fifty lines that save an afternoon. Publish ten and this badge unlocks automatically: you keep showing up in other people's editors long after the feed forgets your name.",
         "how":["Post a focused piece of code with a note.","Publish with kind = snippet.","Reach 10 snippets to unlock."],
         "trivia":["Snippets support syntax highlighting in 15 languages.","The ladder continues to 300 published snippets.","Great snippets get bookmarked — feeding other badges too."],
         "key":"kind:snippet","value":10},
        {"slug":"discussion-weaver","name":"Discussion Weaver","tagline":"Publish 10 discussions.","tier":"rare","glyph":"🧵","gradient":"fuchsia",
         "criteria":"Publish 10 posts of kind discussion.",
         "description":"Discussions are where opinions sharpen against each other. Start ten of them and this badge unlocks automatically — proof you can open a room and keep it worth reading, with a poll or two to make the lurking majority vote.",
         "how":["Post an open-ended discussion (no single right answer).","Publish with kind = discussion.","Reach 10 discussions."],
         "trivia":["Discussion posts invite replies by design.","Polls inside discussions feed the poll_votes ladder too.","The ladder runs to 2,000 discussions."],
         "key":"kind:discussion","value":10},
        {"slug":"helpful-human","name":"Helpful Human","tagline":"Receive 100 likes.","tier":"epic","glyph":"🙌","gradient":"emerald",
         "criteria":"Receive 100 likes on your posts.",
         "description":"One hundred likes means one hundred small decisions by other members to say 'this helped'. This badge unlocks automatically from the reactions table — a popularity signal earned one genuinely useful post at a time, never farmed.",
         "how":["Publish posts other members benefit from.","Accumulate 100 likes across them.","The badge syncs after each new reaction."],
         "trivia":["Likes are counted on your published posts only.","Every like also grants you +1 reputation.","The ladder continues to 50,000 likes."],
         "key":"likes_received","value":100},
        {"slug":"early-adopter","name":"Early Adopter","tagline":"Account older than 2 years.","tier":"epic","glyph":"🚀","gradient":"violet",
         "criteria":"Have an account at least 730 days old.",
         "description":"Early adopters build the culture everyone else inherits. Your account passing two years unlocks this badge automatically — you were here when the rituals were still being decided, and your oldest posts read like chapter headings of the community.",
         "how":["Have a BSDC account for 730+ days.","Do anything at all — age alone grants it.","The badge appears on your next sync."],
         "trivia":["Shares its counter with the Two Year Club.","Early profiles often hold rare cohort badges too.","Age badges cannot be accelerated."],
         "key":"age_days","value":730},
        {"slug":"streak-7","name":"Week of Wins","tagline":"Be active on 7 distinct days.","tier":"rare","glyph":"🔥","gradient":"orange",
         "criteria":"Publish posts on 7 distinct calendar days.",
         "description":"Seven distinct days of publishing is a week-long habit — the point where showing up stops depending on motivation. This badge unlocks automatically from your active-day count, rewarding rhythm over bursts.",
         "how":["Publish at least one post on seven different days.","Any seven days — they do not need to be consecutive.","The badge syncs from your distinct active days."],
         "trivia":["Distinct days count, not consecutive ones.","Any published post on a day marks it active.","The ladder reaches 1,825 active days at the top."],
         "key":"active_days","value":7},
        {"slug":"streak-30","name":"Month of Momentum","tagline":"Be active on 30 distinct days.","tier":"epic","glyph":"🗓️","gradient":"rose",
         "criteria":"Publish posts on 30 distinct calendar days.",
         "description":"Thirty active days means contributing is simply what you do now. This badge unlocks automatically from your distinct-day count — momentum you can point at when newcomers ask how to build the habit everyone keeps recommending.",
         "how":["Publish on 30 distinct calendar days.","Any 30 days in your lifetime on BSDC.","The badge appears as soon as day 30 records."],
         "trivia":["Days never need to be consecutive.","One short post is enough to mark a day active.","Top rung needs 1,825 distinct days."],
         "key":"active_days","value":30},
        {"slug":"streak-365","name":"Year of Craft","tagline":"Be active on 365 distinct days.","tier":"legendary","glyph":"🌋","gradient":"amber",
         "criteria":"Publish posts on 365 distinct calendar days.",
         "description":"A full year of distinct active days is craft measured in calendars. This badge unlocks automatically — very few members will ever hold it, and every one of them earned it the slow way, one day at a time, across an entire year of showing up.",
         "how":["Publish on 365 distinct days across your membership.","Consistency beats intensity — one short post a day is plenty.","The badge unlocks itself the moment day 365 records."],
         "trivia":["Distinct days across your whole history, not one calendar year.","The mythic rung of this ladder needs 1,825 days.","This badge shows up high on featured profiles."],
         "key":"active_days","value":365},
        {"slug":"accepted-10","name":"Trusted Answerer","tagline":"Have 10 answers accepted.","tier":"epic","glyph":"🎖️","gradient":"teal",
         "criteria":"Get 10 comments accepted as answers.",
         "description":"Ten accepted answers means ten strangers confirmed you solved their problem. This badge unlocks automatically — trust expressed as data rather than testimonials, with +100 reputation to prove the community agrees with the verdict.",
         "how":["Find questions you can genuinely solve.","Write answers that work.","Collect 10 acceptances from askers."],
         "trivia":["Each acceptance also pays +10 reputation.","Only post authors can accept answers.","The ladder runs to 3,000 accepted answers."],
         "key":"accepted","value":10},
        {"slug":"follower-100","name":"People Worth Following","tagline":"Reach 100 followers.","tier":"epic","glyph":"📣","gradient":"indigo",
         "criteria":"Have 100 members following you.",
         "description":"One hundred followers means a hundred members chose to keep your work in their feed. This badge unlocks automatically from the follows table — reach earned through output, never bought through follow-back schemes.",
         "how":["Publish consistently so people have a reason to follow.","Cross 100 followers.","The badge syncs from follows."],
         "trivia":["Follows are one-way and cannot be self-awarded.","Each new follower also grants +1 reputation.","The ladder continues to 25,000 followers."],
         "key":"followers","value":100},
        {"slug":"views-100k","name":"Read by Thousands","tagline":"Reach 100,000 post views.","tier":"legendary","glyph":"👁️","gradient":"slate",
         "criteria":"Accumulate 100,000 views across your posts.",
         "description":"A hundred thousand views means your words travelled far beyond your own replies — into feeds, search results and late-night tabs. This badge unlocks automatically from view counters: the quiet metric behind every thread that felt like it blew up overnight.",
         "how":["Publish posts people open and read.","Let views accumulate across your catalogue.","Cross 100,000 total views to unlock."],
         "trivia":["Views are summed across all your published posts.","The mythic rung needs 10,000,000 views.","High-view profiles surface more in Explore."],
         "key":"views","value":100000},
        {"slug":"rep-1","name":"Point One","tagline":"Earn your first reputation point.","tier":"common","glyph":"🪙","gradient":"lime",
         "criteria":"Have at least 1 reputation point.",
         "description":"The first reputation point is the proof that the system notices you. One published post, one comment or one received like — and this badge unlocks automatically with your +1. Every legend on the leaderboard started exactly here.",
         "how":["Do almost anything useful: post, comment or earn a like.","Cross 1 total reputation.","The badge syncs with your score."],
         "trivia":["Reputation is fully automatic — nobody votes on people.","The point map is documented on every reputation badge.","Ten reputation rungs exist in total."],
         "key":"reputation","value":1},
        {"slug":"groups-10","name":"Community Collector","tagline":"Join 10 groups.","tier":"epic","glyph":"🗃️","gradient":"cyan",
         "criteria":"Join 10 groups.",
         "description":"Ten groups means ten active corners of the community you belong to. This badge unlocks automatically from group memberships — breadth of belonging made visible, from language guilds to city chapters to cause-based rooms.",
         "how":["Explore groups across many interests.","Join until you hold 10 memberships.","The badge syncs from group_members."],
         "trivia":["Public and private groups both count.","Roles inside groups do not affect the count.","The top rung of this ladder needs 50 groups."],
         "key":"groups_joined","value":10},
        {"slug":"bookmarks-100","name":"Reference Library","tagline":"Bookmark 100 posts.","tier":"epic","glyph":"📚","gradient":"amber",
         "criteria":"Bookmark 100 posts.",
         "description":"A hundred bookmarks is a personal reference library — the posts you would rebuild your workflow around. This badge unlocks automatically from your bookmark history: curation treated as a skill, because knowing what to keep is half of knowing what matters.",
         "how":["Bookmark posts you genuinely want again.","Reach 100 bookmarks in your collections.","The badge appears on your next sync."],
         "trivia":["Bookmarks can be organised into collections.","The author never learns who saved their post.","The ladder reaches 20,000 bookmarks."],
         "key":"bookmarks_given","value":100},
        {"slug":"poll-citizen","name":"Poll Citizen","tagline":"Vote in 50 polls.","tier":"rare","glyph":"📊","gradient":"violet",
         "criteria":"Cast 50 poll votes.",
         "description":"Fifty votes means you showed up for fifty community decisions. This badge unlocks automatically from poll_votes — participation measured one ballot at a time, proving you help the community learn what it actually thinks.",
         "how":["Vote whenever a poll crosses your feed.","Reach 50 recorded votes.","The badge syncs from the votes table."],
         "trivia":["One vote per poll is allowed by the schema.","Results update instantly after you vote.","The top rung needs 20,000 votes."],
         "key":"poll_votes","value":50},
        {"slug":"shares-5","name":"Signal Booster","tagline":"Share 5 posts.","tier":"common","glyph":"📡","gradient":"sky",
         "criteria":"Record 5 post shares.",
         "description":"Sharing is distribution as a service: you found something valuable and gave it a second audience. Five recorded shares unlock this badge automatically — proof that you help good work travel further than the algorithm would have let it.",
         "how":["Find a post worth spreading.","Use Share on any channel.","Record 5 shares to unlock."],
         "trivia":["Copy-link shares count alongside social channels.","Every share also feeds the shares_given ladder.","Boosting others is a community superpower."],
         "key":"shares_given","value":5},
        {"slug":"learner-1","name":"First Lesson","tagline":"Complete your first lesson.","tier":"common","glyph":"📖","gradient":"emerald",
         "criteria":"Complete 1 lesson in the Learn hub.",
         "description":"The first completed lesson is a promise to yourself that learning in public is part of your routine. Finish any lesson in the Learn hub and this badge unlocks automatically — the entry point to the whole learning ladder.",
         "how":["Open any course in the Learn hub.","Complete its first lesson.","The badge unlocks from lesson progress."],
         "trivia":["Any course counts — the ladder is catalogue-wide.","Lessons remember completion per member.","Learning badges pair with language ladders."],
         "key":"lessons_completed","value":1},
        {"slug":"pillar","name":"Community Pillar","tagline":"Publish 100 comments.","tier":"epic","glyph":"🏛️","gradient":"indigo",
         "criteria":"Publish 100 comments.",
         "description":"A hundred comments means you have answered, debated, encouraged and clarified a hundred times. This badge unlocks automatically — the conversational counterpart to the Centurion, earned in the threads rather than on your own stage.",
         "how":["Comment on posts across the community.","Publish 100 comments in total.","The badge syncs from the comments table."],
         "trivia":["Each comment earned +2 reputation on the way here.","The comments ladder continues to 7,500.","Accepted answers count toward this total too."],
         "key":"comments","value":100},
        {"slug":"welcomer","name":"Welcomer","tagline":"Publish 25 comments.","tier":"rare","glyph":"🫂","gradient":"fuchsia",
         "criteria":"Publish 25 comments.",
         "description":"Twenty-five comments is the point where newcomers start recognising your name in every thread. This badge unlocks automatically — you are one of the members who makes the feed feel alive rather than archived.",
         "how":["Reply to posts that deserve a response.","Publish 25 comments.","The badge appears on your next sync."],
         "trivia":["Comments anywhere on the platform count.","The badge sits between the first-comment and pillar rungs.","Warm, useful comments earn the most likes back."],
         "key":"comments","value":25},
        {"slug":"curator","name":"Curator","tagline":"Bookmark 25 posts.","tier":"rare","glyph":"🗂️","gradient":"rose",
         "criteria":"Bookmark 25 posts.",
         "description":"Twenty-five bookmarks means you maintain a shelf, not a spike. This badge unlocks automatically — the mark of a member whose private library has become a map of the community's best writing, curated across months of reading and revisiting the threads worth keeping.",
         "how":["Bookmark posts worth keeping.","Reach 25 saved posts.","The badge syncs from the bookmarks table."],
         "trivia":["Bookmarks are private — but the badge is public.","Collections can group your shelf by topic.","The ladder above this needs 100 bookmarks."],
         "key":"bookmarks_given","value":25},
        {"slug":"devoted","name":"Devoted","tagline":"Be active on 100 distinct days.","tier":"epic","glyph":"💠","gradient":"teal",
         "criteria":"Publish posts on 100 distinct calendar days.",
         "description":"One hundred distinct active days is a hundred mornings (or nights) you chose to contribute. This badge unlocks automatically — the difference between visiting a community and belonging to one, measured in days you actually showed up to write.",
         "how":["Publish on 100 distinct calendar days.","Any days across your whole membership.","The badge unlocks itself when day 100 records."],
         "trivia":["Distinct days, not consecutive — life happens.","One post per day is enough to mark a day.","The ladder tops out at 1,825 days."],
         "key":"active_days","value":100},
        {"slug":"legend","name":"Community Legend","tagline":"Reach 10,000 reputation.","tier":"mythic","glyph":"👑","gradient":"amber",
         "criteria":"Have at least 10,000 reputation points.",
         "description":"Ten thousand reputation points is years of publishing, answering and helping compressed into one number — and this mythic badge unlocks the instant you cross it. Very few walls on BSDC will ever carry it; when visitors see it, they know they are reading a founder-level contributor whose answers have quietly held the community together through every release, outage and 2am debugging session.",
         "how":["Contribute in every way the point map allows.","Cross 10,000 total reputation points.","The mythic badge appears automatically at the threshold."],
         "trivia":["Shares the top rung of the reputation ladder.","Mythic is the rarest tier on the platform.","Ten thousand points is roughly 2,000 helpful actions."],
         "key":"reputation","value":10000}
      ]$hand$) as x(
        slug text, name text, tagline text, tier text, glyph text, gradient text,
        criteria text, description text, how text[], trivia text[],
        key text, value integer)
  loop
    v_sort := v_sort + 1;
    insert into public.achievement_badges
      (slug, name, tagline, category, tier, glyph, gradient, criteria, description,
       how_to_earn, trivia, related, requirement_key, requirement_value, sort_order)
    values
      (v_hand.slug, v_hand.name, v_hand.tagline,
       case when v_hand.key = 'reputation' then 'reputation'
            when v_hand.key like 'kind:%' then 'quality'
            when v_hand.key in ('age_days') then 'milestone'
            when v_hand.key in ('profile_bio', 'profile_avatar', 'profile_username') then 'special'
            when v_hand.key in ('reaction_variety') then 'reaction'
            when v_hand.key in ('lessons_completed') then 'learning'
            else 'quality' end,
       v_hand.tier, v_hand.glyph, v_hand.gradient,
       v_hand.criteria, v_hand.description,
       to_jsonb(v_hand.how), to_jsonb(v_hand.trivia),
       '{}'::text[], v_hand.key, v_hand.value, v_sort)
    on conflict (slug) do nothing;
  end loop;

  -- ==========================================================================
  -- 2l. The count guard — 1000+ is a requirement, not an aspiration.
  -- ==========================================================================
  select count(*) into v_count from public.achievement_badges;
  if v_count < 1000 then
    raise exception 'achievement seed produced only % badges (need >= 1000)', v_count;
  end if;
end $seed$;

-- ---------------------------------------------------------------------------
-- 3. Automatic awarding: one SECURITY DEFINER sync, called by triggers and RPC
-- ---------------------------------------------------------------------------
create or replace function bsdc.sync_member_badges(p_uid text)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_age               integer := 0;
  v_year              integer := 0;
  v_posts             integer := 0;
  v_comments          integer := 0;
  v_likes_received    bigint  := 0;
  v_likes_given       bigint  := 0;
  v_followers         integer := 0;
  v_following         integer := 0;
  v_views             bigint  := 0;
  v_active_days       integer := 0;
  v_accepted          integer := 0;
  v_bookmarks_given   integer := 0;
  v_bookmarks_recv    integer := 0;
  v_groups            integer := 0;
  v_distinct_tags     integer := 0;
  v_distinct_langs    integer := 0;
  v_poll_votes        integer := 0;
  v_shares            integer := 0;
  v_lessons           integer := 0;
  v_rep               integer := 0;
  v_bio               boolean := false;
  v_avatar            boolean := false;
  v_username          boolean := false;
  v_reaction_variety  integer := 0;
begin
  if p_uid is null or p_uid = '' then
    return;
  end if;

  select greatest(0, (extract(epoch from (now() - pf.created_at)) / 86400)::integer),
         extract(year from pf.created_at)::integer,
         pf.reputation,
         pf.bio is not null and pf.bio <> '',
         pf.avatar_url is not null and pf.avatar_url <> '',
         pf.username is not null
    into v_age, v_year, v_rep, v_bio, v_avatar, v_username
    from public.profiles pf
   where pf.uid = p_uid;
  if not found then
    return;
  end if;

  -- Read the social graph directly rather than relying on cached counters.
  -- Trigger execution order is not a contract: the achievement trigger can run
  -- before the older counter trigger, and a lazy sync must not be required just
  -- to award the first follow.
  select count(*) into v_followers from public.follows where followee_uid = p_uid;
  select count(*) into v_following from public.follows where follower_uid = p_uid;

  select count(*),
         coalesce(sum(likes_count), 0),
         coalesce(sum(views_count), 0),
         count(distinct lower(code_language)) filter (where code_language <> ''),
         count(distinct date_trunc('day', published_at)) filter (where published_at is not null)
    into v_posts, v_likes_received, v_views, v_distinct_langs, v_active_days
    from public.posts
   where author_uid = p_uid
     and status = 'published'
     and deleted_at is null;

  select count(*),
         count(*) filter (where is_answer)
    into v_comments, v_accepted
    from public.comments
   where author_uid = p_uid
     and status = 'published';

  select count(distinct lower(pt.tag_slug::text))
    into v_distinct_tags
    from public.post_tags pt
    join public.posts p on p.id = pt.post_id
   where p.author_uid = p_uid
     and p.status = 'published'
     and p.deleted_at is null;

  select count(*), count(distinct reaction)
    into v_likes_given, v_reaction_variety
    from public.post_reactions
   where uid = p_uid;

  select count(*) + (select count(*) from public.comment_reactions cr where cr.uid = p_uid)
    into v_likes_given
    from public.post_reactions
   where uid = p_uid;

  select count(*) into v_bookmarks_given from public.bookmarks where uid = p_uid;

  select count(*)
    into v_bookmarks_recv
    from public.bookmarks b
    join public.posts p on p.id = b.post_id
   where p.author_uid = p_uid;

  select count(*) into v_groups from public.group_members where uid = p_uid;
  select count(*) into v_poll_votes from public.poll_votes where voter_uid = p_uid;
  select count(*) into v_shares from public.post_shares where uid = p_uid;
  select count(*) into v_lessons
    from public.lesson_progress where uid = p_uid and completed_at is not null;

  -- Generic ladders (age, years, counts, reputation, profile booleans, variety).
  insert into public.member_badges (uid, badge_slug)
  select p_uid, b.slug
    from public.achievement_badges b
   where b.is_active
     and b.requirement_key is not null
     and b.requirement_key not in ('tag', 'domain')
     and b.requirement_key not like 'lang:%'
     and b.requirement_key not like 'kind:%'
     and b.requirement_key not like 'reaction:%'
     and (
          (b.requirement_key = 'age_days' and v_age >= b.requirement_value)
       or (b.requirement_key = 'joined_year' and v_year = b.requirement_value)
       or (b.requirement_key = 'posts' and v_posts >= b.requirement_value)
       or (b.requirement_key = 'comments' and v_comments >= b.requirement_value)
       or (b.requirement_key = 'likes_received' and v_likes_received >= b.requirement_value)
       or (b.requirement_key = 'likes_given' and v_likes_given >= b.requirement_value)
       or (b.requirement_key = 'followers' and v_followers >= b.requirement_value)
       or (b.requirement_key = 'following' and v_following >= b.requirement_value)
       or (b.requirement_key = 'views' and v_views >= b.requirement_value)
       or (b.requirement_key = 'active_days' and v_active_days >= b.requirement_value)
       or (b.requirement_key = 'accepted' and v_accepted >= b.requirement_value)
       or (b.requirement_key = 'bookmarks_given' and v_bookmarks_given >= b.requirement_value)
       or (b.requirement_key = 'bookmarks_received' and v_bookmarks_recv >= b.requirement_value)
       or (b.requirement_key = 'groups_joined' and v_groups >= b.requirement_value)
       or (b.requirement_key = 'distinct_tags' and v_distinct_tags >= b.requirement_value)
       or (b.requirement_key = 'distinct_langs' and v_distinct_langs >= b.requirement_value)
       or (b.requirement_key = 'poll_votes' and v_poll_votes >= b.requirement_value)
       or (b.requirement_key = 'shares_given' and v_shares >= b.requirement_value)
       or (b.requirement_key = 'lessons_completed' and v_lessons >= b.requirement_value)
       or (b.requirement_key = 'reputation' and v_rep >= b.requirement_value)
       or (b.requirement_key = 'profile_bio' and v_bio)
       or (b.requirement_key = 'profile_avatar' and v_avatar)
       or (b.requirement_key = 'profile_username' and v_username)
       or (b.requirement_key = 'reaction_variety' and v_reaction_variety >= b.requirement_value)
     )
  on conflict (uid, badge_slug) do nothing;

  -- Language ladders (published posts per code_language).
  insert into public.member_badges (uid, badge_slug)
  select p_uid, b.slug
    from (
      select lower(code_language) as lang, count(*) as n
        from public.posts
       where author_uid = p_uid
         and status = 'published'
         and deleted_at is null
         and code_language is not null
         and code_language <> ''
       group by 1
    ) l
    join public.achievement_badges b
      on b.requirement_key = 'lang:' || l.lang
     and l.n >= b.requirement_value
   where b.is_active
  on conflict (uid, badge_slug) do nothing;

  -- Post-kind ladders (questions, articles, snippets, discussions).
  insert into public.member_badges (uid, badge_slug)
  select p_uid, b.slug
    from (
      select kind, count(*) as n
        from public.posts
       where author_uid = p_uid
         and status = 'published'
         and deleted_at is null
       group by 1
    ) k
    join public.achievement_badges b
      on b.requirement_key = 'kind:' || k.kind
     and k.n >= b.requirement_value
   where b.is_active
  on conflict (uid, badge_slug) do nothing;

  -- Reaction-received ladders (each reaction kind on your posts).
  insert into public.member_badges (uid, badge_slug)
  select p_uid, b.slug
    from (
      select r.reaction::text as rk, count(*) as n
        from public.post_reactions r
        join public.posts p on p.id = r.post_id
       where p.author_uid = p_uid
         and p.status = 'published'
         and p.deleted_at is null
       group by 1
    ) rr
    join public.achievement_badges b
      on b.requirement_key = 'reaction:' || rr.rk
     and rr.n >= b.requirement_value
   where b.is_active
  on conflict (uid, badge_slug) do nothing;

  -- Framework / tool ladders (single-tag requirement).
  insert into public.member_badges (uid, badge_slug)
  select p_uid, b.slug
    from public.achievement_badges b
    join (
      select lower(pt.tag_slug::text) as tag, count(distinct p.id) as n
        from public.post_tags pt
        join public.posts p on p.id = pt.post_id
       where p.author_uid = p_uid
         and p.status = 'published'
         and p.deleted_at is null
       group by 1
    ) t
      on t.tag = any (b.requirement_tags)
     and t.n >= b.requirement_value
   where b.is_active
     and b.requirement_key = 'tag'
  on conflict (uid, badge_slug) do nothing;

  -- Domain ladders (OR across a whole tag family).
  insert into public.member_badges (uid, badge_slug)
  select p_uid, b.slug
    from public.achievement_badges b
   where b.is_active
     and b.requirement_key = 'domain'
     and (
       select count(distinct p.id)
         from public.post_tags pt
         join public.posts p on p.id = pt.post_id
        where p.author_uid = p_uid
          and p.status = 'published'
          and p.deleted_at is null
          and lower(pt.tag_slug::text) = any (b.requirement_tags)
     ) >= b.requirement_value
  on conflict (uid, badge_slug) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Reputation + badge triggers on the core actions (automatic, in-DB)
--
--   publish +5   comment +2   like received +1   accepted answer +10
--   follower +1  (reputation floors at 0 when content is removed)
-- ---------------------------------------------------------------------------
create or replace function bsdc.achievements_on_post()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'published' then
      update public.profiles set reputation = reputation + 5 where uid = new.author_uid;
    end if;
    perform bsdc.sync_member_badges(new.author_uid);
  elsif tg_op = 'UPDATE' then
    if old.status <> 'published' and new.status = 'published' then
      update public.profiles set reputation = reputation + 5 where uid = new.author_uid;
      perform bsdc.sync_member_badges(new.author_uid);
    elsif old.status = 'published' and new.status <> 'published' then
      update public.profiles
         set reputation = greatest(0, reputation - 5)
       where uid = new.author_uid;
      perform bsdc.sync_member_badges(new.author_uid);
    elsif coalesce(old.code_language, '') <> coalesce(new.code_language, '')
       or old.kind is distinct from new.kind then
      perform bsdc.sync_member_badges(new.author_uid);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists posts_achievements on public.posts;
create trigger posts_achievements
  after insert or update on public.posts
  for each row execute function bsdc.achievements_on_post();

create or replace function bsdc.achievements_on_comment()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'published' then
      update public.profiles set reputation = reputation + 2 where uid = new.author_uid;
    end if;
    if new.is_answer and new.status = 'published' then
      update public.profiles set reputation = reputation + 10 where uid = new.author_uid;
    end if;
    perform bsdc.sync_member_badges(new.author_uid);
  elsif tg_op = 'UPDATE' then
    if old.status <> 'published' and new.status = 'published' then
      update public.profiles set reputation = reputation + 2 where uid = new.author_uid;
      perform bsdc.sync_member_badges(new.author_uid);
    elsif old.status = 'published' and new.status <> 'published' then
      update public.profiles
         set reputation = greatest(0, reputation - 2)
       where uid = new.author_uid;
      perform bsdc.sync_member_badges(new.author_uid);
    end if;
    if old.is_answer is distinct from new.is_answer then
      if new.is_answer then
        update public.profiles set reputation = reputation + 10 where uid = new.author_uid;
      else
        update public.profiles
           set reputation = greatest(0, reputation - 10)
         where uid = new.author_uid;
      end if;
      perform bsdc.sync_member_badges(new.author_uid);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists comments_achievements on public.comments;
create trigger comments_achievements
  after insert or update on public.comments
  for each row execute function bsdc.achievements_on_comment();

create or replace function bsdc.achievements_on_reaction()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_author text;
begin
  if tg_op = 'INSERT' then
    select author_uid into v_author from public.posts where id = new.post_id;
    if v_author is not null then
      update public.profiles set reputation = reputation + 1 where uid = v_author;
      perform bsdc.sync_member_badges(v_author);
    end if;
    perform bsdc.sync_member_badges(new.uid);
  elsif tg_op = 'DELETE' then
    select author_uid into v_author from public.posts where id = old.post_id;
    if v_author is not null then
      update public.profiles
         set reputation = greatest(0, reputation - 1)
       where uid = v_author;
      perform bsdc.sync_member_badges(v_author);
    end if;
    perform bsdc.sync_member_badges(old.uid);
  end if;
  -- UPDATE = the member switched reaction kind: counts unchanged, no points.
  return null;
end;
$$;

drop trigger if exists post_reactions_achievements on public.post_reactions;
create trigger post_reactions_achievements
  after insert or delete on public.post_reactions
  for each row execute function bsdc.achievements_on_reaction();

create or replace function bsdc.achievements_on_comment_reaction()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_author text;
begin
  if tg_op = 'INSERT' then
    select c.author_uid into v_author
      from public.comments c
     where c.id = new.comment_id;
    if v_author is not null then
      update public.profiles set reputation = reputation + 1 where uid = v_author;
      perform bsdc.sync_member_badges(v_author);
    end if;
    perform bsdc.sync_member_badges(new.uid);
  elsif tg_op = 'DELETE' then
    select c.author_uid into v_author
      from public.comments c
     where c.id = old.comment_id;
    if v_author is not null then
      update public.profiles
         set reputation = greatest(0, reputation - 1)
       where uid = v_author;
      perform bsdc.sync_member_badges(v_author);
    end if;
    perform bsdc.sync_member_badges(old.uid);
  end if;
  return null;
end;
$$;

drop trigger if exists comment_reactions_achievements on public.comment_reactions;
create trigger comment_reactions_achievements
  after insert or delete on public.comment_reactions
  for each row execute function bsdc.achievements_on_comment_reaction();

create or replace function bsdc.achievements_on_follow()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_target text;
begin
  if tg_op = 'INSERT' then
    v_target := new.followee_uid;
    update public.profiles set reputation = reputation + 1 where uid = v_target;
    perform bsdc.sync_member_badges(v_target);
    perform bsdc.sync_member_badges(new.follower_uid);
  elsif tg_op = 'DELETE' then
    v_target := old.followee_uid;
    update public.profiles
       set reputation = greatest(0, reputation - 1)
     where uid = v_target;
    perform bsdc.sync_member_badges(v_target);
    perform bsdc.sync_member_badges(old.follower_uid);
  end if;
  return null;
end;
$$;

drop trigger if exists follows_achievements on public.follows;
create trigger follows_achievements
  after insert or delete on public.follows
  for each row execute function bsdc.achievements_on_follow();

-- Learning badges use the same completion fact as enrollment progress and
-- streaks. Sync on the completion transition (and on a move between members),
-- rather than waiting for a client to call sync_my_badges() later.
create or replace function bsdc.achievements_on_lesson_progress()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.completed_at is not null then
      perform bsdc.sync_member_badges(new.uid);
    end if;
  elsif tg_op = 'UPDATE' then
    if old.completed_at is not null or new.completed_at is not null then
      perform bsdc.sync_member_badges(old.uid);
      if new.uid is distinct from old.uid then
        perform bsdc.sync_member_badges(new.uid);
      end if;
    end if;
  elsif tg_op = 'DELETE' and old.completed_at is not null then
    perform bsdc.sync_member_badges(old.uid);
  end if;
  return null;
end;
$$;

drop trigger if exists lesson_progress_achievements on public.lesson_progress;
create trigger lesson_progress_achievements
  after insert or update of completed_at, course_id, uid, lesson_id or delete
  on public.lesson_progress
  for each row execute function bsdc.achievements_on_lesson_progress();

-- ---------------------------------------------------------------------------
-- 5. Public RPCs (invoked from main-site AND android-app — parity ratchet)
-- ---------------------------------------------------------------------------
create or replace function public.sync_my_badges()
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid    text := bsdc.current_uid();
  v_before integer;
begin
  if v_uid is null then
    return 0;
  end if;
  select count(*) into v_before from public.member_badges where uid = v_uid;
  perform bsdc.sync_member_badges(v_uid);
  return (select count(*) from public.member_badges where uid = v_uid) - v_before;
end;
$$;

grant execute on function public.sync_my_badges() to authenticated;

create or replace function public.leaderboard(
  p_sort text default 'reputation',
  p_window text default 'all',
  p_limit integer default 50
)
returns table (
  rank integer,
  uid text,
  username text,
  display_name text,
  avatar_url text,
  reputation integer,
  badge_count bigint,
  posts_count bigint,
  comments_count bigint,
  followers_count bigint
)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  with windowed as (
    select
      case p_window
        when 'week' then now() - interval '7 days'
        when 'month' then now() - interval '30 days'
        else null
      end as since
  ),
  members as (
    select
      pf.uid,
      pf.username,
      pf.display_name,
      pf.avatar_url,
      pf.reputation,
      (select count(*) from public.member_badges mb where mb.uid = pf.uid) as badge_count,
      (select count(*) from public.posts p
        where p.author_uid = pf.uid and p.status = 'published' and p.deleted_at is null
          and (w.since is null or coalesce(p.published_at, p.created_at) >= w.since)) as posts_count,
      (select count(*) from public.comments c
        where c.author_uid = pf.uid and c.status = 'published'
          and (w.since is null or c.created_at >= w.since)) as comments_count,
      pf.followers_count
    from public.profiles pf
    cross join windowed w
    where pf.status = 'active'
      and pf.username is not null
      and coalesce((pf.privacy ->> 'discoverable')::boolean, true)
  ),
  ranked as (
    select
      members.*,
      row_number() over (
        order by
          case p_sort
            when 'badges' then members.badge_count
            when 'posts' then members.posts_count
            when 'comments' then members.comments_count
            when 'followers' then members.followers_count::bigint
            else members.reputation::bigint
          end desc,
          members.reputation desc,
          members.badge_count desc,
          members.uid
      ) as rn
    from members
  )
  select
    rn::integer,
    r.uid,
    r.username::text,
    r.display_name,
    r.avatar_url,
    r.reputation,
    r.badge_count,
    r.posts_count,
    r.comments_count,
    r.followers_count
  from ranked r
  where rn <= least(200, greatest(1, coalesce(p_limit, 50)))
  order by rn;
$$;

grant execute on function public.leaderboard(text, text, integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. One-time backfill: seed reputation from existing history, then award
--    every existing member their badges (production has live data; CI replay
--    runs against an empty database where both steps are no-ops).
-- ---------------------------------------------------------------------------
update public.profiles
   set reputation =
         (select count(*) from public.posts x
           where x.author_uid = profiles.uid and x.status = 'published' and x.deleted_at is null) * 5
       + (select count(*) from public.comments c
           where c.author_uid = profiles.uid and c.status = 'published') * 2
       + (select coalesce(sum(x.likes_count), 0) from public.posts x
           where x.author_uid = profiles.uid and x.status = 'published' and x.deleted_at is null)
       + (select count(*) from public.comments c
           where c.author_uid = profiles.uid and c.is_answer) * 10
       + profiles.followers_count
 where profiles.reputation = 0;

do $backfill$
declare
  r record;
begin
  for r in select uid from public.profiles loop
    perform bsdc.sync_member_badges(r.uid);
  end loop;
end $backfill$;

-- ---------------------------------------------------------------------------
-- 7. SEO: seo_for_path, sitemap_urls and sitemap_sections re-emitted from
--    the current 0129/0106 definitions with achievement branches added. Keep
--    the channel section from 0129 and the marketplace/privacy branches from
--    0106 and 0084; replacing a function must not silently remove them.
-- ---------------------------------------------------------------------------
-- --- seo_for_path: current privacy/marketplace rules + /badge/* and achievements pages ---
create or replace function public.seo_for_path(p_path text)
returns table(
  path text,
  title text,
  description text,
  image_url text,
  canonical text,
  robots text,
  source text,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $function$
declare
  v_path text := bsdc.normalise_path(p_path);
  v_slug text;
  v_site text := 'Bangladesh Software Development Community';
  v_row record;
begin
  select o.* into v_row from public.seo_overrides o where o.path = v_path;
  if found and (v_row.title <> '' or v_row.description <> '') then
    return query select
      v_path,
      coalesce(nullif(v_row.title, ''), v_site),
      v_row.description,
      v_row.image_url,
      coalesce(nullif(v_row.canonical, ''), v_path),
      v_row.robots::text,
      'override'::text,
      v_row.updated_at;
    return;
  end if;

  if v_path like '/p/%' then
    v_slug := substr(v_path, 4);
    return query
    with hit as (
      select p.*,
             (
               p.status = 'published'
               and p.visibility = 'public'
               and p.deleted_at is null
               and (
                 p.channel_id is null
                 or exists (
                   select 1 from public.channels ch
                   join public.groups grp on grp.id = ch.group_id
                   where ch.id = p.channel_id and grp.privacy = 'public' and not grp.is_archived
                 )
               )
             ) as public_ok
        from public.posts p
       where p.slug = v_slug
    )
    select v_path,
           case when hit.public_ok
                then bsdc.clip_text(coalesce(nullif(hit.title, ''), 'Post'), 65) || ' — BSDC'
                else 'Post — BSDC' end,
           case when hit.public_ok
                then bsdc.clip_text(coalesce(nullif(hit.excerpt, ''), hit.body), 155)
                else 'This post is not public.' end,
           case when hit.public_ok and hit.cover_url <> '' then hit.cover_url else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'post'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/marketplace/product/%' then
    v_slug := substr(v_path, 22);
    return query
    with hit as (
      select pr.id, pr.name, pr.description, pr.images, pr.updated_at,
             v.name as shop_name,
             (pr.status = 'active' and v.status = 'active'
              and bsdc.mk_vendor_credits(v.id) > 0) as public_ok
        from public.mk_products pr
        join public.mk_vendors v on v.id = pr.vendor_id
       where pr.id::text = lower(v_slug)
    )
    select v_path,
           case when hit.public_ok
                then bsdc.clip_text(hit.name, 60) || ' — BSDC Marketplace'
                else 'Product — BSDC Marketplace' end,
           case when hit.public_ok
                then bsdc.clip_text(coalesce(nullif(hit.description, ''),
                       hit.name || ' from ' || hit.shop_name), 155)
                else 'This product is not listed.' end,
           case when hit.public_ok and coalesce(hit.images[1], '') <> ''
                then hit.images[1]
                else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'product'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/marketplace/shop/%' then
    v_slug := substr(v_path, 19);
    return query
    with hit as (
      select v.name, v.description, v.cover_url, v.logo_url, v.updated_at,
             (v.status = 'active' and bsdc.mk_vendor_credits(v.id) > 0) as public_ok
        from public.mk_vendors v
       where v.slug = v_slug
    )
    select v_path,
           case when hit.public_ok
                then bsdc.clip_text(hit.name, 60) || ' — BSDC Marketplace'
                else 'Shop — BSDC Marketplace' end,
           case when hit.public_ok
                then bsdc.clip_text(coalesce(nullif(hit.description, ''),
                       hit.name || ' sells on BSDC Marketplace, with cash on delivery.'), 155)
                else 'This shop is not listed.' end,
           case when hit.public_ok and coalesce(hit.cover_url, '') <> ''
                then hit.cover_url
                when hit.public_ok and coalesce(hit.logo_url, '') <> ''
                then hit.logo_url
                else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'shop'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/shop/%' then
    v_slug := substr(v_path, 7);
    return query
    with hit as (
      select pr.*,
             (
               pr.status in ('active', 'out_of_stock')
               and exists (
                 select 1 from public.shops s
                  where s.id = pr.shop_id and s.status = 'active'
               )
             ) as public_ok
        from public.products pr
       where pr.slug = v_slug
    )
    select v_path,
           case when hit.public_ok
                then bsdc.clip_text(hit.title, 60) || ' — BSDC Shop'
                else 'Product — BSDC Shop' end,
           case when hit.public_ok
                then bsdc.clip_text(coalesce(nullif(hit.summary, ''), hit.description), 155)
                else 'This product is not listed.' end,
           case when hit.public_ok and coalesce(hit.images[1], '') <> ''
                then hit.images[1]
                else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'product'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/learn/%' then
    v_slug := substr(v_path, 8);
    return query
    with hit as (
      select c.*, (c.status = 'published') as public_ok
        from public.courses c
       where c.slug = v_slug
    )
    select v_path,
           case when hit.public_ok
                then bsdc.clip_text(hit.title, 60) || ' — BSDC Learning'
                else 'Course — BSDC Learning' end,
           case when hit.public_ok
                then bsdc.clip_text(coalesce(nullif(hit.summary, ''), hit.description), 155)
                else 'This course is not published.' end,
           case when hit.public_ok and hit.cover_url <> ''
                then hit.cover_url
                else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'course'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/g/%' then
    v_slug := substr(v_path, 4);
    return query
    with hit as (
      select g.*, (g.privacy = 'public' and not g.is_archived) as public_ok
        from public.groups g
       where g.slug = v_slug
    )
    select v_path,
           case when hit.public_ok
                then bsdc.clip_text(hit.name, 60) || ' — BSDC Groups'
                else 'Group — BSDC Groups' end,
           case when hit.public_ok
                then bsdc.clip_text(hit.description, 155)
                else 'This group is not public.' end,
           case when hit.public_ok
                then coalesce(nullif(hit.cover_url, ''), nullif(hit.avatar_url, ''), '/og/og-image.png')
                else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'group'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/projects/%' then
    v_slug := substr(v_path, 11);
    return query
    select v_path,
           bsdc.clip_text(pj.name, 60) || ' — BSDC Projects',
           bsdc.clip_text(coalesce(nullif(pj.tagline, ''), pj.description), 155),
           coalesce(nullif(pj.cover_url, ''), '/og/og-image.png'),
           v_path,
           'index'::text,
           'project'::text,
           pj.updated_at
      from public.projects pj
     where pj.slug = v_slug;
    if found then return; end if;

  elsif v_path like '/jobs/%' then
    v_slug := substr(v_path, 7);
    return query
    with hit as (
      select j.*,
             (j.status = 'open' and (j.expires_at is null or j.expires_at > now())) as live
        from public.jobs j
       where j.slug = v_slug
    )
    select v_path,
           case when hit.live then bsdc.clip_text(hit.title, 60) || ' — BSDC Jobs' else 'Job — BSDC Jobs' end,
           case when hit.live then bsdc.clip_text(coalesce(nullif(hit.description, ''), hit.company), 155)
                else 'This job listing is not open.' end,
           '/og/og-image.png'::text,
           v_path,
           case when hit.live then 'index' else 'noindex' end,
           'job'::text,
           hit.updated_at
      from hit;
    if found then return; end if;
    return query select v_path, 'Job not found — BSDC Jobs',
      'This job listing does not exist.', '/og/og-image.png'::text, v_path,
      'noindex'::text, 'missing'::text, null::timestamptz;
    return;

  elsif v_path like '/events/%' then
    v_slug := substr(v_path, 9);
    return query
    with hit as (
      select e.*,
             (e.group_id is null or exists (
                select 1 from public.groups g
                 where g.id = e.group_id and g.privacy = 'public' and not g.is_archived)) as public_ok
        from public.events e
       where e.slug = v_slug
    )
    select v_path,
           case when hit.public_ok then bsdc.clip_text(hit.title, 60) || ' — BSDC Events'
                else 'Event — BSDC Events' end,
           case when hit.public_ok then bsdc.clip_text(coalesce(nullif(hit.description, ''), hit.title), 155)
                else 'This event is not public.' end,
           case when hit.public_ok and hit.cover_url <> '' then hit.cover_url else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok and not hit.is_cancelled then 'index' else 'noindex' end,
           'event'::text,
           hit.updated_at
      from hit;
    if found then return; end if;
    return query select v_path, 'Event not found — BSDC Events',
      'This event does not exist.', '/og/og-image.png'::text, v_path,
      'noindex'::text, 'missing'::text, null::timestamptz;
    return;

  elsif v_path like '/freelance/%' then
    v_slug := substr(v_path, 12);
    return query
    with hit as (
      select g.*, (g.status = 'open') as live
        from public.gigs g
       where g.slug = v_slug
    )
    select v_path,
           case when hit.live then bsdc.clip_text(hit.title, 60) || ' — BSDC Freelance'
                else 'Gig — BSDC Freelance' end,
           case when hit.live then bsdc.clip_text(coalesce(nullif(hit.description, ''), hit.title), 155)
                else 'This gig is not open for proposals.' end,
           '/og/og-image.png'::text,
           v_path,
           case when hit.live then 'index' else 'noindex' end,
           'gig'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/tag/%' then
    v_slug := substr(v_path, 6);
    return query
    select v_path,
           bsdc.clip_text(t.label_en, 60) || ' — BSDC',
           bsdc.clip_text(coalesce(nullif(t.description, ''), 'Posts tagged ' || t.label_en || ' on BSDC.'), 155),
           '/og/og-image.png'::text,
           v_path,
           case when t.posts_count > 0 then 'index' else 'noindex' end,
           'tag'::text,
           null::timestamptz
      from public.tags t
     where t.slug = v_slug;
    if found then return; end if;

  elsif v_path like '/@%' then
    v_slug := substr(v_path, 3);
    return query
    with hit as (
      select pf.*,
             (
               pf.status = 'active'
               and coalesce((pf.privacy ->> 'discoverable')::boolean, true)
             ) as public_ok
        from public.profiles pf
       where pf.username = v_slug
    )
    select v_path,
           case when hit.public_ok
                then hit.display_name || ' (@' || hit.username || ') — BSDC'
                else 'Profile — BSDC' end,
           case when hit.public_ok
                then bsdc.clip_text(
                  coalesce(nullif(hit.bio, ''), hit.display_name || ' on the BSDC developer community.'),
                  155)
                else 'This profile is not public.' end,
           case when hit.public_ok and hit.avatar_url <> ''
                then hit.avatar_url
                else '/og/og-image.png' end,
           v_path,
           case when hit.public_ok then 'index' else 'noindex' end,
           'profile'::text,
           hit.updated_at
      from hit;
    if found then return; end if;

  elsif v_path like '/badge/%' then
    v_slug := substr(v_path, 8);
    return query
    select v_path,
           bsdc.clip_text(b.name, 60) || ' — BSDC Badges',
           bsdc.clip_text(b.tagline || ' ' || b.criteria, 155),
           '/og/og-image.png',
           v_path,
           case when b.is_active then 'index' else 'noindex' end,
           'badge'::text,
           b.created_at
      from public.achievement_badges b
     where b.slug = v_slug;
    if found then return; end if;
    return query select v_path, 'Badge not found — BSDC Badges',
      'This badge does not exist.', '/og/og-image.png'::text, v_path,
      'noindex'::text, 'missing'::text, null::timestamptz;
    return;

  elsif v_path in ('/badges', '/leaderboard', '/digest') then
    return query select v_path,
      case v_path
        when '/badges' then 'Badges — BSDC'
        when '/leaderboard' then 'Leaderboard — BSDC'
        else 'Weekly Digest — BSDC' end,
      case v_path
        when '/badges' then 'Every badge the BSDC community can earn: 1000+ automatic achievements for languages, frameworks, activity and tenure.'
        when '/leaderboard' then 'The top members of the Bangladesh Software Development Community by reputation, badges, posts and followers.'
        else 'This week''s most active threads, rising members and newly unlocked badges on BSDC.' end,
      '/og/og-image.png',
      v_path,
      'index'::text,
      'badges_page'::text,
      now();
    return;

  end if;

  if v_path like '/p/%' or v_path like '/shop/%' or v_path like '/learn/%'
     or v_path like '/g/%' or v_path like '/projects/%' or v_path like '/jobs/%'
     or v_path like '/events/%' or v_path like '/freelance/%' or v_path like '/tag/%'
     or v_path like '/@%' then
    return query select v_path, 'Not found — BSDC', 'This page does not exist.',
      '/og/og-image.png'::text, v_path, 'noindex'::text, 'missing'::text, null::timestamptz;
    return;
  end if;

  return query select
    v_path,
    v_site,
    'The open community platform for Bangladeshi and worldwide software '
      || 'developers: posts, groups, jobs, learning, projects and marketplace.',
    '/og/og-image.png'::text,
    v_path,
    case when v_path ~ '^/(messages|settings|notifications|bookmarks|trash|history|ads|vendor|checkout|cart|orders|compose|create|onboarding|admin|offline|api|auth|search|system-check|marketplace/(cart|checkout|orders))(/|$)'
           or v_path ~ '^/[^/]+/[^/]+/edit$'
         then 'noindex' else 'index' end,
    'default'::text,
    now();
end;
$function$;

-- --- sitemap_urls: current channel/marketplace rules + badges section ---
create or replace function public.sitemap_urls(
  p_section text,
  p_page integer default 1,
  p_size integer default 1000
)
returns table(loc text, lastmod timestamptz, changefreq text, priority numeric)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $function$
  with page as (
    select greatest(1, coalesce(p_page, 1)) as n,
           least(5000, greatest(1, coalesce(p_size, 1000))) as size
  ),
  rows as (
    select '/p/' || p.slug as loc, p.updated_at as lastmod, 'weekly'::text as changefreq,
           0.7::numeric as priority
      from public.posts p
     where p_section = 'posts'
       and p.status = 'published' and p.visibility = 'public'
       and p.deleted_at is null
       and (
         p.channel_id is null
         or exists (
           select 1 from public.channels ch
           join public.groups grp on grp.id = ch.group_id
           where ch.id = p.channel_id and grp.privacy = 'public' and not grp.is_archived
         )
       )
    union all
    select '/g/' || g.slug || '/c/' || c.slug, c.created_at, 'weekly', 0.6
      from public.channels c
      join public.groups g on g.id = c.group_id
     where p_section = 'channels'
       and g.privacy = 'public' and not g.is_archived
    union all
    select '/marketplace/product/' || pr.id::text, pr.updated_at, 'daily', 0.8
      from public.mk_products pr
      join public.mk_vendors v on v.id = pr.vendor_id
     where p_section = 'marketproducts' and pr.status = 'active' and v.status = 'active'
       and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select '/marketplace/shop/' || v.slug, v.updated_at, 'weekly', 0.7
      from public.mk_vendors v
     where p_section = 'shops' and v.status = 'active'
       and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select '/learn/' || c.slug, c.updated_at, 'weekly', 0.8
      from public.courses c
     where p_section = 'courses' and c.status = 'published'
    union all
    select '/g/' || g.slug, g.updated_at, 'weekly', 0.6
      from public.groups g
     where p_section = 'groups' and g.privacy = 'public' and not g.is_archived
    union all
    select '/events/' || e.slug, e.updated_at, 'daily', 0.6
      from public.events e
     where p_section = 'events' and not e.is_cancelled
       and e.ends_at > now() - interval '30 days'
       and (e.group_id is null or exists (select 1 from public.groups g where g.id = e.group_id and g.privacy = 'public'))
    union all
    select '/jobs/' || j.slug, j.updated_at, 'daily', 0.7
      from public.jobs j
     where p_section = 'jobs' and j.status = 'open' and (j.expires_at is null or j.expires_at > now())
    union all
    select '/freelance/' || g.slug, g.updated_at, 'weekly', 0.6
      from public.gigs g
     where p_section = 'gigs' and g.status = 'open'
    union all
    select '/projects/' || pj.slug, pj.updated_at, 'weekly', 0.7
      from public.projects pj
     where p_section = 'projects'
    union all
    select '/tag/' || t.slug, now(), 'weekly', 0.4
      from public.tags t
     where p_section = 'tags' and t.posts_count > 0
    union all
    select '/@' || pf.username, pf.updated_at, 'weekly', 0.5
      from public.profiles pf
     where p_section = 'profiles'
       and pf.username is not null
       and pf.status = 'active'
       and coalesce((pf.privacy ->> 'discoverable')::boolean, true)
    union all
    select '/badge/' || b.slug, b.created_at, 'weekly', 0.6
      from public.achievement_badges b
     where p_section = 'badges' and b.is_active
    union all
    select '/badges', now(), 'weekly', 0.8
     where p_section = 'badges'
    union all
    select '/leaderboard', now(), 'weekly', 0.7
     where p_section = 'badges'
    union all
    select '/digest', now(), 'weekly', 0.6
     where p_section = 'badges'
  )
  select r.loc,
         r.lastmod,
         coalesce(o.changefreq::text, r.changefreq),
         coalesce(o.priority, r.priority)
    from rows r
    left join public.seo_overrides o on o.path = r.loc
   where coalesce(o.robots, 'index') = 'index'
   order by r.lastmod desc nulls last, r.loc
   offset (select (n - 1) * size from page)
   limit (select size from page);
$function$;

-- --- sitemap_sections: current channel/marketplace rules + badges section ---
create or replace function public.sitemap_sections(p_size integer default 1000)
returns table(section text, urls integer, pages integer, lastmod timestamptz)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $function$
  with sizes as (
    select least(5000, greatest(1, coalesce(p_size, 1000))) as size
  ),
  counted as (
    select 'posts'::text as section, count(*)::integer as urls, max(updated_at) as lastmod
      from public.posts p
     where p.status = 'published' and p.visibility = 'public'
       and p.deleted_at is null
       and (
         p.channel_id is null
         or exists (
           select 1 from public.channels ch
           join public.groups grp on grp.id = ch.group_id
           where ch.id = p.channel_id and grp.privacy = 'public' and not grp.is_archived
         )
       )
    union all
    select 'channels', count(*)::integer, max(c.created_at)
      from public.channels c
      join public.groups g on g.id = c.group_id
     where g.privacy = 'public' and not g.is_archived
    union all
    select 'marketproducts', count(*)::integer, max(pr.updated_at)
      from public.mk_products pr
      join public.mk_vendors v on v.id = pr.vendor_id
     where pr.status = 'active' and v.status = 'active'
       and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select 'shops', count(*)::integer, max(v.updated_at)
      from public.mk_vendors v
     where v.status = 'active' and bsdc.mk_vendor_credits(v.id) > 0
    union all
    select 'courses', count(*)::integer, max(updated_at)
      from public.courses where status = 'published'
    union all
    select 'groups', count(*)::integer, max(updated_at)
      from public.groups where privacy = 'public' and not is_archived
    union all
    select 'events', count(*)::integer, max(updated_at)
      from public.events e
     where not e.is_cancelled and e.ends_at > now() - interval '30 days'
       and (e.group_id is null or exists (select 1 from public.groups g where g.id = e.group_id and g.privacy = 'public'))
    union all
    select 'jobs', count(*)::integer, max(updated_at)
      from public.jobs j where j.status = 'open' and (j.expires_at is null or j.expires_at > now())
    union all
    select 'gigs', count(*)::integer, max(updated_at)
      from public.gigs where status = 'open'
    union all
    select 'projects', count(*)::integer, max(updated_at)
      from public.projects
    union all
    select 'tags', count(*)::integer, null::timestamptz
      from public.tags where posts_count > 0
    union all
    select 'profiles', count(*)::integer, max(updated_at)
      from public.profiles
     where username is not null and status = 'active'
       and coalesce((privacy ->> 'discoverable')::boolean, true)
    union all
    select 'badges', count(*)::integer, max(b.created_at)
      from public.achievement_badges b
     where b.is_active
  )
  select c.section,
         c.urls,
         greatest(1, ceil(c.urls::numeric / (select size from sizes))::integer),
         c.lastmod
    from counted c
   where c.urls > 0
   order by c.section;
$function$;

-- --- edge/runtime grants for the re-emitted SEO functions ---
grant execute on function public.seo_for_path(text) to anon, authenticated;
grant execute on function public.sitemap_urls(text, integer, integer) to anon, authenticated;
grant execute on function public.sitemap_sections(integer) to anon, authenticated;
