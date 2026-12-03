import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Dialog from "../Dialog";
import Icon from "../Icon";
import { trackPlanEvent } from "../../lib/plan-events";
import {
  AUDIO_REVIEW_DAILY_DOSE,
  createAudioReviewRunner,
  filterAudioReviewWords,
  pickPrimaryBook,
  speakWithBestVoice,
  stopBestVoice,
  type AudioReviewScope,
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
  /** Libro actual opcional para ofrecer el filtro «Libro actual». */
  currentBookHash?: string | null;
  currentBookTitle?: string;
}

type Mode = "active" | "flow" | "listen";

const PHASE_LABELS = {
  prompt: "Escucha la palabra…",
  pause: "Piensa el significado…",
  reveal: "Significado",
} as const;

export default function AudioReviewPlayer({
  words,
  onClose,
  onGrade,
  currentBookHash,
  currentBookTitle,
}: AudioReviewPlayerProps) {
  const primaryBook = useMemo(
    () => pickPrimaryBook(words, currentBookHash),
    [words, currentBookHash],
  );
  const bookWordCount = useMemo(
    () =>
      primaryBook
        ? words.filter((w) => w.bookHash === primaryBook.bookHash).length
        : 0,
    [words, primaryBook],
  );
  const hasDoseFilter = words.length > AUDIO_REVIEW_DAILY_DOSE;
  const hasBookFilter =
    bookWordCount > 0 && (Boolean(currentBookHash) || bookWordCount < words.length);
  const showScopeBar = hasDoseFilter || hasBookFilter;

  const [scope, setScope] = useState<AudioReviewScope>(() =>
    words.length > AUDIO_REVIEW_DAILY_DOSE ? "dose" : "all",
  );

  const activeWords = useMemo(
    () =>
      filterAudioReviewWords(words, scope, {
        bookHash: primaryBook?.bookHash ?? currentBookHash ?? null,
      }),
    [words, scope, primaryBook, currentBookHash],
  );

  // Activo por defecto si hay algo vencido que calificar; si no, escucha fluida continua.
  const canGrade = Boolean(onGrade) && activeWords.some((w) => isReviewDueWord(w));
  const [mode, setMode] = useState<Mode>(() => (canGrade ? "active" : "flow"));
  const effectiveMode: Mode =
    !canGrade && mode === "active"
      ? "flow"
      : canGrade && mode === "listen"
        ? "flow"
        : mode;
  const singleLanguageFlow = effectiveMode === "flow";
  const modeRef = useRef<Mode>(effectiveMode);
  useEffect(() => {
    modeRef.current = effectiveMode;
  }, [effectiveMode]);

  // Palabra que espera calificación (la promesa la resuelve el botón o el auricular).
  const [awaiting, setAwaiting] = useState<AudioReviewWord | null>(null);
  const resolveGradeRef = useRef<(() => void) | null>(null);
  const [graded, setGraded] = useState(0);
  const [snap, setSnap] = useState<AudioReviewSnapshot>({
    status: activeWords.length > 0 ? "playing" : "done",
    index: 0,
    total: activeWords.length,
    phase: "prompt",
    currentWord: activeWords[0] ?? null,
  });
  const [revealedManually, setRevealedManually] = useState(false);

  const runnerRef = useRef<ReturnType<typeof createAudioReviewRunner> | null>(null);

  useEffect(() => {
    const runner = createAudioReviewRunner(activeWords, {
      speak: speakWithBestVoice,
      stop: stopBestVoice,
      glossLanguage: loadNativeLanguage(),
      singleLanguageFlow,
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
    if (activeWords.length > 0) trackPlanEvent("app:audio-review");
    void runner.start(0).catch(() => undefined);
    return () => {
      runner.stop();
      resolveGradeRef.current?.();
      runnerRef.current = null;
    };
  }, [activeWords, singleLanguageFlow]);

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
    // Al salir de «Repaso activo» la palabra que esperaba sigue sin calificar.
    if (next !== "active") resolveGradeRef.current?.();
  };

  const handleClose = () => {
    runnerRef.current?.stop();
    resolveGradeRef.current?.();
    onClose();
  };

  const word = snap.currentWord;
  const showMeaning = snap.phase === "reveal" || revealedManually;
  const bookLabel = currentBookTitle || primaryBook?.bookTitle;
  const modeOptions: ReadonlyArray<readonly [Mode, string]> = canGrade
    ? [
        ["active", "Repaso activo"],
        ["flow", "Escucha fluida"],
      ]
    : [
        ["flow", "Escucha fluida"],
        ["listen", "Con glosa al oído"],
      ];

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

      {showScopeBar ? (
        <div
          className="segmented segmented--fill"
          role="group"
          aria-label="Filtro de palabras para el repaso en audio"
          style={{ marginBottom: "var(--s-2)" }}
        >
          {hasDoseFilter ? (
            <button
              type="button"
              data-active={scope === "dose" || undefined}
              aria-pressed={scope === "dose"}
              onClick={() => setScope("dose")}
            >
              Dosis de hoy ({Math.min(AUDIO_REVIEW_DAILY_DOSE, words.length)})
            </button>
          ) : null}
          {hasBookFilter ? (
            <button
              type="button"
              data-active={scope === "book" || undefined}
              aria-pressed={scope === "book"}
              onClick={() => setScope("book")}
              title={bookLabel ? `Palabras de ${bookLabel}` : "Palabras del libro actual"}
            >
              Libro actual ({bookWordCount})
            </button>
          ) : null}
          <button
            type="button"
            data-active={scope === "all" || undefined}
            aria-pressed={scope === "all"}
            onClick={() => setScope("all")}
          >
            Todas ({words.length})
          </button>
        </div>
      ) : null}

      <div className="segmented segmented--fill" role="group" aria-label="Modo del repaso en audio">
        {modeOptions.map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-active={effectiveMode === id || undefined}
            aria-pressed={effectiveMode === id}
            onClick={() => changeMode(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {effectiveMode === "active" ? (
        <p
          className="meta"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--s-1)",
            marginTop: "var(--s-2)",
            marginBottom: 0,
          }}
        >
          <Icon name="headphones" size={14} />
          <span>Auriculares: Siguiente = «La recordé» · Anterior = «Otra vez»</span>
        </p>
      ) : effectiveMode === "flow" ? (
        <p className="meta" style={{ marginTop: "var(--s-2)", marginBottom: 0 }}>
          Un solo idioma y voz continua; el significado aparece en pantalla.
        </p>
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
