import { useState, useMemo, useRef, useEffect } from "react";
import ScoreInputModal from "../components/ScoreInputModal";
import FriendCodeDialog from "../components/FriendCodeDialog";
import PlayerLinkButtons from "../components/PlayerLinkButtons";
import RecentPlayersPicker from "../components/RecentPlayersPicker";
import { useAuth } from "../auth/AuthContext";
import { finalizeIdentities } from "../auth/identity";
import { calculateUpperBalance, calculateTotal } from "../logic/calculator";
import {
  CATEGORIES as CATS_NORMAL,
  PLAYABLE_INDICES,
  formatCell,
  isStruck,
  nextCellState,
} from "../logic/kniffel";
import { armStrike } from "../lib/strike";
import { EXTREM_BLOCKS, useBonusWatch } from "../lib/bonus";
import { cancelCellEvent } from "../lib/pendingCell";
import { showToast } from "../lib/toast";
import { openGuide } from "../lib/guide";
import { useArmedCell } from "../lib/useArmedCell";
import { useScoresHistory } from "../lib/useScoresHistory";
import { saveGame, toParticipants } from "../storage";
import { useRatingPreview } from "../lib/useRatingPreview";
import RatingDelta from "../components/RatingDelta";
import { useShowTotals, showsRow } from "../lib/liveTotals";
import { t } from "../i18n";

function refreshTotals(playerScores) {
  const now = Date.now();
  return {
    ...playerScores,
    6: { value: calculateUpperBalance(playerScores), timestamp: now },
    14: { value: calculateTotal(playerScores), timestamp: now },
  };
}

// Welche Zellen eines Blocks angetippt werden dürfen.
//
// direction 'down' / 'up' erzwingen die Reihenfolge, 'free' lässt alles zu.
// Editierbar ist neben der nächsten freien Zelle immer auch die ZULETZT
// gefüllte: seit die Zellen durchgeklickt werden, wäre eine Zelle sonst nach
// dem ersten Tap ("0 Würfel") sofort gesperrt und nicht mehr korrigierbar.
function blockAccess(playerScores, direction) {
  if (direction === "free") {
    return { next: null, editable: new Set(PLAYABLE_INDICES) };
  }
  const order =
    direction === "up" ? [...PLAYABLE_INDICES].reverse() : PLAYABLE_INDICES;

  const pos = order.findIndex((ci) => !playerScores[ci]);
  const editable = new Set();
  if (pos === -1) {
    // Block voll — nur die zuletzt gefüllte Zelle bleibt korrigierbar.
    editable.add(order[order.length - 1]);
    return { next: null, editable };
  }
  editable.add(order[pos]);
  if (pos > 0) editable.add(order[pos - 1]);
  return { next: order[pos], editable };
}

function BlockColumn({
  label,
  categories,
  playerScores,
  access,
  onTap,
  pIdx,
  armedIdx = null,
  isTurn = false,
}) {
  const showTotals = useShowTotals();
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minWidth: 80,
        borderLeft: "1px solid var(--sheet-rule)",
      }}
    >
      <div className="sheet-head" style={{ height: 36, fontSize: 11 }}>
        {label}
      </div>
      {categories.map((cat, i) => {
        const realIdx = CATS_NORMAL.indexOf(cat);
        const entry = playerScores[realIdx];
        const isAuto = realIdx === 6 || realIdx === 14;
        if (!showsRow(showTotals, realIdx)) return null;
        const isNext = realIdx === access.next;
        // Nächste Zelle des Spielers, der dran ist: kräftig in Cyan. Bei den
        // anderen bleibt sie dezent lila, sonst leuchtet der ganze Block.
        const isTurnCell = isTurn && isNext;
        const isClickable = !isAuto && access.editable.has(realIdx);
        // Einmal angetippt, ein zweiter Tap ändert erst (lib/useArmedCell.js).
        const isArmed = realIdx === armedIdx;

        return (
          <div
            key={i}
            onClick={isClickable ? () => onTap(pIdx, realIdx) : undefined}
            style={{
              position: "relative",
              outline: isArmed ? "2px solid var(--armed)" : "none",
              outlineOffset: "-3px",
              flex: 1,
              minHeight: 40, // ← NEU: muss mit cat-cell Höhe übereinstimmen
              height: 40, // ← NEU
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 13,
              fontVariantNumeric: "tabular-nums",
              // Scharf (Fehltipp-Schutz) und "hier geht es weiter" brauchen
              // zwei Farben. Koralle warnt, Lila weist.
              color: isTurnCell && !isArmed
                ? "var(--turn-ink)"
                : isNext
                  ? "var(--sheet-accent)"
                  : "var(--sheet-ink)",
              background: isArmed
                ? "rgba(255,138,101,0.22)"
                : isTurnCell
                  ? "var(--turn)"
                  : isNext
                  ? "rgba(var(--primary-rgb),0.14)"
                  : isAuto
                    ? "var(--sheet-sum)"
                    : "var(--cell-fill)",
              borderBottom: "1px solid var(--sheet-rule)",
              cursor: isClickable ? "pointer" : "default",
              fontWeight: isAuto || isTurnCell ? "bold" : "normal",
              opacity: entry ? 1 : isNext ? 1 : 0.3,
              WebkitTapHighlightColor: "transparent",
              boxSizing: "border-box", // ← NEU
            }}
          >
            {isAuto
              ? entry
                ? entry.value
                : ""
              : entry
                ? formatCell(realIdx, entry)
                : isNext
                  ? "→"
                  : ""}
          </div>
        );
      })}
    </div>
  );
}

