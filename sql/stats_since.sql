-- Stichtag der Statistik: ab wann Spiele zählen
--
-- Im Repo gibt es keine Migrationen; diese Datei ist die Dokumentation des
-- Schemas und wird im Supabase-SQL-Editor ausgeführt (wie sql/stat_rules.sql).
--
-- Ein "Reset für alle", ohne etwas zu löschen: Die App zählt in Statistik,
-- Rangliste, Rating und Monatsrückblick nur Spiele mit played_at ab diesem
-- Zeitpunkt (src/storage.js, getHistory). Die alten Spiele bleiben in der
-- Datenbank — Stichtag zurücksetzen bzw. die Zeile löschen holt sie zurück.
--
-- Lesen darf jeder (auch Gäste: der Stichtag gilt auf jedem Gerät). Schreiben
-- darf per RLS NIEMAND über die App — es gibt bewusst keine insert/update-
-- Policy. Geändert wird nur hier im SQL-Editor.

create table if not exists public.app_config (
  key        text        primary key,
  value      text        not null,
  updated_at timestamptz not null default now()
);

alter table public.app_config enable row level security;

drop policy if exists app_config_select on public.app_config;
create policy app_config_select on public.app_config
  for select to anon, authenticated using (true);

-- Reset JETZT: ab diesem Moment zählt alles neu.
insert into public.app_config (key, value)
values ('stats_since', now()::text)
on conflict (key) do update set value = excluded.value, updated_at = now();

-- Andere Varianten:
--   Fester Zeitpunkt:
--     update public.app_config set value = '2026-12-02 00:00:00+01', updated_at = now()
--     where key = 'stats_since';
--   Reset zurücknehmen (wieder alle Spiele zählen):
--     delete from public.app_config where key = 'stats_since';
