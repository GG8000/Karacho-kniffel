// Das globale Rating aus der Datenbank (sql/global_rating.sql) — eine Zahl je
// Account, auf jedem Gerät dieselbe. Ersetzt das Rating, das früher jedes Gerät
// aus den eigenen, per RLS sichtbaren Spielen selbst gerechnet hat.
//
// Gäste und Accounts, die keine Punkte sammeln, haben kein Rating.

import { supabase, isSupabaseConfigured } from './supabase'
import { eloDeltas } from '../logic/stats'

const CACHE_PREFIX = 'kniffel-global-rating-v1:'
const TTL = 30_000
const memo = new Map() // `${statMode}|${until}` -> { at, promise }

// -> Map 'p:<profileId>' -> { profileId, name, rating, games } oder null, wenn
//    es kein globales Rating gibt (nicht angemeldet, SQL fehlt, offline ohne
//    gemerkten Stand). rating ist ungerundet, gerundet wird beim Anzeigen.
async function load(statMode, until) {
  if (!isSupabaseConfigured) return null
  const { data: auth } = await supabase.auth.getSession()
  if (!auth?.session) return null

  const cacheKey = CACHE_PREFIX + statMode
  try {
    const { data, error } = await supabase.rpc('global_ratings', {
      p_stat_mode: statMode,
      p_until: until ?? null,
    })
    if (error) throw error
    const rows = data ?? []
    if (!until) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify(rows))
      } catch {
        // Privatmodus — dann nur online
      }
    }
    return toMap(rows)
  } catch {
    // Offline: zuletzt bekannter Stand. Für einen Vorher-Stand (until) taugt
    // der nicht — dann lieber gar keine Vorschau.
    if (until) return null
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey))
      return cached ? toMap(cached) : null
    } catch {
      return null
    }
  }
}

function toMap(rows) {
  return new Map(
    rows.map((r) => [
      `p:${r.profile_id}`,
      {
        profileId: r.profile_id,
        name: r.display_name,
        rating: Number(r.rating),
        games: r.games ?? 0,
      },
    ]),
  )
}

// statMode: 'normal' | 'extrem' (siehe statModeOf in logic/stats.js)
// until: ISO-Zeitpunkt — nur Spiele davor zählen.
export function fetchGlobalRatings(statMode, { until = null } = {}) {
  const key = `${statMode}|${until ?? ''}`
  const hit = memo.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.promise
  const promise = load(statMode, until)
  memo.set(key, { at: Date.now(), promise })
  promise.catch(() => memo.delete(key))
  return promise
}

// Nach einem Spiel oder dem Umschalten von "Punkte sammeln" ist der Stand alt.
export function invalidateGlobalRatings() {
  memo.clear()
}

// Was ein Spiel am globalen Rating ändert.
// participants: Historien-Format (storage.js toParticipants()).
// -> indexgleich zu participants: { key, name, before, after, delta } oder null
//    für alle ohne Rating (Gäste, Nicht-Sammler).
export function globalRatingPreview(ratings, participants) {
  const rated = participants
    .map((p) => (p.profileId ? `p:${p.profileId}` : null))
    .map((key, i) =>
      key && ratings.has(key) ? { key, isWinner: participants[i].isWinner } : null,
    )
  const parts = rated.filter(Boolean)
  if (parts.length < 2) return participants.map(() => null)
  const deltas = eloDeltas(parts, (k) => ratings.get(k).rating)
  return participants.map((p, i) => {
    const r = rated[i]
    if (!r) return null
    const exact = ratings.get(r.key).rating
    const before = Math.round(exact)
    const after = Math.round(exact + (deltas.get(r.key) ?? 0))
    return { key: r.key, name: p.name, before, after, delta: after - before }
  })
}
