import { useState, useRef, useEffect, type ReactNode } from "react";
import {
  READING_PRESETS,
  SOUNDSCAPE_CHOICES,
  type ReadingPreset,
  type SoundscapeSetting,
  isFeatureFlagEnabled,
} from "../lib/settings";
import type { TtsPauseReason, TtsSnapshot } from "../lib/ttsTypes";
import { unlockAudioContext } from "../lib/kittenTtsEngine";
import { pushOverlay, type OverlayHandle } from "../lib/history";
import { IS_IOS } from "../lib/ttsSpeech";
import Icon, { type IconName } from "./Icon";
import { getWeeklyLearnedWordsCount } from "../lib/journey";

import type { FocusAidType } from "../lib/focus-telemetry";
import type { TtsRhythm } from "../lib/ttsSettings";

export interface FocusSuggestion {
  isFatigued: boolean;
  reason?: "none" | "stall" | "regressions" | "sustained-load";
  recommendedAid: FocusAidType;
}

const PAUSE_REASON_TEXT: Partial<Record<TtsPauseReason, string>> = {
  word_lookup: "tocaste una palabra",
  panel_opened: "abriste un panel",
  fatigue: "descanso",
  visibility: "saliste de la pestaña",
  render_change: "cambió el texto",
  error: "algo falló",
};

export function formatCompactProgress(raw: string): { compact: string; title: string } {
  if (!raw) return { compact: "", title: "" };

  const match = raw.match(
    /^(Cap\.|Pág\.|pág\.|cap\.)\s*(\d+)(?:\s+de\s+(\d+))?(?:\s*·\s*~?(\d+)\s*(?:min|m))?/i
  );
  if (match) {
    const [, prefix, current, total, mins] = match;
    const isCap = prefix.toLowerCase().startsWith("cap");
    const label = isCap ? "Cap." : "Pág.";
    const fullUnit = isCap ? "Capítulo" : "Página";

    let compact = `${label} ${current}`;
    let title = `${fullUnit} ${current}${total ? ` de ${total}` : ""}`;

    if (mins) {
      compact += ` · ~${mins}m`;
      title += ` — ~${mins} min restantes`;
    }

    return { compact, title };
  }

  const compact = raw
    .replace(/\s+de\s+\d+/i, "")
    .replace(/~(\d+)\s*min/gi, "~$1m")
    .replace(/(\d+)\s*min/gi, "$1m")
    .trim();

  return { compact, title: raw };
}

export function getCoverageBandClass(pct: number): string {
  if (pct >= 95) return "is-easy"; // Verde suave / óptimo (95-100%)
  if (pct >= 90) return "is-moderate"; // Amarillo / zona de desarrollo próximo
  return "is-challenging"; // Naranja / desafiante (< 90%)
}

export interface SmartReaderDockProps {
  /** Maquetación actual; con `onSelectLayout` el popover ofrece el segmentado. */
  layout?: "scroll" | "pages";
  onSelectLayout?: (layout: "scroll" | "pages") => void;
  /** Texto legible de progreso (ej. "Pág. 12 de 45 · ~3 min" o "Cap. 2 de 8 · ~15 min") */
  progressText: string;
  errorText?: string;

  /** Cobertura léxica del capítulo (porcentaje 0-100) */
  coveragePct?: number | null;
  onOpenGlossary?: () => void;

  /** Estado de Lienzo Puro (ocultar barras para lectura inmersiva) */
  isPureCanvas: boolean;

  /** Presets cognitivos de 1 clic */
  activePreset: ReadingPreset;
  onSelectPreset: (preset: Exclude<ReadingPreset, "custom">) => void;
  /** Interruptores del modo activo (Enfoque, Ritmo). */
  modeOptions?: { id: string; label: string; checked: boolean }[];
  onToggleModeOption?: (id: string) => void;
  /** Marcapasos activo: estado y controles dentro del popover. */
  pacer?: { paused: boolean; wpm: number; speeds?: readonly [number, number, number] } | null;
  onTogglePacerPause?: () => void;
  onSetPacerWpm?: (wpm: number) => void;
  onStopPacer?: () => void;
  onOpenAdvancedSettings: () => void;

  /** Acciones adicionales del modo lectura */
  onStartAudio?: () => void;
  onRecap?: () => void;
  companionSlot?: ReactNode;

  /** Sugerencia silenciosa de neuro-foco adaptativo (Track 9) */
  focusSuggestion?: FocusSuggestion | null;
  isFatigued?: boolean;
  recommendedFocusAid?: FocusAidType;
  focusFatigueReason?: "none" | "stall" | "regressions" | "sustained-load";
  onAcceptFocusAid?: (aid: FocusAidType) => void;
  onMuteFocusForBook?: () => void;
  onDisableFocusGlobally?: () => void;
  onDismissFocusSuggestion?: () => void;

