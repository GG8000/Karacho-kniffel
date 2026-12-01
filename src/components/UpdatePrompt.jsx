import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { getLang, t } from '../i18n'

// Wie oft im Vordergrund beim Server nachgefragt wird, ob ein neuer Build da ist.
const CHECK_INTERVAL = 60 * 1000

// Notnagel, falls controllerchange ganz ausbleibt. Bewusst großzügig: der neue
// Worker muss erst aktivieren und cleanupOutdatedCaches() durchlaufen. Wird zu
// früh neu geladen, liefert noch der ALTE Worker die Seite aus — die App bleibt
// auf dem alten Stand, der neue Worker hängt weiter im Wartestand und meldet
// sich beim nächsten Start wieder. Genau das war der Fehler mit 3 Sekunden.
const RELOAD_FALLBACK = 12000

// Was ist neu? Das Modal läuft im Code der ALTEN Version — die weiß nicht, was
// die neue bringt. Deshalb steht der Changelog als public/changelog.json auf
// dem Server und wird frisch geholt (der Service Worker precacht kein .json,
// siehe globPatterns in vite.config.js).
//
// Format: [{ date: ISO-Zeitpunkt mit Zeitzone, items: [Text, …], en: [Text, …] }].
// items ist Deutsch, en die englische Fassung (fehlt sie, gilt items). Gezeigt
// wird alles, was jünger ist als der installierte Build (__BUILD_TIME__). Ein
// neuer Eintrag bekommt deshalb den Zeitpunkt, zu dem er geschrieben wird —
// vor dem Build, der ihn ausliefert, und nach dem letzten Deploy.
const CHANGELOG_URL = '/changelog.json'
const MAX_ITEMS = 8

async function fetchNews() {
  const res = await fetch(CHANGELOG_URL, { cache: 'no-store' })
  if (!res.ok) return []
  const entries = await res.json()
  if (!Array.isArray(entries)) return []
  const installed = Date.parse(__BUILD_TIME__) || 0
  return entries
    .filter((e) => (Date.parse(e?.date) || 0) > installed)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
}

// Texte in der aktuellen Sprache — erst beim Rendern, damit ein
// Sprachwechsel bei offenem Modal sofort greift.
function newsItems(entries, lang) {
  return entries
    .flatMap((e) => {
      const list = lang === 'en' && Array.isArray(e.en) ? e.en : e.items
      return Array.isArray(list) ? list : []
    })
    .filter((s) => typeof s === 'string' && s.trim())
    .slice(0, MAX_ITEMS)
}

// Zeigt ein Modal, sobald ein neuer Build bereitsteht. Der Service Worker
// wartet dabei im Hintergrund — erst der Knopfdruck übernimmt ihn und lädt neu,
// damit ein laufender Kniffel-Block nicht unter den Fingern wegbricht.
export default function UpdatePrompt() {
  const [registration, setRegistration] = useState(null)
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [entries, setEntries] = useState([])
  const news = newsItems(entries, getLang())

  const {
    needRefresh: [needRefresh],
    updateServiceWorker
  } = useRegisterSW({
    onRegisteredSW: (_swUrl, r) => setRegistration(r ?? null)
  })

  useEffect(() => {
    if (!registration) return

    const check = () => {
      // Ohne Netz oder im Hintergrund bringt die Abfrage nichts.
      if (document.visibilityState !== 'visible') return
      if (!navigator.onLine) return
      registration.update().catch(() => {})
    }

    // iOS behält die Homescreen-App im Speicher: Beim Zurückwechseln feuert
    // kein load-Event mehr. Ohne diesen Timer und den visibilitychange-Listener
    // würde nach dem allerersten Start nie wieder auf ein Update geprüft.
    const timer = setInterval(check, CHECK_INTERVAL)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    check()

    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [registration])

  // Erst holen, wenn wirklich ein Update wartet. Schlägt es fehl (offline,
  // kaputtes JSON), bleibt es beim allgemeinen Text — das Update selbst darf
  // nie daran hängen.
  useEffect(() => {
    if (!needRefresh) return
    let cancelled = false
    fetchNews()
      .then((list) => {
        if (!cancelled) setEntries(list)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [needRefresh])

  async function applyUpdate() {
    setBusy(true)

    let reloaded = false
    const reload = () => {
      if (reloaded) return
      reloaded = true
      window.location.reload()
    }

    // Verlässliches Signal ist die Übernahme durch den neuen Worker, nicht ein
    // fester Timer: updateServiceWorker() schickt nur SKIP_WAITING und kehrt
    // sofort zurück, die Aktivierung läuft danach noch. clientsClaim() ist in
    // vite.config.js gesetzt, controllerchange kommt also zuverlässig, sobald
    // der neue Worker wirklich das Sagen hat.
    navigator.serviceWorker?.addEventListener('controllerchange', reload, {
      once: true,
    })
    const fallback = setTimeout(reload, RELOAD_FALLBACK)

    try {
      await updateServiceWorker(true)
    } catch {
      clearTimeout(fallback)
      reload()
    }
  }

  if (!needRefresh) return null

  // Nach "Später" bleibt nur eine kleine Pille stehen, über die man das Modal
  // jederzeit wieder aufmachen kann.
  if (dismissed) {
    return (
      <button className="update-pill" onClick={() => setDismissed(false)}>
        ⬆︎ {t('Update bereit')}
      </button>
    )
  }

  return (
    <div className="dialog-overlay">
      <div className="dialog">
        <div className="dialog-title">🎲 {t('Neue Version verfügbar')}</div>
        {news.length > 0 && (
          <div>
            <div
              style={{
                color: 'var(--text-faint)',
                fontSize: 12,
                letterSpacing: 2,
                marginBottom: 6,
              }}
            >
              {t('WAS IST NEU')}
            </div>
            <ul
              style={{
                margin: 0,
                paddingLeft: 18,
                maxHeight: '40vh',
                overflowY: 'auto',
                color: 'white',
                fontSize: 14,
                lineHeight: 1.45,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {news.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        )}
        <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
          {news.length > 0 ? '' : t('Es gibt ein Update für den Kniffel-Block.') + ' '}
          {t('Gespeicherte Spiele und Statistiken bleiben erhalten. Ein laufendes Spiel solltest du vorher zu Ende zählen.')}
        </div>
        <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          {t('Installiert')}: {__APP_VERSION__}
        </div>
        <div className="dialog-actions">
          <button
            className="btn-outline"
            onClick={() => setDismissed(true)}
            disabled={busy}
          >
            {t('Später')}
          </button>
          <button className="btn-primary" onClick={applyUpdate} disabled={busy}>
            {busy ? t('Lädt neu…') : t('Jetzt aktualisieren')}
          </button>
        </div>
      </div>
    </div>
  )
}
