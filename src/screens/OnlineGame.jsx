import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PlayerColumn from '../components/PlayerColumn'
import ScoreInputModal from '../components/ScoreInputModal'
import { useAuth } from '../auth/AuthContext'
import {
  CATEGORIES,
  PLAYABLE_INDICES,
  FIXED_POINTS,
  isBoardComplete,
  formatCell,
  withTotals,
  isStruck,
} from '../logic/kniffel'
import { calculateUpperBalance, calculateTotal } from '../logic/calculator'
import { celebrateKniffel } from '../lib/celebrate'
import { announceStrike } from '../lib/strike'
import { EXTREM_BLOCKS, useBonusWatch } from '../lib/bonus'
import { openGuide } from '../lib/guide'
import { showToast } from '../lib/toast'
import { useArmedCell } from '../lib/useArmedCell'
import {
  fetchGame,
  subscribeGame,
  recordTurn,
  deleteLiveScore,
  setStatus,
  returnToLobby,
  replayGame,
  encodeExtremCat,
  decodeExtremCat,
} from '../lib/liveGame'
import { saveGame, toParticipants } from '../storage'
import { useRatingPreview } from '../lib/useRatingPreview'
import RatingDelta from '../components/RatingDelta'
import Spinner from '../components/Spinner'
import { useShowTotals, TOTAL_ROWS } from '../lib/liveTotals'
import { t } from '../i18n'

// Nur die gespielten Felder, ohne SUMME/TOTAL — so steht es in game_players.cells
function playableCells(block = {}) {
  return Object.fromEntries(
    PLAYABLE_INDICES.filter((ci) => block[ci]).map((ci) => [
      ci,
      { value: block[ci].value, isKniffel: !!block[ci].isKniffel },
    ]),
  )
}

function refreshTotals(playerScores = {}) {
  const now = Date.now()
  return {
    ...playerScores,
    6: { value: calculateUpperBalance(playerScores), timestamp: now },
    14: { value: calculateTotal(playerScores), timestamp: now },
  }
}

// Zugangsregeln für Extrem Kniffel Blöcke
function blockAccess(playerScores = {}, direction) {
  if (direction === 'free') {
    return { next: null, editable: new Set(PLAYABLE_INDICES) }
  }
  const order =
    direction === 'up' ? [...PLAYABLE_INDICES].reverse() : PLAYABLE_INDICES

  const pos = order.findIndex((ci) => !playerScores[ci])
  const editable = new Set()
  if (pos === -1) {
    editable.add(order[order.length - 1])
    return { next: null, editable }
  }
  editable.add(order[pos])
  if (pos > 0) editable.add(order[pos - 1])
  return { next: order[pos], editable }
}

function BlockColumn({
  label,
  categories,
  playerScores = {},
  access,
  onTap,
  pIdx,
  armedIdx = null,
  canEdit = true,
  isTurn = false,
}) {
  const showTotals = useShowTotals()
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: 80,
        borderLeft: '1px solid var(--sheet-rule)',
      }}
    >
      <div className="sheet-head" style={{ height: 36, fontSize: 11 }}>
        {label}
      </div>
      {categories.map((cat, i) => {
        const realIdx = categories.indexOf(cat)
        const entry = playerScores[realIdx]
        const isAuto = realIdx === 6 || realIdx === 14
        if (isAuto && !showTotals) return null
        const isNext = realIdx === access.next
        const isTurnCell = isTurn && isNext
        const isClickable =
          canEdit && !isAuto && (access.editable.has(realIdx) || Boolean(entry))
        const isArmed = realIdx === armedIdx

        return (
          <div
            key={i}
            onClick={isClickable ? () => onTap(pIdx, realIdx) : undefined}
            style={{
              position: 'relative',
              outline: isArmed ? '2px solid var(--armed)' : 'none',
              outlineOffset: '-3px',
              flex: 1,
              minHeight: 40,
              height: 40,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              fontVariantNumeric: 'tabular-nums',
              color:
                isTurnCell && !isArmed
                  ? 'var(--turn-ink)'
                  : isNext
                    ? 'var(--sheet-accent)'
                    : 'var(--sheet-ink)',
              background: isArmed
                ? 'rgba(255,138,101,0.22)'
                : isTurnCell
                  ? 'var(--turn)'
                  : isNext
                  ? 'rgba(var(--primary-rgb),0.14)'
                  : isAuto
                    ? 'var(--sheet-sum)'
                    : 'var(--cell-fill)',
              borderBottom: '1px solid var(--sheet-rule)',
              cursor: isClickable ? 'pointer' : 'default',
              fontWeight: isAuto || isTurnCell ? 'bold' : 'normal',
              opacity: entry ? 1 : isNext ? 1 : 0.3,
              WebkitTapHighlightColor: 'transparent',
              boxSizing: 'border-box',
            }}
          >
            {isAuto
              ? entry
                ? entry.value
                : ''
              : entry
                ? formatCell(realIdx, entry)
                : isNext
                  ? '→'
                  : ''}
          </div>
        )
      })}
    </div>
  )
}