  /** Estado y controles de Audio / TTS */
  ttsSnap: TtsSnapshot;
  onTogglePlayPause: () => void;
  onPrevSentence?: () => void;
  onNextSentence?: () => void;
  onCycleSpeed: () => void;
  onSetSleepTimer?: (opt: number | { chapterEnd: true } | null) => void;
  autoAdvanceChapter?: boolean;
  onToggleAutoAdvance?: (value: boolean) => void;
  backgroundAudio?: boolean;
  onToggleBackgroundAudio?: (value: boolean) => void;
  /** Ritmo de escucha (disponible en L1 y L2). */
  rhythm?: TtsRhythm;
  onSetRhythm?: (value: TtsRhythm) => void;
  /** Susurrar significado breve offline al capturar «Joya». */
  whisperGloss?: boolean;
  onToggleWhisperGloss?: (value: boolean) => void;
  onOpenVoiceSelector?: () => void;
  onCaptureWord?: () => void;
  onStopAudio: () => void;

  /** Compañero en Lienzo Puro */
  onOpenCatCorner?: () => void;

  /** Fase 1 Anti-Abandono: Píldora de Progreso Invisible y Récord Contextual */
  bookProgressPct?: number | null;
  weeklyWordsCount?: number | null;
  recordToast?: string | null;
  onDismissRecordToast?: () => void;
  isReadingActive?: boolean;
  onStartAudio5Min?: () => void;
  soundscape?: SoundscapeSetting;
  onSelectSoundscape?: (kind: SoundscapeSetting) => void;
  onOpenDeepReading?: () => void;
  onOpenOpticalRecipe?: () => void;
  isForeignLanguage?: boolean;
}

