// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SmartReaderDock, {
  formatCompactProgress,
  getCoverageBandClass,
  type SmartReaderDockProps,
} from "./SmartReaderDock";
import type { TtsSnapshot } from "../lib/ttsTypes";
import { saveFeatureFlags } from "../lib/settings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SmartReaderDock (Track 2: Dock Inteligente Único)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const idleSnap: TtsSnapshot = {
    status: "idle",
    sessionId: null,
    rate: 1,
    highlight: "sentence",
    pauseReason: null,
  };

  const speakingSnap: TtsSnapshot = {
    status: "speaking",
    sessionId: "sess-1",
    rate: 1.15,
    highlight: "sentence",
    pauseReason: null,
    activeEngine: "kitten-neural",
  };

  const defaultProps: SmartReaderDockProps = {
    progressText: "Pág. 14 de 62 · ~4 min",
    isPureCanvas: false,
    activePreset: "clean",
    onSelectPreset: vi.fn(),
    onOpenAdvancedSettings: vi.fn(),
    onStartAudio: vi.fn(),
    onRecap: vi.fn(),
    ttsSnap: idleSnap,
    onTogglePlayPause: vi.fn(),
    onPrevSentence: vi.fn(),
    onNextSentence: vi.fn(),
    onCycleSpeed: vi.fn(),
    onOpenVoiceSelector: vi.fn(),
    onCaptureWord: vi.fn(),
    onStopAudio: vi.fn(),
  };

  const render = (props: Partial<SmartReaderDockProps> = {}) => {
    act(() => {
      root.render(h(SmartReaderDock, { ...defaultProps, ...props }));
    });
  };

  it("renderiza el modo lectura con progreso, preset activo, escuchar y botón de hilo", () => {
    render();

    expect(container.textContent).toContain("Pág. 14 · ~4m");
    const progressEl = container.querySelector(".dock-progress-meta") as HTMLElement;
    expect(progressEl?.title).toBe("Página 14 de 62 — ~4 min restantes");
    expect(container.textContent).toContain("Papel");
    expect(container.textContent).toContain("Escuchar");
    expect(container.textContent).toContain("Hilo");

    // Botón escuchar dispara onStartAudio
    const listenBtn = container.querySelector(".dock-listen-trigger") as HTMLButtonElement;
    expect(listenBtn).not.toBeNull();
    act(() => listenBtn.click());
    expect(defaultProps.onStartAudio).toHaveBeenCalledTimes(1);

    // Botón hilo dispara onRecap
    const recapBtn = container.querySelector(".dock-recap-trigger") as HTMLButtonElement;
    expect(recapBtn).not.toBeNull();
    act(() => recapBtn.click());
    expect(defaultProps.onRecap).toHaveBeenCalledTimes(1);
  });

  it("«atrás» cierra el popover de modos en vez de salir del libro", () => {
    render();
    act(() => (container.querySelector(".dock-mode-trigger") as HTMLButtonElement).click());
    expect(container.querySelector(".reader-mode-popover")).not.toBeNull();
    // Atrás del navegador: el estado vuelve a la base y llega un popstate.
    act(() => {
      history.replaceState({}, "");
      window.dispatchEvent(new Event("popstate"));
    });
    expect(container.querySelector(".reader-mode-popover")).toBeNull();
  });

  it("el popover ofrece el segmentado de maquetación sin cerrarse", () => {
    const onSelectLayout = vi.fn();
    render({ layout: "scroll", onSelectLayout });
    act(() => (container.querySelector(".dock-mode-trigger") as HTMLButtonElement).click());
    const btns = container.querySelectorAll<HTMLButtonElement>(".reader-mode-layout .segmented button");
    expect(btns).toHaveLength(2);
    expect(btns[0].getAttribute("aria-pressed")).toBe("true");
    act(() => btns[1].click());
    expect(onSelectLayout).toHaveBeenCalledWith("pages");
    expect(container.querySelector(".reader-mode-popover")).not.toBeNull();
  });

  it("con el marcapasos activo el popover trae velocidades y pausa", () => {
    const onSetPacerWpm = vi.fn();
    const onTogglePacerPause = vi.fn();
    const onStopPacer = vi.fn();
    render({
      activePreset: "guided",
      pacer: { paused: false, wpm: 210 },
      onSetPacerWpm,
      onTogglePacerPause,
      onStopPacer,
    });
    act(() => (container.querySelector(".dock-mode-trigger") as HTMLButtonElement).click());
    const speeds = container.querySelectorAll<HTMLButtonElement>(".reader-mode-pacer .segmented button");
    expect(speeds).toHaveLength(3);
    expect(speeds[1].getAttribute("aria-pressed")).toBe("true");
    act(() => speeds[2].click());
    expect(onSetPacerWpm).toHaveBeenCalledWith(270);
    act(() => (container.querySelector(".reader-mode-pacer-toggle") as HTMLButtonElement).click());
    expect(onTogglePacerPause).toHaveBeenCalledTimes(1);
    const btns = container.querySelectorAll<HTMLButtonElement>(".reader-mode-pacer-toggle");
    act(() => btns[1].click());
    expect(onStopPacer).toHaveBeenCalledTimes(1);
  });

  it("abre el popover con los 4 Modos Científicos (Papel, Enfoque, Cadencia, Escucha) y acciones de sesión", () => {
    const onSelectPreset = vi.fn();
    const onStartAudio = vi.fn();
    const onOpenAdvancedSettings = vi.fn();
    const onOpenDeepReading = vi.fn();
    const onStartAudio5Min = vi.fn();
    const onSelectSoundscape = vi.fn();
    render({
      onSelectPreset,
      onStartAudio,
      onOpenAdvancedSettings,
      onOpenDeepReading,
      onStartAudio5Min,
      onSelectSoundscape,
      activePreset: "adhd",
      soundscape: "none",
    });

    // Clic en el disparador de modo
    const modeBtn = container.querySelector(".dock-mode-trigger") as HTMLButtonElement;
    act(() => modeBtn.click());

    // El popover debe aparecer con las 4 tarjetas
    const popover = container.querySelector(".reader-mode-popover");
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain("Papel");
    expect(popover?.textContent).toContain("Enfoque");
    expect(popover?.textContent).toContain("Cadencia");
    expect(popover?.textContent).toContain("Escucha");
    expect(container.querySelectorAll(".reader-mode-card")).toHaveLength(4);

    // Sin onSelectLayout no hay segmentado
    expect(container.querySelector(".reader-mode-layout")).toBeNull();

    // Paisaje sonoro opt-in visible en Enfoque
    const soundBtns = container.querySelectorAll<HTMLButtonElement>(".reader-mode-soundscape .segmented button");
    expect(soundBtns).toHaveLength(4);
    act(() => soundBtns[1].click()); // Biblioteca -> night_library
    expect(onSelectSoundscape).toHaveBeenCalledWith("night_library");

    // Seleccionar Enfoque (card 1)
    const adhdCard = container.querySelectorAll(".reader-mode-card")[1] as HTMLButtonElement;
    act(() => adhdCard.click());
    expect(onSelectPreset).toHaveBeenCalledWith("adhd");

    // Enfoque deja el popover abierto
    expect(container.querySelector(".reader-mode-popover")).not.toBeNull();

    // Acciones de sesión: Retiro y Escuchar 5 min
    const sessionBtns = container.querySelectorAll<HTMLButtonElement>(".reader-mode-session-btn");
    expect(sessionBtns).toHaveLength(2);
    expect(sessionBtns[0].textContent).toContain("Retiro (15–45 min)");
    expect(sessionBtns[1].textContent).toContain("Escuchar 5 min");

    act(() => sessionBtns[0].click());
    expect(onOpenDeepReading).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".reader-mode-popover")).toBeNull();

    // Reabrir y probar Escuchar 5 min
    act(() => modeBtn.click());
    act(() => container.querySelectorAll<HTMLButtonElement>(".reader-mode-session-btn")[1].click());
    expect(onStartAudio5Min).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".reader-mode-popover")).toBeNull();

    // Reabrir y probar tarjeta Escucha (card 3)
    act(() => modeBtn.click());
    const audioCard = container.querySelector(".reader-mode-card--audio") as HTMLButtonElement;
    act(() => audioCard.click());
    expect(onStartAudio).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".reader-mode-popover")).toBeNull();

    // Reabrir y abrir avanzadas
    act(() => modeBtn.click());
    const customizeBtn = container.querySelector(".reader-mode-customize-link") as HTMLButtonElement;
    expect(customizeBtn).not.toBeNull();
    act(() => customizeBtn.click());
    expect(onOpenAdvancedSettings).toHaveBeenCalledTimes(1);
  });

  it("la luna abre el sheet de sueño, elige tiempo y fin de capítulo, y alterna continuar", () => {
    const onSetSleepTimer = vi.fn();
    const onToggleAutoAdvance = vi.fn();
    render({
      ttsSnap: speakingSnap,
      onSetSleepTimer,
      onToggleAutoAdvance,
      autoAdvanceChapter: true,
    });
    const moon = container.querySelector(".dock-sleep-btn") as HTMLButtonElement;
    expect(moon).not.toBeNull();
    act(() => moon.click());
    const sheet = container.querySelector(".dock-sleep-popover");
    expect(sheet).not.toBeNull();
    const opts = Array.from(sheet!.querySelectorAll<HTMLButtonElement>(".dock-sleep-option"));
    expect(opts.map((o) => o.textContent)).toEqual(["5 min", "15 min", "30 min", "45 min", "Fin de capítulo"]);
    act(() => opts[1].click());
    expect(onSetSleepTimer).toHaveBeenLastCalledWith(15 * 60_000);
    expect(container.querySelector(".dock-sleep-popover")).toBeNull();

    act(() => moon.click());
    const chapterEnd = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".dock-sleep-option"),
    ).find((b) => b.textContent === "Fin de capítulo")!;
    act(() => chapterEnd.click());
    expect(onSetSleepTimer).toHaveBeenLastCalledWith({ chapterEnd: true });

    act(() => moon.click());
    const toggle = container.querySelector(".dock-sleep-toggle input") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    act(() => toggle.click());
    expect(onToggleAutoAdvance).toHaveBeenCalledWith(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector(".dock-sleep-popover")).toBeNull();
  });

  it("el sheet de sueño ofrece «Escuchar en segundo plano» con nota honesta y deja el ritmo fuera", () => {
    const onToggleBackgroundAudio = vi.fn();
    render({
      ttsSnap: speakingSnap,
      onSetSleepTimer: vi.fn(),
      onToggleBackgroundAudio,
      backgroundAudio: false,
      onSetRhythm: vi.fn(),
      onToggleWhisperGloss: vi.fn(),
    });
    act(() => (container.querySelector(".dock-sleep-btn") as HTMLButtonElement).click());
    const sleepPopover = container.querySelector(".dock-sleep-popover");
    expect(sleepPopover?.textContent).not.toContain("Ritmo de escucha");
    const toggles = container.querySelectorAll<HTMLInputElement>(".dock-sleep-toggle input");
    expect(toggles).toHaveLength(2);
    act(() => toggles[1].click());
    expect(onToggleBackgroundAudio).toHaveBeenCalledWith(true);
    expect(container.querySelector(".dock-sleep-popover .setting-hint")?.textContent).toMatch(/voz neural/);
  });

  it("expone «Ritmo de escucha» (incluido Acompañado) y «Susurrar significado al guardar» en su propio control del dock de audio", () => {
    const onSetRhythm = vi.fn();
    const onToggleWhisperGloss = vi.fn();
    render({
      ttsSnap: speakingSnap,
      onSetSleepTimer: vi.fn(),
      rhythm: "continuous",
      onSetRhythm,
      whisperGloss: false,
      onToggleWhisperGloss,
    });
    const rhythmBtn = container.querySelector(".dock-rhythm-btn") as HTMLButtonElement;
    expect(rhythmBtn).not.toBeNull();
    expect(rhythmBtn.getAttribute("aria-label")).toBe("Ritmo de escucha");

    act(() => rhythmBtn.click());
    const popover = container.querySelector(".dock-rhythm-popover");
    expect(popover).not.toBeNull();
    const opts = Array.from(popover!.querySelectorAll<HTMLButtonElement>(".dock-sleep-option"));
    expect(opts.map((o) => o.textContent)).toEqual([
      "Continuo",
      "Acompañado",
      "Con respiro",
      "Doble en frases difíciles",
    ]);

    act(() => opts[1].click());
    expect(onSetRhythm).toHaveBeenCalledWith("guided");

    const whisperToggle = popover!.querySelector<HTMLInputElement>(".dock-whisper-toggle input");
    expect(whisperToggle).not.toBeNull();
    expect(whisperToggle!.checked).toBe(false);
    act(() => whisperToggle!.click());
    expect(onToggleWhisperGloss).toHaveBeenCalledWith(true);

    // Abrir sueño cierra ritmo sin dejar dos popovers abiertos
    act(() => (container.querySelector(".dock-sleep-btn") as HTMLButtonElement).click());
    expect(container.querySelector(".dock-rhythm-popover")).toBeNull();
    expect(container.querySelector(".dock-sleep-popover")).not.toBeNull();
  });

  it("muestra la cuenta atrás del sleep timer en la luna", () => {
    render({
      ttsSnap: { ...speakingSnap, sleepTimerEndsAt: Date.now() + 14 * 60_000 + 5_000 },
      onSetSleepTimer: vi.fn(),
    });
    const moon = container.querySelector(".dock-sleep-btn") as HTMLButtonElement;
    expect(moon.textContent).toContain("15m");
    expect(moon.getAttribute("aria-label")).toContain("15 minutos restantes");
  });

  it("muta al Modo Audio en el mismo dock cuando ttsSnap está activo", () => {
    const onTogglePlayPause = vi.fn();
    const onPrevSentence = vi.fn();
    const onNextSentence = vi.fn();
    const onCycleSpeed = vi.fn();
    const onCaptureWord = vi.fn();
    const onStopAudio = vi.fn();

    render({
      ttsSnap: speakingSnap,
      onTogglePlayPause,
      onPrevSentence,
      onNextSentence,
      onCycleSpeed,
      onCaptureWord,
      onStopAudio,
    });

    const dock = container.querySelector(".reader-smart-dock");
    expect(dock?.classList.contains("is-audio-mode")).toBe(true);

    // Play/Pausa
    const playBtn = container.querySelector(".dock-audio-play-btn") as HTMLButtonElement;
    expect(playBtn.textContent).toContain("Pausa");
    act(() => playBtn.click());
    expect(onTogglePlayPause).toHaveBeenCalledTimes(1);

    // Navegación frases
    const stepBtns = container.querySelectorAll(".dock-audio-step-btn");
    expect(stepBtns).toHaveLength(2);
    act(() => (stepBtns[0] as HTMLButtonElement).click());
    expect(onPrevSentence).toHaveBeenCalledTimes(1);
    act(() => (stepBtns[1] as HTMLButtonElement).click());
    expect(onNextSentence).toHaveBeenCalledTimes(1);

    // Velocidad
    expect(container.textContent).toContain("1.15×");

    // Motor HD badge
    expect(container.textContent).toContain("Voz HD");
    expect(container.querySelector(".icon--sparkles")).toBeTruthy();

    // Capturar joya léxica al Cuaderno
    const captureBtn = container.querySelector(".dock-audio-capture-btn") as HTMLButtonElement;
    expect(captureBtn).not.toBeNull();
    expect(captureBtn.getAttribute("aria-label")).toBe("Guardar palabra difícil de esta frase");
    act(() => captureBtn.click());
    expect(onCaptureWord).toHaveBeenCalledTimes(1);
    expect(captureBtn.textContent).toContain("Guardada");

    // Salir del modo audio
    const closeBtn = container.querySelector(".dock-audio-close-btn") as HTMLButtonElement;
    act(() => closeBtn.click());
    expect(onStopAudio).toHaveBeenCalledTimes(1);
  });

  it("activa Modo Lienzo Puro ocultando el dock y mostrando al michi discreto", () => {
    const onOpenCatCorner = vi.fn();
    render({
      isPureCanvas: true,
      onOpenCatCorner,
    });

    const dockWrapper = container.querySelector(".reader-smart-dock-wrapper");
    expect(dockWrapper?.classList.contains("is-pure-canvas")).toBe(true);
    expect(dockWrapper?.getAttribute("data-hidden")).toBe("true");

    const miniCat = container.querySelector(".reader-pure-canvas-cat");
    expect(miniCat?.classList.contains("is-visible")).toBe(true);

    const miniCatBtn = container.querySelector(".reader-mini-cat-btn") as HTMLButtonElement;
    act(() => miniCatBtn.click());
    expect(onOpenCatCorner).toHaveBeenCalledTimes(1);
  });

  it("sin gato (apagado o presencia «off») el Lienzo Puro no muestra al michi", () => {
    render({ isPureCanvas: true });
    expect(container.querySelector(".reader-pure-canvas-cat")).toBeNull();
  });

  describe("Fase 3: Sugerencia Silenciosa de Neuro-Foco en SmartReaderDock", () => {
    it("no muestra la píldora si isFatigued es false", () => {
      render({ isFatigued: false });
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
    });

    it("no muestra la píldora si featureFlags.focusTelemetry está desactivado", () => {
      saveFeatureFlags({ focusTelemetry: false });
      try {
        render({
          focusSuggestion: {
            isFatigued: true,
            reason: "regressions",
            recommendedAid: "paragraph-focus",
          },
        });
        expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
      } finally {
        saveFeatureFlags({ focusTelemetry: true });
      }
    });

    it("muestra la píldora contextual por releídas (regressions) y la activa en 1 toque", () => {
      const onAcceptFocusAid = vi.fn();
      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "regressions",
          recommendedAid: "paragraph-focus",
        },
        onAcceptFocusAid,
      });

      const pill = container.querySelector(".reader-focus-suggestion-pill");
      expect(pill).not.toBeNull();
      expect(pill?.textContent).toContain("¿Enfocar párrafo actual?");

      // Tocar el botón principal activa la ayuda en 1 toque
      const actionBtn = container.querySelector(".reader-focus-pill-action") as HTMLButtonElement;
      expect(actionBtn).not.toBeNull();
      act(() => actionBtn.click());

      expect(onAcceptFocusAid).toHaveBeenCalledWith("paragraph-focus");
      // Queda cerrada tras aceptar
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
    });

    it("muestra la píldora contextual para cadencia sintáctica en L2 o fraseo denso", () => {
      const onAcceptFocusAid = vi.fn();
      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "stall",
          recommendedAid: "syntactic-lines",
        },
        onAcceptFocusAid,
      });

      const pill = container.querySelector(".reader-focus-suggestion-pill");
      expect(pill?.textContent).toContain("¿Activar cadencia por frases?");

      const actionBtn = container.querySelector(".reader-focus-pill-action") as HTMLButtonElement;
      act(() => actionBtn.click());
      expect(onAcceptFocusAid).toHaveBeenCalledWith("syntactic-lines");
    });

    it("muestra la píldora contextual para regla de lectura", () => {
      const onAcceptFocusAid = vi.fn();
      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "stall",
          recommendedAid: "focus-ruler",
        },
        onAcceptFocusAid,
      });

      const pill = container.querySelector(".reader-focus-suggestion-pill");
      expect(pill?.textContent).toContain("¿Activar regla de lectura?");

      const actionBtn = container.querySelector(".reader-focus-pill-action") as HTMLButtonElement;
      act(() => actionBtn.click());
      expect(onAcceptFocusAid).toHaveBeenCalledWith("focus-ruler");
    });


    it("ofrece escuchar los próximos 5 min ante fatiga cognitiva/visual (Fase 3)", () => {
      const onStartAudio5Min = vi.fn();
      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "regressions",
          recommendedAid: "paragraph-focus",
        },
        onStartAudio5Min,
      });

      const audioBtn = container.querySelector(".reader-focus-pill-audio") as HTMLButtonElement;
      expect(audioBtn).not.toBeNull();
      expect(audioBtn.textContent).toContain("Escuchar 5 min");

      act(() => audioBtn.click());
      expect(onStartAudio5Min).toHaveBeenCalled();
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
    });

    it("al tocar ✕ en la píldora ofrece opciones para silenciar en este libro o siempre", () => {
      const onMuteFocusForBook = vi.fn();
      const onDisableFocusGlobally = vi.fn();

      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "regressions",
          recommendedAid: "paragraph-focus",
        },
        onMuteFocusForBook,
        onDisableFocusGlobally,
      });

      // Tocar el botón ✕ de la píldora
      const closeBtn = container.querySelector(".reader-focus-pill-close") as HTMLButtonElement;
      expect(closeBtn).not.toBeNull();
      act(() => closeBtn.click());

      // Deben aparecer las opciones de silenciado
      const muteBookBtn = container.querySelector(".reader-focus-mute-book-btn") as HTMLButtonElement;
      const disableAlwaysBtn = container.querySelector(".reader-focus-disable-always-btn") as HTMLButtonElement;
      expect(muteBookBtn).not.toBeNull();
      expect(disableAlwaysBtn).not.toBeNull();
      expect(muteBookBtn.textContent).toContain("No sugerir en este libro");
      expect(disableAlwaysBtn.textContent).toContain("Desactivar sugerencias de enfoque siempre");

      // Tocar silenciar en este libro
      act(() => muteBookBtn.click());
      expect(onMuteFocusForBook).toHaveBeenCalledTimes(1);
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
    });

    it("permite desactivar sugerencias siempre desde las opciones de la píldora", () => {
      const onDisableFocusGlobally = vi.fn();

      render({
        isFatigued: true,
        recommendedFocusAid: "syntactic-lines",
        onDisableFocusGlobally,
      });

      const closeBtn = container.querySelector(".reader-focus-pill-close") as HTMLButtonElement;
      act(() => closeBtn.click());

      const disableAlwaysBtn = container.querySelector(".reader-focus-disable-always-btn") as HTMLButtonElement;
      act(() => disableAlwaysBtn.click());
      expect(onDisableFocusGlobally).toHaveBeenCalledTimes(1);
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
    });

    it("no interrumpe en modo audio ni en lienzo puro", () => {
      render({
        isFatigued: true,
        ttsSnap: speakingSnap,
      });
      // En modo audio no se muestra la píldora de lectura
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();

      render({
        isFatigued: true,
        isPureCanvas: true,
      });
      // En lienzo puro tampoco
      expect(container.querySelector(".reader-focus-suggestion-pill")).toBeNull();
    });
  });

  describe("Fase 1: Geometría Responsiva, Popover sin Colisión y Cápsula", () => {
    it("formatCompactProgress formatea texto largo a versión compacta y genera title accesible", () => {
      const capResult = formatCompactProgress("Cap. 13 de 96 · ~5 min");
      expect(capResult.compact).toBe("Cap. 13 · ~5m");
      expect(capResult.title).toBe("Capítulo 13 de 96 — ~5 min restantes");

      const pagResult = formatCompactProgress("Pág. 14 de 62 · ~4 min");
      expect(pagResult.compact).toBe("Pág. 14 · ~4m");
      expect(pagResult.title).toBe("Página 14 de 62 — ~4 min restantes");

      const noMinResult = formatCompactProgress("Cap. 5 de 20");
      expect(noMinResult.compact).toBe("Cap. 5");
      expect(noMinResult.title).toBe("Capítulo 5 de 20");
    });

    it("incluye etiquetas colapsables dock-action-label-collapsible en botones de acción", () => {
      render();

      const listenLabel = container.querySelector(".dock-listen-trigger .dock-action-label-collapsible");
      expect(listenLabel).not.toBeNull();
      expect(listenLabel?.textContent).toBe("Escuchar");

      const recapLabel = container.querySelector(".dock-recap-trigger .dock-action-label-collapsible");
      expect(recapLabel).not.toBeNull();
      expect(recapLabel?.textContent).toBe("Hilo");
    });

    it("el popover incluye dock-mode-popover-footer y botón con dock-mode-customize-btn", () => {
      render();

      const modeBtn = container.querySelector(".dock-mode-trigger") as HTMLButtonElement;
      act(() => modeBtn.click());

      const popover = container.querySelector(".dock-mode-popover");
      expect(popover).not.toBeNull();

      const footer = container.querySelector(".dock-mode-popover-footer");
      expect(footer).not.toBeNull();

      const customizeBtn = footer?.querySelector(".dock-mode-customize-btn") as HTMLButtonElement;
      expect(customizeBtn).not.toBeNull();
      expect(customizeBtn.textContent).toContain("Personalizar opciones avanzadas");
    });
  });

  describe("Fase 3: Acoplamiento del Gato (Perch Mode) y Backdrop de Inmersión", () => {
    it("posa al gato en dock-companion-perch sobre la repisa de la cápsula sin invadir dock-actions-group", () => {
      const companionNode = h("div", { "data-testid": "mock-cat" }, "Michi");
      render({ companionSlot: companionNode });

      const perchSlot = container.querySelector(".dock-companion-slot.dock-companion-perch");
      expect(perchSlot).not.toBeNull();
      expect(perchSlot?.textContent).toContain("Michi");

      // dock-actions-group NO contiene el slot del gato (libera 40px horizontales)
      const actionsGroup = container.querySelector(".dock-actions-group");
      expect(actionsGroup?.querySelector(".dock-companion-slot")).toBeNull();
    });

    it("oculta suavemente al gato con data-popover-open cuando el popover de modos se abre", () => {
      const companionNode = h("div", { "data-testid": "mock-cat" }, "Michi");
      render({ companionSlot: companionNode });

      const perchSlot = container.querySelector(".dock-companion-perch");
      expect(perchSlot?.getAttribute("data-popover-open")).toBeNull();

      // Abrir popover
      const modeBtn = container.querySelector(".dock-mode-trigger") as HTMLButtonElement;
      act(() => modeBtn.click());

      // El slot recibe data-popover-open="true" para su transición de opacidad
      expect(perchSlot?.getAttribute("data-popover-open")).toBe("true");

      // Cerrar popover
      act(() => modeBtn.click());
      expect(perchSlot?.getAttribute("data-popover-open")).toBeNull();
    });

    it("renderiza backdrop transparente que cierra el popover sin disparar eventos de navegación", () => {
      render();

      const modeBtn = container.querySelector(".dock-mode-trigger") as HTMLButtonElement;
      act(() => modeBtn.click());

      const backdrop = container.querySelector(".dock-mode-popover-backdrop") as HTMLDivElement;
      expect(backdrop).not.toBeNull();

      // Al hacer clic en el backdrop, el popover se cierra
      act(() => backdrop.click());
      expect(container.querySelector(".dock-mode-popover")).toBeNull();
    });
  });

  describe("Fase 2: Desambiguación del Porcentaje de Cobertura Léxica", () => {
    it("getCoverageBandClass asigna las clases semánticas correctas según umbral", () => {
      expect(getCoverageBandClass(96)).toBe("is-easy");
      expect(getCoverageBandClass(95)).toBe("is-easy");
      expect(getCoverageBandClass(92)).toBe("is-moderate");
      expect(getCoverageBandClass(90)).toBe("is-moderate");
      expect(getCoverageBandClass(89)).toBe("is-challenging");
      expect(getCoverageBandClass(75)).toBe("is-challenging");
    });

    it("renderiza la píldora de vocabulario del capítulo con el prefijo Vocab. y clase semántica", () => {
      const onOpenGlossary = vi.fn();
      render({ coveragePct: 92, onOpenGlossary });

      const pill = container.querySelector(".smart-dock-pill") as HTMLButtonElement;
      expect(pill).not.toBeNull();
      expect(pill.classList.contains("is-moderate")).toBe(true);
      expect(pill.getAttribute("aria-label")).toBe(
        "Vocabulario conocido del capítulo: 92%. Toca para abrir el glosario",
      );
      expect(pill.textContent).toContain("Vocab.");
      expect(pill.textContent).toContain("92%");

      act(() => pill.click());
      expect(onOpenGlossary).toHaveBeenCalledTimes(1);
    });
  });

  describe("Fase 1: Píldora de Progreso Invisible y Récord Contextual (Anti-Abandono)", () => {
    it("renderiza la píldora de progreso con el formato exacto 'Llevas {progress}% · {weeklyWords} palabras nuevas esta semana'", () => {
      render({
        bookProgressPct: 42,
        weeklyWordsCount: 7,
      });

      const pill = container.querySelector(".reader-progress-invisible-pill");
      expect(pill).not.toBeNull();
      expect(pill?.textContent?.trim()).toBe("Llevas 42% · 7 palabras nuevas esta semana");
    });

    it("auto-oculta la píldora cuando isReadingActive es true", () => {
      render({
        bookProgressPct: 60,
        weeklyWordsCount: 12,
        isReadingActive: true,
      });

      const pill = container.querySelector(".reader-progress-invisible-pill");
      expect(pill).not.toBeNull();
      expect(pill?.classList.contains("is-hidden")).toBe(true);
    });

    it("mantiene oculta la píldora tras hacer scroll y la muestra al revelar el chrome o cambiar de capítulo", () => {
      vi.useFakeTimers();
      try {
        render({
          progressText: "Cap. 2 de 8 · ~10 min",
          bookProgressPct: 25,
          weeklyWordsCount: 5,
          isPureCanvas: false,
        });

        act(() => {
          window.dispatchEvent(new Event("scroll"));
          vi.advanceTimersByTime(3000);
        });
        expect(
          container.querySelector(".reader-progress-invisible-pill")?.classList.contains("is-hidden"),
        ).toBe(true);

        // Cambio de capítulo vuelve a revelar la píldora
        render({
          progressText: "Cap. 3 de 8 · ~12 min",
          bookProgressPct: 38,
          weeklyWordsCount: 5,
          isPureCanvas: false,
        });
        expect(
          container.querySelector(".reader-progress-invisible-pill")?.classList.contains("is-hidden"),
        ).toBe(false);

        // Nuevo scroll la oculta; salir de lienzo puro la vuelve a revelar
        act(() => {
          window.dispatchEvent(new Event("scroll"));
        });
        expect(
          container.querySelector(".reader-progress-invisible-pill")?.classList.contains("is-hidden"),
        ).toBe(true);

        render({
          progressText: "Cap. 3 de 8 · ~12 min",
          bookProgressPct: 38,
          weeklyWordsCount: 5,
          isPureCanvas: true,
        });
        render({
          progressText: "Cap. 3 de 8 · ~12 min",
          bookProgressPct: 38,
          weeklyWordsCount: 5,
          isPureCanvas: false,
        });
        expect(
          container.querySelector(".reader-progress-invisible-pill")?.classList.contains("is-hidden"),
        ).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("muestra el toast sutil de récord mensual cuando recordToast está presente", () => {
      render({
        recordToast: "Nuevo récord: tu lectura más larga este mes",
      });

      const toast = container.querySelector(".reader-record-toast");
      expect(toast).not.toBeNull();
      expect(toast?.textContent).toContain("Nuevo récord: tu lectura más larga este mes");
      expect(toast?.querySelector("svg")).not.toBeNull();
    });
  });

  it("modo audio: iconos SVG en vez de emojis, progreso y motivo de pausa", () => {
    render({ ttsSnap: speakingSnap });
    const dock = container.querySelector(".is-audio-mode") as HTMLElement;
    expect(dock).not.toBeNull();
    expect(dock.textContent).toContain("Pág. 14 · ~4m");
    expect(dock.querySelectorAll("svg").length).toBeGreaterThanOrEqual(5);
    expect(dock.textContent).not.toMatch(/[⏮⏳⏸▶⏭★✓✕🏆🎧]/u);
    expect(dock.querySelector(".dock-audio-pause-reason")).toBeNull();

    render({
      ttsSnap: { ...speakingSnap, status: "paused", pauseReason: "word_lookup" },
    });
    expect(container.querySelector(".dock-audio-pause-reason")?.textContent).toBe(
      "En pausa · tocaste una palabra",
    );
  });

  describe("Fase 3: Sugerencia contextual L2/complejidad, señales transparentes y Receta óptica", () => {
    it("muestra sugerencia contextual y badge Recomendado en Cadencia si está en Papel con L2 o cobertura < 90%", () => {
      render({
        activePreset: "clean",
        isForeignLanguage: true,
        coveragePct: 84,
      });

      const modeBtn = container.querySelector(".dock-mode-trigger") as HTMLButtonElement;
      act(() => modeBtn.click());

      const hint = container.querySelector(".reader-mode-context-hint");
      expect(hint).not.toBeNull();
      expect(hint?.textContent).toContain("Capítulo exigente (84%) en otro idioma");

      const badge = container.querySelector(".reader-mode-card-badge");
      expect(badge?.textContent).toBe("Recomendado");
      expect(badge?.closest(".reader-mode-card")?.textContent).toContain("Cadencia");
    });

    it("oculta la sugerencia contextual fuera de Papel o cuando no hay señal L2/dificultad", () => {
      render({
        activePreset: "guided",
        isForeignLanguage: true,
        coveragePct: 84,
      });
      act(() => (container.querySelector(".dock-mode-trigger") as HTMLButtonElement).click());
      expect(container.querySelector(".reader-mode-context-hint")).toBeNull();
      expect(container.querySelector(".reader-mode-card-badge")).toBeNull();

      render({
        activePreset: "clean",
        isForeignLanguage: false,
        coveragePct: 96,
      });
      act(() => (container.querySelector(".dock-mode-trigger") as HTMLButtonElement).click());
      expect(container.querySelector(".reader-mode-context-hint")).toBeNull();
    });

    it("prefija la señal observable en el micro-copy de la píldora de Neuro-Foco", () => {
      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "regressions",
          recommendedAid: "paragraph-focus",
        },
      });
      expect(container.querySelector(".reader-focus-suggestion-pill")?.textContent).toContain(
        "Releíste varias veces · ¿Enfocar párrafo actual?",
      );

      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "stall",
          recommendedAid: "syntactic-lines",
        },
      });
      expect(container.querySelector(".reader-focus-suggestion-pill")?.textContent).toContain(
        "Pasaje denso · ¿Activar cadencia por frases?",
      );

      render({
        focusSuggestion: {
          isFatigued: true,
          reason: "sustained-load",
          recommendedAid: "paragraph-focus",
        },
      });
      expect(container.querySelector(".reader-focus-suggestion-pill")?.textContent).toContain(
        "Llevas un buen tramo · ¿Enfocar párrafo actual?",
      );
    });

    it("abre Receta Óptica desde el pie del popover cuando onOpenOpticalRecipe está presente", () => {
      const onOpenOpticalRecipe = vi.fn();
      render({ onOpenOpticalRecipe });

      act(() => (container.querySelector(".dock-mode-trigger") as HTMLButtonElement).click());
      const recipeBtn = container.querySelector(".reader-mode-recipe-link") as HTMLButtonElement;
      expect(recipeBtn).not.toBeNull();
      expect(recipeBtn.textContent).toContain("Ajustar a tus ojos (30 s)");

      act(() => recipeBtn.click());
      expect(onOpenOpticalRecipe).toHaveBeenCalledTimes(1);
      expect(container.querySelector(".reader-mode-popover")).toBeNull();
    });
  });
});


