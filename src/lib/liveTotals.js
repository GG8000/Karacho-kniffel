// Einstellung "Punkte live anzeigen" (Profil → SPIEL).
//
// An: wie bisher, SUMME- und TOTAL-Zeile stehen im Block und laufen mit.
// Aus: beide Zeilen fallen aus dem Block, Extrem zeigt im Spaltenkopf keine
// Summe mehr — wer wie viele Punkte hat, gibt es erst in der Auswertung. Die
// eingetragenen Felder selbst (auch die +/−-Balance oben) bleiben sichtbar,
// das sind Eingaben, keine Ergebnisse.
//
// Pro Gerät (localStorage), nicht pro Konto: Online entscheidet jeder für
// seinen eigenen Bildschirm. Fehlt der Schlüssel, ist sie an.

import { useSyncExternalStore } from 'react'

const KEY = 'kniffel-live-totals-v1'

// Die abgeleiteten Zeilen im Block (Index in CATEGORIES)
export const TOTAL_ROWS = new Set([6, 14])

const listeners = new Set()

export function getShowTotals() {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export function setShowTotals(on) {
  try {
    if (on) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, 'off')
  } catch {
    // Privatmodus o. ä. — gilt dann nur bis zum Neuladen nicht
  }
  for (const cb of listeners) cb()
}

function subscribe(cb) {
  listeners.add(cb)
  const onStorage = (e) => e.key === KEY && cb()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

export function useShowTotals() {
  return useSyncExternalStore(subscribe, getShowTotals, () => true)
}
