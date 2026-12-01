// Kanal für die Bonus-Animation (oberer Teil ≥ 63 → +35). Gleiche Idee wie
// celebrate.js und strike.js: beliebig viele Sender, ein einziger global
// gemounteter Empfänger (BonusAnimation in main.jsx).
//
// Anders als Kniffel und Streichung hängt der Bonus an keiner einzelnen
// Eingabe, sondern am Spaltenstand. Deshalb gibt es hier statt eines direkten
// Aufrufs den Hook useBonusWatch, der die Spalten beobachtet.

import { useEffect, useRef } from 'react'
import { calculateUpperAbsolutePoints } from '../logic/calculator'
import { onKniffel } from './celebrate'
import { getShowTotals } from './liveTotals'

const BONUS_THRESHOLD = 63

// Extrem: drei Block-Spalten je Spieler, jede mit eigenem Bonus. Die Labels
// sind dieselben Zeichen wie in den Spaltenköpfen.
export const EXTREM_BLOCKS = [
  ['topDown', '↓'],
  ['bottomUp', '↑'],
  ['normal', '~'],
]
const listeners = new Set()

// Fällt der Bonus mit einem Kniffel zusammen (fünf Sechser oben), läuft
// zuerst die Kniffel-Feier — der Bonus wartet, bis sie durch ist.
const KNIFFEL_DURATION = 2600
let lastKniffelAt = 0
onKniffel(() => {
  lastKniffelAt = Date.now()
})

export function onBonus(cb) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

// detail: { playerName?, label? }
export function announceBonus(detail) {
  const wait = Math.max(0, lastKniffelAt + KNIFFEL_DURATION - Date.now())
  const fire = () => {
    for (const cb of listeners) cb(detail)
  }
  if (wait > 0) setTimeout(fire, wait)
  else fire()
}

const hasUpper = (scores) => {
  for (let i = 0; i < 6; i++) if (scores?.[i] != null) return true
  return false
}

// columns: [{ key, scores, playerName?, label? }] — scores ist eine Spalte
// (cIdx → { value }). Spielt die Animation genau einmal, wenn eine Spalte den
// Bonus erreicht. Wird sie danach korrigiert und wieder erreicht, kommt sie
// nicht noch einmal. Erst wenn der obere Teil der Spalte wieder ganz leer ist
// (neues Spiel, Revanche), darf sie erneut kommen.
//
// Der erste Stand, den der Hook von einer Spalte sieht, zählt nicht als
// "gerade erreicht" — sonst knallt es beim Laden eines Spielstands bzw. beim
// Beitreten eines Online-Spiels für jeden alten Bonus.
//
// Mit ausgeschalteter Einstellung "SUMME live anzeigen" bleibt sie stumm:
// sie würde sonst verraten, was die Einstellung verbergen soll.
export function useBonusWatch(columns) {
  const state = useRef(new Map()) // key → 'below' | 'done'

  useEffect(() => {
    for (const { key, scores, playerName, label } of columns) {
      const prev = state.current.get(key)
      if (!hasUpper(scores)) {
        state.current.set(key, 'below')
        continue
      }
      const reached = calculateUpperAbsolutePoints(scores) >= BONUS_THRESHOLD
      if (prev === undefined) {
        state.current.set(key, reached ? 'done' : 'below')
      } else if (prev === 'below' && reached) {
        state.current.set(key, 'done')
        if (getShowTotals().upper) announceBonus({ playerName, label })
      }
    }
  })
}
