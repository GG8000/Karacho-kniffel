import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
// Poppins wird mitgebündelt (nur latin, drei Schnitte): so lädt die PWA die
// Schrift offline aus dem Precache und nicht von Google Fonts.
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import '@fontsource/poppins/latin-700.css'
import App from './App'
import { AuthProvider } from './auth/AuthContext'
import Toaster from './components/Toaster'
import KniffelCelebration from './components/KniffelCelebration'
import StrikeAnimation from './components/StrikeAnimation'
import BonusAnimation from './components/BonusAnimation'
import UpdatePrompt from './components/UpdatePrompt'
import Guide from './components/Guide'
import { useLang } from './i18n'

// Fallback für Browser, die user-select ignorieren (iOS Safari bei langem Druck,
// Android-Kontextmenü): Markieren und Kontextmenü außerhalb von Eingabefeldern
// unterbinden.
const isField = (e) => e.target instanceof Element && !!e.target.closest('input, textarea, [contenteditable]')
document.addEventListener('selectstart', (e) => { if (!isField(e)) e.preventDefault() })
document.addEventListener('contextmenu', (e) => { if (!isField(e)) e.preventDefault() })

// Abonniert die Sprache: wechselt sie, rendert der ganze Baum neu (ohne
// Remount — ein laufendes Spiel bleibt stehen). Siehe i18n/index.js.
function Root() {
  useLang()
  return (
    <AuthProvider>
      <App />
      {/* Immer gemountet, damit der Speicher-Toast jede Screen-Navigation überlebt */}
      <Toaster />
      {/* Ebenso die Kniffel-Feier — sie wird aus jedem Spielmodus abgefeuert */}
      <KniffelCelebration />
      {/* Gegenstück dazu: die Streich-Animation, ebenfalls aus jedem Modus */}
      <StrikeAnimation />
      {/* Und der Bonus im oberen Teil (≥ 63) */}
      <BonusAnimation />
      {/* Die Anleitung ebenso: der "?"-Knopf steht in jeder Spielansicht */}
      <Guide />
      {/* Registriert den Service Worker und meldet neue Builds */}
      <UpdatePrompt />
      {/* Gehört hierher und nicht in App.jsx: dort steht eine Kette früher
          Returns (Login, ProfileSetup, jeder Screen), die Komponente wäre je
          nach Zustand gar nicht gemountet. mode explizit, weil die
          Auto-Erkennung auf NODE_ENV baut — so loggt sie lokal in die Konsole
          und sendet nur im echten Build. */}
      <Analytics mode={import.meta.env.PROD ? 'production' : 'development'} />
    </AuthProvider>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
