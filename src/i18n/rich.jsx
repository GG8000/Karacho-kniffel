import { t } from './index'

// Übersetzbarer Fließtext mit Auszeichnung: ein ganzer Absatz ist EIN Schlüssel
// in en.js, damit die Übersetzung den Satzbau frei wählen kann.
//   **fett**  und  [name]…[/name]  für eigene Auszeichnungen (marks[name] ist
//   eine Funktion (inhalt, key) => Element).
const BOLD = (s, key) => <b key={key}>{s}</b>

export function rich(text, params, { bold = BOLD, marks = {} } = {}) {
  if (typeof text !== 'string') return text
  const src = t(text, params)
  const re = /\*\*(.+?)\*\*|\[(\w+)\](.+?)\[\/\2\]/g
  const out = []
  let last = 0
  let m
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index))
    if (m[1] != null) out.push(bold(m[1], m.index))
    else if (marks[m[2]]) out.push(marks[m[2]](m[3], m.index))
    else out.push(m[3])
    last = re.lastIndex
  }
  if (last < src.length) out.push(src.slice(last))
  return out
}
