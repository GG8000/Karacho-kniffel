import { useState, useRef, useMemo } from "react";
import PlayerColumn from "../components/PlayerColumn";
import ScoreInputModal from "../components/ScoreInputModal";
import FriendCodeDialog from "../components/FriendCodeDialog";
import PlayerLinkButtons from "../components/PlayerLinkButtons";
import RecentPlayersPicker from "../components/RecentPlayersPicker";
import { useAuth } from "../auth/AuthContext";
import { finalizeIdentities } from "../auth/identity";
import { calculateUpperBalance, calculateTotal } from "../logic/calculator";
import { CATEGORIES, isStruck, nextCellState } from "../logic/kniffel";
import { armStrike } from "../lib/strike";
import { useBonusWatch } from "../lib/bonus";
import { cancelCellEvent } from "../lib/pendingCell";
import { showToast } from "../lib/toast";
import { openGuide } from "../lib/guide";
import { useArmedCell } from "../lib/useArmedCell";
import { useScoresHistory } from "../lib/useScoresHistory";
import { saveGame, toParticipants } from "../storage";
import { useRatingPreview } from "../lib/useRatingPreview";
import RatingDelta from "../components/RatingDelta";
import { useShowTotals, TOTAL_ROWS } from "../lib/liveTotals";
import { t } from "../i18n";

function refreshTotals(playerScores) {
  const now = Date.now();
  return {
    ...playerScores,
    6: { value: calculateUpperBalance(playerScores), timestamp: now },
    14: { value: calculateTotal(playerScores), timestamp: now },
  };
}

