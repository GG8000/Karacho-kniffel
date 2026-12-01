import {
  getHistory,
  clearHistory,
  syncPending,
  getSyncStatus,
  getStatsSince,
  onSaveEvent,
} from '../storage'
import { useAuth } from '../auth/AuthContext'
import { useEffect, useMemo, useState } from 'react'
import { computeStats, gamesOfStatMode, keyOf } from '../logic/stats'
import { computeCategoryStats } from '../logic/categoryStats'
import { computeOrderStats } from '../logic/orderStats'
import { computeKniffelFaces } from '../logic/kniffelFaces'
import {
  ScoreLineChart,
  Histogram,
  FormStrip,
  HeadToHeadMatrix,
  CategoryStatsView,
  OrderStatsView,
  KniffelFaceView,
  de0,
} from '../components/StatCharts'
import MonthlyRecapView from '../components/MonthlyRecapView'
import CityMap from '../components/CityMap'
import { fetchCityStats } from '../lib/cityStats'
import { applyStatRules, nameByKey } from '../logic/applyStatRules'
import {
  EMPTY_RULES,
  clearRule,
  hidePlayer,
  loadStatRules,
  mergePlayer,
} from '../lib/statRules'
import Spinner from '../components/Spinner'
import { fetchGlobalRatings } from '../lib/globalRating'
import { t, tn, locale } from '../i18n'

const MEDALS = ['🥇', '🥈', '🥉']

// Wer "ich" bin, wenn kein Konto dahintersteht (Gast, oder noch kein Spiel mit
// dem Konto verknüpft). Siehe die Bilanz über der Rangliste.
const ME_KEY = 'kniffel-me-key-v1'
// Zuletzt gewählte Wertung (Kniffel / Extrem), siehe statModeOf in logic/stats.js.
const STAT_MODE_KEY = 'kniffel-stat-mode-v1'

