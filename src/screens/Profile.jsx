import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { listFriends, removeFriend } from '../auth/friends'
import FriendCodeDialog from '../components/FriendCodeDialog'
import Spinner from '../components/Spinner'
import { useShowTotals, setShowTotals } from '../lib/liveTotals'
import {
  isOptedOut,
  setOptedOut,
  browserOptOut,
  forgetDevice,
} from '../lib/geoSession'
import { invalidateGlobalRatings } from '../lib/globalRating'
import { t } from '../i18n'
import LanguageSwitch from '../components/LanguageSwitch'

export default function Profile({ onBack }) {
  const {
    isLoggedIn,
    profile,
    signInWithGoogle,
    signOut,
    updateDisplayName,
    setRated,
  } = useAuth()

  const [name, setName] = useState(profile?.display_name ?? '')
  const [qrSrc, setQrSrc] = useState(null)
  const [savingName, setSavingName] = useState(false)
  const [savedHint, setSavedHint] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [friends, setFriends] = useState([])
  const [loadingFriends, setLoadingFriends] = useState(true)
  const [addFriendOpen, setAddFriendOpen] = useState(false)
  const [geoOn, setGeoOn] = useState(() => !isOptedOut())
  const showTotals = useShowTotals()
  const [forgetDialog, setForgetDialog] = useState(false)
  // "Punkte sammeln" ausschalten fragt nach — es setzt das Rating auf 1000.
  const [unrateDialog, setUnrateDialog] = useState(false)
  const [ratedBusy, setRatedBusy] = useState(false)
  // Die Spalte gibt es erst mit sql/global_rating.sql — vorher kein Schalter.
  const hasRatedSetting = isLoggedIn && profile && 'rated' in profile

  async function changeRated(on) {
    setRatedBusy(true)
    setError(null)
    try {
      await setRated(on)
      invalidateGlobalRatings()
      setUnrateDialog(false)
    } catch (e) {
      setError(e?.message ?? t('Einstellung konnte nicht gespeichert werden.'))
    } finally {
      setRatedBusy(false)
    }
  }
  const [forgetting, setForgetting] = useState(false)
  const [forgotten, setForgotten] = useState(false)

  // Setzt der Browser das Signal (DNT / Global Privacy Control), bewirkt der
  // Schalter nichts — das muss man dann auch dazusagen.
  const geoBlocked = browserOptOut()

  function handleGeoToggle() {
    const next = !geoOn
    setOptedOut(!next)
    setGeoOn(next)
    // Das Abschalten greift erst beim nächsten App-Start: startSessionTracking()
    // prüft nur beim Aufsetzen. Der laufende Zähler ist ohnehin schon erfasst.
  }

  async function handleForget() {
    setForgetting(true)
    setError(null)
    try {
      await forgetDevice()
      setForgetDialog(false)
      setForgotten(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setForgetting(false)
    }
  }

  function refreshFriends() {
    listFriends()
      .then(setFriends)
      .catch(() => setFriends([]))
      .finally(() => setLoadingFriends(false))
  }

  // Freunde laden + live aktualisieren: Wenn jemand dich scannt, entsteht eine
  // Zeile mit owner_id = ich → Realtime meldet sie, und die Liste aktualisiert
  // sich ohne Neuladen/Navigieren.
  useEffect(() => {
    if (!isLoggedIn || !profile?.id) {
      setFriends([])
      return
    }
    refreshFriends()

    if (!supabase) return
    const channel = supabase
      .channel(`friends:${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'friends',
          filter: `owner_id=eq.${profile.id}`,
        },
        () => refreshFriends(),
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [isLoggedIn, profile?.id])

  async function handleRemoveFriend(id) {
    try {
      await removeFriend(id)
      setFriends((prev) => prev.filter((f) => f.id !== id))
    } catch (e) {
      setError(e.message ?? t('Konnte Freund nicht entfernen.'))
    }
  }

  useEffect(() => {
    setName(profile?.display_name ?? '')
  }, [profile?.display_name])

  useEffect(() => {
    if (!profile?.handle) {
      setQrSrc(null)
      return
    }
    QRCode.toDataURL(profile.handle, {
      margin: 1,
      width: 220,
      color: { dark: '#1e1e1e', light: '#ffffff' },
    })
      .then(setQrSrc)
      .catch(() => setQrSrc(null))
  }, [profile?.handle])

  async function handleSaveName() {
    const value = name.trim()
    if (!value || value === profile?.display_name) return
    setSavingName(true)
    setError(null)
    try {
      await updateDisplayName(value)
      setSavedHint(true)
      setTimeout(() => setSavedHint(false), 1500)
    } catch (e) {
      setError(e.message ?? t('Konnte den Namen nicht speichern.'))
    } finally {
      setSavingName(false)
    }
  }

  async function handleGoogle() {
    setBusy(true)
    setError(null)
    try {
      await signInWithGoogle()
    } catch (e) {
      setError(e.message ?? t('Anmeldung fehlgeschlagen.'))
      setBusy(false)
    }
  }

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
          onClick={onBack}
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
        👤 {t('KONTO')}
        <div style={{ width: 40 }} />
      </div>

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
        }}
      >
        {!isLoggedIn ? (
          <>
            <div style={{ fontSize: 40, marginTop: 24 }}>🔐</div>
            <div
              style={{
                color: 'var(--text-dim)',
                fontSize: 14,
                textAlign: 'center',
                maxWidth: 320,
              }}
            >
              {t('Du spielst gerade ohne Anmeldung. Melde dich an, damit deine Statistiken auf allen deinen Geräten landen.')}
            </div>
            <button
              className="btn-primary"
              style={{ width: '100%', maxWidth: 340 }}
              onClick={handleGoogle}
              disabled={busy}
            >
              {busy ? (
                <Spinner row label={t('Weiterleitung…')} size={16} />
              ) : (
                t('Mit Google anmelden')
              )}
            </button>
          </>
        ) : (
          <>
            {/* Spielername */}
            <div style={{ width: '100%', maxWidth: 340 }}>
              <div
                style={{
                  color: 'var(--text-faint)',
                  fontSize: 12,
                  letterSpacing: 1,
                  marginBottom: 6,
                }}
              >
                {t('SPIELERNAME')}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="dialog-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSaveName()}
                />
                <button
                  className="btn-outline"
                  style={{ minHeight: 44, padding: '0 16px' }}
                  onClick={handleSaveName}
                  disabled={savingName}
                >
                  {savingName ? (
                    <Spinner row size={16} />
                  ) : savedHint ? (
                    '✓'
                  ) : (
                    t('Speichern')
                  )}
                </button>
              </div>
              <div
                style={{
                  color: 'var(--text-faint)',
                  fontSize: 11,
                  marginTop: 4,
                }}
              >
                {t('Trage dich im Spiel genau so ein, damit die Spiele auf deine Statistik zählen.')}
              </div>
            </div>

            {/* Freund-Code + QR */}
            <div
              style={{
                width: '100%',
                maxWidth: 340,
                background: 'rgba(var(--primary-rgb),0.12)',
                border: '1px solid rgba(var(--primary-rgb),0.3)',
                borderRadius: 'var(--radius-md)',
                padding: 18,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>
                {t('Dein Freund-Code')}
              </div>
              {qrSrc && (
                <img
                  src={qrSrc}
                  alt={t('Dein QR-Code')}
                  width={200}
                  height={200}
                  style={{ borderRadius: 'var(--radius-sm)', background: 'white', padding: 6 }}
                />
              )}
              <div
                style={{
                  color: 'var(--lilac)',
                  fontSize: 18,
                  fontWeight: 'bold',
                  letterSpacing: 1,
                }}
              >
                {profile?.handle ?? '…'}
              </div>
              <div
                style={{
                  color: 'var(--text-faint)',
                  fontSize: 11,
                  textAlign: 'center',
                }}
              >
                {t('Lass deinen QR-Code scannen oder gib den Code weiter — dann landet das Spiel auch auf deiner Statistik.')}
              </div>
            </div>

            {/* Freunde */}
            <div style={{ width: '100%', maxWidth: 340 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <div
                  style={{
                    color: 'var(--text-faint)',
                    fontSize: 12,
                    letterSpacing: 1,
                  }}
                >
                  {t('FREUNDE')}
                </div>
                <button
                  onClick={() => setAddFriendOpen(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--lilac)',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  ＋ {t('Hinzufügen')}
                </button>
              </div>

              {loadingFriends ? (
                <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>
                  <Spinner row label={t('Lade Freunde…')} size={16} />
                </div>
              ) : friends.length === 0 ? (
                <div
                  style={{
                    color: 'var(--text-faint)',
                    fontSize: 12,
                  }}
                >
                  {t('Noch keine Freunde. Scanne im Spiel einen QR-Code oder füge sie hier per Code hinzu — dann kannst du sie später ohne Scannen auswählen.')}
                </div>
              ) : (
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  {friends.map((f) => (
                    <div
                      key={f.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        background: 'rgba(255,255,255,0.04)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '10px 14px',
                      }}
                    >
                      <div>
                        <div style={{ color: 'white', fontWeight: 'bold' }}>
                          {f.display_name}
                        </div>
                        <div
                          style={{
                            color: 'var(--text-faint)',
                            fontSize: 11,
                          }}
                        >
                          {f.handle}
                        </div>
                      </div>
                      <button
                        onClick={() => handleRemoveFriend(f.id)}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--danger-ink)',
                          fontSize: 16,
                          cursor: 'pointer',
                          padding: '4px 8px',
                        }}
                        title={t('Entfernen')}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              className="btn-outline"
              style={{ width: '100%', maxWidth: 340, marginTop: 4 }}
              onClick={() => signOut()}
            >
              {t('Abmelden')}
            </button>

            {addFriendOpen && (
              <FriendCodeDialog
                takenIds={friends.map((f) => f.id)}
                onClose={() => setAddFriendOpen(false)}
                onResolve={(p) =>
                  setFriends((prev) =>
                    prev.some((f) => f.id === p.id)
                      ? prev
                      : [
                          ...prev,
                          {
                            id: p.id,
                            display_name: p.display_name,
                            handle: p.handle,
                          },
                        ].sort((a, b) =>
                          (a.display_name ?? '').localeCompare(
                            b.display_name ?? '',
                          ),
                        ),
                  )
                }
              />
            )}
          </>
        )}

        {/* Sprache — pro Gerät, auch für Gäste (siehe i18n/index.js) */}
        <div style={{ width: '100%', maxWidth: 340, marginTop: 8 }}>
          <div
            style={{
              color: 'var(--text-faint)',
              fontSize: 12,
              letterSpacing: 1,
              marginBottom: 6,
            }}
          >
            {t('SPRACHE')}
          </div>
          <LanguageSwitch />
        </div>

        {/* Spiel-Einstellungen — wie Datenschutz pro Gerät und auch für Gäste */}
        <div style={{ width: '100%', maxWidth: 340, marginTop: 8 }}>
          <div
            style={{
              color: 'var(--text-faint)',
              fontSize: 12,
              letterSpacing: 1,
              marginBottom: 6,
            }}
          >
            {t('SPIEL')}
          </div>

          <TotalsSwitch
            label={t('SUMME (oben) live anzeigen')}
            on={showTotals.upper}
            onToggle={() => setShowTotals('upper', !showTotals.upper)}
          />
          <TotalsSwitch
            label={t('TOTAL (unten) live anzeigen')}
            on={showTotals.lower}
            onToggle={() => setShowTotals('lower', !showTotals.lower)}
          />

          <div
            style={{
              color: 'var(--text-faint)',
              fontSize: 12,
              lineHeight: 1.5,
              marginTop: 8,
            }}
          >
            {showTotals.upper && showTotals.lower
              ? t('SUMME und TOTAL laufen während des Spiels im Block mit.')
              : t('Ausgeschaltete Zeilen fehlen im Block — die Punkte gibt es erst in der Auswertung. Gilt für dieses Gerät, auch online.')}
          </div>

          {hasRatedSetting && (
            <>
              <div style={{ height: 12 }} />
              <TotalsSwitch
                label={t('Punkte sammeln (Rating)')}
                on={profile.rated !== false}
                onToggle={() =>
                  ratedBusy
                    ? null
                    : profile.rated !== false
                      ? setUnrateDialog(true)
                      : changeRated(true)
                }
              />
              <div
                style={{
                  color: 'var(--text-faint)',
                  fontSize: 12,
                  lineHeight: 1.5,
                  marginTop: 2,
                }}
              >
                {profile.rated !== false
                  ? t('Du stehst in der globalen Rangliste. Ausschalten setzt dein Rating auf 1000 zurück.')
                  : t('Du sammelst keine Punkte und stehst nicht in der Rangliste. Einschalten startet bei 1000.')}
              </div>
            </>
          )}
        </div>

        {/* Datenschutz — bewusst außerhalb des isLoggedIn-Zweigs: gezählt wird
            das Gerät, nicht das Konto, also müssen auch Gäste hier abschalten
            können. Siehe lib/geoSession.js. */}
        <div style={{ width: '100%', maxWidth: 340, marginTop: 8 }}>
          <div
            style={{
              color: 'var(--text-faint)',
              fontSize: 12,
              letterSpacing: 1,
              marginBottom: 6,
            }}
          >
            {t('DATENSCHUTZ')}
          </div>

          <button
            onClick={handleGeoToggle}
            disabled={geoBlocked}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              background: 'rgba(255,255,255,0.06)',
              border: 'none',
              borderRadius: 'var(--radius-md)',
              padding: '14px 16px',
              color: 'white',
              textAlign: 'left',
              cursor: geoBlocked ? 'default' : 'pointer',
              opacity: geoBlocked ? 0.5 : 1,
            }}
          >
            <span style={{ flex: 1, fontSize: 15 }}>{t('Städte-Statistik')}</span>
            <span
              style={{
                width: 40,
                height: 22,
                borderRadius: 11,
                background:
                  geoOn && !geoBlocked ? 'var(--primary)' : 'rgba(255,255,255,0.15)',
                position: 'relative',
                flexShrink: 0,
                transition: 'background 0.15s',
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  top: 3,
                  left: geoOn && !geoBlocked ? 21 : 3,
                  width: 16,
                  height: 16,
                  borderRadius: 'var(--radius-sm)',
                  background: 'white',
                  transition: 'left 0.15s',
                }}
              />
            </span>
          </button>

          <div
            style={{
              color: 'var(--text-faint)',
              fontSize: 12,
              lineHeight: 1.5,
              marginTop: 8,
            }}
          >
            {geoBlocked
              ? t('Dein Browser sendet „Do Not Track“ — es wird nichts erfasst.')
              : t('Erfasst wird die Stadt (aus der IP-Adresse abgeleitet) und die Zeit, die in der App verbracht wird. Die IP-Adresse selbst wird nicht gespeichert, und nichts davon hängt an deinem Konto. Die Stadt erscheint für alle Spieler in der Statistik — schon ab einer einzigen Partie von dort.')}
          </div>

          {!geoOn && !geoBlocked && (
            <div
              style={{
                color: 'var(--text-faint)',
                fontSize: 11,
                marginTop: 6,
              }}
            >
              {t('Wirkt ab dem nächsten Start der App.')}
            </div>
          )}

          <button
            onClick={() => setForgetDialog(true)}
            style={{
              marginTop: 10,
              background: 'none',
              border: 'none',
              padding: 0,
              color: forgotten
                ? 'var(--bonus-ok)'
                : 'var(--danger-ink)',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            {forgotten ? t('✓ Gelöscht') : t('Daten dieses Geräts löschen')}
          </button>
        </div>

        {unrateDialog && (
          <div className="dialog-overlay">
            <div className="dialog">
              <div className="dialog-title">{t('Keine Punkte mehr sammeln?')}</div>
              <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
                {t('Dein Rating wird auf 1000 zurückgesetzt und du verschwindest aus der globalen Rangliste. Spiele gegen dich zählen für niemanden. Schaltest du es wieder ein, startest du neu bei 1000.')}
              </div>
              <div className="dialog-actions">
                <button
                  className="btn-outline"
                  onClick={() => setUnrateDialog(false)}
                  disabled={ratedBusy}
                >
                  {t('Abbrechen')}
                </button>
                <button
                  className="btn-danger"
                  onClick={() => changeRated(false)}
                  disabled={ratedBusy}
                >
                  {ratedBusy ? <Spinner row size={16} /> : t('Ausschalten')}
                </button>
              </div>
            </div>
          </div>
        )}

        {forgetDialog && (
          <div className="dialog-overlay">
            <div className="dialog">
              <div className="dialog-title">{t('Daten dieses Geräts löschen?')}</div>
              <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>
                {t('Entfernt alle Sitzungen dieses Geräts aus der Städte-Statistik. Deine Spiele und dein Konto bleiben unberührt.')}
              </div>
              <div className="dialog-actions">
                <button
                  className="btn-outline"
                  onClick={() => setForgetDialog(false)}
                  disabled={forgetting}
                >
                  {t('Abbrechen')}
                </button>
                <button
                  className="btn-danger"
                  onClick={handleForget}
                  disabled={forgetting}
                >
                  {forgetting ? <Spinner row size={16} /> : t('Löschen')}
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div style={{ color: 'var(--danger-ink)', fontSize: 13, textAlign: 'center' }}>
            {error}
          </div>
        )}
      </div>
    </div>
  )
}

// Ein Schalter der Live-Punkte (siehe lib/liveTotals.js).
function TotalsSwitch({ label, on, onToggle }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        background: 'rgba(255,255,255,0.06)',
        border: 'none',
        borderRadius: 'var(--radius-md)',
        padding: '14px 16px',
        marginBottom: 6,
        color: 'white',
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      <span style={{ flex: 1, fontSize: 15 }}>{label}</span>
      <span
        style={{
          width: 40,
          height: 22,
          borderRadius: 11,
          background: on ? 'var(--primary)' : 'rgba(255,255,255,0.15)',
          position: 'relative',
          flexShrink: 0,
          transition: 'background 0.15s',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            left: on ? 21 : 3,
            width: 16,
            height: 16,
            borderRadius: 'var(--radius-sm)',
            background: 'white',
            transition: 'left 0.15s',
          }}
        />
      </span>
    </button>
  )
}
