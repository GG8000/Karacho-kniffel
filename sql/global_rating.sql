-- Globales Rating: eine Zahl je Account, auf jedem Gerät dieselbe
--
-- Im Repo gibt es keine Migrationen; diese Datei ist die Dokumentation des
-- Schemas und wird im Supabase-SQL-Editor ausgeführt (wie sql/stat_rules.sql).
-- Idempotent, ein zweiter Lauf schadet nicht. Setzt sql/stats_since.sql voraus.
--
-- Warum in der Datenbank: Bisher rechnete jedes Gerät das Rating selbst aus den
-- Spielen, die es per RLS sehen durfte — also nur aus den EIGENEN. Spielten A
-- und B ohne dich, rechnete dein Gerät für A mit einem anderen Rating als B
-- selbst. global_ratings() sieht (security definer) alle Spiele und liefert
-- für alle dasselbe Ergebnis. Herausgegeben werden nur Rating, Spielanzahl und
-- Anzeigename — keine einzelnen Spiele, keine Gäste.
--
-- Regeln (dieselbe ELO-Formel wie src/logic/stats.js eloDeltas, K = 24, Start
-- 1000, getrennt nach Wertung 'normal' = Normal + Lucky und 'extrem'):
--   * Es zählen nur Accounts, die Punkte sammeln (profiles.rated), und nur
--     Spiele ab dem Stichtag (app_config.stats_since) UND ab ihrem eigenen
--     profiles.rating_since.
--   * Gäste und Accounts, die nicht sammeln, werden aus dem Spiel herausgenommen,
--     als wären sie nicht dabei gewesen. Bleibt weniger als zwei Sammler übrig,
--     ändert das Spiel nichts.
--   * Doppelt hochgeladene Spiele (gleiche created_by + client_id) zählen einmal.

-- --- Punkte sammeln an/aus -----------------------------------------------------

alter table public.profiles add column if not exists rated boolean not null default true;
alter table public.profiles add column if not exists rating_since timestamptz not null default '-infinity';

-- Jedes Umschalten von rated ist ein Neustart bei 1000: rating_since springt
-- auf jetzt. Direkt setzen lässt sich rating_since nicht — sonst ließe sich der
-- Reset umgehen (aus, an, alten Stichtag zurückschreiben).
create or replace function public.profiles_rating_guard() returns trigger
language plpgsql as $$
begin
  if new.rated is distinct from old.rated then
    new.rating_since := now();
  else
    new.rating_since := old.rating_since;
  end if;
  return new;
end $$;

drop trigger if exists profiles_rating_guard on public.profiles;
create trigger profiles_rating_guard
  before update on public.profiles
  for each row execute function public.profiles_rating_guard();

-- --- Berechnung ------------------------------------------------------------------

-- p_stat_mode: 'normal' oder 'extrem'
-- p_until: nur Spiele davor (für die Vorher-Anzeige eines schon gespeicherten
--   Online-Spiels); null = alle.
-- -> ein Eintrag je Account, der Punkte sammelt — auch mit 0 Spielen (Rating
--    1000). Wer fehlt, sammelt nicht.
create or replace function public.global_ratings(
  p_stat_mode text default 'normal',
  p_until timestamptz default null
) returns table (profile_id uuid, display_name text, rating double precision, games integer)
language plpgsql stable security definer set search_path = public as $$
declare
  v_since  timestamptz;
  v_rating jsonb := '{}'::jsonb;
  v_games  jsonb := '{}'::jsonb;
  g        record;
  n        int;
  i        int;
  j        int;
  ra       double precision;
  rb       double precision;
  actual   double precision;
  d        double precision;
  deltas   double precision[];
begin
  select value::timestamptz into v_since from app_config where key = 'stats_since';
  v_since := coalesce(v_since, '-infinity'::timestamptz);

  for g in
    with picked as (
      select distinct on (gm.created_by, coalesce(gm.client_id::text, gm.id::text))
        gm.id, gm.played_at
      from games gm
      where gm.played_at >= v_since
        and (p_until is null or gm.played_at < p_until)
        and (case when gm.mode::text = 'extrem' then 'extrem' else 'normal' end) = p_stat_mode
      order by gm.created_by, coalesce(gm.client_id::text, gm.id::text), gm.id
    )
    select pk.id, pk.played_at,
           array_agg(gp.profile_id order by gp.profile_id) as ids,
           array_agg(coalesce(gp.is_winner, false) order by gp.profile_id) as wins
    from picked pk
    join game_players gp on gp.game_id = pk.id
    join profiles pr on pr.id = gp.profile_id
    where pr.rated and pk.played_at >= pr.rating_since
    group by pk.id, pk.played_at
    order by pk.played_at, pk.id
  loop
    n := array_length(g.ids, 1);
    if n < 2 then continue; end if;

    -- Erst alle Deltas mit den Ständen VOR dem Spiel, dann anwenden.
    deltas := array_fill(0::double precision, array[n]);
    for i in 1..n loop
      ra := coalesce((v_rating ->> g.ids[i]::text)::double precision, 1000);
      d := 0;
      for j in 1..n loop
        continue when i = j;
        rb := coalesce((v_rating ->> g.ids[j]::text)::double precision, 1000);
        actual := case
          when g.wins[i] and not g.wins[j] then 1
          when not g.wins[i] and g.wins[j] then 0
          else 0.5 end;
        d := d + 24 * (actual - 1 / (1 + power(10, (rb - ra) / 400)));
      end loop;
      deltas[i] := d / (n - 1);
    end loop;

    for i in 1..n loop
      v_rating := jsonb_set(v_rating, array[g.ids[i]::text],
        to_jsonb(coalesce((v_rating ->> g.ids[i]::text)::double precision, 1000) + deltas[i]));
      v_games := jsonb_set(v_games, array[g.ids[i]::text],
        to_jsonb(coalesce((v_games ->> g.ids[i]::text)::int, 0) + 1));
    end loop;
  end loop;

  return query
    select pr.id,
           pr.display_name,
           coalesce((v_rating ->> pr.id::text)::double precision, 1000),
           coalesce((v_games ->> pr.id::text)::int, 0)
    from profiles pr
    where pr.rated;
end $$;

revoke all on function public.global_ratings(text, timestamptz) from public;
grant execute on function public.global_ratings(text, timestamptz) to authenticated;
