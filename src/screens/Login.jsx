import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import Spinner from '../components/Spinner'
import { t } from '../i18n'
import LanguageSwitch from '../components/LanguageSwitch'

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  )
}

export default function Login() {
  const { signInWithGoogle, continueAsGuest, configured } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function handleGoogle() {
    setBusy(true)
    setError(null)
    try {
      // Leitet zu Google weiter; die Seite wird dabei verlassen.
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
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
      }}
    >
      <div style={{ fontSize: 48 }}>🎲</div>
      <div
        style={{
          color: 'var(--lilac)',
          fontSize: 26,
          fontWeight: 'bold',
          letterSpacing: 6,
        }}
      >
        KNIFFEL
      </div>
      <div
        style={{
          color: 'var(--text-dim)',
          fontSize: 13,
          textAlign: 'center',
          maxWidth: 320,
        }}
      >
        {t('Melde dich an, damit deine Statistiken auf allen deinen Geräten verfügbar sind.')}
      </div>

      {!configured ? (
        <div
          style={{
            color: 'var(--accent-yellow)',
            fontSize: 13,
            textAlign: 'center',
            maxWidth: 320,
          }}
        >
          {t('Supabase ist nicht konfiguriert (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY fehlen). Du kannst nur lokal spielen.')}
        </div>
      ) : (
        <button
          onClick={handleGoogle}
          disabled={busy}
          style={{
            width: '100%',
            maxWidth: 340,
            minHeight: 48,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            background: 'white',
            color: '#1f1f1f',
            border: 'none',
            borderRadius: 999,
            boxShadow: 'var(--shadow-soft)',
            fontSize: 15,
            fontWeight: 600,
            cursor: 'pointer',
            opacity: busy ? 0.6 : 1,
          }}
        >
          <GoogleLogo />
          {busy ? (
            <Spinner row label={t('Weiterleitung…')} size={16} />
          ) : (
            t('Mit Google anmelden')
          )}
        </button>
      )}

      {error && (
        <div
          style={{
            color: 'var(--danger-ink)',
            fontSize: 13,
            textAlign: 'center',
            maxWidth: 320,
          }}
        >
          {error}
        </div>
      )}

      <button
        onClick={continueAsGuest}
        style={{
          marginTop: 8,
          background: 'transparent',
          border: 'none',
          color: 'var(--text-faint)',
          fontSize: 13,
          cursor: 'pointer',
        }}
      >
        {t('Ohne Anmeldung weiterspielen')}
      </button>

      <div style={{ marginTop: 8 }}>
        <LanguageSwitch compact />
      </div>
    </div>
  )
}
