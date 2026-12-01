import { useEffect, useState } from 'react'
import { onGuide } from '../lib/guide'
import { t } from '../i18n'
import { rich as richText } from '../i18n/rich'
import {
  CATEGORIES,
  FIXED_POINTS,
  formatCell,
  upperValue,
} from '../logic/kniffel'

// Die Anleitung. Erklärt zwei Dinge, die man niemandem ansieht: dass der obere
// Teil eine BALANCE führt statt absoluter Punkte, und wie die Zellen bedient
// werden.
//
// Die Beispielzellen laufen bewusst durch formatCell() aus logic/kniffel.js —
// dieselbe Funktion, die den echten Block beschriftet. Damit kann die Anleitung
// nicht auseinanderlaufen, wenn sich die Darstellung einmal ändert.

const PURPLE = 'var(--primary)'
const LIGHT = 'var(--lilac)'
const MUTED = 'var(--text-dim)'

// Aus der Blockpalette in App.css — die Anleitung soll denselben Block zeigen,
// den man gleich vor sich hat.
const BONUS_OK = 'var(--bonus-ok)'
const BONUS_MISS = 'var(--bonus-miss)'
const ARMED = 'var(--armed)'

const FOURS = 3 // Zeilenindex der Vierer — Beispielzeile für den oberen Teil

// Eine Zelle, die aussieht wie im Block.
function Cell({ cIdx, entry, ring = false }) {
  return (
    <div
      style={{
        position: 'relative',
        width: 58,
        height: 38,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '1px solid var(--sheet-rule)',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--sheet-bg)',
        color: 'var(--sheet-ink)',
        fontSize: 15,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {ring && (
        <span
          style={{
            position: 'absolute',
            inset: 4,
            borderRadius: '50%',
            border: `2px solid var(--kniffel-gold)`,
            boxShadow: `0 0 6px rgba(255,196,0,0.55)`,
          }}
        />
      )}
      {formatCell(cIdx, entry)}
    </div>
  )
}

// Beispielzelle links, Erklärung rechts.
function Row({ cIdx, entry, ring, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <Cell cIdx={cIdx} entry={entry} ring={ring} />
      <div style={{ color: MUTED, fontSize: 13, lineHeight: 1.45 }}>
        {rich(children)}
      </div>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          color: LIGHT,
          fontSize: 12,
          fontWeight: 'bold',
          letterSpacing: 2,
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          paddingBottom: 6,
        }}
      >
        {t(title)}
      </div>
      {children}
    </div>
  )
}

// Hervorgehobener Merksatz.
function Note({ children }) {
  return (
    <div
      style={{
        background: 'rgba(var(--primary-rgb),0.18)',
        border: `1px solid ${PURPLE}`,
        borderRadius: 'var(--radius-sm)',
        padding: '11px 13px',
        color: 'white',
        fontSize: 13,
        lineHeight: 1.5,
      }}
    >
      {rich(children)}
    </div>
  )
}

const B = ({ children }) => (
  <b style={{ color: 'white', fontWeight: 'bold' }}>{children}</b>
)

// Absätze als übersetzbarer Rich-Text, siehe i18n/rich.jsx.
const MARK = (style) => (content, key) => (
  <span key={key} style={style}>
    {content}
  </span>
)
const RICH = {
  bold: (content, key) => <B key={key}>{content}</B>,
  marks: {
    ok: MARK({ color: BONUS_OK, fontWeight: 'bold' }),
    miss: MARK({ color: BONUS_MISS, fontWeight: 'bold' }),
    armed: MARK({ color: ARMED, fontWeight: 'bold' }),
  },
}
const rich = (text, params) => richText(text, params, RICH)

function P({ children, params }) {
  return (
    <div style={{ color: MUTED, fontSize: 13, lineHeight: 1.55 }}>
      {rich(children, params)}
    </div>
  )
}