export default function Statistics({ onBack }) {
  const { isLoggedIn, profile } = useAuth()
  // history ist die ROHE Historie; die Regeln legen sich erst darüber.
  const [history, setHistory] = useState(null)
  const [rules, setRules] = useState(EMPTY_RULES)
  const [selected, setSelected] = useState(null)
  // Aus wessen Sicht die Bilanz über der Rangliste gilt. Angemeldet ist das
  // automatisch das eigene Konto; als Gast weiß die App nicht, wer am Gerät
  // sitzt, deshalb die Auswahl — einmal getroffen, bleibt sie.
  const [meKey, setMeKey] = useState(
    () => localStorage.getItem(ME_KEY) ?? null,
  )
  // leaderboard | players | month | cities
  const [tab, setTab] = useState('leaderboard')
  // Kniffel Extrem hat eine eigene Wertung (600+ Punkte) — Rangliste, Spieler
  // und Detail zeigen immer nur eine davon.
  const [statMode, setStatMode] = useState(() => {
    try {
      return localStorage.getItem(STAT_MODE_KEY) === 'extrem' ? 'extrem' : 'normal'
    } catch {
      return 'normal'
    }
  })
  const [clearDialog, setClearDialog] = useState(false)
  const [cities, setCities] = useState(null)
  // Spieler verwalten: zusammenlegen / ausblenden
  const [manage, setManage] = useState(false)
  const [mergeFrom, setMergeFrom] = useState(null)
  const [hideKey, setHideKey] = useState(null)
  const [ruleError, setRuleError] = useState(null)

  // Synchronisation: erst Ausstehendes hochladen, dann frisch aus der Cloud
  // laden. Läuft beim Öffnen, wenn die App wieder in den Vordergrund kommt und
  // nach jedem Speichern — so zeigt ein Gerät auch Spiele, die gerade auf dem
  // anderen dazugekommen sind, ohne die Statistik neu öffnen zu müssen.
  const [sync, setSync] = useState({ loggedIn: false, pending: 0, error: null })
  const [syncing, setSyncing] = useState(false)
  // Globales Rating (lib/globalRating.js) der gewählten Wertung: Map key ->
  // { rating, games, name }, oder null — dann gilt wie früher das lokal
  // gerechnete Rating (nicht angemeldet, offline ohne gemerkten Stand).
  const [globalRatings, setGlobalRatings] = useState(null)
  // Stichtag (sql/stats_since.sql): ältere Spiele zählen nicht mehr. 0 = alle.
  const [statsSince, setStatsSince] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    setSyncing(true)
    syncPending()
      .catch(() => {})
      .then(() =>
        Promise.all([getHistory(), loadStatRules(), getSyncStatus(), getStatsSince()]),
      )
      .then(([h, r, st, since]) => {
        if (cancelled) return
        setHistory(h)
        setRules(r)
        setSync(st)
        setStatsSince(since)
      })
      .catch(() => {
        if (!cancelled) setHistory((prev) => prev ?? [])
      })
      .finally(() => {
        if (!cancelled) setSyncing(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadTick])

  useEffect(() => {
    let cancelled = false
    fetchGlobalRatings(statMode)
      .then((g) => {
        if (!cancelled) setGlobalRatings(g)
      })
      .catch(() => {
        if (!cancelled) setGlobalRatings(null)
      })
    return () => {
      cancelled = true
    }
  }, [statMode, reloadTick])

  useEffect(() => {
    const bump = () => setReloadTick((t) => t + 1)
    const onVisible = () => document.visibilityState === 'visible' && bump()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', bump)
    const off = onSaveEvent(bump)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', bump)
      off()
    }
  }, [])

  // Alle Auswertungen hängen an derselben, bereits gefilterten Liste — so wirken
  // die Regeln überall gleich, ohne dass ein Aggregator davon wissen muss.
  const allGames = useMemo(
    () => applyStatRules(history ?? [], rules),
    [history, rules],
  )
  // Rangliste, Spieler und Detail rechnen nur mit der gewählten Wertung. Der
  // Monatsrückblick bekommt alle Spiele — er schlüsselt die Modi selbst auf
  // und wertet Punkte ohnehin nur aus Normal-Spielen.
  const games = useMemo(
    () => gamesOfStatMode(allGames, statMode),
    [allGames, statMode],
  )
  const hasExtrem = useMemo(
    () => gamesOfStatMode(allGames, 'extrem').length > 0,
    [allGames],
  )
  // Mit globalem Rating ersetzt es das lokal gerechnete; wer dort fehlt (Gast,
  // sammelt keine Punkte), hat kein Rating (null).
  const stats = useMemo(() => {
    const local = computeStats(games)
    if (!globalRatings) return local
    for (const s of Object.values(local)) {
      const g = globalRatings.get(s.id)
      s.rating = g ? Math.round(g.rating) : null
    }
    return local
  }, [games, globalRatings])
  const catStats = useMemo(() => computeCategoryStats(games), [games])
  const orderStats = useMemo(() => computeOrderStats(games), [games])
  const faceStats = useMemo(() => computeKniffelFaces(games), [games])
  // Namen für die Regel-Liste aus der ROHEN Historie: Ausgeblendete stehen in
  // stats ja gerade nicht mehr drin.
  const allNames = useMemo(() => nameByKey(history ?? []), [history])

  async function runRule(fn) {
    setRuleError(null)
    try {
      setRules(await fn())
    } catch (e) {
      setRuleError(e?.message ?? t('Regel konnte nicht gespeichert werden.'))
    }
  }

  // Städte-Daten haben nichts mit der Spielhistorie zu tun und laufen deshalb in
  // einem eigenen Effect — sie sollen deren Ladepfad nicht ausbremsen.
  useEffect(() => {
    let cancelled = false
    fetchCityStats()
      .then((rows) => {
        if (!cancelled) setCities(rows)
      })
      .catch(() => {
        if (!cancelled) setCities([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  const shell = (children) => (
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
      }}
    >
      {children}
    </div>
  )

  if (history === null)
    return shell(<Spinner label={t('Lade Statistiken…')} />)

  const players = Object.values(stats)
  const selectedPlayer = selected ? stats[selected] : null
  // Rangliste: global alle Accounts, die Punkte sammeln und schon gewertet
  // gespielt haben — auch die, gegen die man selbst nie gespielt hat. Ohne
  // globales Rating wie früher alle Spieler aus der eigenen Historie.
  const ranked = globalRatings
    ? [...globalRatings.entries()]
        .filter(([key, g]) => g.games > 0 && !rules.hidden.includes(key))
        .map(([key, g]) => ({
          id: key,
          name: stats[key]?.name ?? g.name ?? '?',
          isAccount: true,
          rating: Math.round(g.rating),
          ratedGames: g.games,
          local: stats[key] ?? null,
        }))
        .sort((a, b) => b.rating - a.rating)
    : [...players]
        .sort((a, b) => b.rating - a.rating)
        .map((p) => ({ ...p, local: p }))

  // Das eigene Konto gewinnt, sonst die gemerkte Auswahl, sonst der Spieler mit
  // den meisten Spielen — besser ein plausibler Vorschlag als ein leerer Kasten.
  const accountKey = profile?.id ? keyOf({ profileId: profile.id }) : null
  const me =
    (accountKey && stats[accountKey]) ||
    (meKey && stats[meKey]) ||
    [...players].sort((a, b) => b.gamesPlayed - a.gamesPlayed)[0] ||
    null

  function pickStatMode(mode) {
    setStatMode(mode)
    setSelected(null)
    try {
      localStorage.setItem(STAT_MODE_KEY, mode)
    } catch {
      // Privater Modus — dann gilt die Auswahl nur für diese Sitzung.
    }
  }

  // Der Umschalter erscheint nur, wo er etwas ändert, und erst, wenn es
  // überhaupt Extrem-Spiele gibt (oder Extrem gerade gewählt ist).
  const showModeSwitch =
    !selectedPlayer &&
    (tab === 'leaderboard' || tab === 'players') &&
    (hasExtrem || statMode === 'extrem')

  function pickMe(key) {
    setMeKey(key)
    try {
      localStorage.setItem(ME_KEY, key)
    } catch {
      // Privater Modus — dann gilt die Auswahl eben nur für diese Sitzung.
    }
  }

  // Regeln zum Anzeigen und Zurücknehmen.
  const ruleEntries = [
    ...Object.entries(rules.merges).map(([key, target]) => ({
      key,
      target,
      kind: 'merge',
    })),
    ...rules.hidden.map((key) => ({ key, kind: 'hidden' })),
  ]
  const labelFor = (key) => allNames.get(key) ?? key.replace(/^[pg]:/, '')

  const section = (title, node) => (
    <div style={{ marginTop: 4 }}>
      <div
        style={{
          color: 'var(--text-faint)',
          fontSize: 12,
          letterSpacing: 2,
          marginBottom: 8,
        }}
      >
        {t(title)}
      </div>
      {node}
    </div>
  )

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div className="app-bar">
        <button
          onClick={selected ? () => setSelected(null) : onBack}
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
        📊 {t('STATISTIKEN')}
        <div style={{ width: 40 }} />
      </div>

      {/* Stichtag: zeigt, dass ältere Spiele bewusst nicht mehr zählen */}
      {statsSince > 0 && (
        <div
          style={{
            margin: '10px 16px 0',
            fontSize: 12,
            color: 'var(--text-faint)',
            textAlign: 'center',
          }}
        >
          🔄{' '}
          {t('Gezählt wird seit {date}', {
            date: new Date(statsSince).toLocaleString(locale(), {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }),
          })}
        </div>
      )}

      {/* Spiele, die nur auf diesem Gerät liegen, fehlen auf jedem anderen */}
      {sync.loggedIn && sync.pending > 0 && (
        <div
          style={{
            margin: '10px 16px 0',
            padding: '8px 12px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgba(255,138,101,0.14)',
            border: '1px solid rgba(255,138,101,0.4)',
            fontSize: 12,
            color: 'var(--text-dim)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ flex: 1, minWidth: 180 }}>
            ☁️{' '}
            {tn(
              sync.pending,
              '1 Spiel ist nur auf diesem Gerät und fehlt auf deinen anderen.',
              '{n} Spiele sind nur auf diesem Gerät und fehlen auf deinen anderen.',
            )}
            {sync.error && (
              <span style={{ display: 'block', color: 'var(--danger-ink)' }}>
                {t('Fehler')}: {sync.error}
              </span>
            )}
          </span>
          <button
            className="btn-outline"
            style={{ padding: '6px 12px', fontSize: 12 }}
            disabled={syncing}
            onClick={() => setReloadTick((t) => t + 1)}
          >
            {syncing ? t('Lädt…') : t('Jetzt hochladen')}
          </button>
        </div>
      )}

      {/* Tabs (nur in der Übersicht) */}
      {!selectedPlayer && (
        <div style={{ display: 'flex', padding: '10px 16px 0', gap: 8 }}>
          {[
            ['leaderboard', '🏆 Rangliste'],
            ['players', 'Spieler'],
            ['month', '📅 Monat'],
            ['cities', '🗺️ Städte'],
          ].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              style={{
                flex: 1,
                // Bei vier Tabs wird die Zeile am Handy eng.
                padding: '8px 0',
                // Tippfläche mind. 44 px und Schrift mind. 12 px (iPhone SE).
                minHeight: 44,
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 'bold',
                background: tab === id ? 'var(--primary)' : 'var(--surface)',
                color: tab === id ? 'white' : 'var(--text-dim)',
              }}
            >
              {t(label)}
            </button>
          ))}
        </div>
      )}

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        {showModeSwitch && (
          <div
            role="tablist"
            aria-label={t('Wertung')}
            style={{
              display: 'flex',
              gap: 4,
              padding: 4,
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface)',
              flexShrink: 0,
            }}
          >
            {[
              ['normal', '🎲 Kniffel'],
              ['extrem', '🔥 Kniffel Extrem'],
            ].map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={statMode === id}
                onClick={() => pickStatMode(id)}
                style={{
                  flex: 1,
                  minHeight: 36,
                  border: 'none',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 'bold',
                  background:
                    statMode === id ? 'rgba(var(--primary-rgb),0.45)' : 'transparent',
                  color: statMode === id ? 'white' : 'var(--text-dim)',
                }}
              >
                {t(label)}
              </button>
            ))}
          </div>
        )}

        {(tab === 'leaderboard' ? ranked.length === 0 && players.length === 0 : players.length === 0) &&
          tab !== 'month' &&
          tab !== 'cities' && (
          <div
            style={{
              color: 'var(--text-faint)',
              fontSize: 15,
              textAlign: 'center',
              padding: '32px 0',
            }}
          >
            📊{' '}
            {statMode === 'extrem'
              ? t('Noch keine Extrem-Spiele gespeichert.')
              : t('Noch keine Spiele gespeichert.')}
          </div>
        )}

        {selectedPlayer ? (
          // ---- Detail mit Diagrammen ----
          <>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <div
                  style={{ color: 'var(--lilac)', fontWeight: 'bold', fontSize: 22 }}
                >
                  {selectedPlayer.name}
                </div>
                <div style={{ color: 'var(--text-faint)', fontSize: 11, letterSpacing: 1 }}>
                  {statMode === 'extrem' ? `🔥 ${t('KNIFFEL EXTREM')}` : '🎲 KNIFFEL'}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div
                  style={{ color: 'var(--lilac)', fontWeight: 'bold', fontSize: 22 }}
                >
                  {selectedPlayer.rating ?? '–'}
                </div>
                <div style={{ color: 'var(--text-faint)', fontSize: 10 }}>
                  RATING
                </div>
              </div>
            </div>

            {[
              ['🎮 Spiele', selectedPlayer.gamesPlayed],
              ['🏆 Siege', selectedPlayer.wins],
              ['📉 Niederlagen', selectedPlayer.losses],
              [
                '📈 Siegrate',
                `${Math.round(selectedPlayer.winRate * 100)}%`,
              ],
              ['🎯 Ø Punkte', selectedPlayer.avgScore],
              ['➕ Punkte gesamt', de0(selectedPlayer.sumScore)],
              ['🥇 Bestleistung', selectedPlayer.bestScore],
              ['🎲 Kniffel gesamt', selectedPlayer.totalKniffel],
            ].map(([label, value]) => (
              <div
                key={label}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  borderBottom: '1px solid rgba(255,255,255,0.07)',
                  padding: '9px 0',
                  color: 'white',
                }}
              >
                <span style={{ color: 'var(--text-dim)' }}>{t(label)}</span>
                <span style={{ fontWeight: 'bold' }}>{value}</span>
              </div>
            ))}

            {section(
              'SCORE-VERLAUF',
              <ScoreLineChart history={selectedPlayer.scoreHistory} />,
            )}
            {section('FORM', <FormStrip form={selectedPlayer.form} />)}
            {section(
              'ENDPUNKTE-VERTEILUNG',
              <Histogram
                scores={selectedPlayer.scoreHistory.map((h) => h.score)}
              />,
            )}
            {section(
              'HEAD-TO-HEAD',
              <HeadToHeadMatrix opponents={selectedPlayer.opponents} />,
            )}
            {section(
              'KATEGORIEN',
              <CategoryStatsView stat={catStats[selected]} />,
            )}
            {section(
              'REIHENFOLGE',
              <OrderStatsView stat={orderStats[selected]} />,
            )}
            {section(
              'KNIFFEL-WÜRFEL',
              <KniffelFaceView stat={faceStats[selected]} />,
            )}
          </>
        ) : tab === 'month' ? (
          <MonthlyRecapView games={allGames} />
        ) : tab === 'cities' ? (
          // ---- Städte ----
          <>
            <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              {t('Woher gekniffelt wird — ohne Namen und ohne Konto-Bezug. Abschalten unter 👤 Konto.')}
            </div>
            {cities === null ? (
              <Spinner label={t('Lade Städte…')} />
            ) : (
              <CityMap cities={cities} />
            )}
          </>
        ) : tab === 'leaderboard' ? (
          // ---- Rangliste ----
          <>
            {/* Eigene Bilanz gegen alle — dieselbe Darstellung wie im
                Spielerdetail, nur ohne dass man sich erst selbst antippen
                muss. */}
            {me && players.length > 1 && (
              <div
                style={{
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  borderRadius: 'var(--radius-md)',
                  padding: '14px 16px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <span
                    style={{
                      color: 'var(--text-faint)',
                      fontSize: 12,
                      letterSpacing: 2,
                    }}
                  >
                    {me.id === accountKey ? t('DEINE BILANZ') : t('BILANZ VON')}
                  </span>
                  {/* Angemeldet steht das eigene Konto fest; sonst wählbar. */}
                  {me.id === accountKey ? (
                    <span style={{ color: 'white', fontSize: 13, fontWeight: 'bold' }}>
                      {me.name}
                    </span>
                  ) : (
                    <select
                      value={me.id}
                      onChange={(e) => pickMe(e.target.value)}
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        color: 'white',
                        border: '1px solid rgba(255,255,255,0.15)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '5px 8px',
                        fontSize: 13,
                        fontWeight: 'bold',
                        maxWidth: '55%',
                      }}
                    >
                      {players.map((p) => (
                        <option key={p.id} value={p.id} style={{ background: 'var(--surface-solid)' }}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <HeadToHeadMatrix opponents={me.opponents} />
              </div>
            )}

            {faceStats.__global?.total > 0 && (
              <div
                style={{
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  borderRadius: 'var(--radius-md)',
                  padding: '14px 16px',
                }}
              >
                <div
                  style={{
                    color: 'var(--text-faint)',
                    fontSize: 12,
                    letterSpacing: 2,
                    marginBottom: 10,
                  }}
                >
                  {t('HÄUFIGSTER KNIFFEL')}
                </div>
                <KniffelFaceView stat={faceStats.__global} />
              </div>
            )}

            {ranked.length > 0 && (
              <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                {globalRatings
                  ? t('Globales Rating aller Accounts, die Punkte sammeln. Gäste haben kein Rating.')
                  : t('Rating aus euren gemeinsamen Spielen')}{' '}
                {isLoggedIn ? `· ☁ = ${t('Account')}` : ''}
              </div>
            )}
            {ranked.map((p, i) => (
              <button
                key={p.id}
                onClick={p.local ? () => setSelected(p.id) : undefined}
                style={{
                  background:
                    i === 0 ? 'rgba(var(--primary-rgb),0.28)' : 'rgba(var(--primary-rgb),0.12)',
                  border:
                    i === 0
                      ? '1px solid var(--lilac)'
                      : '1px solid rgba(var(--primary-rgb),0.3)',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px 14px',
                  color: 'white',
                  cursor: p.local ? 'pointer' : 'default',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <span
                  style={{
                    width: 24,
                    fontSize: 16,
                    fontWeight: 'bold',
                    color: 'var(--text-dim)',
                    textAlign: 'center',
                  }}
                >
                  {MEDALS[i] ?? i + 1}
                </span>
                <div style={{ flex: 1, textAlign: 'left' }}>
                  <div style={{ fontWeight: 'bold', fontSize: 15 }}>
                    {p.name} {p.isAccount && <span title={t('Account')}>☁</span>}
                  </div>
                  <div
                    style={{
                      color: 'var(--text-faint)',
                      fontSize: 11,
                      marginTop: 2,
                    }}
                  >
                    {p.local ? (
                      <>
                        {t('{g} Sp · {w} S', { g: p.local.gamesPlayed, w: p.local.wins })} ·{' '}
                        {Math.round(p.local.winRate * 100)}% · {t('Ø')} {p.local.avgScore}
                      </>
                    ) : (
                      tn(p.ratedGames, '1 gewertetes Spiel', '{n} gewertete Spiele')
                    )}
                  </div>
                </div>
                <div
                  style={{ color: 'var(--lilac)', fontWeight: 'bold', fontSize: 18 }}
                >
                  {p.rating}
                </div>
              </button>
            ))}
          </>
        ) : (
          // ---- Spielerliste ----
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                color: 'var(--text-faint)',
                fontSize: 12,
              }}
            >
              <span style={{ flex: 1 }}>
                {isLoggedIn
                  ? t('☁ = geräteübergreifend · Freund-Code unter 👤 Konto')
                  : t('Nicht angemeldet — Statistiken nur auf diesem Gerät.')}
              </span>
              {(players.length > 0 || ruleEntries.length > 0) && (
                <button
                  onClick={() => {
                    setManage((m) => !m)
                    setRuleError(null)
                  }}
                  style={{
                    background: manage ? 'var(--primary)' : 'var(--surface)',
                    border: 'none',
                    borderRadius: 'var(--radius-sm)',
                    color: manage ? 'white' : 'var(--text-dim)',
                    fontSize: 11,
                    fontWeight: 'bold',
                    padding: '6px 10px',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  {manage ? t('Fertig') : `⚙ ${t('Verwalten')}`}
                </button>
              )}
            </div>

            {manage && (
              <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                {t('Zusammenlegen führt zwei Namen zu einem Spieler zusammen, Entfernen nimmt einen ganz aus der Auswertung. Beides betrifft nur die Statistik — die Spiele selbst bleiben erhalten, und zurücknehmen kannst du es jederzeit.')}
              </div>
            )}

            {ruleError && (
              <div style={{ color: '#ff8a80', fontSize: 13 }}>{ruleError}</div>
            )}

            {players.map((p) => (
              <div
                key={p.id}
                onClick={manage ? undefined : () => setSelected(p.id)}
                style={{
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  borderRadius: 'var(--radius-md)',
                  padding: '14px 18px',
                  color: 'white',
                  cursor: manage ? 'default' : 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 'bold', fontSize: 16 }}>
                    {p.name}{' '}
                    {p.isAccount && <span title={t('geräteübergreifend')}>☁</span>}
                  </div>
                  <div
                    style={{
                      color: 'var(--text-faint)',
                      fontSize: 12,
                      marginTop: 2,
                    }}
                  >
                    {tn(p.gamesPlayed, '1 Spiel', '{n} Spiele')} ·{' '}
                    {tn(p.wins, '1 Sieg', '{n} Siege')}
                  </div>
                </div>
                {manage ? (
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      onClick={() => {
                        setRuleError(null)
                        setMergeFrom(p.id)
                      }}
                      disabled={players.length < 2}
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: 'none',
                        borderRadius: 'var(--radius-sm)',
                        color: 'white',
                        fontSize: 11,
                        padding: '8px 10px',
                        cursor: players.length < 2 ? 'default' : 'pointer',
                        opacity: players.length < 2 ? 0.4 : 1,
                      }}
                    >
                      ⇄ {t('Zusammenlegen')}
                    </button>
                    <button
                      onClick={() => {
                        setRuleError(null)
                        setHideKey(p.id)
                      }}
                      style={{
                        background: 'rgba(255,82,82,0.15)',
                        border: 'none',
                        borderRadius: 'var(--radius-sm)',
                        color: '#ff8a80',
                        fontSize: 11,
                        padding: '8px 10px',
                        cursor: 'pointer',
                      }}
                    >
                      ✕ {t('Entfernen')}
                    </button>
                  </div>
                ) : (
                  <div style={{ color: 'var(--lilac)', fontSize: 20 }}>›</div>
                )}
              </div>
            ))}

            {ruleEntries.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div
                  style={{
                    color: 'var(--text-faint)',
                    fontSize: 12,
                    letterSpacing: 2,
                    marginBottom: 8,
                  }}
                >
                  {t('REGELN')}
                </div>
                {ruleEntries.map((r) => (
                  <div
                    key={r.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      borderBottom: '1px solid rgba(255,255,255,0.07)',
                      padding: '9px 0',
                      fontSize: 13,
                      color: 'var(--text-soft)',
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      {r.kind === 'merge' ? (
                        <>
                          <b>{labelFor(r.key)}</b> {t('zählt zu')}{' '}
                          <b>{labelFor(r.target)}</b>
                        </>
                      ) : (
                        <>
                          <b>{labelFor(r.key)}</b>{' '}
                          {t('ist aus der Auswertung entfernt')}
                        </>
                      )}
                    </span>
                    <button
                      onClick={() => runRule(() => clearRule(r.key))}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--lilac)',
                        fontSize: 12,
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      {t('Rückgängig')}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {players.length > 0 && (
              <button
                onClick={() => setClearDialog(true)}
                style={{
                  marginTop: 8,
                  background: 'none',
                  border: 'none',
                  color: 'var(--danger-ink)',
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                {t('Lokalen Verlauf löschen')}
              </button>
            )}
          </>
        )}
      </div>

      {/* Ziel für das Zusammenlegen wählen */}
      {mergeFrom && (
        <div className="dialog-overlay">
          <div className="dialog">
            <div className="dialog-title">
              {t('{name} zählt künftig zu …', { name: labelFor(mergeFrom) })}
            </div>
            <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
              {t('Alle Spiele von {name} werden dem gewählten Spieler zugerechnet. Rückgängig machen kannst du das jederzeit.', { name: labelFor(mergeFrom) })}
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                maxHeight: '40vh',
                overflowY: 'auto',
                margin: '4px 0',
              }}
            >
              {players
                .filter((target) => target.id !== mergeFrom)
                .map((target) => (
                  <button
                    key={target.id}
                    onClick={() => {
                      const from = mergeFrom
                      setMergeFrom(null)
                      runRule(() => mergePlayer(from, target.id, rules))
                    }}
                    style={{
                      background: 'var(--card-bg)',
                      border: '1px solid var(--card-border)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '11px 14px',
                      color: 'white',
                      fontSize: 15,
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    {target.name} {target.isAccount && '☁'}
                    <span
                      style={{
                        color: 'var(--text-faint)',
                        fontSize: 12,
                      }}
                    >
                      {' '}
                      · {tn(target.gamesPlayed, '1 Spiel', '{n} Spiele')}
                    </span>
                  </button>
                ))}
            </div>
            <div className="dialog-actions">
              <button className="btn-outline" onClick={() => setMergeFrom(null)}>
                {t('Abbrechen')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Aus der Auswertung nehmen */}
      {hideKey && (
        <div className="dialog-overlay">
          <div className="dialog">
            <div className="dialog-title">
              {t('{name} aus der Statistik nehmen?', { name: labelFor(hideKey) })}
            </div>
            <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
              {t('Der Spieler verschwindet aus Rangliste, Head-to-Head und Monatsrückblick, und die betroffenen Spiele werden gewertet, als hätte er nie mitgespielt. Die Spiele selbst bleiben erhalten — du kannst das jederzeit zurücknehmen.')}
            </div>
            <div className="dialog-actions">
              <button className="btn-outline" onClick={() => setHideKey(null)}>
                {t('Abbrechen')}
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  const key = hideKey
                  setHideKey(null)
                  runRule(() => hidePlayer(key))
                }}
              >
                {t('Entfernen')}
              </button>
            </div>
          </div>
        </div>
      )}

      {clearDialog && (
        <div className="dialog-overlay">
          <div className="dialog">
            <div className="dialog-title">{t('Lokalen Verlauf löschen?')}</div>
            <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
              {t('Löscht nur den Zwischenspeicher auf diesem Gerät. Bereits synchronisierte Spiele bleiben in der Cloud.')}
            </div>
            <div className="dialog-actions">
              <button
                className="btn-outline"
                onClick={() => setClearDialog(false)}
              >
                {t('Abbrechen')}
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  clearHistory()
                  setClearDialog(false)
                  onBack()
                }}
              >
                {t('Löschen')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
