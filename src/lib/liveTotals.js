// Einstellungen "SUMME live anzeigen" und "TOTAL live anzeigen" (Profil → SPIEL).
//
// Zwei getrennte Schalter:
//   upper  SUMME-Zeile (oberer Teil, darunter auch die Bonus-Animation)
//   lower  TOTAL-Zeile, in Extrem zusätzlich die Summe im Spaltenkopf
// An: die Zeile steht im Block und läuft mit. Aus: sie fällt aus dem Block,
// die Punkte gibt es erst in der Auswertung. Die eingetragenen Felder selbst
// (auch die +/−-Balance oben) bleiben sichtbar, das sind Eingaben, keine
// Ergebnisse.
//
// Pro Gerät (localStorage), nicht pro Konto: Online entscheidet jeder für
// seinen eigenen Bildschirm. Fehlt der Schlüssel, ist die Zeile an.

import { useSyncExternalStore } from 'react'

// Früher ein gemeinsamer Schalter für beide Zeilen. Steht der noch auf "off"
// und wurde der neue Schalter nie angefasst, gilt er für beide weiter.
const LEGACY_KEY = 'kniffel-live-totals-v1'
const KEYS = {
  upper: 'kniffel-live-totals-upper-v1',
  lower: 'kniffel-live-totals-lower-v1',
}

// Die abgeleiteten Zeilen im Block (Index in CATEGORIES)
const UPPER_ROW = 6
const LOWER_ROW = 14

const listeners = new Set()

function read(which) {
  try {
    const v = localStorage.getItem(KEYS[which])
    if (v != null) return v !== 'off'
    return localStorage.getItem(LEGACY_KEY) !== 'off'
  } catch {
    return true
  }
}

// Ein stabiles Objekt je Zustand — useSyncExternalStore vergleicht per ===.
const SNAPSHOTS = {
  '11': { upper: true, lower: true },
  '10': { upper: true, lower: false },
  '01': { upper: false, lower: true },
  '00': { upper: false, lower: false },
}

export function getShowTotals() {
  return SNAPSHOTS[`${+read('upper')}${+read('lower')}`]
}

// which: 'upper' | 'lower'
export function setShowTotals(which, on) {
  try {
    localStorage.setItem(KEYS[which], on ? 'on' : 'off')
  } catch {
    // Privatmodus o. ä. — gilt dann nur bis zum Neuladen nicht
  }
  for (const cb of listeners) cb()
}

// Steht die Zeile i (Index in CATEGORIES) bei diesen Einstellungen im Block?
export function showsRow(totals, i) {
  if (i === UPPER_ROW) return totals.upper
  if (i === LOWER_ROW) return totals.lower
  return true
}

function subscribe(cb) {
  listeners.add(cb)
  const onStorage = (e) =>
    (e.key === LEGACY_KEY || Object.values(KEYS).includes(e.key)) && cb()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

export function useShowTotals() {
  return useSyncExternalStore(subscribe, getShowTotals, () => SNAPSHOTS['11'])
}