export default function Guide() {
  const [open, setOpen] = useState(false)

  useEffect(() => onGuide(() => setOpen(true)), [])

  // Am Handy liegt der Block hinter der Anleitung — ohne das scrollt der
  // Hintergrund mit, sobald die Anleitung selbst am Ende ist.
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  const upper = (count) => ({ value: upperValue(FOURS, count) })

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        // Deckend, weil die Anleitung über dem Block liegt (der Raumhintergrund
        // am body scheint hier nicht durch).
        background: 'var(--space-bg)',
        zIndex: 15000,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Kopfzeile bleibt stehen, der Rest scrollt darunter weg. */}
      <div
        style={{
          flexShrink: 0,
          height: 50,
          background: 'var(--grad-head)',
          borderRadius: '0 0 var(--radius-md) var(--radius-md)',
          boxShadow: 'var(--shadow-soft)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 8px 0 16px',
          color: 'white',
          fontWeight: 'bold',
          letterSpacing: 2,
        }}
      >
        <span>{t('ANLEITUNG')}</span>
        <button
          onClick={() => setOpen(false)}
          aria-label={t('Anleitung schließen')}
          style={{
            background: 'rgba(0,0,0,0.2)',
            border: 'none',
            color: 'white',
            borderRadius: '50%',
            // 44 px Tippfläche (war 28): die Kopfzeile ist 50 px hoch, passt.
            width: 44,
            height: 44,
            fontSize: 16,
            cursor: 'pointer',
            lineHeight: 1,
          }}
        >
          ✕
        </button>
      </div>

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 26,
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <P>
          {
            'Kniffel läuft hier wie immer — drei Würfe, dreizehn Felder, wer nichts Passendes hat, streicht. Anders ist nur, **was im oberen Teil in der Zelle steht**. Das erklärt diese Seite, dazu die Bedienung der Tabelle.'
          }
        </P>

        <Section title="DER OBERE TEIL ZÄHLT WÜRFEL, NICHT PUNKTE">
          <P>
            {
              'Auf einem gedruckten Block schreibst du bei den Vierern **16** für vier Vieren. Hier steht stattdessen, **wie viele Würfel du mehr oder weniger als drei** hattest:'
            }
          </P>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Row cIdx={FOURS} entry={upper(3)}>
              {'Genau **drei** Vieren — das Soll ist erfüllt, deshalb ein schlichter Strich.'}
            </Row>
            <Row cIdx={FOURS} entry={upper(4)}>
              {'**Vier** Vieren — einer mehr als das Soll.'}
            </Row>
            <Row cIdx={FOURS} entry={upper(1)}>
              {'Nur **eine** Vier — zwei zu wenig, macht −8.'}
            </Row>
            <Row cIdx={FOURS} entry={upper(0)}>
              {'**Gestrichen**, gar keine Vier. Der schlechteste Fall der Zeile.'}
            </Row>
          </div>

          <Note>
            {
              'Der Trick dahinter: Drei von jeder Zahl sind zusammen genau **63 Punkte** — die Grenze für den Bonus von 35. Wer überall auf **−** steht, ist also punktgenau auf Bonuskurs. Plus und Minus verrechnen sich dabei: Ein **+4** gleicht ein **−4** woanders aus. Du musst nie bis 63 rechnen, du musst nur nicht ins Minus rutschen.'
            }
          </Note>

          <P>
            {
              'Die Zeile **SUMME** rechnet für dich zurück auf die gewohnte Zahl. Sie wird [ok]grün[/ok], sobald der Bonus sicher ist, und ist bis dahin [miss]rot[/miss].'
            }
          </P>
        </Section>

        <Section title="DER UNTERE TEIL IST NORMAL">
          <P>{'Hier stehen echte Punkte, wie auf jedem Block.'}</P>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Row cIdx={9} entry={{ value: FIXED_POINTS[9] }}>
              {'Full House — die Punktzahl der Kategorie.'}
            </Row>
            <Row cIdx={9} entry={{ value: 0 }}>
              {
                '**Gestrichen.** Unten heißt **x** gestrichen — oben heißt **−** dagegen „genau drei". Zwei verschiedene Dinge.'
              }
            </Row>
          </div>
        </Section>

        <Section title="SO TRÄGST DU EIN">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <P>
              {
                '**Oberer Teil (1 bis 6):** tippe die Zelle an und wähle im Fenster, **wie viele Würfel** die Augenzahl zeigen (1 bis 5). Fünf gleiche sind ein Kniffel, „Streichen" trägt eine gestrichene Zeile ein. Ein langer Druck auf die Zelle streicht sofort.'
              }
            </P>
            <P
              params={{
                a: t(CATEGORIES[9]),
                b: t(CATEGORIES[10]),
                c: t(CATEGORIES[11]),
                pa: FIXED_POINTS[9],
                pb: FIXED_POINTS[10],
                pc: FIXED_POINTS[11],
              }}
            >
              {
                '**{a}, {b}, {c}:** fester Wert, deshalb reicht Tippen. Erster Tap trägt ein ({pa}/{pb}/{pc}), zweiter streicht, dritter leert.'
              }
            </P>
            <P
              params={{
                a: t(CATEGORIES[7]),
                b: t(CATEGORIES[8]),
                c: t(CATEGORIES[13]),
              }}
            >
              {
                '**{a}, {b}, {c}:** öffnen ein Rad. Gewertet wird die **Summe aller fünf Würfel**, nicht nur der passenden — deshalb geht es von 5 bis 30. Streichen geht dort über den roten Knopf.'
              }
            </P>
            <P params={{ a: t(CATEGORIES[12]), p: FIXED_POINTS[12] }}>
              {
                '**{a}:** tippe an, **welche** Augenzahl du fünfmal hattest. Gibt {p} Punkte.'
              }
            </P>
          </div>
        </Section>

        <Section title="WENN DU DICH VERTIPPST">
          <P
            params={{
              a: t(CATEGORIES[9]),
              b: t(CATEGORIES[10]),
              c: t(CATEGORIES[11]),
            }}
          >
            {
              'Bei {a}, {b} und {c} reagiert eine **leere** Zelle sofort. Eine schon **gefüllte** wird vom ersten Tap nur markiert — sie bekommt einen [armed]orangen Rahmen[/armed], und erst der zweite Tap ändert sie wirklich. So kostet ein versehentlicher Fingertipper auf eine fertige Zeile nichts.'
            }
          </P>
          <P>
            {
              'Nach jeder Änderung erscheint unten kurz **„Rückgängig"** — einmal antippen und der alte Wert ist zurück.'
            }
          </P>
        </Section>

        <Section title="DER GOLDENE RING">
          <Row cIdx={FOURS} entry={upper(5)} ring>
            {'Fünf gleiche Würfel. Die App markiert das, egal in welcher Zeile es passiert.'}
          </Row>
          <P>
            {
              'Der Ring ist nur eine **Markierung für die Statistik** — gezählt wird, wie oft und mit welcher Augenzahl du Kniffel würfelst. Punkte bringt immer nur die Kategorie selbst, in die du ihn einträgst.'
            }
          </P>
        </Section>

        <Section title="AM ENDE: DIE AUSWERTUNG">
          <P>
            {
              'Ist der Block voll, führt **AUSWERTEN** zur Endabrechnung. Dort steht neben den Punkten, wie sich dein **Rating** ändert: eine Wertungszahl über alle Spiele hinweg, die bei 1000 startet. Sie steigt, wenn du gewinnst, und steigt umso stärker, je stärker deine Gegner sind. Gegen dich selbst spielst du sie nicht hoch — sie bewegt sich nur, wenn mindestens zwei Leute mitspielen.'
            }
          </P>
          <P>
            {
              'Gespeichert wird erst mit **Weiter** oder **Nochmal**. Bis dahin kommst du mit **Korrektur** zurück in den Block.'
            }
          </P>
        </Section>

        <Section title="GEHEIMTIPP">
          <P>
            {
              'Tippe im Menü **dreimal schnell auf die Erde** — dort wartet die Strategie-Seite.'
            }
          </P>
        </Section>

        <button
          className="btn-primary"
          onClick={() => setOpen(false)}
          style={{ alignSelf: 'center', marginTop: 4, marginBottom: 8 }}
        >
          {t('Verstanden')}
        </button>
      </div>
    </div>
  )
}
