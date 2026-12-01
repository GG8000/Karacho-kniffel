// Lädt für den Auswertungs-Screen, was das gerade beendete Spiel am Rating
// ändert. Der gemeinsame Pfad aller vier Spielmodi.
//
// Angemeldet zählt das GLOBALE Rating (lib/globalRating.js): Vorher-Stand aus
// der Datenbank, Nachher mit derselben ELO-Formel. Gäste und Accounts, die
// keine Punkte sammeln, bekommen keine Zeile. Nur ohne globales Rating (nicht
// angemeldet, offline ohne gemerkten Stand) rechnet die Vorschau wie früher
// lokal aus der Historie:
//
// Bewusst dieselbe Vorverarbeitung wie in screens/Statistics.jsx: erst
// getHistory(), dann applyStatRules() mit den geladenen Regeln. Sonst weicht
// die Vorschau bei zusammengelegten oder ausgeblendeten Spielern von der
// Rangliste ab. Das neue Spiel wird an die ROHE Historie gehängt und läuft mit
// durch die Regeln — so greifen die Merges auch für dieses Spiel.

import { useEffect, useMemo, useState } from 'react'
import { getHistory } from '../storage'
import { loadStatRules } from './statRules'
import { applyStatRules, resolveKey } from '../logic/applyStatRules'
import { gamesOfStatMode, keyOf, statModeOf } from '../logic/stats'
import {
  findMatchingGame,
  ratingPreview,
  withoutMatchingGame,
} from '../logic/ratingPreview'
import { fetchGlobalRatings, globalRatingPreview } from './globalRating'

// Markiert das angehängte Spiel, damit es nach applyStatRules wiederzufinden ist.
const PREVIEW_ID = '__preview__'

const EMPTY = { rows: [], loading: false }

// participants: Teilnehmer im Historien-Format (storage.js toParticipants()).
// active: erst auf dem Auswertungs-Screen wird überhaupt geladen.
// mode: Spielmodus des Spiels ('normal' | 'extrem' | 'lucky'). Das Rating
//   läuft je Wertung getrennt (siehe statModeOf in logic/stats.js) — die
//   Vorschau rechnet deshalb nur mit Spielen derselben Wertung.
// alreadySaved: das Spiel steht schon in der Historie (Online-Modus, siehe
//   withoutMatchingGame) und muss für den Vorher-Stand herausgerechnet werden.
//
// -> { rows, loading }. rows liegt INDEXGLEICH zu participants, damit die
//    Screens ihre nach Punkten sortierte Ergebnisliste nicht umbauen müssen;
//    wer durch die Statistik-Regeln verschwindet, steht als null darin. Solange
//    geladen wird, bei einem Solospiel und wenn etwas schiefgeht, ist rows leer
//    — der Auswertungs-Screen darf daran nie hängen.
export function useRatingPreview(
  participants,
  { active, alreadySaved, mode = 'normal' } = {},
) {
  const statMode = statModeOf(mode)
  const [state, setState] = useState(EMPTY)

  // participants ist bei jedem Render ein neues Array — der Effect hängt
  // deshalb an einer Signatur aus Spieler und Endpunktzahl, nicht am Array.
  const signature = useMemo(
    () => participants.map((p) => `${keyOf(p)}=${p.finalScore ?? 0}`).join('|'),
    [participants],
  )

  useEffect(() => {
    if (!active || participants.length < 2) {
      setState(EMPTY)
      return
    }
    let cancelled = false
    setState({ rows: [], loading: true })

    Promise.all([getHistory(), loadStatRules()])
      .then(async ([history, rules]) => {
        if (cancelled) return
        const sameMode = gamesOfStatMode(history, statMode)

        // Global: ein schon gespeichertes Spiel (online) steckt evtl. schon im
        // Datenbank-Stand — dann den Stand von davor holen.
        const saved = alreadySaved ? findMatchingGame(sameMode, participants) : null
        const globalRatings = await fetchGlobalRatings(statMode, {
          until: saved?.playedAt ?? null,
        })
        if (cancelled) return
        if (globalRatings) {
          setState({ rows: globalRatingPreview(globalRatings, participants), loading: false })
          return
        }

        const base = alreadySaved
          ? withoutMatchingGame(sameMode, participants)
          : sameMode
        const games = applyStatRules(
          [
            ...base,
            { id: PREVIEW_ID, mode, playedAt: new Date().toISOString(), participants },
          ],
          rules,
        )
        // Über die id wiederfinden statt über die Position: applyStatRules
        // schreibt Teilnehmer um und lässt Spiele ganz weg, aus denen alle
        // ausgeblendet wurden — das neue kann eines davon sein.
        const preview = games.find((g) => g.id === PREVIEW_ID)
        if (!preview) {
          setState(EMPTY)
          return
        }
        const byKey = new Map(
          ratingPreview(
            games.filter((g) => g.id !== PREVIEW_ID),
            preview.participants,
          ).map((row) => [row.key, row]),
        )
        // Zurück auf die ursprüngliche Reihenfolge: ein zusammengelegter
        // Spieler steckt in der Vorschau unter seinem Ziel-Schlüssel.
        setState({
          rows: participants.map(
            (p) => byKey.get(resolveKey(keyOf(p), rules?.merges)) ?? null,
          ),
          loading: false,
        })
      })
      .catch(() => {
        if (!cancelled) setState(EMPTY)
      })

    return () => {
      cancelled = true
    }
    // participants steht bewusst NICHT in den Abhängigkeiten — dafür ist die
    // daraus gebildete signature da, sonst liefe der Effect bei jedem Render.
  }, [active, alreadySaved, signature, statMode])

  return state
}
