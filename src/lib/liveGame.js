import { supabase } from './supabase'

async function currentUserId() {
  const { data } = await supabase.auth.getUser()
  return data?.user?.id ?? null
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
export async function createGame(mode = 'normal') {
  const { data, error } = await supabase.rpc('create_live_game', {
    p_mode: mode,
  })
  if (error) throw error
  return data // { id, join_code }
}

// Modus im bestehenden Spiel anpassen (Host in der Lobby)
export async function setGameMode(gameId, mode) {
  const { error } = await supabase
    .from('live_games')
    .update({ mode })
    .eq('id', gameId)
  if (error) throw error
}

// Tritt einem Lobby-Spiel per Code bei. RPC gibt { id } zurück oder wirft.
export async function joinByCode(code) {
  const { data, error } = await supabase.rpc('join_live_game', {
    p_code: code.trim().toUpperCase(),
  })
  if (error) throw error
  return data // { id }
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

// Einen Zug spielen: setzt EINE Zelle und schaltet optional den Zug weiter.
// Wird direkt ohne Bestätigungsknopf gespeichert und erlaubt nachträgliche Korrekturen.
export async function recordTurn({
  gameId,
  profileId,
  categoryIndex,
  value,
  isKniffel = false,
  advanceTurn = false,
  nextTurn = 0,
}) {
  // Direkt per upsert auf live_scores speichern
  const { error: upsertErr } = await supabase
    .from('live_scores')
    .upsert(
      {
        game_id: gameId,
        profile_id: profileId,
        category_index: categoryIndex,
        value,
        is_kniffel: isKniffel,
      },
      { onConflict: 'game_id,profile_id,category_index' },
    )

  if (upsertErr) {
    // Falls RLS nur play_turn erlaubt, als Fallback versuchen
    const { error: rpcErr } = await supabase.rpc('play_turn', {
      p_game: gameId,
      p_cat: categoryIndex,
      p_value: value,
      p_is_kniffel: isKniffel,
    })
    if (rpcErr) throw upsertErr || rpcErr
  }

  // Zugweiterleitung bei neuem Zug
  if (advanceTurn) {
    await supabase
      .from('live_games')
      .update({ current_turn: nextTurn })
      .eq('id', gameId)
  }
}

// Eintrag wieder löschen (z.B. im Sheet auf "Löschen" getippt)
export async function deleteLiveScore(gameId, profileId, categoryIndex) {
  const { error } = await supabase
    .from('live_scores')
    .delete()
    .eq('game_id', gameId)
    .eq('profile_id', profileId)
    .eq('category_index', categoryIndex)
  if (error) throw error
}

// Alle Punkte eines Spiels leeren (für Revanche / Lobby-Rückkehr)
export async function resetGameScores(gameId) {
  const { error } = await supabase
    .from('live_scores')
    .delete()
    .eq('game_id', gameId)
  if (error) throw error
}

// Nach Spielende zurück zur Lobby: Punkte leeren, Status auf 'lobby'
export async function returnToLobby(gameId) {
  await resetGameScores(gameId)
  const { error } = await supabase
    .from('live_games')
    .update({ status: 'lobby', current_turn: 0 })
    .eq('id', gameId)
  if (error) throw error
}

// Replay / Revanche: Punkte leeren, Status auf 'playing' (neues Spiel startet sofort)
export async function replayGame(gameId) {
  await resetGameScores(gameId)
  const { error } = await supabase
    .from('live_games')
    .update({ status: 'playing', current_turn: 0 })
    .eq('id', gameId)
  if (error) throw error
}

// Legacy-Hilfsfunktion für Rückwärtskompatibilität
export async function playTurn(gameId, categoryIndex, value, isKniffel = false) {
  const { error } = await supabase.rpc('play_turn', {
    p_game: gameId,
    p_cat: categoryIndex,
    p_value: value,
    p_is_kniffel: isKniffel,
  })
  if (error) throw error
}

// Reihenfolge festlegen (nur Host, nur in der Lobby). orderedIds = profile-IDs.
export async function reorderPlayers(gameId, orderedIds) {
  const { error } = await supabase.rpc('reorder_players', {
    p_game: gameId,
    p_order: orderedIds,
  })
  if (error) throw error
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

// Realtime: ruft onChange bei Änderungen an Spiel/Spielern/Scores auf.
// Unterstützt broadcast für Sofort-Effekte (Kniffel-Feier, Streichen-Animation) auf beiden Bildschirmen.
export function subscribeGame(gameId, onChange, onEffect) {
  const channel = supabase.channel(`live_game_${gameId}`)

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

  if (onEffect) {
    channel.on('broadcast', { event: 'effect' }, ({ payload }) => {
      if (payload) onEffect(payload)
    })
  }

  channel.subscribe()

  const cleanup = () => supabase.removeChannel(channel)
  cleanup.broadcastEffect = (effect) => {
    channel.send({
      type: 'broadcast',
      event: 'effect',
      payload: effect,
    })
  }
  cleanup.unsubscribe = cleanup

  return cleanup
}
