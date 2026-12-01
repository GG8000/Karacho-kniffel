import { useEffect, useMemo, useState } from 'react'
import { onBonus } from '../lib/bonus'
import { t } from '../i18n'

// Vollbild-Animation, wenn eine Spalte den Bonus im oberen Teil erreicht.
// Wird einmal in main.jsx gemountet und hört global auf announceBonus().
// Kürzer als die Kniffel-Feier, länger als die Streichung.
const DURATION = 1900
const FADE = 380

const GREEN = '#34c759'
const GOLD = '#ffc400'
const WHITE = '#ffffff'

export default function BonusAnimation() {
  const [event, setEvent] = useState(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(
    () =>
      onBonus((detail) => {
        setEvent({ ...detail, id: `${Date.now()}-${Math.random()}` })
        setLeaving(false)
      }),
    [],
  )

  useEffect(() => {
    if (!event) return
    const fade = setTimeout(() => setLeaving(true), DURATION - FADE)
    const done = setTimeout(() => setEvent(null), DURATION)
    return () => {
      clearTimeout(fade)
      clearTimeout(done)
    }
  }, [event])

  // Münzen steigen von unten auf — einmal pro Animation festgelegt.
  const coins = useMemo(() => {
    const n = 22
    return Array.from({ length: n }, (_, i) => ({
      left: `${4 + Math.random() * 92}%`,
      size: 8 + Math.random() * 10,
      rise: `${-(45 + Math.random() * 45)}vh`,
      drift: `${(Math.random() - 0.5) * 60}px`,
      delay: Math.random() * 380,
      dur: 900 + Math.random() * 600,
      color: i % 3 === 0 ? GREEN : GOLD,
    }))
  }, [event?.id])

  if (!event) return null

  const subtitle = [event.playerName, event.label].filter(Boolean).join(' · ')

  return (
    <div className="bonus-overlay" style={{ opacity: leaving ? 0 : 1 }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(circle at 50% 48%, rgba(52,199,89,0.35), rgba(0,0,0,0.55) 70%)',
          animation: 'bonusGlow 700ms ease-out both',
        }}
      />

      {coins.map((c, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: c.left,
            bottom: -20,
            width: c.size,
            height: c.size,
            borderRadius: '50%',
            background: c.color,
            boxShadow: `0 0 ${c.size}px ${c.color}`,
            '--rise': c.rise,
            '--drift': c.drift,
            animation: `bonusCoin ${c.dur}ms ease-out ${c.delay}ms both`,
          }}
        />
      ))}

      <div style={{ position: 'relative', textAlign: 'center' }}>
        <div
          style={{
            fontSize: 'min(12vw, 50px)',
            fontWeight: 900,
            letterSpacing: 2,
            color: WHITE,
            textShadow: `0 0 18px ${GREEN}, 0 0 40px ${GOLD}, 0 3px 0 rgba(0,0,0,0.4)`,
            animation: 'bonusPop 560ms cubic-bezier(0.2,1.5,0.35,1) 80ms both',
          }}
        >
          {t('BONUS!')}
        </div>
        <div
          style={{
            marginTop: 6,
            fontSize: 'min(5vw, 20px)',
            fontWeight: 'bold',
            letterSpacing: 2,
            color: GOLD,
            animation: 'kniffelSubIn 360ms ease-out 380ms both',
          }}
        >
          {t('+35 Punkte')}
        </div>
        {subtitle && (
          <div
            style={{
              marginTop: 4,
              fontSize: 'min(4vw, 15px)',
              fontWeight: 'bold',
              letterSpacing: 2,
              color: GREEN,
              animation: 'kniffelSubIn 360ms ease-out 480ms both',
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
    </div>
  )
}