export default function SmartReaderDock({
  progressText,
  errorText,
  coveragePct,
  onOpenGlossary,
  isPureCanvas,
  activePreset,
  onSelectPreset,
  modeOptions,
  onToggleModeOption,
  pacer,
  onTogglePacerPause,
  onSetPacerWpm,
  onStopPacer,
  layout,
  onSelectLayout,
  onOpenAdvancedSettings,
  onStartAudio,
  onRecap,
  companionSlot,
  focusSuggestion,
  isFatigued,
  recommendedFocusAid,
  focusFatigueReason,
  onAcceptFocusAid,
  onMuteFocusForBook,
  onDisableFocusGlobally,
  onDismissFocusSuggestion,
  ttsSnap,
  onTogglePlayPause,
  onPrevSentence,
  onNextSentence,
  onCycleSpeed,
  onSetSleepTimer,
  autoAdvanceChapter = true,
  onToggleAutoAdvance,
  backgroundAudio = false,
  onToggleBackgroundAudio,
  rhythm = "continuous",
  onSetRhythm,
  whisperGloss = false,
  onToggleWhisperGloss,
  onOpenVoiceSelector,
  onCaptureWord,
  onStopAudio,
  onOpenCatCorner,
  bookProgressPct,
  weeklyWordsCount,
  recordToast,
  onDismissRecordToast: _onDismissRecordToast,
  isReadingActive = false,
  onStartAudio5Min,
  soundscape,
  onSelectSoundscape,
  onOpenDeepReading,
  onOpenOpticalRecipe,
  isForeignLanguage = false,
}: SmartReaderDockProps) {
  const [isModeSheetOpen, setIsModeSheetOpen] = useState(false);
  const [isSleepMenuOpen, setIsSleepMenuOpen] = useState(false);
  const [isRhythmMenuOpen, setIsRhythmMenuOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [chapterNotice, setChapterNotice] = useState<string | null>(null);
  const [wordCapturedToast, setWordCapturedToast] = useState(false);
  const [isDismissedLocally, setIsDismissedLocally] = useState(false);
  const [isMuteOptionsOpen, setIsMuteOptionsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  // Capa de historial del popover de modos: «atrás» lo cierra a él en vez de
  // salir del libro (antes el gesto de retroceso cerraba el lector).
  const modeOverlayRef = useRef<OverlayHandle | null>(null);
  const releaseModeOverlay = () => {
    const handle = modeOverlayRef.current;
    modeOverlayRef.current = null;
    handle?.release();
  };
  const closeModeSheet = () => {
    setIsModeSheetOpen(false);
    releaseModeOverlay();
  };
  const toggleModeSheet = () => {
    if (isModeSheetOpen) {
      closeModeSheet();
      return;
    }
    setIsModeSheetOpen(true);
    modeOverlayRef.current = pushOverlay(() => {
      modeOverlayRef.current = null;
      setIsModeSheetOpen(false);
    });
  };
  useEffect(() => () => releaseModeOverlay(), []);

  // Ocultamiento silencioso de la píldora al desplazarse: no reaparece
  // sola tras una pausa de scroll; vuelve al mostrar el chrome o al cambiar de capítulo.
  const [isScrollHidden, setIsScrollHidden] = useState(false);
  const chapterKey = progressText.match(/^Cap\.\s*\d+/i)?.[0] ?? null;
  const [prevPureCanvas, setPrevPureCanvas] = useState(isPureCanvas);
  const [prevChapterKey, setPrevChapterKey] = useState(chapterKey);
  if (prevPureCanvas !== isPureCanvas) {
    setPrevPureCanvas(isPureCanvas);
    if (prevPureCanvas && !isPureCanvas) setIsScrollHidden(false);
  }
  if (prevChapterKey !== chapterKey) {
    setPrevChapterKey(chapterKey);
    if (prevChapterKey !== null && chapterKey !== null) setIsScrollHidden(false);
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleScroll = () => setIsScrollHidden(true);

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("touchmove", handleScroll, { passive: true });
    window.addEventListener("wheel", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("touchmove", handleScroll);
      window.removeEventListener("wheel", handleScroll);
    };
  }, []);

  const displayProgress =
    typeof bookProgressPct === "number"
      ? Math.round(Math.max(0, Math.min(100, bookProgressPct)))
      : (() => {
          const match = progressText.match(/(\d+)%/);
          if (match) return parseInt(match[1], 10);
          return 0;
        })();

  const displayWeeklyWords =
    typeof weeklyWordsCount === "number"
      ? weeklyWordsCount
      : getWeeklyLearnedWordsCount();

  const isPillHidden = isReadingActive || isScrollHidden;

  const progressMeta = formatCompactProgress(progressText);
  const pauseText =
    ttsSnap.status === "paused"
      ? ttsSnap.pauseReason && PAUSE_REASON_TEXT[ttsSnap.pauseReason]
        ? `En pausa · ${PAUSE_REASON_TEXT[ttsSnap.pauseReason]}`
        : "En pausa"
      : null;
  const isAudioMode = ttsSnap.status !== "idle" && ttsSnap.status !== "stopping";

  const effectiveIsFatigued = Boolean(
    focusSuggestion?.isFatigued ?? isFatigued,
  );
  const effectiveAid: FocusAidType =
    focusSuggestion?.recommendedAid ?? recommendedFocusAid ?? "paragraph-focus";
  const effectiveReason =
    focusSuggestion?.reason ?? focusFatigueReason ?? "stall";

  const suggestionText =
    effectiveReason === "regressions"
      ? "Releíste varias veces · ¿Enfocar párrafo actual?"
      : effectiveAid === "syntactic-lines"
        ? "Pasaje denso · ¿Activar cadencia por frases?"
        : effectiveAid === "focus-ruler"
          ? "Pasaje denso · ¿Activar regla de lectura?"
          : effectiveReason === "sustained-load"
            ? "Llevas un buen tramo · ¿Enfocar párrafo actual?"
            : "Pasaje denso · ¿Enfocar párrafo actual?";

  const coverageValue = typeof coveragePct === "number" ? Math.round(coveragePct) : null;
  const isChallengingCoverage = coverageValue !== null && coverageValue < 90;
  const showContextualHint =
    activePreset === "clean" && (Boolean(isForeignLanguage) || isChallengingCoverage);
  const contextualHintText =
    isForeignLanguage && isChallengingCoverage
      ? `Capítulo exigente (${coverageValue}%) en otro idioma · Prueba Cadencia o Escucha.`
      : isChallengingCoverage
        ? `Capítulo exigente (${coverageValue}%) · Cadencia dosifica frases densas.`
        : "Lectura en otro idioma · Cadencia y Escucha facilitan seguir el ritmo.";

  const currentPresetMeta =
    READING_PRESETS.find((p) => p.id === activePreset) ?? {
      icon: "more",
      shortLabel: "Ajustado",
      label: "Personalizado",
      description: "Opciones avanzadas personalizadas",
    };

  // Cierra el popover si se presiona la tecla Escape
  useEffect(() => {
    if (!isModeSheetOpen && !isSleepMenuOpen && !isRhythmMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsModeSheetOpen(false);
        const handle = modeOverlayRef.current;
        modeOverlayRef.current = null;
        handle?.release();
        setIsSleepMenuOpen(false);
        setIsRhythmMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isModeSheetOpen, isSleepMenuOpen, isRhythmMenuOpen]);

  // Los popovers de audio solo existen en modo audio.
  const [prevAudioMode, setPrevAudioMode] = useState(isAudioMode);
  if (prevAudioMode !== isAudioMode) {
    setPrevAudioMode(isAudioMode);
    if (!isAudioMode) {
      setIsSleepMenuOpen(false);
      setIsRhythmMenuOpen(false);
    }
  }

  // Cuenta atrás visible solo mientras hay un plazo por tiempo.
  const sleepEndsAt = ttsSnap.sleepTimerEndsAt ?? null;
  useEffect(() => {
    if (sleepEndsAt == null) return;
    const tick = () => setNowMs(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [sleepEndsAt]);
  const sleepRemainingMin =
    sleepEndsAt != null ? Math.max(1, Math.ceil((sleepEndsAt - nowMs) / 60_000)) : null;
  const sleepAtChapterEnd = ttsSnap.sleepAtChapterEnd === true;
  const sleepActive = sleepEndsAt != null || sleepAtChapterEnd;

  // Aviso sutil «Capítulo N» cuando el audio cruza a otro capítulo.
  const chapterLabel = ttsSnap.chapterLabel ?? null;
  const lastChapterLabel = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastChapterLabel.current;
    lastChapterLabel.current = isAudioMode ? chapterLabel : null;
    if (!isAudioMode || !chapterLabel || prev === null || prev === chapterLabel) return;
    setChapterNotice(chapterLabel);
    const id = window.setTimeout(() => setChapterNotice(null), 3500);
    return () => window.clearTimeout(id);
  }, [chapterLabel, isAudioMode]);

  const handleCapture = () => {
    if (!onCaptureWord) return;
    onCaptureWord();
    setWordCapturedToast(true);
    window.setTimeout(() => setWordCapturedToast(false), 1800);
  };

  const isNeuralVoice =
    ttsSnap.activeEngine === "kitten-neural" || ttsSnap.activeEngine === "piper-neural";

  return (
    <>
      {/* Botón flotante discreto del Michi en Modo Lienzo Puro. Sin gato
          (apagado o presencia «off») no hay botón: salir es tocar el centro. */}
      {onOpenCatCorner && (
      <div
        className={`reader-pure-canvas-cat ${isPureCanvas ? "is-visible" : ""}`}
        aria-hidden={!isPureCanvas}
      >
        <button
          type="button"
          className="reader-mini-cat-btn"
          onClick={onOpenCatCorner}
          aria-label="Abrir rincón de tu gato o salir de lienzo puro"
          title="Toca para interactuar o salir de Lienzo Puro"
          tabIndex={isPureCanvas ? 0 : -1}
          disabled={!isPureCanvas}
        >
          <span className="reader-mini-cat-avatar" aria-hidden="true">
            <Icon name="sparkles" size={16} />
          </span>
          {isAudioMode && ttsSnap.status === "speaking" && (
            <span className="reader-mini-audio-dot" aria-label="Audio reproduciéndose" />
          )}
        </button>
      </div>
      )}

      {/* DOCK ÚNICO INFERIOR INTELIGENTE */}
      <div
        className={`reader-dock-shell reader-dock-wrapper reader-smart-dock-wrapper ${isPureCanvas ? "is-pure-canvas" : ""}`}
        data-hidden={isPureCanvas || undefined}
        ref={popoverRef}
      >
        {/* Toast sutil de Récord Mensual (Fase 1 Anti-Abandono) */}
        {recordToast && !isPureCanvas && (
          <div
            className="reader-record-toast"
            role="status"
            aria-live="polite"
          >
            <span aria-hidden="true">
              <Icon name="trophy" size={16} />
            </span>
            <span>{recordToast}</span>
          </div>
        )}

        {/* Píldora de Progreso Invisible (Fase 1 Anti-Abandono - Cero CLS) */}
        {!isPureCanvas && !isAudioMode && (
          <div
            className={`reader-progress-invisible-pill ${isPillHidden ? "is-hidden" : ""}`}
            role="status"
            aria-label={`Llevas ${displayProgress}% · ${displayWeeklyWords} palabras nuevas esta semana`}
          >
            Llevas {displayProgress}% · {displayWeeklyWords} palabras nuevas esta semana
          </div>
        )}
        {/* Backdrop transparente que intercepta el toque exterior para cerrar el popover sin pasar de página */}
        {isModeSheetOpen && !isAudioMode && (
          <div
            className="dock-mode-popover-backdrop"
            data-testid="dock-mode-popover-backdrop"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              closeModeSheet();
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              closeModeSheet();
            }}
          />
        )}

        {isSleepMenuOpen && isAudioMode && (
          <div
            className="dock-mode-popover-backdrop"
            data-testid="dock-sleep-backdrop"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setIsSleepMenuOpen(false);
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              setIsSleepMenuOpen(false);
            }}
          />
        )}

        {isSleepMenuOpen && isAudioMode && (
          <div
            className="dock-mode-popover dock-sleep-popover"
            role="dialog"
            aria-label="Temporizador de sueño"
          >
            <div className="dock-sleep-options">
              {[5, 15, 30, 45].map((min) => (
                <button
                  key={min}
                  type="button"
                  className="dock-sleep-option"
                  onClick={() => {
                    onSetSleepTimer?.(min * 60_000);
                    setIsSleepMenuOpen(false);
                  }}
                >
                  {min} min
                </button>
              ))}
              <button
                type="button"
                className="dock-sleep-option"
                aria-pressed={sleepAtChapterEnd}
                onClick={() => {
                  onSetSleepTimer?.({ chapterEnd: true });
                  setIsSleepMenuOpen(false);
                }}
              >
                Fin de capítulo
              </button>
              {sleepActive && (
                <button
                  type="button"
                  className="dock-sleep-option"
                  onClick={() => {
                    onSetSleepTimer?.(null);
                    setIsSleepMenuOpen(false);
                  }}
                >
                  Quitar temporizador
                </button>
              )}
            </div>
            <label className="dock-sleep-toggle">
              <input
                type="checkbox"
                checked={autoAdvanceChapter}
                onChange={(e) => onToggleAutoAdvance?.(e.target.checked)}
              />
              <span>Continuar al siguiente capítulo</span>
            </label>
            <label className="dock-sleep-toggle">
              <input
                type="checkbox"
                checked={backgroundAudio && !IS_IOS}
                disabled={IS_IOS}
                onChange={(e) => onToggleBackgroundAudio?.(e.target.checked)}
              />
              <span>Escuchar en segundo plano</span>
            </label>
            <small className="setting-hint">
              {IS_IOS
                ? "En iPhone la voz se detiene al bloquear la pantalla; mantén la pantalla encendida o usa la voz neural."
                : "Solo con la voz neural en Android. Con la voz del sistema la lectura se pausa al bloquear la pantalla."}
            </small>
          </div>
        )}

        {isRhythmMenuOpen && isAudioMode && (
          <div
            className="dock-mode-popover-backdrop"
            data-testid="dock-rhythm-backdrop"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setIsRhythmMenuOpen(false);
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              setIsRhythmMenuOpen(false);
            }}
          />
        )}

        {isRhythmMenuOpen && isAudioMode && (
          <div
            className="dock-mode-popover dock-rhythm-popover"
            role="dialog"
            aria-label="Ritmo de escucha"
          >
            {onSetRhythm ? (
              <>
                <span className="dock-rhythm-label" id="dock-rhythm-label">
                  Ritmo de escucha
                </span>
                <div
                  className="dock-sleep-options"
                  role="group"
                  aria-labelledby="dock-rhythm-label"
                >
                  {(
                    [
                      ["continuous", "Continuo"],
                      ["guided", "Acompañado"],
                      ["breath", "Con respiro"],
                      ["double", "Doble en frases difíciles"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className="dock-sleep-option"
                      aria-pressed={rhythm === id}
                      onClick={() => onSetRhythm(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <small className="setting-hint">
                  {rhythm === "guided"
                    ? "Baja un poco el paso en frases con palabras nuevas o de tu Herbario."
                    : rhythm === "breath"
                      ? "Deja una pausa breve tras cada frase para repetirla o asimilarla."
                      : rhythm === "double"
                        ? "Repite una vez las frases con palabras nuevas o de tu Herbario."
                        : "Velocidad constante de principio a fin."}
                </small>
              </>
            ) : null}
            {onToggleWhisperGloss ? (
              <>
                <label className="dock-sleep-toggle dock-whisper-toggle">
                  <input
                    type="checkbox"
                    checked={whisperGloss}
                    onChange={(e) => onToggleWhisperGloss(e.target.checked)}
                  />
                  <span>Susurrar significado al guardar</span>
                </label>
                <small className="setting-hint">
                  Al tocar Joya, oirás una glosa breve sin detener tu lectura.
                </small>
              </>
            ) : null}
          </div>
        )}

        {chapterNotice && (
          <div className="dock-chapter-notice" role="status">
            {chapterNotice}
          </div>
        )}

        {/* Popover de 1 toque para los 4 Modos Científicos */}
        {isModeSheetOpen && !isAudioMode && (
          <div
            className="dock-mode-popover reader-mode-popover"
            role="dialog"
            aria-label="Elegir modo de lectura"
          >
            {showContextualHint ? (
              <p className="reader-mode-context-hint" role="note">
                {contextualHintText}
              </p>
            ) : null}
            <div className="dock-mode-popover-grid reader-mode-popover-grid">
              {READING_PRESETS.map((preset) => {
                const isSelected = activePreset === preset.id;
                const showBadge = showContextualHint && preset.id === "guided";
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`reader-mode-card ${isSelected ? "is-active" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPreset(preset.id as Exclude<ReadingPreset, "custom">);
                      if (preset.id === "clean") closeModeSheet();
                    }}
                  >
                    {showBadge ? (
                      <span className="reader-mode-card-badge">Recomendado</span>
                    ) : null}
                    <span className="reader-mode-card-icon" aria-hidden="true">
                      <Icon name={preset.icon as IconName} size={18} />
                    </span>
                    <strong className="reader-mode-card-title">{preset.label}</strong>
                    <span className="reader-mode-card-desc">{preset.description}</span>
                  </button>
                );
              })}
              {onStartAudio ? (
                <button
                  type="button"
                  className="reader-mode-card reader-mode-card--audio"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeModeSheet();
                    onStartAudio();
                  }}
                >
                  <span className="reader-mode-card-icon" aria-hidden="true">
                    <Icon name="headphones" size={18} />
                  </span>
                  <strong className="reader-mode-card-title">Escucha</strong>
                  <span className="reader-mode-card-desc">
                    Voz neural sincronizada para descanso visual o L2
                  </span>
                </button>
              ) : null}
            </div>
            {activePreset === "custom" ? (
              <p className="meta reader-mode-adjusted">Ajustado a tu gusto. Elige un modo para restablecerlo.</p>
            ) : null}
            {modeOptions && modeOptions.length > 0 ? (
              <div className="reader-mode-options" role="group" aria-label="Opciones del modo">
                {modeOptions.map((opt) => (
                  <label key={opt.id} className="reader-mode-option">
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={() => onToggleModeOption?.(opt.id)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            ) : null}
            {onSelectSoundscape &&
            (activePreset === "adhd" || (soundscape && soundscape !== "none")) ? (
              <div className="reader-mode-soundscape" role="group" aria-label="Sonido de fondo">
                <span className="reader-mode-soundscape-label">Sonido de fondo (opcional)</span>
                <div className="segmented segmented--soundscape">
                  {SOUNDSCAPE_CHOICES.map(({ id, label }) => {
                    const activeSound = (soundscape ?? "none") === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-active={activeSound || undefined}
                        aria-pressed={activeSound}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectSoundscape(id);
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {pacer ? (
              <div className="reader-mode-pacer" role="group" aria-label="Marcapasos">
                <div className="segmented">
                  {(pacer.speeds ?? [150, 210, 270]).map((wpm, idx) => {
                    const name = (["Pausado", "Medio", "Ágil"] as const)[idx] ?? "Medio";
                    return (
                      <button
                        key={wpm}
                        type="button"
                        data-active={pacer.wpm === wpm || undefined}
                        aria-pressed={pacer.wpm === wpm}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetPacerWpm?.(wpm);
                        }}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="reader-mode-pacer-toggle"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePacerPause?.();
                  }}
                >
                  {pacer.paused ? "Reanudar" : "Pausar"}
                </button>
                <button
                  type="button"
                  className="reader-mode-pacer-toggle"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStopPacer?.();
                  }}
                >
                  Detener
                </button>
              </div>
            ) : null}
            {onOpenDeepReading || onStartAudio5Min ? (
              <div className="reader-mode-session-actions" role="group" aria-label="Sesión de concentración">
                {onOpenDeepReading ? (
                  <button
                    type="button"
                    className="reader-mode-session-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeModeSheet();
                      onOpenDeepReading();
                    }}
                  >
                    <Icon name="retreat" size={15} />
                    <span>Retiro (15–45 min)</span>
                  </button>
                ) : null}
                {onStartAudio5Min ? (
                  <button
                    type="button"
                    className="reader-mode-session-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeModeSheet();
                      onStartAudio5Min();
                    }}
                  >
                    <Icon name="headphones" size={15} />
                    <span>Escuchar 5 min</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {onSelectLayout ? (
              <div className="reader-mode-layout">
                <div className="segmented" role="group" aria-label="Maquetación">
                  {(["scroll", "pages"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      data-active={layout === value || undefined}
                      aria-pressed={layout === value}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectLayout(value);
                      }}
                    >
                      {value === "scroll" ? "Desplazamiento" : "Por páginas"}
                    </button>
                  ))}
                </div>
                <p className="meta">
                  Por páginas ayuda a recordar dónde leíste cada idea.
                </p>
              </div>
            ) : null}
            <div className="dock-mode-popover-footer reader-mode-popover-footer">
              {onOpenOpticalRecipe ? (
                <button
                  type="button"
                  className="reader-mode-recipe-link"
                  onClick={() => {
                    closeModeSheet();
                    onOpenOpticalRecipe();
                  }}
                >
                  Ajustar a tus ojos (30 s)
                </button>
              ) : null}
              <button
                type="button"
                className="dock-mode-customize-btn reader-mode-customize-link"
                onClick={() => {
                  closeModeSheet();
                  onOpenAdvancedSettings();
                }}
              >
                Personalizar opciones avanzadas…
              </button>
            </div>
          </div>
        )}

        {/* Píldora sutil de Neuro-Foco (Track 9 - Cero Fricción) */}
        {isFeatureFlagEnabled("focusTelemetry") && effectiveIsFatigued && !isDismissedLocally && !isAudioMode && !isPureCanvas && (
          <div
            className={`reader-focus-suggestion-pill ${isMuteOptionsOpen ? "is-mute-open" : ""}`.trim()}
            role="status"
            aria-live="polite"
          >
            {!isMuteOptionsOpen ? (
              <>
                <button
                  type="button"
                  className="reader-focus-pill-action"
                  onClick={() => {
                    onAcceptFocusAid?.(effectiveAid);
                    setIsDismissedLocally(true);
                  }}
                  aria-label={`Sugerencia de enfoque: ${suggestionText}. Toca para activar`}
                >
                  <span aria-hidden="true">
                    <Icon
                      name={
                        effectiveAid === "syntactic-lines"
                          ? "strategy"
                          : effectiveAid === "focus-ruler"
                            ? "focus"
                            : "focus"
                      }
                      size={14}
                    />
                  </span>
                  <span>{suggestionText}</span>
                </button>
                {onStartAudio5Min && (
                  <button
                    type="button"
                    className="reader-focus-pill-audio"
                    onClick={() => {
                      onStartAudio5Min();
                      setIsDismissedLocally(true);
                    }}
                    aria-label="Escuchar los próximos 5 min"
                  >
                    <span>Escuchar 5 min</span>
                    <Icon name="headphones" size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="reader-focus-pill-close"
                  onClick={() => setIsMuteOptionsOpen(true)}
                  aria-label="Opciones para silenciar sugerencias de enfoque"
                  title="Opciones de sugerencias"
                >
                  <Icon name="close" size={14} />
                </button>
              </>
            ) : (
              <div className="reader-focus-pill-mute-options">
                <button
                  type="button"
                  className="reader-focus-mute-book-btn"
                  onClick={() => {
                    onMuteFocusForBook?.();
                    setIsDismissedLocally(true);
                    setIsMuteOptionsOpen(false);
                  }}
                >
                  No sugerir en este libro
                </button>
                <button
                  type="button"
                  className="reader-focus-disable-always-btn"
                  onClick={() => {
                    onDisableFocusGlobally?.();
                    setIsDismissedLocally(true);
                    setIsMuteOptionsOpen(false);
                  }}
                >
                  Desactivar sugerencias de enfoque siempre
                </button>
                <button
                  type="button"
                  className="reader-focus-pill-cancel-btn"
                  onClick={() => {
                    onDismissFocusSuggestion?.();
                    setIsDismissedLocally(true);
                    setIsMuteOptionsOpen(false);
                  }}
                  aria-label="Cerrar"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            )}
          </div>
        )}

        <nav
          className={`smart-reader-dock reader-smart-dock reader-dock ${isAudioMode ? "is-audio-mode" : "is-reading-mode"}`}
          aria-label={isAudioMode ? "Controles de voz y ritmo" : "Barra de lectura"}
        >
          {/* Asiento del Gato (Perch Mode: reposando sobre la esquina superior derecha de la cápsula) */}
          {companionSlot ? (
            <div
              className="dock-companion-slot dock-companion-perch"
              data-popover-open={isModeSheetOpen || undefined}
            >
              {companionSlot}
            </div>
          ) : null}

          {!isAudioMode ? (
            /* ================= MODO LECTURA ================= */
            <>
              <div
                className="dock-progress-meta dock-section dock-progress-info"
                title={progressMeta.title || progressText}
              >
                <span className="dock-chapter-text">{progressMeta.compact || progressText}</span>
                {errorText ? (
                  <span className="dock-error-text" role="alert">
                    {errorText}
                  </span>
                ) : null}
              </div>

              <div className="dock-actions-group">
                {coveragePct != null && !Number.isNaN(coveragePct) && (
                  <button
                    type="button"
                    className={`smart-dock-btn smart-dock-pill ${getCoverageBandClass(coveragePct)}`}
                    onClick={onOpenGlossary}
                    aria-label={`Vocabulario conocido del capítulo: ${Math.round(coveragePct)}%. Toca para abrir el glosario`}
                    title="Ver palabras de este capítulo"
                  >
                    <span className="smart-dock-pill-label">Vocab.</span>{" "}
                    <strong>{Math.round(coveragePct)}%</strong>
                  </button>
                )}

                {/* Selector de los 3 Modos Humanos */}
                <button
                  type="button"
                  className="dock-action-btn dock-pill-btn dock-mode-trigger"
                  onClick={toggleModeSheet}
                  aria-expanded={isModeSheetOpen}
                  aria-label={`Modo de lectura: ${currentPresetMeta.label}. Toque para cambiar`}
                  title="Modo de lectura y ayudas visuales"
                >
                  <span aria-hidden="true">
                    <Icon name={currentPresetMeta.icon as IconName} size={14} />
                  </span>
                  <span>{currentPresetMeta.shortLabel}</span>
                </button>

                {/* Botón directo de 1 toque para escuchar en voz alta */}
                {onStartAudio && (
                  <button
                    type="button"
                    className="dock-action-btn dock-pill-btn dock-listen-trigger"
                    onClick={onStartAudio}
                    aria-label="Escuchar página en voz alta"
                    title="Escuchar en voz alta (TTS)"
                  >
                    <Icon name="headphones" size={14} />
                    <span className="dock-action-label-collapsible">Escuchar</span>
                  </button>
                )}

                {/* Resumen de atención (Hilo) */}
                {onRecap && (
                  <button
                    type="button"
                    className="dock-action-btn dock-pill-btn dock-recap-trigger"
                    onClick={onRecap}
                    aria-label="Recuperar el hilo de esta página"
                    title="Recuperar el hilo (resumen de atención)"
                  >
                    <Icon name="journey" size={14} />
                    <span className="dock-action-label-collapsible">Hilo</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            /* ================= MODO AUDIO / TTS ================= */
            <>
            <div className="dock-audio-status" role="status" title={progressMeta.title || progressText}>
              <span className="dock-chapter-text">{progressMeta.compact || progressText}</span>
              {pauseText ? (
                <span className="dock-audio-pause-reason">{pauseText}</span>
              ) : null}
            </div>
            <div className="dock-actions-group dock-audio-group">
              {/* Frase anterior */}
              {onPrevSentence ? (
                <button
                  type="button"
                  className="dock-audio-btn dock-audio-step-btn dock-pill-btn"
                  onClick={onPrevSentence}
                  disabled={ttsSnap.status === "preparing"}
                  aria-label="Frase anterior"
                  title="Frase anterior"
                >
                  <Icon name="skip-back" size={20} />
                </button>
              ) : null}

              {/* Play / Pausa */}
              <button
                type="button"
                className="dock-audio-play-btn dock-pill-btn"
                onClick={() => {
                  unlockAudioContext();
                  onTogglePlayPause();
                }}
                disabled={ttsSnap.status === "preparing"}
                aria-label={
                  ttsSnap.status === "preparing"
                    ? "Preparando voz"
                    : ttsSnap.status === "speaking"
                      ? "Pausar lectura"
                      : "Reanudar lectura"
                }
              >
                <Icon
                  name={
                    ttsSnap.status === "preparing"
                      ? "clock"
                      : ttsSnap.status === "speaking"
                        ? "pause"
                        : "play"
                  }
                  size={20}
                />
                <span className="dock-action-label-collapsible">
                  {ttsSnap.status === "preparing"
                    ? "Preparando"
                    : ttsSnap.status === "speaking"
                      ? "Pausa"
                      : "Seguir"}
                </span>
              </button>

              {/* Frase siguiente */}
              {onNextSentence ? (
                <button
                  type="button"
                  className="dock-audio-btn dock-audio-step-btn dock-pill-btn"
                  onClick={onNextSentence}
                  disabled={ttsSnap.status === "preparing"}
                  aria-label="Frase siguiente"
                  title="Frase siguiente"
                >
                  <Icon name="skip-forward" size={20} />
                </button>
              ) : null}

              {/* Velocidad */}
              <button
                type="button"
                className="dock-audio-pill-btn dock-pill-btn"
                onClick={onCycleSpeed}
                aria-label="Velocidad de voz"
                title="Cambiar velocidad"
              >
                {`${ttsSnap.rate}×`}
              </button>

              {/* Ritmo de escucha y glosa susurrada */}
              {onSetRhythm || onToggleWhisperGloss ? (
                <button
                  type="button"
                  className={`dock-audio-pill-btn dock-pill-btn dock-rhythm-btn ${rhythm !== "continuous" || whisperGloss ? "is-rhythm-active" : ""}`}
                  onClick={() => {
                    setIsSleepMenuOpen(false);
                    setIsRhythmMenuOpen((v) => !v);
                  }}
                  aria-label="Ritmo de escucha"
                  aria-expanded={isRhythmMenuOpen}
                  title="Ritmo de escucha"
                >
                  <Icon name="wave" size={16} />
                  <span className="dock-action-label-collapsible">
                    {rhythm === "guided"
                      ? " Acompañado"
                      : rhythm === "breath"
                        ? " Respiro"
                        : rhythm === "double"
                          ? " Doble"
                          : " Ritmo"}
                  </span>
                </button>
              ) : null}

              {/* Temporizador de sueño */}
              {onSetSleepTimer ? (
                <button
                  type="button"
                  className="dock-audio-pill-btn dock-pill-btn dock-sleep-btn"
                  onClick={() => {
                    setIsRhythmMenuOpen(false);
                    setIsSleepMenuOpen((v) => !v);
                  }}
                  aria-label={
                    sleepRemainingMin != null
                      ? `Temporizador de sueño: ${sleepRemainingMin} minutos restantes`
                      : sleepAtChapterEnd
                        ? "Temporizador de sueño: fin de capítulo"
                        : "Temporizador de sueño"
                  }
                  aria-expanded={isSleepMenuOpen}
                  title="Temporizador de sueño"
                >
                  <Icon name="moon" size={16} />
                  {sleepRemainingMin != null ? (
                    <span>{sleepRemainingMin}m</span>
                  ) : sleepAtChapterEnd ? (
                    <span>Cap.</span>
                  ) : null}
                </button>
              ) : null}

              {/* Selector de Voz */}
              {onOpenVoiceSelector ? (
                <button
                  type="button"
                  className={`dock-audio-pill-btn dock-pill-btn ${isNeuralVoice ? "is-hd-active" : ""}`}
                  onClick={onOpenVoiceSelector}
                  aria-label="Elegir voz"
                  title={isNeuralVoice ? "Voz neural HD activa" : "Voz del sistema. Toca para cambiar o descargar HD"}
                >
                  <span aria-hidden="true">
                    <Icon name={isNeuralVoice ? "sparkles" : "speaker"} size={14} />
                  </span>
                  <span className="dock-action-label-collapsible">{isNeuralVoice ? " Voz HD" : " Voz"}</span>
                </button>
              ) : null}

              {/* Captura al Cuaderno de la frase actual */}
              {onCaptureWord ? (
                <button
                  type="button"
                  className={`dock-audio-pill-btn dock-pill-btn dock-audio-capture-btn ${wordCapturedToast ? "is-captured" : ""}`}
                  onClick={handleCapture}
                  disabled={ttsSnap.status === "preparing"}
                  aria-label="Guardar palabra difícil de esta frase"
                  title="Guardar palabra difícil de esta frase"
                >
                  <span aria-hidden="true">
                    <Icon name={wordCapturedToast ? "check" : "star"} size={14} />
                  </span>
                  <span className="dock-action-label-collapsible">{wordCapturedToast ? " Guardada" : " Joya"}</span>
                </button>
              ) : null}

              {/* Volver a lectura silenciosa */}
              <button
                type="button"
                className="dock-audio-close-btn dock-pill-btn"
                onClick={onStopAudio}
                aria-label="Detener audio y volver a lectura silenciosa"
                title="Volver a lectura silenciosa"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            </>
          )}
        </nav>
      </div>

    </>
  );
}
