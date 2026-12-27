-- 0222 — Extend the automatic achievement catalog to the nine-value Forem wire contract.
--
-- 0213 created the original five reaction ladders. This forward migration adds the
-- four values introduced by 0219 without deleting or re-awarding existing badges.
-- It is safe to replay: new rows use stable slugs and existing rows are updated in
-- place, while member_badges and holders_count are deliberately left untouched.

do $upgrade$
declare
  v_kinds      text[] := array['unicorn', 'exploding_head', 'raised_hands', 'fire'];
  v_labels     text[] := array['Unicorn', 'Exploding head', 'Raised hands', 'Fire'];
  v_thresholds integer[] := array[1, 10, 50, 250];
  v_i          integer;
  v_j          integer;
  v_key        text;
  v_label      text;
  v_threshold  integer;
  v_previous   integer;
  v_slug       text;
begin
  for v_i in 1 .. array_length(v_kinds, 1) loop
    v_key := v_kinds[v_i];
    v_label := v_labels[v_i];
    for v_j in 1 .. array_length(v_thresholds, 1) loop
      v_threshold := v_thresholds[v_j];
      v_previous := case when v_j > 1 then v_thresholds[v_j - 1] else v_threshold end;
      v_slug := 'react-' || replace(v_key, '_', '-') || '-' || v_threshold;

      insert into public.achievement_badges (
        slug, name, tagline, category, tier, glyph, gradient, criteria, description,
        how_to_earn, trivia, related, requirement_key, requirement_value, sort_order
      ) values (
        v_slug,
        v_label || ' Magnet ' || v_j,
        'Receive ' || v_threshold || ' "' || v_key || '" reactions on your posts.',
        'reaction',
        case v_j when 1 then 'common' when 2 then 'rare' when 3 then 'epic' else 'legendary' end,
        '💫',
        case v_i when 1 then 'violet' when 2 then 'cyan' when 3 then 'amber' else 'fuchsia' end,
        'Have at least ' || v_threshold || ' "' || v_key || '" reactions on posts you authored.',
        'This badge counts the "' || v_key || '" reactions other members left on your published posts. '
          || 'At ' || v_threshold || ' received reactions it unlocks automatically from the reactions table. '
          || 'Collecting all nine reaction ladders shows the full range of community responses.',
        jsonb_build_array(
          'Publish posts worth reacting to.',
          'Receive ' || v_threshold || ' "' || v_key || '" reactions from other members.',
          'The badge syncs automatically after each new reaction.'
        ),
        jsonb_build_array(
          'Only reactions on your own posts count.',
          'The nine reaction kinds are like, insightful, celebrate, support, curious, unicorn, exploding_head, raised_hands and fire.',
          'Rungs of one reaction ladder share a single live counter.'
        ),
        array['react-' || replace(v_key, '_', '-') || '-' || v_previous],
        'reaction:' || v_key,
        v_threshold,
        9000 + (v_i * 10) + v_j
      )
      on conflict (slug) do update set
        name = excluded.name,
        tagline = excluded.tagline,
        category = excluded.category,
        tier = excluded.tier,
        glyph = excluded.glyph,
        gradient = excluded.gradient,
        criteria = excluded.criteria,
        description = excluded.description,
        how_to_earn = excluded.how_to_earn,
        trivia = excluded.trivia,
        related = excluded.related,
        requirement_key = excluded.requirement_key,
        requirement_value = excluded.requirement_value;
    end loop;
  end loop;

  -- Keep the original five ladder rows' copy truthful after the enum expansion.
  -- jsonb_array_elements_text ... with ordinality preserves the catalog's order.
  update public.achievement_badges as badge
     set description = replace(
           badge.description,
           'Collecting all five reaction ladders',
           'Collecting all nine reaction ladders'
         ),
         trivia = (
           select jsonb_agg(
             case
               when item.value = 'The five reaction kinds are like, insightful, celebrate, support and curious.'
                 then 'The nine reaction kinds are like, insightful, celebrate, support, curious, unicorn, exploding_head, raised_hands and fire.'
               else item.value
             end
             order by item.ordinality
           )
           from jsonb_array_elements_text(badge.trivia) with ordinality as item(value, ordinality)
         )
   where badge.requirement_key like 'reaction:%'
     and badge.is_active;

  update public.achievement_badges
     set criteria = 'Give all 9 reaction kinds at least once.',
         description = 'Like, insightful, celebrate, support, curious, unicorn, exploding head, raised hands and fire — nine different ways to lift a post. Use them all and this badge unlocks automatically: you react with nuance, not habit, and authors can tell the difference between a reflex and a reading.',
         how_to_earn = jsonb_build_array(
           'Give each of the nine reaction kinds at least once on a post.',
           'Each must land on a post.',
           'Once all nine are recorded the badge syncs.'
         ),
         trivia = jsonb_build_array(
           'The nine kinds map to the bsdc_reaction enum.',
           'Variety is counted from reactions you gave, not received.',
           'This badge is a favourite of profile visitors.'
         ),
         requirement_value = 9
   where slug = 'reaction-variety';
end;
$upgrade$;
