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

/** «Cap. 3 de 22 · ~12 min» → «Capítulo 3 de 22 · ~12 min». */
export function expandProgressText(raw: string): string {
  return raw.replace(/^Cap\.\s*/, "Capítulo ").replace(/^Pág\.\s*/, "Página ");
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
  /** Buscar, exportar, vocabulario de la obra… */
  onOpenBookTools?: () => void;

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

  /** Avance del libro (0-100) y récord contextual */
  bookProgressPct?: number | null;
  recordToast?: string | null;
  onStartAudio5Min?: () => void;
  soundscape?: SoundscapeSetting;
  onSelectSoundscape?: (kind: SoundscapeSetting) => void;
  onOpenDeepReading?: () => void;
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
  onOpenBookTools,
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
  bookProgressPct,
  recordToast,
  onStartAudio5Min,
  soundscape,
  onSelectSoundscape,
  onOpenDeepReading,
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

  const progressLabel = expandProgressText(progressText);
  const bookPct =
    typeof bookProgressPct === "number"
      ? Math.round(Math.max(0, Math.min(100, bookProgressPct)))
      : null;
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

  const currentPresetLabel =
    READING_PRESETS.find((p) => p.id === activePreset)?.label ?? "Personalizado";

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

  return (
    <>
      {/* DOCK ÚNICO INFERIOR INTELIGENTE */}
      <div
        className={`reader-smart-dock-wrapper ${isPureCanvas ? "is-pure-canvas" : ""}`}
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
            aria-label="Más opciones de lectura"
          >
            {onRecap || onOpenBookTools ? (
              <div className="dock-more-actions">
                {onRecap ? (
                  <button
                    type="button"
                    className="dock-more-action dock-recap-trigger"
                    onClick={() => {
                      closeModeSheet();
                      onRecap();
                    }}
                  >
                    <Icon name="journey" size={18} />
                    <span>Recuperar el hilo</span>
                  </button>
                ) : null}
                {onOpenBookTools ? (
                  <button
                    type="button"
                    className="dock-more-action"
                    onClick={() => {
                      closeModeSheet();
                      onOpenBookTools();
                    }}
                  >
                    <Icon name="book" size={18} />
                    <span>Herramientas del libro</span>
                  </button>
                ) : null}
              </div>
            ) : null}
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
          className={`smart-reader-dock ${isAudioMode ? "is-audio-mode" : "is-reading-mode"}`}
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

          {/* El avance es el mismo en lectura y en voz: solo cambian los controles. */}
          <div className="dock-progress">
            <div className="dock-progress-row">
              {pauseText ? (
                <span className="dock-audio-pause-reason" role="status">{pauseText}</span>
              ) : (
                <span className="dock-chapter-text">{progressLabel}</span>
              )}
              {errorText && !isAudioMode ? (
                <span className="dock-error-text" role="alert">
                  {errorText}
                </span>
              ) : null}
              {bookPct != null ? <span className="dock-progress-pct">{bookPct} %</span> : null}
            </div>
            {bookPct != null ? (
              <div
                className="dock-progress-track"
                role="progressbar"
                aria-label="Avance del libro"
                aria-valuenow={bookPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ inlineSize: `${bookPct}%` }} />
              </div>
            ) : null}
          </div>

          {!isAudioMode ? (
            <div className="dock-tools">
              {onStartAudio ? (
                <button
                  type="button"
                  className="dock-tool dock-listen-trigger"
                  onClick={onStartAudio}
                  aria-label="Escuchar página en voz alta"
                >
                  <Icon name="headphones" size={22} />
                  <span>Escuchar</span>
                </button>
              ) : null}
              <button
                type="button"
                className="dock-tool dock-appearance-trigger"
                onClick={onOpenAdvancedSettings}
                aria-label="Apariencia y ayudas"
              >
                <Icon name="text" size={22} />
                <span>Apariencia</span>
              </button>
              {onOpenGlossary ? (
                <button
                  type="button"
                  className="dock-tool dock-glossary-trigger"
                  onClick={onOpenGlossary}
                  aria-label={
                    coverageValue !== null
                      ? `Glosario. Conoces el ${coverageValue} % del vocabulario del capítulo`
                      : undefined
                  }
                >
                  <Icon name="book" size={22} />
                  <span>Glosario</span>
                </button>
              ) : null}
              <button
                type="button"
                className="dock-tool dock-mode-trigger"
                onClick={toggleModeSheet}
                aria-expanded={isModeSheetOpen}
                aria-label={`Más. Modo de lectura: ${currentPresetLabel}`}
              >
                <Icon name="more" size={22} />
                <span>Más</span>
              </button>
            </div>
          ) : (
            <>
              <div className="dock-transport">
                {onCaptureWord ? (
                  <button
                    type="button"
                    className={`dock-transport-btn dock-audio-capture-btn ${wordCapturedToast ? "is-captured" : ""}`}
                    onClick={handleCapture}
                    disabled={ttsSnap.status === "preparing"}
                    aria-label={
                      wordCapturedToast ? "Palabra guardada" : "Guardar palabra difícil de esta frase"
                    }
                    title="Guardar palabra difícil de esta frase"
                  >
                    <Icon name={wordCapturedToast ? "check" : "star"} size={22} />
                  </button>
                ) : null}
                {onPrevSentence ? (
                  <button
                    type="button"
                    className="dock-transport-btn dock-audio-step-btn"
                    onClick={onPrevSentence}
                    disabled={ttsSnap.status === "preparing"}
                    aria-label="Frase anterior"
                    title="Frase anterior"
                  >
                    <Icon name="skip-back" size={24} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="dock-audio-play-btn"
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
                    size={26}
                  />
                </button>
                {onNextSentence ? (
                  <button
                    type="button"
                    className="dock-transport-btn dock-audio-step-btn"
                    onClick={onNextSentence}
                    disabled={ttsSnap.status === "preparing"}
                    aria-label="Frase siguiente"
                    title="Frase siguiente"
                  >
                    <Icon name="skip-forward" size={24} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="dock-transport-btn dock-audio-close-btn"
                  onClick={onStopAudio}
                  aria-label="Detener audio y volver a lectura silenciosa"
                  title="Volver a lectura silenciosa"
                >
                  <Icon name="close" size={22} />
                </button>
              </div>

              <div className="dock-tools">
                <button
                  type="button"
                  className="dock-tool dock-speed-btn"
                  onClick={onCycleSpeed}
                  aria-label={`Velocidad de voz: ${ttsSnap.rate}×`}
                >
                  <span className="dock-tool-value">{`${ttsSnap.rate}×`}</span>
                  <span>Velocidad</span>
                </button>
                {onSetRhythm || onToggleWhisperGloss ? (
                  <button
                    type="button"
                    className="dock-tool dock-rhythm-btn"
                    data-active={rhythm !== "continuous" || whisperGloss || undefined}
                    onClick={() => {
                      setIsSleepMenuOpen(false);
                      setIsRhythmMenuOpen((v) => !v);
                    }}
                    aria-label="Ritmo de escucha"
                    aria-expanded={isRhythmMenuOpen}
                  >
                    <Icon name="wave" size={22} />
                    <span>Ritmo</span>
                  </button>
                ) : null}
                {onSetSleepTimer ? (
                  <button
                    type="button"
                    className="dock-tool dock-sleep-btn"
                    data-active={sleepActive || undefined}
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
                  >
                    <Icon name="moon" size={22} />
                    <span>
                      {sleepRemainingMin != null
                        ? `${sleepRemainingMin} min`
                        : sleepAtChapterEnd
                          ? "Fin de cap."
                          : "Temporizador"}
                    </span>
                  </button>
                ) : null}
                {onOpenVoiceSelector ? (
                  <button
                    type="button"
                    className="dock-tool dock-voice-btn"
                    onClick={onOpenVoiceSelector}
                    aria-label="Elegir voz"
                  >
                    <Icon name="speaker" size={22} />
                    <span>Voz</span>
                  </button>
                ) : null}
              </div>
            </>
          )}
        </nav>
      </div>

    </>
  );
}
