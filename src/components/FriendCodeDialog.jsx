import { useState } from 'react'
import { findProfileByHandle, addFriend } from '../auth/friends'
import { parseScannedHandle } from '../lib/handle'
import QrScanner from './QrScanner'
import Spinner from './Spinner'
import { t } from '../i18n'

// Sucht einen Mitspieler per Freund-Code (getippt oder per QR gescannt) und
// gibt sein Profil zurück. Wird von allen drei Spielmodi genutzt.
export default function FriendCodeDialog({ onClose, onResolve, takenIds = [] }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [scanning, setScanning] = useState(false)

  async function resolve(rawHandle) {
    const value = rawHandle.trim()
    if (!value) return
    setBusy(true)
    setError(null)
    try {
      const profile = await findProfileByHandle(value)
      if (!profile) {
        setError(t('Kein Spieler mit diesem Code gefunden.'))
        setBusy(false)
        return
      }
      if (takenIds.includes(profile.id)) {
        setError(t('{name} ist schon dabei.', { name: profile.display_name }))
        setBusy(false)
        return
      }
      // Freund merken, damit man ihn beim nächsten Mal ohne Scannen wählen kann
      addFriend(profile.id).catch(() => {})
      onResolve(profile)
      onClose()
    } catch (e) {
      setError(e.message ?? t('Suche fehlgeschlagen.'))
      setBusy(false)
    }
  }

  function handleScan(text) {
    setScanning(false)
    const handle = parseScannedHandle(text)
    setCode(handle)
    resolve(handle)
  }

  if (scanning) {
    return <QrScanner onScan={handleScan} onClose={() => setScanning(false)} />
  }

  return (
    <div
      className="dialog-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="dialog">
        <div className="dialog-title">{t('Freund per Code')}</div>
        <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>
          {t('Scanne den QR-Code deines Freundes oder tippe den Code (aus 👤 Konto). Verknüpfte Spieler bekommen das Spiel auf ihre eigene Statistik — auf ihrem eigenen Handy.')}
        </div>

        <button
          className="btn-outline"
          style={{ minHeight: 44 }}
          onClick={() => {
            setError(null)
            setScanning(true)
          }}
        >
          📷 {t('QR-Code scannen')}
        </button>

        <input
          className="dialog-input"
          placeholder={t('oder Code tippen: z.B. anna-4f2a')}
          autoCapitalize="none"
          autoCorrect="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && resolve(code)}
        />
        {error && <div style={{ color: 'var(--danger-ink)', fontSize: 13 }}>{error}</div>}
        <div className="dialog-actions">
          <button className="btn-outline" onClick={onClose}>
            {t('Abbrechen')}
          </button>
          <button
            className="btn-primary"
            onClick={() => resolve(code)}
            disabled={busy}
          >
            {busy ? <Spinner row label={t('Suche Spieler…')} size={16} /> : t('Übernehmen')}
          </button>
        </div>
      </div>
    </div>
  )
}
