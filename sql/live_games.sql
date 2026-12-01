-- Online-Spiele: Kniffel Extrem, Korrekturen, Lobby-Rückkehr
--
-- Einmal im Supabase-SQL-Editor ausführen (wie sql/stat_rules.sql). Die Datei
-- ist idempotent, ein zweiter Lauf schadet nicht.
--
-- Die Tabellen live_games / live_players / live_scores und die RPCs
-- create_live_game, join_live_game, play_turn, reorder_players gibt es schon;
-- sie werden hier NICHT angefasst. Neu sind:
--   * live_games.mode darf 'normal' oder 'extrem' sein
--   * live_scores.category_index darf 0..214 sein (Extrem kodiert den Block
--     als Hunderter: 0 = ↓, 100 = ↑, 200 = frei — src/lib/liveGame.js)
--   * live_set_cell / live_clear_cell: Eintragen MIT Korrektur. play_turn
--     lehnt eine schon gefüllte Zelle ab, und direkte Schreibzugriffe auf
--     live_scores lässt die RLS nicht zu (ein DELETE scheitert dabei sogar
--     stumm — 0 Zeilen, kein Fehler).
--   * live_set_mode, live_back_to_lobby, live_restart: nur der Host. Beim
--     Zurücksetzen müssen die Zellen ALLER Spieler weg, das darf per RLS
--     niemand direkt.

-- --- Modus -------------------------------------------------------------------

alter table public.live_games add column if not exists mode text;

-- Falls mode ein Enum ohne 'extrem' ist: auf text umstellen.
do $$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'live_games' and column_name = 'mode') <> 'text' then
    alter table public.live_games alter column mode drop default;
    alter table public.live_games alter column mode type text using mode::text;
  end if;
end $$;
update public.live_games set mode = 'normal' where mode is null or mode not in ('normal', 'extrem');
alter table public.live_games alter column mode set default 'normal';
alter table public.live_games alter column mode set not null;

-- Alte Check-Constraints auf mode bzw. category_index entfernen und durch
-- die neuen ersetzen.
do $$
declare r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'c'
      and (
        (c.conrelid = 'public.live_games'::regclass and a.attname = 'mode')
        or (c.conrelid = 'public.live_scores'::regclass and a.attname = 'category_index')
      )
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.live_games
  add constraint live_games_mode_check check (mode in ('normal', 'extrem'));
alter table public.live_scores
  add constraint live_scores_category_check check (category_index between 0 and 214);

-- --- Zellen ------------------------------------------------------------------

-- Eigene Zelle setzen. Leer -> das ist der Zug: nur wer dran ist, danach der
-- nächste belegte Sitz. Schon gefüllt -> Korrektur, jederzeit, Zug bleibt.
create or replace function public.live_set_cell(
  p_game uuid, p_cat int, p_value int, p_is_kniffel boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_game public.live_games%rowtype;
  v_seat int;
  v_row  int := p_cat % 100;
begin
  if v_uid is null then raise exception 'Nicht angemeldet.'; end if;

  select * into v_game from public.live_games where id = p_game for update;
  if not found then raise exception 'Spiel nicht gefunden.'; end if;
  if v_game.status::text <> 'playing' then raise exception 'Das Spiel läuft gerade nicht.'; end if;

  select seat into v_seat from public.live_players
   where game_id = p_game and profile_id = v_uid;
  if v_seat is null then raise exception 'Du spielst in diesem Spiel nicht mit.'; end if;

  if p_cat < 0 or v_row > 14 or v_row in (6, 14)
     or (v_game.mode = 'normal' and p_cat > 14)
     or p_cat > 214 then
    raise exception 'Ungültiges Feld.';
  end if;

  update public.live_scores
     set value = p_value, is_kniffel = coalesce(p_is_kniffel, false)
   where game_id = p_game and profile_id = v_uid and category_index = p_cat;
  if found then return; end if;

  if v_game.current_turn is distinct from v_seat then
    raise exception 'Du bist nicht am Zug.';
  end if;

  insert into public.live_scores (game_id, profile_id, category_index, value, is_kniffel)
  values (p_game, v_uid, p_cat, p_value, coalesce(p_is_kniffel, false));

  update public.live_games
     set current_turn = coalesce(
       (select min(seat) from public.live_players where game_id = p_game and seat > v_seat),
       (select min(seat) from public.live_players where game_id = p_game))
   where id = p_game;
end $$;

-- Eigene Zelle löschen. Realtime liefert gefilterte DELETEs nicht aus, deshalb
-- wird live_games einmal angefasst — das UPDATE kommt bei allen an und löst
-- dort das Neuladen aus.
create or replace function public.live_clear_cell(p_game uuid, p_cat int)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet.'; end if;
  delete from public.live_scores
   where game_id = p_game and profile_id = auth.uid() and category_index = p_cat;
  update public.live_games set current_turn = current_turn where id = p_game;
end $$;

-- --- Host-Aktionen -----------------------------------------------------------

create or replace function public.live_assert_host(p_game uuid)
returns public.live_games
language plpgsql security definer set search_path = public as $$
declare v_game public.live_games%rowtype;
begin
  select * into v_game from public.live_games where id = p_game for update;
  if not found then raise exception 'Spiel nicht gefunden.'; end if;
  if v_game.host_id is distinct from auth.uid() then
    raise exception 'Nur der Host darf das.';
  end if;
  return v_game;
end $$;

create or replace function public.live_set_mode(p_game uuid, p_mode text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_game public.live_games%rowtype;
begin
  v_game := public.live_assert_host(p_game);
  if p_mode not in ('normal', 'extrem') then raise exception 'Unbekannter Modus.'; end if;
  if v_game.status::text = 'playing' then
    raise exception 'Der Modus lässt sich nur in der Lobby ändern.';
  end if;
  update public.live_games set mode = p_mode where id = p_game;
end $$;

create or replace function public.live_back_to_lobby(p_game uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.live_assert_host(p_game);
  delete from public.live_scores where game_id = p_game;
  update public.live_games
     set status = 'lobby',
         current_turn = coalesce((select min(seat) from public.live_players where game_id = p_game), 0)
   where id = p_game;
end $$;

create or replace function public.live_restart(p_game uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.live_assert_host(p_game);
  delete from public.live_scores where game_id = p_game;
  update public.live_games
     set status = 'playing',
         current_turn = coalesce((select min(seat) from public.live_players where game_id = p_game), 0)
   where id = p_game;
end $$;

-- --- Rechte ------------------------------------------------------------------

revoke all on function public.live_set_cell(uuid, int, int, boolean) from public, anon;
revoke all on function public.live_clear_cell(uuid, int) from public, anon;
revoke all on function public.live_assert_host(uuid) from public, anon, authenticated;
revoke all on function public.live_set_mode(uuid, text) from public, anon;
revoke all on function public.live_back_to_lobby(uuid) from public, anon;
revoke all on function public.live_restart(uuid) from public, anon;

grant execute on function public.live_set_cell(uuid, int, int, boolean) to authenticated;
grant execute on function public.live_clear_cell(uuid, int) to authenticated;
grant execute on function public.live_set_mode(uuid, text) to authenticated;
grant execute on function public.live_back_to_lobby(uuid) to authenticated;
grant execute on function public.live_restart(uuid) to authenticated;
