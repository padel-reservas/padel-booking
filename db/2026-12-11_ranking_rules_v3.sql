-- Ranking: reglas nuevas desde una fecha de corte (por defecto 2026-12-11).
--   1) Factor de games:   1 + games_weight * (dif_games - 6), acotado a [games_floor, games_cap]
--   2) 3er set cortado (no terminado) pesa unfinished_set_mult (0.5) en vez del 1.00 de un 2-1
--   3) Corrige el 6-0 / 10-0 en el 3er set (antes se contaba como 2-0)
-- Los partidos anteriores a rules_v3_from se calculan EXACTAMENTE como antes.
-- Kill switch: update ranking_config set rules_v3_from = null where id = 1;  (o una fecha lejana) y recalcular.

alter table public.ranking_config
  add column if not exists rules_v3_from date,
  add column if not exists games_weight numeric(6,4) not null default 0.010,
  add column if not exists games_floor numeric(6,4) not null default 0.90,
  add column if not exists games_cap numeric(6,4) not null default 1.10,
  add column if not exists unfinished_set_mult numeric(6,4) not null default 0.50;

update public.ranking_config set rules_v3_from = date '2026-12-11' where id = 1;

create or replace function public.recalculate_rankings_v2()
 returns void
 language plpgsql
as $function$
declare
  cfg record;
  m record;
  run_id bigint;

  a1_rating numeric(10,2);
  a2_rating numeric(10,2);
  b1_rating numeric(10,2);
  b2_rating numeric(10,2);

  a1_matches int;
  a2_matches int;
  b1_matches int;
  b2_matches int;

  a_pair_count int;
  b_pair_count int;

  a_team_avg numeric(10,4);
  b_team_avg numeric(10,4);

  a_chem numeric(10,4);
  b_chem numeric(10,4);

  a_effective numeric(10,4);
  b_effective numeric(10,4);

  expected_a numeric(12,8);
  expected_b numeric(12,8);

  actual_a numeric(10,2);
  actual_b numeric(10,2);

  a1_k numeric(10,2);
  a2_k numeric(10,2);
  b1_k numeric(10,2);
  b2_k numeric(10,2);

  score_mult numeric(10,4);
  tourn_mult numeric(10,4);
  loser_mult numeric(10,4);

  a1_delta numeric(10,4);
  a2_delta numeric(10,4);
  b1_delta numeric(10,4);
  b2_delta numeric(10,4);

  a_sets_won int;
  a_sets_lost int;
  b_sets_won int;
  b_sets_lost int;

  a_gap numeric(10,4);
  b_gap numeric(10,4);

  a_gap_factor numeric(10,4);
  b_gap_factor numeric(10,4);

  a_skill_adj numeric(10,4);
  b_skill_adj numeric(10,4);

  a1_skill_mult numeric(10,4);
  a2_skill_mult numeric(10,4);
  b1_skill_mult numeric(10,4);
  b2_skill_mult numeric(10,4);

  -- reglas v3
  apply_new boolean;
  has3 boolean;
  unfinished boolean;
  s3a int;
  s3b int;
  mx int;
  mn int;
  g_w int;
  g_l int;
  games_mult numeric(10,4);