export default function OnlineGame({ gameId, onExit }) {
  const showTotals = useShowTotals()
  const { profile } = useAuth()
  const meId = profile?.id
  const [game, setGame] = useState(null)
  const [players, setPlayers] = useState([])
  const [scores, setScores] = useState([])
  const [modal, setModal] = useState(null) // { cIdx, block }
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [exitDialog, setExitDialog] = useState(false)

  const { armed, requestEdit, disarm } = useArmedCell()
  const subRef = useRef(null)
  const gameAreaRef = useRef(null)
  const columnRefs = useRef({})
  const seenEffects = useRef(new Set())
  const prevScoresMap = useRef(new Map())

  const load = useCallback(() => {
    fetchGame(gameId)
      .then(({ game, players, scores }) => {
        setGame(game)
        setPlayers(players)
        setScores(scores)
      })
      .catch((e) => setError(e.message ?? t('Fehler beim Laden.')))
  }, [gameId])

  // Effekte abspielen und optional an den Broadcast-Channel weiterleiten
  // silent: hier nicht abspielen, nur weiterleiten — für Eingaben aus dem
  // Modal, das Feier und Streichung schon selbst angestoßen hat.
  const triggerEffect = useCallback((effect, isLocal = false, silent = false) => {
    if (!effect) return
    const key = `${effect.type}:${effect.profileId || ''}:${effect.cIdx}:${effect.value ?? ''}`
    if (seenEffects.current.has(key)) return
    seenEffects.current.add(key)
    setTimeout(() => seenEffects.current.delete(key), 4000)

    if (silent) {
      // nichts — siehe oben
    } else if (effect.type === 'kniffel') {
      celebrateKniffel({
        kind: effect.kind || 'upper',
        face: effect.face ?? null,
      })
    } else if (effect.type === 'strike') {
      announceStrike({
        cIdx: effect.cIdx,
        category: effect.category,
        playerName: effect.playerName,
      })
    }

    if (isLocal && subRef.current?.broadcastEffect) {
      subRef.current.broadcastEffect(effect)
    }
  }, [])

  useEffect(() => {
    load()
    const sub = subscribeGame(gameId, load, (effect) => {
      triggerEffect(effect, false)
    })
    subRef.current = sub
    return () => sub()
  }, [gameId, load, triggerEffect])

  const isExtrem = game?.mode === 'extrem'
  const isHost = game && meId === game.host_id
  const playing = game?.status === 'playing'
  const myPlayer = players.find((p) => p.profileId === meId)
  const mySeat = myPlayer?.seat
  const currentPlayer = players.find((p) => p.seat === game?.current_turn)
  const isMyTurn = playing && mySeat != null && mySeat === game?.current_turn

  // Extrem ist breit (drei Spalten je Spieler): bei jedem Zugwechsel die
  // Spalte dessen, der dran ist, neben die Kategorie-Spalte holen.
  const turnProfileId = playing ? currentPlayer?.profileId : null
  useEffect(() => {
    if (!isExtrem || !turnProfileId) return
    const area = gameAreaRef.current
    const col = columnRefs.current[turnProfileId]
    if (!area || !col) return
    const catWidth = area.querySelector('.categories-column')?.offsetWidth ?? 0
    const delta =
      col.getBoundingClientRect().left - area.getBoundingClientRect().left - catWidth
    if (Math.abs(delta) > 2) area.scrollBy({ left: delta, behavior: 'smooth' })
  }, [isExtrem, turnProfileId])

  // Scores für Normal-Modus gruppieren
  const scoresByPlayer = useMemo(() => {
    const res = {}
    for (const s of scores) {
      ;(res[s.profile_id] ??= {})[s.category_index] = {
        value: s.value,
        isKniffel: s.is_kniffel,
      }
    }
    return res
  }, [scores])

  // Scores für Extrem-Modus gruppieren
  const extremScores = useMemo(() => {
    const res = {}
    for (const p of players) {
      res[p.profileId] = { topDown: {}, bottomUp: {}, normal: {} }
    }
    for (const s of scores) {
      const { block, cIdx } = decodeExtremCat(s.category_index)
      if (!res[s.profile_id]) {
        res[s.profile_id] = { topDown: {}, bottomUp: {}, normal: {} }
      }
      res[s.profile_id][block][cIdx] = {
        value: s.value,
        isKniffel: s.is_kniffel,
      }
    }
    return res
  }, [scores, players])

  // Hintergrund-Prüfung: Neu eingetroffene Kniffel / Streichungen von Mitspielern
  // fangen wir auch dann ab, falls ein Broadcast-Paket verloren ging
  // Der erste Stand nach dem Laden ist kein "neu eingetroffen" — sonst feiert
  // man beim Beitreten jeden alten Kniffel nach. Die Map wird jedes Mal neu
  // gebaut, damit nach Revanche/Löschen dieselbe Zelle wieder auslösen kann.
  const scoresSeeded = useRef(false)
  useEffect(() => {
    if (!game) return
    const next = new Map()
    for (const s of scores) {
      const key = `${s.profile_id}:${s.category_index}`
      next.set(key, s)
      const prev = prevScoresMap.current.get(key)
      if (scoresSeeded.current && !prev && s.profile_id !== meId) {
        const playerName = players.find((p) => p.profileId === s.profile_id)?.name
        const cIdx = isExtrem
          ? decodeExtremCat(s.category_index).cIdx
          : s.category_index
        if (s.is_kniffel) {
          triggerEffect(
            {
              type: 'kniffel',
              kind: cIdx === 12 ? 'category' : 'upper',
              profileId: s.profile_id,
              cIdx,
              value: s.value,
            },
            false,
          )
        } else if (isStruck(cIdx, s)) {
          triggerEffect(
            {
              type: 'strike',
              cIdx,
              category: CATEGORIES[cIdx],
              playerName,
              profileId: s.profile_id,
              value: 0,
            },
            false,
          )
        }
      }
    }
    prevScoresMap.current = next
    scoresSeeded.current = true
  }, [game, scores, meId, players, isExtrem, triggerEffect])

  // Bonus-Animation, einmal je Spalte — auch für Mitspieler, deren Stand per
  // Sync hereinkommt (siehe lib/bonus.js). Spalten erst ab dem geladenen
  // Spiel, damit der erste gesehene Stand der echte ist.
  useBonusWatch(
    !game
      ? []
      : isExtrem
        ? players.flatMap((p) =>
            EXTREM_BLOCKS.map(([block, label]) => ({
              key: `${p.profileId}:${block}`,
              scores: extremScores[p.profileId]?.[block],
              playerName: p.name,
              label,
            })),
          )
        : players.map((p) => ({
            key: p.profileId,
            scores: scoresByPlayer[p.profileId],
            playerName: p.name,
          })),
  )

  function armedFor(pIdx) {
    if (!armed) return null
    const [p, c] = armed.split(':')
    return p === pIdx ? Number(c) : null
  }

  function armedForExtrem(pIdx, block) {
    if (!armed) return null
    const [p, b, c] = armed.split(':')
    return p === pIdx && b === block ? Number(c) : null
  }

  function getExtremTotal(profileId) {
    const s = extremScores[profileId]
    if (!s) return 0
    const td = refreshTotals(s.topDown)
    const bu = refreshTotals(s.bottomUp)
    const nm = refreshTotals(s.normal)
    return (td[14]?.value || 0) + (bu[14]?.value || 0) + (nm[14]?.value || 0)
  }

  // Vollständigkeitsprüfung
  const isNormalComplete =
    !isExtrem &&
    isBoardComplete(
      players.map((p) => p.profileId),
      scoresByPlayer,
    )

  const isExtremComplete =
    isExtrem &&
    players.length > 0 &&
    players.every((p) => {
      const s = extremScores[p.profileId]
      if (!s) return false
      return (
        PLAYABLE_INDICES.every((ci) => s.topDown[ci] !== undefined) &&
        PLAYABLE_INDICES.every((ci) => s.bottomUp[ci] !== undefined) &&
        PLAYABLE_INDICES.every((ci) => s.normal[ci] !== undefined)
      )
    })

  const complete = isExtrem ? isExtremComplete : isNormalComplete

  function columnScores(profileId) {
    const own = scoresByPlayer[profileId] || {}
    return withTotals(own)
  }

  // --- Normal-Modus Handlers ---
  function handleNormalTap(cIdx) {
    const existing = scoresByPlayer[meId]?.[cIdx]
    const cellKey = `${meId}:${cIdx}`

    // Bereits gefüllte Zelle -> Korrektur
    if (existing !== undefined) {
      if (!requestEdit(cellKey, true)) {
        showToast({ text: t('Nochmal tippen zum Ändern') })
        return
      }
      disarm()
      if ([9, 10, 11].includes(cIdx)) {
        // Feste Kategorie durchklicken
        handleFixedCategoryTap(cIdx, existing)
      } else {
        setModal({ cIdx })
      }
      return
    }

    // Leere Zelle -> Nur wer dran ist
    if (!isMyTurn) {
      showToast({ text: `⏳ ${t('{name} ist am Zug', { name: currentPlayer?.name ?? t('Mitspieler') })}` })
      return
    }

    disarm()
    if ([9, 10, 11].includes(cIdx)) {
      handleFixedCategoryTap(cIdx, undefined)
    } else {
      setModal({ cIdx })
    }
  }

  function handleFixedCategoryTap(cIdx, existing) {
    const points = FIXED_POINTS[cIdx]
    const isNew = existing === undefined

    if (isNew) {
      // 1. Klick: Punkte eintragen
      recordTurn({
        gameId,
        categoryIndex: cIdx,
        value: points,
        isKniffel: false,
      })
        .then(load)
        .catch((e) => setError(e.message))
    } else if (existing.value === points) {
      // 2. Klick: Streichen (0)
      triggerEffect(
        {
          type: 'strike',
          cIdx,
          category: CATEGORIES[cIdx],
          playerName: myPlayer?.name,
          profileId: meId,
          value: 0,
        },
        true,
      )
      recordTurn({
        gameId,
        categoryIndex: cIdx,
        value: 0,
        isKniffel: false,
      })
        .then(load)
        .catch((e) => setError(e.message))
    } else {
      // 3. Klick: Löschen
      deleteLiveScore(gameId, cIdx)
        .then(load)
        .catch((e) => setError(e.message))
    }
  }

  async function handleNormalSave(val, isKniffel, face = null) {
    const cIdx = modal.cIdx
    setModal(null)

    // Feier bzw. Streichung hat das Modal hier schon abgespielt — nur noch
    // an die Mitspieler senden, sonst liefe sie doppelt.
    if (isKniffel) {
      triggerEffect(
        {
          type: 'kniffel',
          kind: cIdx === 12 ? 'category' : 'upper',
          face: face ?? (cIdx <= 5 ? cIdx + 1 : null),
          cIdx,
          profileId: meId,
          value: val,
        },
        true,
        true,
      )
    } else if (isStruck(cIdx, { value: val })) {
      triggerEffect(
        {
          type: 'strike',
          cIdx,
          category: CATEGORIES[cIdx],
          playerName: myPlayer?.name,
          profileId: meId,
          value: 0,
        },
        true,
        true,
      )
    }

    try {
      await recordTurn({
        gameId,
        categoryIndex: cIdx,
        value: val,
        isKniffel,
      })
      load()
    } catch (e) {
      setError(e.message ?? t('Zug fehlgeschlagen.'))
    }
  }

  async function handleNormalDelete() {
    const cIdx = modal.cIdx
    setModal(null)
    try {
      await deleteLiveScore(gameId, cIdx)
      load()
    } catch (e) {
      setError(e.message ?? t('Löschen fehlgeschlagen.'))
    }
  }

  // --- Extrem-Modus Handlers ---
  function handleExtremTap(block, cIdx) {
    const existing = extremScores[meId]?.[block]?.[cIdx]
    const cellKey = `${meId}:${block}:${cIdx}`

    // Bereits gefüllte Zelle -> Korrektur
    if (existing !== undefined) {
      if (!requestEdit(cellKey, true)) {
        showToast({ text: t('Nochmal tippen zum Ändern') })
        return
      }
      disarm()
      if ([9, 10, 11].includes(cIdx)) {
        handleFixedExtremTap(block, cIdx, existing)
      } else {
        setModal({ block, cIdx })
      }
      return
    }

    // Leere Zelle -> Nur wer dran ist
    if (!isMyTurn) {
      showToast({ text: `⏳ ${t('{name} ist am Zug', { name: currentPlayer?.name ?? t('Mitspieler') })}` })
      return
    }

    // Prüfen ob die Zelle nach Block-Regeln an der Reihe ist
    const dir = block === 'topDown' ? 'down' : block === 'bottomUp' ? 'up' : 'free'
    const access = blockAccess(extremScores[meId]?.[block], dir)
    if (!access.editable.has(cIdx)) {
      showToast({
        text:
          block === 'topDown'
            ? t('↓ Von oben nach unten eintragen')
            : block === 'bottomUp'
              ? t('↑ Von unten nach oben eintragen')
              : t('Kategorie nicht wählbar'),
      })
      return
    }

    disarm()
    if ([9, 10, 11].includes(cIdx)) {
      handleFixedExtremTap(block, cIdx, undefined)
    } else {
      setModal({ block, cIdx })
    }
  }

  function handleFixedExtremTap(block, cIdx, existing) {
    const points = FIXED_POINTS[cIdx]
    const catIndex = encodeExtremCat(block, cIdx)
    const isNew = existing === undefined

    if (isNew) {
      recordTurn({
        gameId,
        categoryIndex: catIndex,
        value: points,
        isKniffel: false,
      })
        .then(load)
        .catch((e) => setError(e.message))
    } else if (existing.value === points) {
      triggerEffect(
        {
          type: 'strike',
          cIdx,
          category: CATEGORIES[cIdx],
          playerName: myPlayer?.name,
          profileId: meId,
          value: 0,
        },
        true,
      )
      recordTurn({
        gameId,
        categoryIndex: catIndex,
        value: 0,
        isKniffel: false,
      })
        .then(load)
        .catch((e) => setError(e.message))
    } else {
      deleteLiveScore(gameId, catIndex)
        .then(load)
        .catch((e) => setError(e.message))
    }
  }

  async function handleExtremSave(val, isKniffel, face = null) {
    const { block, cIdx } = modal
    const catIndex = encodeExtremCat(block, cIdx)
    setModal(null)

    // Feier bzw. Streichung hat das Modal hier schon abgespielt — nur noch
    // an die Mitspieler senden, sonst liefe sie doppelt.
    if (isKniffel) {
      triggerEffect(
        {
          type: 'kniffel',
          kind: cIdx === 12 ? 'category' : 'upper',
          face: face ?? (cIdx <= 5 ? cIdx + 1 : null),
          cIdx,
          profileId: meId,
          value: val,
        },
        true,
        true,
      )
    } else if (isStruck(cIdx, { value: val })) {
      triggerEffect(
        {
          type: 'strike',
          cIdx,
          category: CATEGORIES[cIdx],
          playerName: myPlayer?.name,
          profileId: meId,
          value: 0,
        },
        true,
        true,
      )
    }

    try {
      await recordTurn({
        gameId,
        categoryIndex: catIndex,
        value: val,
        isKniffel,
      })
      load()
    } catch (e) {
      setError(e.message ?? t('Zug fehlgeschlagen.'))
    }
  }

  async function handleExtremDelete() {
    const { block, cIdx } = modal
    const catIndex = encodeExtremCat(block, cIdx)
    setModal(null)
    try {
      await deleteLiveScore(gameId, catIndex)
      load()
    } catch (e) {
      setError(e.message ?? t('Löschen fehlgeschlagen.'))
    }
  }

  // Payload für Speichern & Rating
  function buildGamePayload() {
    if (isExtrem) {
      const totals = players.map((p) => getExtremTotal(p.profileId))
      const max = Math.max(...totals)
      const kniffelCounts = players.map((p) => {
        const s = extremScores[p.profileId] || {}
        return ['topDown', 'bottomUp', 'normal'].reduce(
          (sum, b) =>
            sum + Object.values(s[b] || {}).filter((e) => e.isKniffel).length,
          0,
        )
      })
      return {
        mode: 'extrem',
        players: players.map((p) => p.name),
        identities: players.map((p) => p.profileId),
        finalScores: totals,
        isWinners: totals.map((t) => t === max),
        kniffelCounts,
        // Für die Kategorie-Statistik (Ø Chance usw.) — ohne Summenzeilen
        cells: players.map((p) => {
          const s = extremScores[p.profileId] || {}
          return Object.fromEntries(
            ['topDown', 'bottomUp', 'normal'].map((b) => [
              b,
              playableCells(s[b]),
            ]),
          )
        }),
      }
    }

    const totals = players.map((p) =>
      calculateTotal(scoresByPlayer[p.profileId] || {}),
    )
    const max = Math.max(...totals)
    return {
      mode: 'normal',
      players: players.map((p) => p.name),
      identities: players.map((p) => p.profileId),
      finalScores: totals,
      isWinners: totals.map((t) => t === max),
      kniffelCounts: players.map(
        (p) =>
          Object.values(scoresByPlayer[p.profileId] || {}).filter(
            (e) => e.isKniffel,
          ).length,
      ),
      cells: players.map((p) => playableCells(scoresByPlayer[p.profileId])),
    }
  }

  // Host wertet aus
  async function handleEvaluate() {
    setSaving(true)
    try {
      await saveGame(buildGamePayload())
      await setStatus(gameId, 'done')
    } catch (e) {
      setError(e.message ?? t('Auswerten fehlgeschlagen.'))
    } finally {
      setSaving(false)
    }
  }

  // Revanche / Replay: startet dasselbe Spiel sofort neu
  async function handleReplay() {
    if (restarting) return
    setRestarting(true)
    try {
      await replayGame(gameId)
    } catch (e) {
      setError(e.message ?? t('Neustart fehlgeschlagen.'))
    } finally {
      setRestarting(false)
    }
  }

  // Zurück zur Lobby
  async function handleReturnToLobby() {
    if (restarting) return
    setRestarting(true)
    try {
      await returnToLobby(gameId)
    } catch (e) {
      setError(e.message ?? t('Rückkehr zur Lobby fehlgeschlagen.'))
    } finally {
      setRestarting(false)
    }
  }

  const resultParticipants = useMemo(
    () => (game?.status === 'done' ? toParticipants(buildGamePayload()) : []),
    [game?.status, players, scores, isExtrem],
  )
  const { rows: ratingRows } = useRatingPreview(resultParticipants, {
    active: game?.status === 'done',
    alreadySaved: true,
    mode: isExtrem ? 'extrem' : 'normal',
  })

  // Zeilen, in denen der Spieler am Zug als Nächstes einträgt (↓ und ↑)
  const turnBlocks = turnProfileId ? extremScores[turnProfileId] : null
  const extremTurnRows = new Set(
    isExtrem && turnBlocks
      ? [
          blockAccess(turnBlocks.topDown, 'down').next,
          blockAccess(turnBlocks.bottomUp, 'up').next,
        ].filter((ci) => ci != null)
      : [],
  )

  if (!game) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-faint)',
        }}
      >
        {error ? (
          <span style={{ color: 'var(--danger-ink)', fontSize: 13 }}>{error}</span>
        ) : (
          <Spinner label={t('Lade Spiel…')} />
        )}
      </div>
    )
  }

  // Ergebnis-Screen
  if (game.status === 'done') {
    const results = players
      .map((p, pIdx) => ({
        name: p.name,
        pIdx,
        total: isExtrem
          ? getExtremTotal(p.profileId)
          : calculateTotal(scoresByPlayer[p.profileId] || {}),
      }))
      .sort((a, b) => b.total - a.total)

    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          padding: 24,
          overflowY: 'auto',
        }}
      >
        <div style={{ fontSize: 48 }}>{isExtrem ? '🔥' : '🏆'}</div>
        <div
          style={{
            color: 'var(--lilac)',
            fontWeight: 'bold',
            fontSize: 22,
            letterSpacing: 3,
          }}
        >
          {t('AUSWERTUNG')}
        </div>
        {results.map((r, i) => (
          <div
            key={i}
            style={{
              width: '100%',
              maxWidth: 340,
              background:
                i === 0 ? 'rgba(var(--primary-rgb),0.3)' : 'var(--surface)',
              border:
                i === 0
                  ? '2px solid var(--lilac)'
                  : '1px solid var(--glass-border)',
              borderRadius: 'var(--radius-md)',
              padding: '14px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div style={{ color: 'white', fontWeight: 'bold' }}>
                {i === 0 ? '🏆 ' : i === 1 ? '🥈 ' : '🥉 '}
                {r.name}
              </div>
              <div
                style={{
                  color: 'var(--lilac)',
                  fontWeight: 'bold',
                  fontSize: 18,
                }}
              >
                {r.total}
              </div>
            </div>
            {ratingRows[r.pIdx] && (
              <RatingDelta {...ratingRows[r.pIdx]} index={i} />
            )}
          </div>
        ))}

        {/* Buttons für Replay & Lobby */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            width: '100%',
            maxWidth: 340,
            marginTop: 12,
          }}
        >
          {isHost ? (
            <>
              <button
                className="btn-primary"
                onClick={handleReplay}
                disabled={restarting}
              >
                {restarting ? <Spinner row label={t('Starte…')} size={16} /> : `🔁 ${t('Nochmal spielen')}`}
              </button>
              <button
                className="btn-outline"
                onClick={handleReturnToLobby}
                disabled={restarting}
              >
                🌐 {t('Zurück zur Lobby')}
              </button>
            </>
          ) : (
            <div
              style={{
                color: 'var(--text-faint)',
                fontSize: 13,
                textAlign: 'center',
                padding: '6px 0',
              }}
            >
              ⏳ {t('Du bleibst in der Lobby — der Host startet die nächste Runde…')}
            </div>
          )}
          <button
            className="btn-outline"
            style={{ opacity: 0.8 }}
            onClick={onExit}
          >
            {t('Lobby verlassen')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="app">
      <div className="app-bar" style={{ fontSize: 15 }}>
        <button
          onClick={() => setExitDialog(true)}
          style={{
            background: 'none',
            border: 'none',
            color: 'white',
            fontSize: 18,
            cursor: 'pointer',
            padding: '0 8px',
          }}
        >
          ←
        </button>
        {isExtrem ? `🔥 ${t('KNIFFEL EXTREM')}` : `🌐 ${t('KNIFFEL ONLINE')}`}
        <button
          onClick={openGuide}
          aria-label={t('Anleitung')}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-soft)',
            fontSize: 17,
            cursor: 'pointer',
            width: 40,
          }}
        >
          ?
        </button>
      </div>

      {playing && currentPlayer && (
        <div
          style={{
            flexShrink: 0,
            padding: '8px 12px',
            textAlign: 'center',
            fontSize: 13,
            fontWeight: 'bold',
            background: isMyTurn
              ? 'rgba(105,255,71,0.15)'
              : 'rgba(var(--primary-rgb),0.18)',
            color: isMyTurn ? 'var(--bonus-ok)' : 'var(--lilac)',
          }}
        >
          {isMyTurn ? `▶ ${t('Du bist dran — wähle ein Feld')}` : `⏳ ${t('{name} ist dran…', { name: currentPlayer.name })}`}
        </div>
      )}

      <div className="game-area" ref={gameAreaRef}>
        {/* Kategorien-Spalte */}
        <div className="categories-column">
          {isExtrem ? (
            <>
              <div
                style={{
                  height: 36,
                  flexShrink: 0,
                  border: '1px solid var(--sheet-rule)',
                  borderBottom: 'none',
                }}
              />
              <div
                style={{
                  height: 36,
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '1px solid var(--sheet-rule)',
                  color: 'var(--sheet-ink-dim)',
                  fontSize: 13,
                  letterSpacing: 0.5,
                }}
              >
                {t('KAT')}
              </div>
              {CATEGORIES.map((cat, i) =>
                showTotals || !TOTAL_ROWS.has(i) ? (
                  <div
                    key={i}
                    className={`cat-cell${extremTurnRows.has(i) ? ' is-turn-row' : ''}`}
                    style={{ flex: 'none' }}
                  >
                    {t(cat)}
                  </div>
                ) : null,
              )}
            </>
          ) : (
            <>
              <div className="cat-header">{t('KAT')}</div>
              {CATEGORIES.map((cat, i) =>
                showTotals || !TOTAL_ROWS.has(i) ? (
                  <div key={i} className="cat-cell">
                    {t(cat)}
                  </div>
                ) : null,
              )}
            </>
          )}
        </div>

        {/* Spieler-Spalten */}
        <div className="players-area">
          {isExtrem
            ? players.map((p) => {
                const s = extremScores[p.profileId] || {
                  topDown: {},
                  bottomUp: {},
                  normal: {},
                }
                const accessTD = blockAccess(s.topDown, 'down')
                const accessBU = blockAccess(s.bottomUp, 'up')
                const accessFree = blockAccess(s.normal, 'free')
                const isMe = p.profileId === meId
                const isTurn = p.profileId === turnProfileId

                return (
                  <div
                    key={p.profileId}
                    ref={(el) => (columnRefs.current[p.profileId] = el)}
                    style={{ display: 'flex', flexDirection: 'column' }}
                  >
                    <div
                      className={`sheet-head${isTurn ? ' is-turn' : ''}`}
                      style={{ height: 36, fontSize: 12 }}
                    >
                      {isTurn ? '▶ ' : ''}
                      {isMe ? `${p.name} (${t('du')})` : p.name}
                      {showTotals ? ` · ${getExtremTotal(p.profileId)}` : ''}
                    </div>
                    <div style={{ display: 'flex' }}>
                      <BlockColumn
                        label="↓"
                        pIdx={p.profileId}
                        categories={CATEGORIES}
                        playerScores={refreshTotals(s.topDown)}
                        access={accessTD}
                        onTap={(_, c) => handleExtremTap('topDown', c)}
                        armedIdx={isMe ? armedForExtrem(p.profileId, 'topDown') : null}
                        canEdit={isMe}
                        isTurn={isTurn}
                      />
                      <BlockColumn
                        label="↑"
                        pIdx={p.profileId}
                        categories={CATEGORIES}
                        playerScores={refreshTotals(s.bottomUp)}
                        access={accessBU}
                        onTap={(_, c) => handleExtremTap('bottomUp', c)}
                        armedIdx={isMe ? armedForExtrem(p.profileId, 'bottomUp') : null}
                        canEdit={isMe}
                        isTurn={isTurn}
                      />
                      <BlockColumn
                        label="~"
                        pIdx={p.profileId}
                        categories={CATEGORIES}
                        playerScores={refreshTotals(s.normal)}
                        access={accessFree}
                        onTap={(_, c) => handleExtremTap('normal', c)}
                        armedIdx={isMe ? armedForExtrem(p.profileId, 'normal') : null}
                        canEdit={isMe}
                        isTurn={isTurn}
                      />
                    </div>
                  </div>
                )
              })
            : players.map((p) => (
                <PlayerColumn
                  key={p.profileId}
                  pIdx={p.profileId}
                  name={p.profileId === meId ? `${p.name} (${t('du')})` : p.name}
                  categories={CATEGORIES}
                  playerScores={columnScores(p.profileId)}
                  canEdit={p.profileId === meId}
                  armedCIdx={p.profileId === meId ? armedFor(p.profileId) : null}
                  onTap={(_, cIdx) => handleNormalTap(cIdx)}
                />
              ))}
        </div>
      </div>

      {/* Footer: kein Bestätigen-Button mehr nötig */}
      <div className="footer">
        <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          {complete
            ? t('Alle fertig — jetzt auswerten!')
            : isHost
              ? t('Reihum eintragen… Tippe auf dein Feld zum Ändern.')
              : t('Tippe auf dein Feld zum Ändern.')}
        </div>
        {isHost && (
          <button
            className="btn-primary"
            onClick={handleEvaluate}
            disabled={saving}
            style={{ opacity: complete ? 1 : 0.7 }}
          >
            {saving ? <Spinner row label={t('Speichere…')} size={16} /> : `${t('AUSWERTEN')} →`}
          </button>
        )}
      </div>

      {error && (
        <div
          style={{
            position: 'fixed',
            bottom: 80,
            left: 0,
            right: 0,
            textAlign: 'center',
            color: 'var(--danger-ink)',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      {/* Modal für Normal-Modus */}
      {modal && !isExtrem && (
        <ScoreInputModal
          pIdx={meId}
          cIdx={modal.cIdx}
          categories={CATEGORIES}
          playerName={myPlayer?.name}
          entry={scoresByPlayer[meId]?.[modal.cIdx]}
          onClose={() => setModal(null)}
          onSave={handleNormalSave}
          onDelete={handleNormalDelete}
        />
      )}

      {/* Modal für Extrem-Modus */}
      {modal && isExtrem && (
        <ScoreInputModal
          pIdx={meId}
          cIdx={modal.cIdx}
          categories={CATEGORIES}
          playerName={myPlayer?.name}
          entry={extremScores[meId]?.[modal.block]?.[modal.cIdx]}
          onClose={() => setModal(null)}
          onSave={handleExtremSave}
          onDelete={handleExtremDelete}
        />
      )}

      {/* Verlassen / Lobby Dialog */}
      {exitDialog && (
        <div
          className="dialog-overlay"
          onClick={(e) => e.target === e.currentTarget && setExitDialog(false)}
        >
          <div className="dialog">
            <div className="dialog-title">{t('Spiel verlassen?')}</div>
            <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
              {t('Möchtest du das aktuelle Online-Spiel verlassen?')}
            </div>
            <div className="dialog-actions">
              <button
                className="btn-outline"
                onClick={() => setExitDialog(false)}
              >
                {t('Weiterspielen')}
              </button>
              {isHost && (
                <button
                  className="btn-outline"
                  onClick={() => {
                    setExitDialog(false)
                    handleReturnToLobby()
                  }}
                >
                  🌐 {t('Zurück zur Lobby')}
                </button>
              )}
              <button
                className="btn-danger"
                onClick={() => {
                  setExitDialog(false)
                  onExit()
                }}
              >
                {t('Verlassen')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
