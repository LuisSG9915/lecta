import { useCallback, useEffect, useRef, useState } from "react";
import Dialog from "../Dialog";
import Icon from "../Icon";
import { trackPlanEvent } from "../../lib/plan-events";
import {
  createAudioReviewRunner,
  speakWithBestVoice,
  stopBestVoice,
  type AudioReviewSnapshot,
  type AudioReviewWord,
} from "../../lib/audio-review";
import { isReviewDueWord } from "../../lib/fsrs-light";
import { loadNativeLanguage } from "../../lib/settings";
import { holdServiceWorkerReload } from "../../lib/sw-register";
import {
  mediaSessionReset,
  startSilentKeepAlive,
  syncMediaSession,
} from "../../lib/ttsMediaSession";
import type { TtsSnapshot } from "../../lib/ttsTypes";

export interface AudioReviewPlayerProps {
  words: AudioReviewWord[];
  onClose: () => void;
  /**
   * «Repaso activo»: califica una palabra vencida (true = la recordé → Good,
   * false = otra vez → Again). Sin él solo se escucha.
   */
  onGrade?: (key: string, recalled: boolean) => Promise<void>;
}

type Mode = "active" | "listen";

const PHASE_LABELS = {
  prompt: "Escucha la palabra…",
  pause: "Piensa el significado…",
  reveal: "Significado",
} as const;

