-- Empates: partido 1-1 en sets sin ganador (winner_team = 'D').
--   * ELO: cada pareja recibe 0.5 (ni gana ni pierde), sin bono 2-0/2-1, sin factor de games, sin multiplicador de torneo.
--   * Estadisticas: no suma victoria ni derrota; suma a "draws" y corta la racha de victorias.
--   * Un partido de torneo (llave) no puede terminar en empate: la app lo bloquea y el trigger lo ignora.
-- La funcion de ranking se parchea sobre su definicion actual y falla si algun reemplazo no aplica.

alter table public.ranking_players add column if not exists draws integer not null default 0;

alter table public.matches drop constraint if exists matches_winner_team_check;
alter table public.matches add constraint matches_winner_team_check check (winner_team = any (array['A'::text, 'B'::text, 'D'::text]));

do $patch$
declare
  d text;
  r record;
  steps text[][] := array[
    -- 1) variable
    array[E'  games_mult numeric(10,4);\nbegin', E'  games_mult numeric(10,4);\n  is_draw boolean;\nbegin'],
    -- 2) reinicio de contador
    array[E'    losses = 0,\n    win_pct = 0,', E'    losses = 0,\n    draws = 0,\n    win_pct = 0,'],
    -- 3) resultado real
    array[E'    if m.winner_team = ''A'' then\n      actual_a := 1.0;\n      actual_b := 0.0;\n    else\n      actual_a := 0.0;\n      actual_b := 1.0;\n    end if;',
          E'    is_draw := (m.winner_team = ''D'');\n    if is_draw then\n      actual_a := 0.5;\n      actual_b := 0.5;\n    elsif m.winner_team = ''A'' then\n      actual_a := 1.0;\n      actual_b := 0.0;\n    else\n      actual_a := 0.0;\n      actual_b := 1.0;\n    end if;'],
    -- 4) el empate vale 1.0 (sin bonos ni games)
    array[E'    score_mult := score_mult * games_mult;\n', E'    score_mult := score_mult * games_mult;\n    if is_draw then\n      score_mult := 1.0;\n    end if;\n'],
    -- 5) deltas del empate (neutros: sin ponderacion por nivel dentro de la pareja ni torneo)
    array[E'    if actual_a = 1 then\n      a1_delta := a1_k',
          E'    if is_draw then\n      a1_delta := a1_k * (actual_a - expected_a) * score_mult;\n      a2_delta := a2_k * (actual_a - expected_a) * score_mult;\n      b1_delta := b1_k * (actual_b - expected_b) * score_mult;\n      b2_delta := b2_k * (actual_b - expected_b) * score_mult;\n    elsif actual_a = 1 then\n      a1_delta := a1_k'],
    -- 6) contador de empates (equipo A y B)
    array[E'losses = losses + case when actual_a = 0 then 1 else 0 end,', E'losses = losses + case when actual_a = 0 then 1 else 0 end,\n      draws = draws + case when is_draw then 1 else 0 end,'],
    array[E'losses = losses + case when actual_b = 0 then 1 else 0 end,', E'losses = losses + case when actual_b = 0 then 1 else 0 end,\n      draws = draws + case when is_draw then 1 else 0 end,']
  ];
  i int;
begin
  d := pg_get_functiondef('public.recalculate_rankings_v2'::regproc);
  for i in 1..array_length(steps, 1) loop
    if position(steps[i][1] in d) = 0 then
      raise exception 'Parche % no aplica: texto no encontrado', i;
    end if;
    d := replace(d, steps[i][1], steps[i][2]);
  end loop;
  execute d;

  -- trigger de llave: un empate nunca se vincula a un partido de torneo
  d := pg_get_functiondef('public.link_slot_result_to_ko'::regproc);
  if position(E'if new.ko_match_id is not null or new.slot_id is null then' in d) = 0 then
    raise exception 'Parche trigger no aplica';
  end if;
  d := replace(d, E'if new.ko_match_id is not null or new.slot_id is null then', E'if new.ko_match_id is not null or new.slot_id is null or new.winner_team = ''D'' then');
  execute d;
end
$patch$;