export default function LuckyScoreGame({ onExit }) {
  const showTotals = useShowTotals();
  const { profile } = useAuth();
  const [phase, setPhase] = useState("setup"); // setup | game | result
  const [players, setPlayers] = useState([]);
  const [identities, setIdentities] = useState([]);
  const [pending, setPending] = useState(null); // vorgemerkter Account
  const [friendDialog, setFriendDialog] = useState(false);
  const [predictions, setPredictions] = useState({});
  // Punktestand samt Verlauf für den Rückgängig-Knopf (lib/useScoresHistory.js).
  const { scores, setScores, undo, canUndo } = useScoresHistory({});

  // Bonus-Animation, einmal je Spalte (siehe lib/bonus.js).
  useBonusWatch(
    players.map((name, pIdx) => ({
      key: `${pIdx}:${name}`,
      scores: scores[pIdx],
      playerName: name,
    })),
  );
  const [modal, setModal] = useState(null);
  const [restartDialog, setRestartDialog] = useState(false);
  // Fehltipp-Schutz für schon gefüllte Zellen (siehe lib/useArmedCell.js).
  const { armed, requestEdit, disarm } = useArmedCell();

  function handleUndo() {
    disarm();
    undo();
  }

  // armed ist "<pIdx>:<cIdx>" — die Spalte will nur ihren eigenen Index.
  function armedFor(pIdx) {
    if (!armed) return null;
    const [p, c] = armed.split(":");
    return Number(p) === pIdx ? Number(c) : null;
  }

  const [newName, setNewName] = useState("");
  const [newPrediction, setNewPrediction] = useState("");
  const inputRef = useRef(null);

  // Vorschau aufs Rating für den Auswertungs-Screen. Steht hier oben, weil
  // darunter die frühen Returns je Phase beginnen — Hooks müssen in jedem
  // Render laufen. Geladen wird erst, wenn die Auswertung offen ist.
  const resultParticipants = useMemo(
    () => (phase === "result" ? toParticipants(buildGamePayload()) : []),
    // Absichtlich die EINGABEN von buildGamePayload() als Abhängigkeiten und
    // nicht die Funktion selbst — die wird bei jedem Render neu angelegt.
    [phase, players, identities, scores, predictions, profile],
  );
  const { rows: ratingRows } = useRatingPreview(resultParticipants, {
    active: phase === "result",
    mode: "lucky",
  });

  // Spieler gehören nicht zum Rückgängig-Verlauf, die Spalte wird aber in alle
  // gemerkten Stände nachgetragen ('all').
  function addPlayerNamed(rawName, account, pred) {
    const name = rawName.trim();
    if (!name || isNaN(pred)) return;
    const idx = players.length;
    setPlayers((prev) => [...prev, name]);
    setIdentities((prev) => [...prev, account?.id ?? null]);
    setPredictions((prev) => ({ ...prev, [idx]: pred }));
    setScores((prev) => ({ ...prev, [idx]: {} }), "all");
    setNewName("");
    setNewPrediction("");
    setPending(null);
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  function addPlayer() {
    addPlayerNamed(newName, pending, parseInt(newPrediction));
  }

  // Ein Vorschlag wird direkt hinzugefügt, sobald der Score-Tipp eingetragen
  // ist (ohne Tipp kann Lucky Score keinen Spieler anlegen) — sonst wird der
  // Name nur vorbelegt. Nur ein echter Account wird verknüpft.
  function prefill(p) {
    const pred = parseInt(newPrediction);
    if (isNaN(pred)) {
      setNewName(p.display_name);
      setPending(p.id ? p : null);
      return;
    }
    addPlayerNamed(p.display_name, p.id ? p : null, pred);
  }

  function updateScore(pIdx, cIdx, value, isKniffel = false) {
    setScores((prev) => {
      const playerScores = {
        ...prev[pIdx],
        [cIdx]: { value, timestamp: Date.now(), isKniffel },
      };
      return { ...prev, [pIdx]: refreshTotals(playerScores) };
    });
    setModal(null);
  }

  // Tap auf eine Zelle: durchklicken oder Sheet öffnen — wie im Normal-Modus,
  // inklusive Fehltipp-Schutz (siehe lib/useArmedCell.js).
  function handleTap(pIdx, cIdx) {
    const prev = scores[pIdx]?.[cIdx];
    const step = nextCellState(cIdx, prev);
    if (!step) return;
    if (step.kind === "sheet") {
      disarm();
      setModal({ pIdx, cIdx });
      return;
    }
    if (!requestEdit(`${pIdx}:${cIdx}`, !!prev)) {
      showToast({ text: t("Nochmal tippen zum Ändern") });
      return;
    }
    // Außerhalb des Updaters, sonst feuert die Streich-Animation im StrictMode
    // doppelt.
    const cellKey = `${pIdx}:${cIdx}`;
    if (step.kind === "set" && isStruck(cIdx, step.entry)) {
      armStrike(cellKey, {
        cIdx,
        category: CATEGORIES[cIdx],
        playerName: players[pIdx],
      });
    } else {
      cancelCellEvent(cellKey);
    }
    setScores((cur) => {
      const playerScores = { ...cur[pIdx] };
      if (step.kind === "set") playerScores[cIdx] = step.entry;
      else delete playerScores[cIdx];
      return { ...cur, [pIdx]: refreshTotals(playerScores) };
    });
  }

  function removeScore(pIdx, cIdx) {
    setScores((prev) => {
      const playerScores = { ...prev[pIdx] };
      delete playerScores[cIdx];
      return { ...prev, [pIdx]: refreshTotals(playerScores) };
    });
    setModal(null);
  }

  // Eine Quelle für das Speichern UND die Rating-Vorschau auf dem
  // Auswertungs-Screen — sonst driften Sieger und Punkte auseinander.
  function buildGamePayload() {
    const results = players.map((name, pIdx) => {
      const total = scores[pIdx]?.[14]?.value ?? 0;
      const diff = Math.abs(total - predictions[pIdx]);
      return { total, diff };
    });
    const minDiff = Math.min(...results.map((r) => r.diff));

    const kniffelCounts = players.map(
      (_, pIdx) =>
        Object.values(scores[pIdx] || {}).filter((e) => e.isKniffel).length,
    );

    return {
      mode: "lucky",
      players,
      identities: finalizeIdentities(players, identities, profile),
      finalScores: results.map((r) => r.total),
      // Gewinner ist hier, wer am nächsten am eigenen Tipp liegt
      isWinners: results.map((r) => r.diff === minDiff),
      kniffelCounts,
    };
  }

  // Einziger Speicherpfad: Auswertung ist nur Vorschau, gespeichert wird beim "Weiter"
  async function handleSaveAndExit() {
    await saveGame(buildGamePayload());
    onExit();
  }

  function handleRestart() {
    setPlayers([]);
    setIdentities([]);
    setPredictions({});
    setScores({}, "reset");
    setPhase("setup");
    setRestartDialog(false);
  }

  // Setup Phase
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
            🔮 LUCKY SCORE
          </div>
        </div>

        <div style={{ color: "var(--text-dim)", fontSize: 13 }}>
          {t("Jeder tippt seinen Score — wer am nächsten dran ist gewinnt.")}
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
            <span>
              {name}{" "}
              {identities[i] && (
                <span
                  title={t("Verknüpfter Account — bekommt das Spiel auf die eigene Statistik")}
                  style={{ color: "var(--lilac)" }}
                >
                  ☁
                </span>
              )}
            </span>
            <span style={{ color: "var(--lilac)", fontWeight: "bold" }}>
              {t("Tipp")}: {predictions[i]}
            </span>
          </div>
        ))}

        <input
          ref={inputRef}
          className="dialog-input"
          placeholder={t("Name...")}
          value={newName}
          onChange={(e) => {
            setNewName(e.target.value);
            setPending(null);
          }}
        />
        <input
          className="dialog-input"
          placeholder={t("Score-Tipp (z.B. 250)...")}
          type="number"
          value={newPrediction}
          onChange={(e) => setNewPrediction(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addPlayer()}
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

        {players.length >= 2 && (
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

  // Result Phase
  if (phase === "result") {
    // pIdx mitführen: die Liste wird nach Abweichung sortiert, die
    // Rating-Zeilen liegen aber in der Reihenfolge der Spieler.
    const results = players
      .map((name, pIdx) => {
        const total = scores[pIdx]?.[14]?.value ?? 0;
        const pred = predictions[pIdx];
        const diff = Math.abs(total - pred);
        return { name, pIdx, total, pred, diff };
      })
      .sort((a, b) => a.diff - b.diff);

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
        <div style={{ fontSize: 48 }}>🔮</div>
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
              gap: 4,
            }}
          >
            <div style={{ color: "white", fontWeight: "bold", fontSize: 16 }}>
              {i === 0 ? "🏆 " : i === 1 ? "🥈 " : "🥉 "}
              {r.name}
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13 }}>
              {t("Tipp")}: {r.pred} · {t("Erreicht")}: {r.total} · {t("Abweichung")}: {r.diff}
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

        <div style={{ display: "flex", gap: 12 }}>
          {/* Zurück zum Spiel ohne zu speichern */}
          <button className="btn-outline" onClick={() => setPhase("game")}>
            ✏️ {t("Korrektur")}
          </button>
          {/* Speichern + beenden */}
          <button className="btn-primary" onClick={handleSaveAndExit}>
            {t("Weiter")} →
          </button>
        </div>
      </div>
    );
  }

  // Game Phase
  return (
    <div className="app">
      <div className="app-bar">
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
        🔮 LUCKY SCORE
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

      <div className="game-area">
        <div className="categories-column">
          <div className="cat-header">{t("KAT")}</div>
          {CATEGORIES.map((cat, i) =>
            showTotals || !TOTAL_ROWS.has(i) ? (
              <div key={i} className="cat-cell">
                {t(cat)}
              </div>
            ) : null,
          )}
        </div>
        <div className="players-area">
          {players.map((name, pIdx) => (
            <PlayerColumn
              key={pIdx}
              pIdx={pIdx}
              name={`${name} (${predictions[pIdx]})`}
              categories={CATEGORIES}
              playerScores={scores[pIdx] || {}}
              onTap={handleTap}
              armedCIdx={armedFor(pIdx)}
            />
          ))}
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
        <button className="btn-primary" onClick={() => setPhase("result")}>
          {t("AUSWERTEN")} →
        </button>
      </div>

      {modal && (
        <ScoreInputModal
          pIdx={modal.pIdx}
          cIdx={modal.cIdx}
          categories={CATEGORIES}
          playerName={players[modal.pIdx]}
          entry={scores[modal.pIdx]?.[modal.cIdx]}
          onClose={() => setModal(null)}
          onSave={(val, isKniffel) =>
            updateScore(modal.pIdx, modal.cIdx, val, isKniffel)
          }
          onDelete={() => removeScore(modal.pIdx, modal.cIdx)}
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