export default function AudioReviewPlayer({ words, onClose, onGrade }: AudioReviewPlayerProps) {
  // Activo por defecto si hay algo vencido que calificar; si no, solo escuchar.
  const canGrade = Boolean(onGrade) && words.some((w) => isReviewDueWord(w));
  const [mode, setMode] = useState<Mode>(canGrade ? "active" : "listen");
  const modeRef = useRef(mode);
  // Palabra que espera calificación (la promesa la resuelve el botón o el auricular).
  const [awaiting, setAwaiting] = useState<AudioReviewWord | null>(null);
  const resolveGradeRef = useRef<(() => void) | null>(null);
  const [graded, setGraded] = useState(0);
  const [snap, setSnap] = useState<AudioReviewSnapshot>({
    status: words.length > 0 ? "playing" : "done",
    index: 0,
    total: words.length,
    phase: "prompt",
    currentWord: words[0] ?? null,
  });
  const [revealedManually, setRevealedManually] = useState(false);

  const runnerRef = useRef<ReturnType<typeof createAudioReviewRunner> | null>(null);

  useEffect(() => {
    const runner = createAudioReviewRunner(words, {
      speak: speakWithBestVoice,
      stop: stopBestVoice,
      glossLanguage: loadNativeLanguage(),
      awaitGrade: (word) => {
        if (modeRef.current !== "active" || !isReviewDueWord(word)) return null;
        return new Promise<void>((resolve) => {
          resolveGradeRef.current = () => {
            resolveGradeRef.current = null;
            setAwaiting(null);
            resolve();
          };
          setAwaiting(word);
        });
      },
      onChange: (next) => {
        setSnap(next);
        if (next.phase === "prompt") {
          setRevealedManually(false);
          // Saltar, retroceder o reanudar empieza otra palabra: la espera
          // anterior se suelta sin calificar.
          resolveGradeRef.current?.();
        }
      },
    });
    runnerRef.current = runner;
    if (words.length > 0) trackPlanEvent("app:audio-review");
    void runner.start(0).catch(() => undefined);
    return () => {
      runner.stop();
      resolveGradeRef.current?.();
      runnerRef.current = null;
    };
  }, [words]);

  const grade = useCallback(
    async (recalled: boolean) => {
      const word = awaiting;
      if (!word || !onGrade) return;
      await onGrade(word.key, recalled).catch(() => undefined);
      setGraded((n) => n + 1);
      resolveGradeRef.current?.();
    },
    [awaiting, onGrade],
  );

  // Pantalla bloqueada y auriculares: siguiente = «La recordé», anterior =
  // «Otra vez» mientras espera calificación; si no, pasan de palabra.
  // Chrome Android solo muestra los controles con un medio sonando.
  useEffect(() => {
    startSilentKeepAlive();
    return () => mediaSessionReset();
  }, []);
  // Un deploy durante el repaso no lo corta: la recarga espera al cierre.
  useEffect(() => holdServiceWorkerReload(), []);
  useEffect(() => {
    if (snap.status === "done") {
      mediaSessionReset();
      return;
    }
    syncMediaSession(
      { status: snap.status === "paused" ? "paused" : "speaking" } as TtsSnapshot,
      { title: "Repaso en audio", chapter: snap.currentWord?.form ?? null, artwork: "/icons/icon-512.png" },
      {
        play: () => void runnerRef.current?.resume(),
        pause: () => runnerRef.current?.pause(),
        next: () => (awaiting ? void grade(true) : void runnerRef.current?.next()),
        prev: () => (awaiting ? void grade(false) : void runnerRef.current?.prev()),
        stop: () => {
          runnerRef.current?.stop();
          onClose();
        },
      },
    );
  }, [snap, awaiting, grade, onClose]);

  const changeMode = (next: Mode) => {
    modeRef.current = next;
    setMode(next);
    // Al pasar a «Solo escuchar» la palabra que esperaba sigue sin calificar.
    if (next === "listen") resolveGradeRef.current?.();
  };

  const handleClose = () => {
    runnerRef.current?.stop();
    resolveGradeRef.current?.();
    onClose();
  };

  const word = snap.currentWord;
  const showMeaning = snap.phase === "reveal" || revealedManually;

  return (
    <Dialog label="Repaso en audio" onClose={handleClose}>
      <div className="sheet-head">
        <strong className="sheet-title">Repaso en audio</strong>
        <button
          type="button"
          className="btn--quiet"
          onClick={handleClose}
          aria-label="Cerrar repaso en audio"
          data-autofocus
        >
          Cerrar
        </button>
      </div>

      {canGrade ? (
        <div className="segmented segmented--fill" role="group" aria-label="Modo del repaso en audio">
          {(
            [
              ["active", "Repaso activo"],
              ["listen", "Solo escuchar"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-active={mode === id || undefined}
              aria-pressed={mode === id}
              onClick={() => changeMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {snap.status === "done" || !word ? (
        <div className="shelf-options-section">
          <p className="meta">
            Repaso en audio terminado.
            {graded > 0 ? ` Calificaste ${graded} ${graded === 1 ? "palabra" : "palabras"}.` : ""}
          </p>
          <div style={{ display: "flex", gap: "var(--s-2)", marginTop: "var(--s-3)" }}>
            <button
              type="button"
              className="btn btn--primary"
              style={{ minHeight: "44px" }}
              onClick={() => void runnerRef.current?.start(0)}
            >
              Volver a escuchar
            </button>
            <button
              type="button"
              className="btn"
              style={{ minHeight: "44px" }}
              onClick={handleClose}
            >
              Cerrar
            </button>
          </div>
        </div>
      ) : (
        <div className="shelf-options-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "var(--s-2)" }}>
            <span className="meta">
              {snap.index + 1} de {snap.total}
            </span>
            <span className="meta">{PHASE_LABELS[snap.phase]}</span>
          </div>

          <p
            lang={word.language || "es"}
            style={{ fontSize: "var(--fs-xl)", fontWeight: 600, margin: "var(--s-3) 0 var(--s-2)" }}
          >
            {word.form}
          </p>

          {word.context ? (
            <p className="meta" lang={word.language || "es"} style={{ marginBottom: "var(--s-3)" }}>
              «{word.context}»
            </p>
          ) : null}

          {showMeaning && word.meaning ? (
            <p style={{ marginBottom: "var(--s-3)" }}>
              <strong>Significado:</strong> {word.meaning}
            </p>
          ) : word.meaning ? (
            <div style={{ marginBottom: "var(--s-3)" }}>
              <button
                type="button"
                className="btn--quiet"
                onClick={() => setRevealedManually(true)}
              >
                Mostrar significado
              </button>
            </div>
          ) : null}

          {awaiting && awaiting.key === word.key ? (
            <div className="audio-review-grade" role="group" aria-label="¿La recordaste?">
              <button type="button" className="btn btn--primary" onClick={() => void grade(true)}>
                La recordé
              </button>
              <button type="button" className="btn" onClick={() => void grade(false)}>
                Otra vez
              </button>
            </div>
          ) : null}

          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)" }}>
            <button
              type="button"
              className="btn"
              style={{ minHeight: "44px", minWidth: "44px" }}
              disabled={snap.index === 0}
              onClick={() => void runnerRef.current?.prev()}
              aria-label="Palabra anterior"
            >
              <Icon name="skip-back" size={16} /> Anterior
            </button>
            {snap.status === "paused" ? (
              <button
                type="button"
                className="btn btn--primary"
                style={{ minHeight: "44px", minWidth: "44px" }}
                onClick={() => void runnerRef.current?.resume()}
              >
                <Icon name="play" size={16} /> Reanudar
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                style={{ minHeight: "44px", minWidth: "44px" }}
                onClick={() => runnerRef.current?.pause()}
              >
                <Icon name="pause" size={16} /> Pausar
              </button>
            )}
            <button
              type="button"
              className="btn"
              style={{ minHeight: "44px", minWidth: "44px" }}
              onClick={() => void runnerRef.current?.next()}
              aria-label="Siguiente palabra"
            >
              Siguiente <Icon name="skip-forward" size={16} />
            </button>
            <button
              type="button"
              className="btn--quiet"
              style={{ minHeight: "44px" }}
              onClick={handleClose}
            >
              Detener
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
