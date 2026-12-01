// Sprachen: Deutsch (Quelltext) und Englisch.
//
// gettext-Prinzip: der deutsche Text IST der Schlüssel. t('Spiele') liefert
// auf Deutsch den Text selbst, auf Englisch den Eintrag aus en.js — fehlt der,
// bleibt es beim deutschen Text statt einer kaputten Anzeige. So bleibt der
// Code lesbar und eine vergessene Übersetzung fällt nur optisch auf.
//
// Platzhalter: t('{n} Spiele', { n: 3 }). Einzahl/Mehrzahl sind eigene
// Schlüssel ('1 Spiel' / '{n} Spiele'), siehe tn().
//
// Pro Gerät (localStorage) wie "Punkte live anzeigen". Fehlt die Einstellung,
// gilt Deutsch — so ändert sich für bestehende Installationen nichts.
//
// Neu gerendert wird über <I18nRoot> in main.jsx: es abonniert die Sprache und
// baut den ganzen Baum neu, ohne ihn neu zu mounten (Spielstand bleibt).

import { useSyncExternalStore } from 'react'
import en from './en'

const KEY = 'kniffel-lang-v1'

export const LANGUAGES = [
  { id: 'de', label: 'Deutsch', flag: '🇩🇪' },
  { id: 'en', label: 'English', flag: '🇬🇧' },
]

function readStored() {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'en' || v === 'de' ? v : 'de'
  } catch {
    return 'de'
  }
}

let current = readStored()
if (typeof document !== 'undefined') document.documentElement.lang = current

const listeners = new Set()

export function getLang() {
  return current
}

export function setLang(lang) {
  if (lang !== 'de' && lang !== 'en') return
  current = lang
  try {
    localStorage.setItem(KEY, lang)
  } catch {
    // Privatmodus — gilt dann bis zum Neuladen
  }
  document.documentElement.lang = lang
  for (const cb of listeners) cb()
}

function subscribe(cb) {
  listeners.add(cb)
  const onStorage = (e) => {
    if (e.key !== KEY) return
    current = readStored()
    cb()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

export function useLang() {
  return useSyncExternalStore(subscribe, getLang, () => 'de')
}

const warned = new Set()

export function t(text, params) {
  let out = text
  if (current === 'en' && typeof text === 'string') {
    const hit = en[text]
    if (hit != null) out = hit
    else if (import.meta.env.DEV && !warned.has(text)) {
      warned.add(text)
      console.warn('[i18n] keine Übersetzung:', JSON.stringify(text))
    }
  }
  if (params && typeof out === 'string') {
    out = out.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m))
  }
  return out
}

// Einzahl/Mehrzahl: tn(n, '1 Spiel', '{n} Spiele') — beide Formen sind
// eigene Schlüssel in en.js.
export function tn(n, one, many, params) {
  return t(n === 1 ? one : many, { n, ...params })
}

// Zahlen- und Datumsformat zur Sprache
export function locale() {
  return current === 'en' ? 'en-GB' : 'de-DE'
}
