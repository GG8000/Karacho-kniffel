import { LANGUAGES, getLang, setLang } from '../i18n'

// Segment-Umschalter Deutsch / English. Steht im Login (vor der Anmeldung
// wählbar) und unter 👤 Konto. Die Sprache gilt pro Gerät, siehe i18n/index.js.
export default function LanguageSwitch({ compact = false }) {
  const lang = getLang()
  return (
    <div
      role="radiogroup"
      aria-label="Sprache / Language"
      style={{
        display: 'flex',
        gap: 4,
        padding: 4,
        borderRadius: 'var(--radius-sm)',
        background: 'var(--surface)',
        width: compact ? 'auto' : '100%',
      }}
    >
      {LANGUAGES.map((l) => (
        <button
          key={l.id}
          role="radio"
          aria-checked={lang === l.id}
          onClick={() => setLang(l.id)}
          style={{
            flex: 1,
            minHeight: compact ? 32 : 40,
            padding: compact ? '0 12px' : 0,
            border: 'none',
            borderRadius: 'var(--radius-sm)',
            cursor: 'pointer',
            fontSize: compact ? 12 : 14,
            fontWeight: 'bold',
            background:
              lang === l.id ? 'rgba(var(--primary-rgb),0.45)' : 'transparent',
            color: lang === l.id ? 'white' : 'var(--text-dim)',
            whiteSpace: 'nowrap',
          }}
        >
          {l.flag} {l.label}
        </button>
      ))}
    </div>
  )
}
