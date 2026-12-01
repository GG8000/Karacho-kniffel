import { supabase } from './supabase'
import { t } from '../i18n'

async function currentUserId() {
  const { data } = await supabase.auth.getUser()
  return data?.user?.id ?? null
}

// Fehlt eine RPC, ist sql/live_games.sql auf dem Server noch nicht gelaufen —
// das soll dann auch so dastehen statt einer kryptischen PostgREST-Meldung.
function friendly(error) {
  const msg = error?.message ?? String(error)
  if (/Could not find the function|function .* does not exist/i.test(msg)) {
    return new Error(t('Server-Update fehlt: sql/live_games.sql in Supabase ausführen.'))
  }
  // Die Fehlertexte der SQL-Funktionen sind Deutsch — als Schlüssel in en.js
  // übersetzt (siehe i18n/index.js). Unbekannte bleiben, wie sie sind.
  return new Error(t(msg))
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw friendly(error)
  return data
}

// Kodierung der 3 Blöcke für Extrem Kniffel in den Integer category_index
export function encodeExtremCat(block, cIdx) {
  const blockOffsets = { topDown: 0, bottomUp: 100, normal: 200 }
  return (blockOffsets[block] ?? 0) + cIdx
}

export function decodeExtremCat(categoryIndex) {
  if (categoryIndex >= 200) {
    return { block: 'normal', cIdx: categoryIndex - 200 }
  } else if (categoryIndex >= 100) {
    return { block: 'bottomUp', cIdx: categoryIndex - 100 }
  }
  return { block: 'topDown', cIdx: categoryIndex }
}

// Legt ein Online-Spiel an (Host + Lobby). RPC gibt { id, join_code } zurück.
// Der Modus wird in der Lobby gewählt; neu ist ein Spiel immer 'normal'.
export async function createGame() {
  return rpc('create_live_game', { p_mode: 'normal' }) // { id, join_code }
}

// Modus umstellen (nur Host, nur in der Lobby / nach der Auswertung)
export async function setGameMode(gameId, mode) {
  await rpc('live_set_mode', { p_game: gameId, p_mode: mode })
}

// Tritt einem Lobby-Spiel per Code bei. RPC gibt { id } zurück oder wirft.
export async function joinByCode(code) {
  return rpc('join_live_game', { p_code: code.trim().toUpperCase() }) // { id }
}

// Vollständiger Zustand: Spiel + Spieler (mit Namen) + alle Zellen.
export async function fetchGame(gameId) {
  const [gameRes, playersRes, scoresRes] = await Promise.all([
    supabase
      .from('live_games')
      .select('id, mode, host_id, join_code, status, current_turn')
      .eq('id', gameId)
      .single(),
    supabase
      .from('live_players')
      .select('profile_id, seat, profiles(display_name)')
      .eq('game_id', gameId)
      .order('seat'),
    supabase
      .from('live_scores')
      .select('profile_id, category_index, value, is_kniffel')
      .eq('game_id', gameId),
  ])
  if (gameRes.error) throw gameRes.error
  if (playersRes.error) throw playersRes.error
  if (scoresRes.error) throw scoresRes.error

  return {
    game: gameRes.data,
    players: (playersRes.data ?? []).map((p) => ({
      profileId: p.profile_id,
      seat: p.seat,
      name: p.profiles?.display_name ?? '?',
    })),
    scores: scoresRes.data ?? [],
  }
}

// Eine eigene Zelle setzen. Der Server entscheidet: leere Zelle = Zug (nur wer
// dran ist, danach ist der Nächste dran), gefüllte Zelle = Korrektur (jederzeit,
// der Zug bleibt, wo er ist).
export async function recordTurn({ gameId, categoryIndex, value, isKniffel = false }) {
  await rpc('live_set_cell', {
    p_game: gameId,
    p_cat: categoryIndex,
    p_value: value,
    p_is_kniffel: isKniffel,
  })
}

// Eigenen Eintrag wieder löschen (im Sheet auf "Löschen" getippt)
export async function deleteLiveScore(gameId, categoryIndex) {
  await rpc('live_clear_cell', { p_game: gameId, p_cat: categoryIndex })
}

// Nach Spielende zurück zur Lobby: Punkte leeren, Status 'lobby'. Alle Spieler
// bleiben drin — der Host kann den Modus wechseln und neu starten.
export async function returnToLobby(gameId) {
  await rpc('live_back_to_lobby', { p_game: gameId })
}

// Revanche: Punkte leeren, sofort wieder 'playing' (gleicher Modus).
export async function replayGame(gameId) {
  await rpc('live_restart', { p_game: gameId })
}

// Reihenfolge festlegen (nur Host, nur in der Lobby). orderedIds = profile-IDs.
export async function reorderPlayers(gameId, orderedIds) {
  await rpc('reorder_players', { p_game: gameId, p_order: orderedIds })
}

// Spiel starten: erster Sitz (0) beginnt.
export async function startGame(gameId) {
  const { error } = await supabase
    .from('live_games')
    .update({ status: 'playing', current_turn: 0 })
    .eq('id', gameId)
  if (error) throw error
}

export async function setStatus(gameId, status) {
  const { error } = await supabase
    .from('live_games')
    .update({ status })
    .eq('id', gameId)
  if (error) throw error
}

export async function leaveGame(gameId) {
  const uid = await currentUserId()
  if (!uid) return
  await supabase
    .from('live_players')
    .delete()
    .eq('game_id', gameId)
    .eq('profile_id', uid)
}

// Realtime: ruft onChange bei jeder Änderung an Spiel/Spielern/Scores auf.
//
// Der Topic-Name MUSS eindeutig sein: Lobby und Spielbildschirm abonnieren
// dasselbe Spiel gleichzeitig. supabase.channel() gibt bei gleichem Namen den
// SCHON abonnierten Channel zurück, und .on() darauf wirft
// "cannot add postgres_changes callbacks … after subscribe()" — das hat den
// Spielbildschirm beim Start jedes Online-Spiels abstürzen lassen.
//
// Effekte (Kniffel-Feier, Streichen) laufen über einen EIGENEN Broadcast-
// Channel, dessen Name auf allen Geräten gleich sein muss — sonst kämen sie
// beim Mitspieler nie an. Den öffnet nur der Spielbildschirm, also nur einmal.
export function subscribeGame(gameId, onChange, onEffect) {
  const channel = supabase.channel(
    `live:${gameId}:${Math.random().toString(16).slice(2)}`,
  )
  channel.on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'live_games', filter: `id=eq.${gameId}` },
    onChange,
  )
  for (const table of ['live_players', 'live_scores']) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter: `game_id=eq.${gameId}` },
      onChange,
    )
  }
  channel.subscribe()

  let fx = null
  if (onEffect) {
    fx = supabase.channel(`live_fx:${gameId}`)
    fx.on('broadcast', { event: 'effect' }, ({ payload }) => {
      if (payload) onEffect(payload)
    })
    fx.subscribe()
  }

  const cleanup = () => {
    supabase.removeChannel(channel)
    if (fx) supabase.removeChannel(fx)
  }
  cleanup.broadcastEffect = (effect) => {
    fx?.send({ type: 'broadcast', event: 'effect', payload: effect })
  }
  return cleanup
}