export default function KniffelExtrem({ onExit }) {
  const showTotals = useShowTotals();
  const { profile } = useAuth();
  const [phase, setPhase] = useState("setup");
  const [showResult, setShowResult] = useState(false); // ← NEU: trennt phase von Anzeige
  const [players, setPlayers] = useState([]);
  const [identities, setIdentities] = useState([]);
  const [pending, setPending] = useState(null); // vorgemerkter Account
  const [friendDialog, setFriendDialog] = useState(false);
  const [newName, setNewName] = useState("");
  // Punktestand samt Verlauf für den Rückgängig-Knopf (lib/useScoresHistory.js).
  const { scores, setScores, undo, canUndo } = useScoresHistory({});

  // Bonus-Animation, einmal je Block-Spalte (siehe lib/bonus.js).
  useBonusWatch(
    players.flatMap((name, pIdx) =>
      EXTREM_BLOCKS.map(([block, label]) => ({
        key: `${pIdx}:${name}:${block}`,
        scores: scores[pIdx]?.[block],
        playerName: name,
        label,
      })),
    ),
  );
  const [modal, setModal] = useState(null);
  const [restartDialog, setRestartDialog] = useState(false);
  const [saving, setSaving] = useState(false); // sperrt die Speichern-Buttons
  // Fehltipp-Schutz für schon gefüllte Zellen (siehe lib/useArmedCell.js).
  const { armed, requestEdit, disarm } = useArmedCell();

  // --- Wer ist dran? ---------------------------------------------------------
  // Ein neu gefüllter Eintrag ist ein Zug: danach ist der nächste Spieler dran,
  // und das Blatt scrollt zu dessen Spalte. Korrekturen schalten nicht weiter.
  // Beim Durchklicken (z. B. FH: Punkte → gestrichen → leer) wartet der Wechsel
  // kurz, sonst wäre die Spalte schon weg, bevor man fertig getippt hat.
  const [turn, setTurn] = useState(0);
  const advanceTimer = useRef(null);
  const advanceFor = useRef(null); // pIdx, dessen Zug gerade "auslaufen" darf
  const gameAreaRef = useRef(null);
  const columnRefs = useRef([]);

  function cancelAdvance() {
    clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
    advanceFor.current = null;
  }

  function scheduleAdvance(pIdx, delay) {
    cancelAdvance();
    advanceFor.current = pIdx;
    advanceTimer.current = setTimeout(() => {
      advanceTimer.current = null;
      advanceFor.current = null;
      setTurn(players.length ? (pIdx + 1) % players.length : 0);
    }, delay);
  }

  useEffect(() => () => clearTimeout(advanceTimer.current), []);

  // Spalte des Spielers, der dran ist, neben die Kategorie-Spalte holen.
  useEffect(() => {
    if (phase !== "game") return;
    const area = gameAreaRef.current;
    const col = columnRefs.current[turn];
    if (!area || !col) return;
    const catWidth = area.querySelector(".categories-column")?.offsetWidth ?? 0;
    const delta =
      col.getBoundingClientRect().left - area.getBoundingClientRect().left - catWidth;
    if (Math.abs(delta) > 2) area.scrollBy({ left: delta, behavior: "smooth" });
  }, [turn, phase]);

  function handleUndo() {
    cancelAdvance();
    disarm();
    undo();
  }

  // armed ist "<pIdx>:<block>:<cIdx>" — die Spalte will nur ihren eigenen Index.
  function armedFor(pIdx, block) {
    if (!armed) return null;
    const [p, b, c] = armed.split(":");
    return Number(p) === pIdx && b === block ? Number(c) : null;
  }

  // Vorschau aufs Rating für den Auswertungs-Screen. Steht hier oben, weil
  // darunter die frühen Returns je Phase beginnen — Hooks müssen in jedem
  // Render laufen. Geladen wird erst, wenn die Auswertung offen ist.
  const resultParticipants = useMemo(
    () => (showResult ? toParticipants(buildGamePayload()) : []),
    // Absichtlich die EINGABEN von buildGamePayload() als Abhängigkeiten und
    // nicht die Funktion selbst — die wird bei jedem Render neu angelegt.
    [showResult, players, identities, scores, profile],
  );
  const { rows: ratingRows } = useRatingPreview(resultParticipants, {
    active: showResult,
    mode: "extrem",
  });

  // Leere Blöcke für eine Runde — beim Anlegen eines Spielers und bei der
  // Revanche dieselbe Form.
  const emptyBlocks = () => ({ topDown: {}, bottomUp: {}, normal: {} });

  // Spieler gehören nicht zum Rückgängig-Verlauf, die Spalte wird aber in alle
  // gemerkten Stände nachgetragen ('all').
  function addPlayerNamed(rawName, account) {
    const name = rawName.trim();
    if (!name) return;
    const idx = players.length;
    setPlayers((prev) => [...prev, name]);
    setIdentities((prev) => [...prev, account?.id ?? null]);
    setScores((prev) => ({ ...prev, [idx]: emptyBlocks() }), "all");
    setNewName("");
    setPending(null);
  }

  function addPlayer() {
    addPlayerNamed(newName, pending);
  }

  // Ein Vorschlag (Ich / Freund / Code / "schon gespielt") wird direkt
  // hinzugefügt. Nur ein echter Account wird verknüpft.
  function prefill(p) {
    addPlayerNamed(p.display_name, p.id ? p : null);
  }

  function updateScore(pIdx, block, cIdx, value, isKniffel = false) {
    if (!scores[pIdx]?.[block]?.[cIdx]) scheduleAdvance(pIdx, 400);
    setScores((prev) => {
      const blockScores = {
        ...prev[pIdx][block],
        [cIdx]: { value, timestamp: Date.now(), isKniffel },
      };
      return {
        ...prev,
        [pIdx]: { ...prev[pIdx], [block]: refreshTotals(blockScores) },
      };
    });
    setModal(null);
  }

  // Tap auf eine Zelle: durchklicken oder Sheet öffnen. Wie im Normal-Modus,
  // nur mit dem Block als zusätzlicher Ebene.
  function handleTap(pIdx, block, cIdx) {
    const prev = scores[pIdx][block][cIdx];
    const step = nextCellState(cIdx, prev);
    if (!step) return;
    if (step.kind === "sheet") {
      disarm();
      setModal({ pIdx, cIdx, block });
      return;
    }
    if (!requestEdit(`${pIdx}:${block}:${cIdx}`, !!prev)) {
      showToast({ text: t("Nochmal tippen zum Ändern") });
      return;
    }
    // Außerhalb des Updaters, sonst feuert die Streich-Animation im StrictMode
    // doppelt.
    const cellKey = `${pIdx}:${block}:${cIdx}`;
    if (step.kind !== "set") {
      // Wieder geleert -> doch kein Zug
      if (advanceFor.current === pIdx) cancelAdvance();
    } else if (!prev || advanceFor.current === pIdx) {
      scheduleAdvance(pIdx, 1500);
    }
    if (step.kind === "set" && isStruck(cIdx, step.entry)) {
      armStrike(cellKey, {
        cIdx,
        category: CATS_NORMAL[cIdx],
        playerName: players[pIdx],
      });
    } else {
      cancelCellEvent(cellKey);
    }
    setScores((cur) => {
      const blockScores = { ...cur[pIdx][block] };
      if (step.kind === "set") blockScores[cIdx] = step.entry;
      else delete blockScores[cIdx];
      return {
        ...cur,
        [pIdx]: { ...cur[pIdx], [block]: refreshTotals(blockScores) },
      };
    });
  }

  function removeScore(pIdx, block, cIdx) {
    if (advanceFor.current === pIdx) cancelAdvance();
    setScores((prev) => {
      const blockScores = { ...prev[pIdx][block] };
      delete blockScores[cIdx];
      return {
        ...prev,
        [pIdx]: { ...prev[pIdx], [block]: refreshTotals(blockScores) },
      };
    });
    setModal(null);
  }

  function getTotal(pIdx) {
    const s = scores[pIdx];
    if (!s) return 0;
    return (
      (s.topDown[14]?.value ?? 0) +
      (s.bottomUp[14]?.value ?? 0) +
      (s.normal[14]?.value ?? 0)
    );
  }

  // Nur Auswertung zeigen — noch NICHT speichern
  function openResult() {
    setShowResult(true);
  }

  function buildGamePayload() {
    const totals = players.map((_, pIdx) => getTotal(pIdx));
    const max = Math.max(...totals);
    const kniffelCounts = players.map((_, pIdx) => {
      const s = scores[pIdx];
      return ["topDown", "bottomUp", "normal"].reduce(
        (sum, block) =>
          sum + Object.values(s[block] || {}).filter((e) => e.isKniffel).length,
        0,
      );
    });
    // Die drei Blöcke je Spieler für die Kategorie-Statistik (Ø Chance usw.),
    // ohne die abgeleiteten Summen.
    const cells = players.map((_, pIdx) => {
      const s = scores[pIdx] || {};
      return Object.fromEntries(
        ["topDown", "bottomUp", "normal"].map((block) => [
          block,
          Object.fromEntries(
            PLAYABLE_INDICES.filter((ci) => s[block]?.[ci]).map((ci) => [
              ci,
              { value: s[block][ci].value, isKniffel: !!s[block][ci].isKniffel },
            ]),
          ),
        ]),
      );
    });
    return {
      mode: "extrem",
      players,
      identities: finalizeIdentities(players, identities, profile),
      finalScores: totals,
      isWinners: totals.map((t) => t === max),
      kniffelCounts,
      cells,
    };
  }

  // Speichern + beenden
  async function handleSaveAndExit() {
    if (saving) return;
    setSaving(true);
    try {
      await saveGame(buildGamePayload());
      onExit();
    } finally {
      setSaving(false);
    }
  }

  // Revanche: speichert das beendete Spiel und startet dieselbe Runde neu —
  // Spieler und verknüpfte Accounts bleiben, nur die drei Blöcke werden leer.
  async function handleRepeat() {
    if (saving) return;
    setSaving(true);
    try {
      await saveGame(buildGamePayload());
      setScores(
        Object.fromEntries(players.map((_, i) => [i, emptyBlocks()])),
        "reset",
      );
      cancelAdvance();
      setTurn(0);
      setShowResult(false);
    } finally {
      setSaving(false);
    }
  }

  function handleRestart() {
    setPlayers([]);
    setIdentities([]);
    setScores({}, "reset");
    cancelAdvance();
    setTurn(0);
    setPhase("setup");
    setShowResult(false);
    setRestartDialog(false);
  }

  // Setup
  if (phase === "setup")
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          padding: 24,
          gap: 16,
          // Spielerliste + Vorschläge können den Screen überlaufen lassen —
          // ohne Scroll wäre "Spieler hinzufügen" am Handy nicht erreichbar.
          overflowY: "auto",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            onClick={onExit}
            style={{
              background: "none",
              border: "none",
              color: "white",
              fontSize: 20,
              cursor: "pointer",
            }}
          >
            ←
          </button>
          <div
            style={{
              color: "var(--lilac)",
              fontWeight: "bold",
              fontSize: 20,
              letterSpacing: 3,
            }}
          >
            🔥 {t("KNIFFEL EXTREM")}
          </div>
        </div>
        <div style={{ color: "var(--text-dim)", fontSize: 13 }}>
          {t("Drei Blöcke gleichzeitig — von oben, von unten, normal.")}
        </div>

        {players.map((name, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              justifyContent: "space-between",
              color: "white",
              background: "var(--card-bg)",
              borderRadius: 'var(--radius-sm)',
              padding: "10px 14px",
            }}
          >
            <span>{name}</span>
            {identities[i] && (
              <span
                title={t("Verknüpfter Account — bekommt das Spiel auf die eigene Statistik")}
                style={{ color: "var(--lilac)" }}
              >
                ☁
              </span>
            )}
          </div>
        ))}

        <input
          className="dialog-input"
          placeholder={t("Name...")}
          value={newName}
          onChange={(e) => {
            setNewName(e.target.value);
            setPending(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && addPlayer()}
          autoFocus
        />

        <RecentPlayersPicker
          query={newName}
          takenNames={players}
          takenIds={identities}
          onPick={prefill}
        />

        <PlayerLinkButtons
          profile={profile}
          identities={identities}
          onPrefill={prefill}
          onFriend={() => setFriendDialog(true)}
        />

        <button className="btn-outline" onClick={addPlayer}>
          {pending
            ? `${t('„{name}" hinzufügen', { name: pending.display_name })} ☁`
            : t("Spieler hinzufügen")}
        </button>

        {friendDialog && (
          <FriendCodeDialog
            takenIds={identities.filter(Boolean)}
            onClose={() => setFriendDialog(false)}
            onResolve={prefill}
          />
        )}

        {players.length >= 1 && (
          <button
            className="btn-primary"
            style={{ marginTop: "auto" }}
            onClick={() => setPhase("game")}
          >
            {t("SPIEL STARTEN")} →
          </button>
        )}
      </div>
    );

  // Auswertungs-Screen — gleicher Flow wie normales Spiel
  if (showResult) {
    // pIdx mitführen: die Liste wird nach Punkten sortiert, die Rating-Zeilen
    // liegen aber in der Reihenfolge der Spieler.
    const results = players
      .map((name, pIdx) => ({ name, pIdx, total: getTotal(pIdx) }))
      .sort((a, b) => b.total - a.total);

    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
        }}
      >
        <div style={{ fontSize: 48 }}>🔥</div>
        <div
          style={{
            color: "var(--lilac)",
            fontWeight: "bold",
            fontSize: 22,
            letterSpacing: 3,
          }}
        >
          {t("AUSWERTUNG")}
        </div>

        {results.map((r, i) => (
          <div
            key={i}
            style={{
              width: "100%",
              maxWidth: 340,
              background:
                i === 0 ? "rgba(var(--primary-rgb),0.3)" : "var(--surface)",
              border:
                i === 0
                  ? "2px solid var(--lilac)"
                  : "1px solid var(--glass-border)",
              borderRadius: "var(--radius-md)",
              padding: "14px 18px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div style={{ color: "white", fontWeight: "bold" }}>
                {i === 0 ? "🏆 " : i === 1 ? "🥈 " : "🥉 "}
                {r.name}
              </div>
              <div
                style={{ color: "var(--lilac)", fontWeight: "bold", fontSize: 18 }}
              >
                {r.total}
              </div>
            </div>
            {ratingRows[r.pIdx] && (
              <RatingDelta {...ratingRows[r.pIdx]} index={i} />
            )}
          </div>
        ))}

        <div
          style={{
            color: "var(--text-faint)",
            fontSize: 12,
            marginTop: 4,
          }}
        >
          {t("Fehler eingetragen?")}
        </div>

        <div
          style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          {/* Zurück zum Spiel ohne zu speichern */}
          <button className="btn-outline" onClick={() => setShowResult(false)}>
            ✏️ {t("Korrektur")}
          </button>
          {/* Nochmal — speichert und startet dieselbe Runde neu */}
          <button
            className="btn-outline"
            onClick={handleRepeat}
            disabled={saving}
          >
            🔁 {t("Nochmal")}
          </button>
          {/* Speichern + Menü */}
          <button
            className="btn-primary"
            onClick={handleSaveAndExit}
            disabled={saving}
          >
            {t("Weiter")} →
          </button>
        </div>
      </div>
    );
  }

  // Game Phase
  // Zeilen, in denen der Spieler am Zug als Nächstes einträgt (↓ und ↑).
  const turnScores = scores[turn];
  const turnRows = new Set(
    turnScores
      ? [
          blockAccess(turnScores.topDown, "down").next,
          blockAccess(turnScores.bottomUp, "up").next,
        ].filter((ci) => ci != null)
      : [],
  );

  return (
    <div className="app">
      <div className="app-bar" style={{ fontSize: 14 }}>
        <button
          onClick={() => setRestartDialog(true)}
          style={{
            background: "none",
            border: "none",
            color: "white",
            fontSize: 18,
            cursor: "pointer",
            padding: "0 8px",
          }}
        >
          ←
        </button>
        🔥 {t("EXTREM")}
        <button
          onClick={openGuide}
          aria-label={t("Anleitung")}
          style={{
            background: "none",
            border: "none",
            color: "var(--text-soft)",
            fontSize: 17,
            cursor: "pointer",
            width: 40,
          }}
        >
          ?
        </button>
      </div>

      <div className="game-area" ref={gameAreaRef}>
        <div className="categories-column">
          {/* zwei Kopfzeilen (36+36) — passend zu Spielername + Block-Label (↓ ↑ ~) */}
          <div
            style={{
              height: 36,
              flexShrink: 0,
              border: "1px solid var(--sheet-rule)",
              borderBottom: "none",
            }}
          />
          <div
            style={{
              height: 36,
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1px solid var(--sheet-rule)",
              color: "var(--sheet-ink-dim)",
              fontSize: 13,
              letterSpacing: 0.5,
            }}
          >
            {t("KAT")}
          </div>
          {CATS_NORMAL.map((cat, i) =>
            showsRow(showTotals, i) ? (
              <div
                key={i}
                className={`cat-cell${turnRows.has(i) ? " is-turn-row" : ""}`}
                style={{ flex: "none" }}
              >
                {t(cat)}
              </div>
            ) : null,
          )}
        </div>

        <div className="players-area">
          {players.map((name, pIdx) => {
            const s = scores[pIdx];
            const isTurn = pIdx === turn;
            const accessTD = blockAccess(s.topDown, "down");
            const accessBU = blockAccess(s.bottomUp, "up");
            const accessFree = blockAccess(s.normal, "free");

            return (
              <div
                key={pIdx}
                ref={(el) => (columnRefs.current[pIdx] = el)}
                style={{ display: "flex", flexDirection: "column" }}
              >
                {/* Antippen setzt den Zug von Hand (falls mal jemand aussetzt) */}
                <div
                  className={`sheet-head${isTurn ? " is-turn" : ""}`}
                  style={{ height: 36, fontSize: 12, cursor: "pointer" }}
                  onClick={() => {
                    cancelAdvance();
                    setTurn(pIdx);
                  }}
                >
                  {isTurn ? "▶ " : ""}
                  {name}
                  {showTotals.lower ? ` · ${getTotal(pIdx)}` : ""}
                </div>
                <div style={{ display: "flex" }}>
                  <BlockColumn
                    label="↓"
                    pIdx={pIdx}
                    categories={CATS_NORMAL}
                    playerScores={s.topDown}
                    access={accessTD}
                    onTap={(p, c) => handleTap(p, "topDown", c)}
                    armedIdx={armedFor(pIdx, "topDown")}
                    isTurn={isTurn}
                  />
                  <BlockColumn
                    label="↑"
                    pIdx={pIdx}
                    categories={CATS_NORMAL}
                    playerScores={s.bottomUp}
                    access={accessBU}
                    onTap={(p, c) => handleTap(p, "bottomUp", c)}
                    armedIdx={armedFor(pIdx, "bottomUp")}
                    isTurn={isTurn}
                  />
                  <BlockColumn
                    label="~"
                    pIdx={pIdx}
                    categories={CATS_NORMAL}
                    playerScores={s.normal}
                    access={accessFree}
                    onTap={(p, c) => handleTap(p, "normal", c)}
                    armedIdx={armedFor(pIdx, "normal")}
                    isTurn={isTurn}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="footer">
        <button className="btn-danger" onClick={() => setRestartDialog(true)}>
          {t("RESTART")}
        </button>
        <button
          className="btn-undo"
          onClick={handleUndo}
          disabled={!canUndo}
          aria-label={t("Letzten Eintrag rückgängig machen")}
        >
          ↶
        </button>
        <button className="btn-primary" onClick={openResult}>
          {t("AUSWERTEN")} →
        </button>
      </div>

      {modal && (
        <ScoreInputModal
          pIdx={modal.pIdx}
          cIdx={modal.cIdx}
          categories={CATS_NORMAL}
          playerName={players[modal.pIdx]}
          entry={scores[modal.pIdx][modal.block][modal.cIdx]}
          onClose={() => setModal(null)}
          onSave={(val, isKniffel) =>
            updateScore(modal.pIdx, modal.block, modal.cIdx, val, isKniffel)
          }
          onDelete={() => removeScore(modal.pIdx, modal.block, modal.cIdx)}
        />
      )}

      {restartDialog && (
        <div
          className="dialog-overlay"
          onClick={(e) =>
            e.target === e.currentTarget && setRestartDialog(false)
          }
        >
          <div className="dialog">
            <div className="dialog-title">{t("Abbrechen?")}</div>
            <div className="dialog-actions">
              <button
                className="btn-outline"
                onClick={() => setRestartDialog(false)}
              >
                {t("Weiter spielen")}
              </button>
              <button className="btn-danger" onClick={handleRestart}>
                {t("Beenden")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