begin
  select * into cfg
  from public.ranking_config
  where id = 1;

  insert into public.ranking_recalc_runs(notes)
  values ('full historical recalculation v2 skill gap + streaks + asymmetric tournament multiplier + rules v3 (games, set cortado) from ' || coalesce(cfg.rules_v3_from::text, 'off'))
  returning id into run_id;

  delete from public.ranking_match_player_deltas
  where recalc_run_id = run_id;

  update public.ranking_players
  set
    elo_rating = cfg.initial_rating,
    display_rating = cfg.initial_rating,
    matches_played = 0,
    wins = 0,
    losses = 0,
    win_pct = 0,
    sets_won = 0,
    sets_lost = 0,
    current_win_streak = 0,
    best_win_streak = 0,
    provisional = true,
    last_rating_updated_at = null
  where true;

  for m in
    select *
    from public.matches
    order by match_date asc, id asc
  loop
    select elo_rating, matches_played into a1_rating, a1_matches
    from public.ranking_players where id = m.team_a_player_1_id;

    select elo_rating, matches_played into a2_rating, a2_matches
    from public.ranking_players where id = m.team_a_player_2_id;

    select elo_rating, matches_played into b1_rating, b1_matches
    from public.ranking_players where id = m.team_b_player_1_id;

    select elo_rating, matches_played into b2_rating, b2_matches
    from public.ranking_players where id = m.team_b_player_2_id;

    select count(*) into a_pair_count
    from public.matches pm
    where
      (
        pm.match_date < m.match_date
        or (pm.match_date = m.match_date and pm.id < m.id)
      )
      and (
        (pm.team_a_player_1_id = m.team_a_player_1_id and pm.team_a_player_2_id = m.team_a_player_2_id)
        or (pm.team_a_player_1_id = m.team_a_player_2_id and pm.team_a_player_2_id = m.team_a_player_1_id)
        or (pm.team_b_player_1_id = m.team_a_player_1_id and pm.team_b_player_2_id = m.team_a_player_2_id)
        or (pm.team_b_player_1_id = m.team_a_player_2_id and pm.team_b_player_2_id = m.team_a_player_1_id)
      );

    select count(*) into b_pair_count
    from public.matches pm
    where
      (
        pm.match_date < m.match_date
        or (pm.match_date = m.match_date and pm.id < m.id)
      )
      and (
        (pm.team_a_player_1_id = m.team_b_player_1_id and pm.team_a_player_2_id = m.team_b_player_2_id)
        or (pm.team_a_player_1_id = m.team_b_player_2_id and pm.team_a_player_2_id = m.team_b_player_1_id)
        or (pm.team_b_player_1_id = m.team_b_player_1_id and pm.team_b_player_2_id = m.team_b_player_2_id)
        or (pm.team_b_player_1_id = m.team_b_player_2_id and pm.team_b_player_2_id = m.team_b_player_1_id)
      );

    a_team_avg := (a1_rating + a2_rating) / 2.0;
    b_team_avg := (b1_rating + b2_rating) / 2.0;

    a_chem := least(cfg.chemistry_cap, cfg.chemistry_factor * ln(1 + a_pair_count));
    b_chem := least(cfg.chemistry_cap, cfg.chemistry_factor * ln(1 + b_pair_count));

    a_effective := a_team_avg + a_chem;
    b_effective := b_team_avg + b_chem;

    expected_a := 1.0 / (1.0 + power(10.0, -((a_effective - b_effective) / cfg.elo_divisor)));
    expected_b := 1.0 - expected_a;

    if m.winner_team = 'A' then
      actual_a := 1.0;
      actual_b := 0.0;
    else
      actual_a := 0.0;
      actual_b := 1.0;
    end if;

    -- ===== Multiplicador por resultado =====
    -- Antes de rules_v3_from: logica original (2-1 solo si ambos sumaron games en el 3er set).
    -- Desde rules_v3_from: 3er set existe si alguien sumo games; set cortado pesa unfinished_set_mult;
    -- y se agrega el factor de diferencia de games.
    apply_new := cfg.rules_v3_from is not null and m.match_date >= cfg.rules_v3_from;
    s3a := coalesce(m.set3_a, 0);
    s3b := coalesce(m.set3_b, 0);
    mx := greatest(s3a, s3b);
    mn := least(s3a, s3b);

    if apply_new then
      has3 := (s3a + s3b) > 0;
      -- 3er set terminado: 6-0..6-4, 7-5, 7-6, o super tiebreak (>=10 con 2 de diferencia)
      unfinished := has3 and not (
        (mx = 6 and mn <= 4)
        or (mx = 7 and mn >= 5)
        or (mx >= 10 and mx - mn >= 2)
      );
    else
      has3 := (s3a > 0 and s3b > 0);
      unfinished := false;
    end if;

    if unfinished then
      score_mult := cfg.unfinished_set_mult;
    elsif has3 then
      score_mult := cfg.score_mult_2_1;
    else
      score_mult := cfg.score_mult_2_0;
    end if;

    games_mult := 1.0;
    if apply_new and cfg.games_weight <> 0 then
      -- super tiebreak cuenta como 1 game de diferencia
      if mx > 7 then
        s3a := case when s3a > s3b then 1 else 0 end;
        s3b := case when coalesce(m.set3_b, 0) > coalesce(m.set3_a, 0) then 1 else 0 end;
      end if;

      if m.winner_team = 'A' then
        g_w := coalesce(m.set1_a, 0) + coalesce(m.set2_a, 0) + s3a;
        g_l := coalesce(m.set1_b, 0) + coalesce(m.set2_b, 0) + s3b;
      else
        g_w := coalesce(m.set1_b, 0) + coalesce(m.set2_b, 0) + s3b;
        g_l := coalesce(m.set1_a, 0) + coalesce(m.set2_a, 0) + s3a;
      end if;

      games_mult := greatest(cfg.games_floor, least(cfg.games_cap, 1 + cfg.games_weight * ((g_w - g_l) - 6)));
    end if;

    score_mult := score_mult * games_mult;

    -- Multiplicador de torneo asimetrico
    tourn_mult := coalesce(m.tournament_multiplier, 1.0);

    -- Si es partido de torneo, el perdedor solo pierde 0.5x
    if m.source = 'torneo' then
      loser_mult := 0.5;
    else
      loser_mult := 1.0;
    end if;

    a1_k := case when a1_matches < cfg.provisional_match_threshold then cfg.provisional_k else cfg.base_k end;
    a2_k := case when a2_matches < cfg.provisional_match_threshold then cfg.provisional_k else cfg.base_k end;
    b1_k := case when b1_matches < cfg.provisional_match_threshold then cfg.provisional_k else cfg.base_k end;
    b2_k := case when b2_matches < cfg.provisional_match_threshold then cfg.provisional_k else cfg.base_k end;

    a_gap := abs(a1_rating - a2_rating);
    b_gap := abs(b1_rating - b2_rating);

    if cfg.skill_gap_enabled then
      a_gap_factor := least(cfg.skill_gap_cap, a_gap / cfg.skill_gap_divisor);
      b_gap_factor := least(cfg.skill_gap_cap, b_gap / cfg.skill_gap_divisor);

      if a1_matches < cfg.provisional_match_threshold or a2_matches < cfg.provisional_match_threshold then
        a_gap_factor := a_gap_factor * cfg.skill_gap_provisional_damping;
      end if;

      if b1_matches < cfg.provisional_match_threshold or b2_matches < cfg.provisional_match_threshold then
        b_gap_factor := b_gap_factor * cfg.skill_gap_provisional_damping;
      end if;

      a_skill_adj := cfg.skill_gap_weight * a_gap_factor;
      b_skill_adj := cfg.skill_gap_weight * b_gap_factor;
    else
      a_gap_factor := 0;
      b_gap_factor := 0;
      a_skill_adj := 0;
      b_skill_adj := 0;
    end if;

    if actual_a = 1 then
      if a1_rating >= a2_rating then
        a1_skill_mult := 1 + a_skill_adj;
        a2_skill_mult := 1 - a_skill_adj;
      else
        a1_skill_mult := 1 - a_skill_adj;
        a2_skill_mult := 1 + a_skill_adj;
      end if;
    else
      if a1_rating >= a2_rating then
        a1_skill_mult := 1 - a_skill_adj;
        a2_skill_mult := 1 + a_skill_adj;
      else
        a1_skill_mult := 1 + a_skill_adj;
        a2_skill_mult := 1 - a_skill_adj;
      end if;
    end if;

    if actual_b = 1 then
      if b1_rating >= b2_rating then
        b1_skill_mult := 1 + b_skill_adj;
        b2_skill_mult := 1 - b_skill_adj;
      else
        b1_skill_mult := 1 - b_skill_adj;
        b2_skill_mult := 1 + b_skill_adj;
      end if;
    else
      if b1_rating >= b2_rating then
        b1_skill_mult := 1 - b_skill_adj;
        b2_skill_mult := 1 + b_skill_adj;
      else
        b1_skill_mult := 1 + b_skill_adj;
        b2_skill_mult := 1 - b_skill_adj;
      end if;
    end if;

    -- Ganador: tourn_mult completo; perdedor: loser_mult
    if actual_a = 1 then
      a1_delta := a1_k * (actual_a - expected_a) * score_mult * a1_skill_mult * tourn_mult;
      a2_delta := a2_k * (actual_a - expected_a) * score_mult * a2_skill_mult * tourn_mult;
      b1_delta := b1_k * (actual_b - expected_b) * score_mult * b1_skill_mult * loser_mult;
      b2_delta := b2_k * (actual_b - expected_b) * score_mult * b2_skill_mult * loser_mult;
    else
      a1_delta := a1_k * (actual_a - expected_a) * score_mult * a1_skill_mult * loser_mult;
      a2_delta := a2_k * (actual_a - expected_a) * score_mult * a2_skill_mult * loser_mult;
      b1_delta := b1_k * (actual_b - expected_b) * score_mult * b1_skill_mult * tourn_mult;
      b2_delta := b2_k * (actual_b - expected_b) * score_mult * b2_skill_mult * tourn_mult;
    end if;

    a_sets_won :=
      case when coalesce(m.set1_a, 0) > coalesce(m.set1_b, 0) then 1 else 0 end +
      case when coalesce(m.set2_a, 0) > coalesce(m.set2_b, 0) then 1 else 0 end +
      case when coalesce(m.set3_a, 0) > coalesce(m.set3_b, 0) then 1 else 0 end;

    a_sets_lost :=
      case when coalesce(m.set1_a, 0) < coalesce(m.set1_b, 0) then 1 else 0 end +
      case when coalesce(m.set2_a, 0) < coalesce(m.set2_b, 0) then 1 else 0 end +
      case when coalesce(m.set3_a, 0) < coalesce(m.set3_b, 0) then 1 else 0 end;

    b_sets_won := a_sets_lost;
    b_sets_lost := a_sets_won;

    insert into public.ranking_match_player_deltas (
      recalc_run_id, match_id, player_id, team_side, partner_id,
      pre_rating, post_rating, delta, k_used, expected_score, actual_score,
      chemistry_bonus, score_multiplier, matches_played_before
    )
    values
      (run_id, m.id, m.team_a_player_1_id, 'A', m.team_a_player_2_id,
       a1_rating, round(a1_rating + a1_delta, 2), round(a1_delta, 2), a1_k, expected_a, actual_a,
       round(a_chem, 2), score_mult, a1_matches),

      (run_id, m.id, m.team_a_player_2_id, 'A', m.team_a_player_1_id,
       a2_rating, round(a2_rating + a2_delta, 2), round(a2_delta, 2), a2_k, expected_a, actual_a,
       round(a_chem, 2), score_mult, a2_matches),

      (run_id, m.id, m.team_b_player_1_id, 'B', m.team_b_player_2_id,
       b1_rating, round(b1_rating + b1_delta, 2), round(b1_delta, 2), b1_k, expected_b, actual_b,
       round(b_chem, 2), score_mult, b1_matches),

      (run_id, m.id, m.team_b_player_2_id, 'B', m.team_b_player_1_id,
       b2_rating, round(b2_rating + b2_delta, 2), round(b2_delta, 2), b2_k, expected_b, actual_b,
       round(b_chem, 2), score_mult, b2_matches);

    update public.ranking_players
    set
      elo_rating = round(elo_rating + a1_delta, 2),
      matches_played = matches_played + 1,
      wins = wins + case when actual_a = 1 then 1 else 0 end,
      losses = losses + case when actual_a = 0 then 1 else 0 end,
      sets_won = sets_won + a_sets_won,
      sets_lost = sets_lost + a_sets_lost,
      current_win_streak = case when actual_a = 1 then current_win_streak + 1 else 0 end,
      best_win_streak = case when actual_a = 1 then greatest(best_win_streak, current_win_streak + 1) else best_win_streak end,
      last_rating_updated_at = now()
    where id = m.team_a_player_1_id;

    update public.ranking_players
    set
      elo_rating = round(elo_rating + a2_delta, 2),
      matches_played = matches_played + 1,
      wins = wins + case when actual_a = 1 then 1 else 0 end,
      losses = losses + case when actual_a = 0 then 1 else 0 end,
      sets_won = sets_won + a_sets_won,
      sets_lost = sets_lost + a_sets_lost,
      current_win_streak = case when actual_a = 1 then current_win_streak + 1 else 0 end,
      best_win_streak = case when actual_a = 1 then greatest(best_win_streak, current_win_streak + 1) else best_win_streak end,
      last_rating_updated_at = now()
    where id = m.team_a_player_2_id;

    update public.ranking_players
    set
      elo_rating = round(elo_rating + b1_delta, 2),
      matches_played = matches_played + 1,
      wins = wins + case when actual_b = 1 then 1 else 0 end,
      losses = losses + case when actual_b = 0 then 1 else 0 end,
      sets_won = sets_won + b_sets_won,
      sets_lost = sets_lost + b_sets_lost,
      current_win_streak = case when actual_b = 1 then current_win_streak + 1 else 0 end,
      best_win_streak = case when actual_b = 1 then greatest(best_win_streak, current_win_streak + 1) else best_win_streak end,
      last_rating_updated_at = now()
    where id = m.team_b_player_1_id;

    update public.ranking_players
    set
      elo_rating = round(elo_rating + b2_delta, 2),
      matches_played = matches_played + 1,
      wins = wins + case when actual_b = 1 then 1 else 0 end,
      losses = losses + case when actual_b = 0 then 1 else 0 end,
      sets_won = sets_won + b_sets_won,
      sets_lost = sets_lost + b_sets_lost,
      current_win_streak = case when actual_b = 1 then current_win_streak + 1 else 0 end,
      best_win_streak = case when actual_b = 1 then greatest(best_win_streak, current_win_streak + 1) else best_win_streak end,
      last_rating_updated_at = now()
    where id = m.team_b_player_2_id;
  end loop;

  update public.ranking_players
  set
    win_pct = case
      when matches_played = 0 then 0
      else round((wins::numeric * 100.0) / matches_played, 2)
    end,
    provisional = matches_played < cfg.min_matches_for_stable_rank,
    display_rating = round(
      elo_rating - (
        cfg.provisional_penalty_factor *
        greatest(0, cfg.min_matches_for_stable_rank - matches_played)
      ),
      2
    )
  where true;
end;
$function$;
