import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  createTtsController,
  extractHerbarioWordsFromSentence,
  TtsAudioController,
  type HerbarioWordState,
  type TtsController,
} from '../lib/ttsController';
import {
  downloadKittenModel,
  isKittenModelCached,
  kittenTtsEngine,
  unlockAudioContext,
} from '../lib/kittenTtsEngine';
import {
  TTS_IDLE,
  TTS_PLAYER_RATES,
  type KittenVoiceId,
  type TtsEngineMode,
  type TtsRate,
  type TtsSnapshot,
  type TtsStatus,
  type TtsVoiceOption,
} from '../lib/ttsTypes';
import {
  consentTts,
  hasKittenConsent,
  isKittenVoiceURI,
  loadTtsSettings,
  type TtsRhythm,
  saveTtsSettings,
  setKittenConsent,
} from '../lib/ttsSettings';
import { isFeatureFlagEnabled } from '../lib/settings';
import { PIPER_VOICE_ID } from '../lib/piperModel';
import {
  noteTtsProgrammaticScroll,
  withTtsProgrammaticNav,
} from '../lib/ttsGuards';
import { firstVisibleSentence, sentenceIndexForAnchor, sentenceIndexForLanding } from '../lib/ttsSentences';
import { loadTtsLandingPosition, type TtsLandingPosition } from '../lib/tts-landing';
import { anchorAtViewTop } from '../lib/reading-location';
import { pageOfElement, type PageLayout } from '../lib/pagination';
import type { ChapterCatalog } from '../lib/chapters';
import { chapterTargetForElement } from '../lib/chapter-labels';
import type { SavedBookPosition } from '../lib/idb';
import type { VisitEventDraft } from '../lib/reading-events';
import type { FocusSuggestion } from '../components/SmartReaderDock';
import { triggerHaptic } from '../lib/deep-reading';
import { mediaSessionReset, startSilentKeepAlive, syncMediaSession } from '../lib/ttsMediaSession';
import { holdServiceWorkerReload } from '../lib/sw-register';
import { trackPlanEvent } from '../lib/plan-events';

export type ReaderNavigateFn = (
  intent: "initial" | "chapter" | "resume" | "lookup" | "return",
  target: {
    index: number;
    fragment?: string;
    restore?: {
      ratio?: number;
      anchor?: string;
      snippet?: string;
      fragment?: string;
      at?: "end";
    };
  },
) => Promise<unknown> | void;

const LISTEN_SESSION_MS = 60_000;

export interface UseReaderTtsParams {
  /** La voz terminó un capítulo: de la sección `from` a `to`. */
  onChapterClosed?: (from: number, to: number) => void;
  // Modo autónomo (usado en hooks.test.ts)
  sectionDoc?: Document | null;
  onAdvanceSection?: () => void;
  onShowNotice?: (msg: string) => void;

  // Modo integrado Reader.tsx
  bookHash?: string;
  // Título limpio (bookDisplayName) para la notificación multimedia.
  bookTitle?: string;
  state?: string;
  language?: string;
  sectionIndex?: number;
  sectionIndexRef?: MutableRefObject<number>;
  stateRef?: MutableRefObject<string>;
  containerRef?: MutableRefObject<HTMLDivElement | null>;
  catalogRef?: MutableRefObject<ChapterCatalog | null>;
  metricsRef?: MutableRefObject<PageLayout | null>;
  layoutRef?: MutableRefObject<"scroll" | "pages">;
  /**
   * Petición de la estantería: con sección arranca en el landing guardado
   * («Continuar escuchando»); sin ella, donde el libro quedó abierto («Escuchar»).
   */
  pendingAudioResume?: { key: number; sectionIndex?: number; firstListen?: boolean } | null;
  /** Páginas: destino aún sin colocar; el audio espera a que se resuelva. */
  pendingPageRef?: MutableRefObject<unknown>;
  /** Arrancó el audio pedido desde la estantería: hay que enseñar el reproductor. */
  onShelfListenStarted?: () => void;
  latestPositionRef?: MutableRefObject<SavedBookPosition | null>;
  companion?: {
    open: boolean;
    modalOpen: boolean;
    reducedMotion: boolean;
  };
  docHidden?: boolean;
  selection?: unknown;
  sheet?: unknown;
  panelsOpen?: boolean;
  prep?: unknown;
  fatigueNotice?: boolean;
  setPageIdx?: (page: number) => void;
  setCompanionAudioSuppressed?: (suppressed: boolean) => void;
  navigate?: ReaderNavigateFn;
  trackEvent?: (draft: VisitEventDraft) => void;
  noteActivity?: (force?: boolean) => void;
  closeSheet?: () => void;
  capturePosition?: () => SavedBookPosition | null;
  setFatigueNotice?: (value: boolean) => void;
  setFatigueSuggestion?: (value: FocusSuggestion | null) => void;
  /** Ritmos «guided» y «double»: la oración lleva una palabra retadora. */
  isHardSentence?: (text: string) => boolean;
  /** Idioma para susurrar glosas locales (por defecto el del libro). */
  glossLanguage?: string;
  /** Palabras del Herbario en memoria para registrar escuchas sin detenerse (sin mutar FSRS). */
  savedWordsRef?: MutableRefObject<readonly HerbarioWordState[]>;
  /** Etiqueta visible del capítulo actual (destino del índice, no la sección). */
  currentChapterLabel?: string | null;
}

// Espera entre «ready» y el arranque pedido desde la estantería: cubre los
// cuadros de la restauración (50 ms con la pestaña oculta).
const AUDIO_RESUME_WAIT_MS = 120;
const AUDIO_RESUME_MAX_TRIES = 20;
const FIRST_LISTEN_NOTICE =
  "Lecta no envía el texto de tu libro a ningún servidor para leerlo. Cambia la voz en el reproductor.";

export function useReaderTts(params: UseReaderTtsParams = {}) {
  const {
    sectionDoc,
    onAdvanceSection,
    onShowNotice = () => undefined,
    bookHash = "",
    bookTitle = "",
    state = "idle",
    onChapterClosed,
    language = "es",
    sectionIndex = 0,
    sectionIndexRef,
    stateRef,
    containerRef,
    catalogRef,
    metricsRef,
    layoutRef,
    latestPositionRef,
    pendingAudioResume = null,
    pendingPageRef,
    onShelfListenStarted,
    companion,
    docHidden = false,
    selection = null,
    sheet = null,
    panelsOpen = false,
    prep = null,
    fatigueNotice = false,
    setPageIdx,
    setCompanionAudioSuppressed,
    navigate = () => undefined,
    trackEvent = () => undefined,
    noteActivity = () => undefined,
    closeSheet = () => undefined,
    capturePosition = () => null,
    setFatigueNotice = () => undefined,
    setFatigueSuggestion = () => undefined,
    isHardSentence,
    glossLanguage,
    savedWordsRef,
    currentChapterLabel = null,
  } = params;
  // Etiqueta al arrancar: la del capítulo donde está el lector, no la
  // primera entrada del rango de la sección.
  const currentChapterLabelRef = useRef<string | null>(currentChapterLabel);
  useEffect(() => {
    currentChapterLabelRef.current = currentChapterLabel;
  }, [currentChapterLabel]);

  // Controlador Reader (integración completa de lectura)
  const ttsRef = useRef<TtsController | null>(null);
  const [ttsSnap, setTtsSnap] = useState<TtsSnapshot>(TTS_IDLE);
  const [ttsConsentOpen, setTtsConsentOpen] = useState(false);
  // Landing de «Continuar escuchando»: lo consume una sola vez resolveStartIndex.
  const landingStartRef = useRef<TtsLandingPosition | null>(null);
  const appliedAudioResumeKeyRef = useRef(0);
  const [voiceSelectorOpen, setVoiceSelectorOpen] = useState(false);
  const [ttsDownloadProgress, setTtsDownloadProgress] = useState<number | null>(null);
  const [isKittenModelDownloaded, setIsKittenModelDownloaded] = useState(false);
  const [sleepTimerActive, setSleepTimerActive] = useState(false);
  const [backgroundAudio, setBackgroundAudioState] = useState<boolean>(
    () => loadTtsSettings().backgroundAudio,
  );
  const [whisperGloss, setWhisperGlossState] = useState<boolean>(
    () => loadTtsSettings().whisperGloss,
  );
  // Aviso ligero 1-toque al cerrar WordPanel tras pausa por consulta léxica.
  const [wordLookupResumePrompt, setWordLookupResumePrompt] = useState(false);
  const [prevHasSelection, setPrevHasSelection] = useState(Boolean(selection));
  const hasSelection = Boolean(selection);
  if (prevHasSelection !== hasSelection) {
    setPrevHasSelection(hasSelection);
    if (
      prevHasSelection &&
      !hasSelection &&
      ttsSnap.status === "paused" &&
      ttsSnap.pauseReason === "word_lookup"
    ) {
      setWordLookupResumePrompt(true);
    } else if (hasSelection) {
      setWordLookupResumePrompt(false);
    }
  }
  const showWordLookupResumePrompt =
    wordLookupResumePrompt &&
    !hasSelection &&
    ttsSnap.status === "paused" &&
    ttsSnap.pauseReason === "word_lookup";
  useEffect(() => {
    if (!showWordLookupResumePrompt) return;
    const id = window.setTimeout(() => setWordLookupResumePrompt(false), 8000);
    return () => window.clearTimeout(id);
  }, [showWordLookupResumePrompt]);

  // Palabras del Herbario oídas de corrido por capítulo (solo memoria de sesión).
  const heardByTargetRef = useRef<Map<string, Map<string, string>>>(new Map());
  const [heardVersion, setHeardVersion] = useState(0);
  useEffect(() => {
    heardByTargetRef.current.clear();
  }, [bookHash]);

  // Controlador simplificado de audio
  const audioControllerRef = useRef<TtsAudioController | null>(null);
  const [audioStatus, setAudioStatus] = useState<TtsStatus>('idle');
  const [rate, setRate] = useState<number>(() => loadTtsSettings().rate);
  const [voiceURI, setVoiceURI] = useState<string | null>(() => loadTtsSettings().voiceURI ?? null);
  const [voices, setVoices] = useState<TtsVoiceOption[]>([]);
  const [currentSentence, setCurrentSentence] = useState<string>('');
  const [sentenceIndex, setSentenceIndex] = useState(0);
  const [sentenceCount, setSentenceCount] = useState(0);
  const [showConsentDialog, setShowConsentDialog] = useState(false);
  const [pendingVoiceURI, setPendingVoiceURI] = useState<string | null>(null);

  // Motor neural del libro: es → Piper VITS, resto → Kitten nano 0.8.
  const neuralKind = language?.toLowerCase().startsWith("es") ? "piper" : "kitten";

  // Verificar si el modelo neural del idioma está descargado al abrir el diálogo
  useEffect(() => {
    if (ttsConsentOpen) {
      void kittenTtsEngine.isEngineModelDownloaded(neuralKind).then((downloaded) => {
        setIsKittenModelDownloaded(downloaded);
      });
    }
  }, [ttsConsentOpen, neuralKind]);

  const handleDeleteTtsModel = useCallback(async () => {
    await kittenTtsEngine.removeDownloadedModel(neuralKind);
    setIsKittenModelDownloaded(false);
    setTtsDownloadProgress(null);
  }, [neuralKind]);

  // Espejos de funciones para el controlador Reader
  const ttsFns = useRef({
    navigate,
    trackEvent,
    noteActivity,
    onStatus: onShowNotice,
    reducedMotion: companion?.reducedMotion ?? false,
    language,
    glossLanguage: glossLanguage ?? language,
    closeSheet,
    bookHash,
    isHardSentence,
    savedWordsRef,
    onChapterClosed,
  });

  useEffect(() => {
    ttsFns.current = {
      navigate,
      trackEvent,
      noteActivity,
      onStatus: onShowNotice,
      reducedMotion: companion?.reducedMotion ?? false,
      language,
      glossLanguage: glossLanguage ?? language,
      closeSheet,
      bookHash,
      isHardSentence,
      savedWordsRef,
      onChapterClosed,
    };
  });

  // Inicialización del controlador completo de lectura en voz alta cuando se dispone de containerRef
  useEffect(() => {
    if (!containerRef) return;
    const ctl = createTtsController({
      language: () => ttsFns.current.language,
      glossLanguage: () => ttsFns.current.glossLanguage,
      isHardSentence: (text) => ttsFns.current.isHardSentence?.(text) ?? false,
      onSentenceFinished: (text, { targetId }) => {
        const saved = ttsFns.current.savedWordsRef?.current;
        if (!saved?.length) return;
        const hits = extractHerbarioWordsFromSentence(text, saved);
        if (!hits.length) return;
        let byLemma = heardByTargetRef.current.get(targetId);
        if (!byLemma) {
          byLemma = new Map();
          heardByTargetRef.current.set(targetId, byLemma);
        }
        let added = false;
        for (const hit of hits) {
          if (!byLemma.has(hit.lemma)) {
            byLemma.set(hit.lemma, hit.form);
            added = true;
          }
        }
        if (added) setHeardVersion((v) => v + 1);
      },
      onChapterFinished: (from, to) => ttsFns.current.onChapterClosed?.(from, to),
      root: () => containerRef.current,
      sectionIndex: () => sectionIndexRef?.current ?? 0,
      sectionReady: () => (stateRef ? stateRef.current === "ready" : state === "ready"),
      navigateSection: (index) => {
        withTtsProgrammaticNav(() => {
          void ttsFns.current.navigate("resume", { index });
        });
      },
      // Síncrono a propósito: ningún await entre aquí y navigateSection.
      resolveNextChapter: (after) => {
        const r = (catalogRef?.current?.ranges ?? []).find(
          (x) => x.startSection <= after && after < x.endSection,
        );
        if (!r) return null;
        return {
          bookHash: ttsFns.current.bookHash,
          targetId: r.target.id,
          startSection: r.startSection,
          endSection: r.endSection,
          sectionIndex: r.startSection,
          chapterLabel: r.target.label,
        };
      },
      chapterLabelAt: (el) => {
        const root = containerRef?.current;
        if (!root) return null;
        return (
          chapterTargetForElement(catalogRef?.current ?? null, sectionIndexRef?.current ?? 0, root, el)
            ?.label ?? null
        );
      },
      reveal: (el) => {
        noteTtsProgrammaticScroll();
        const metrics = metricsRef?.current;
        if (layoutRef?.current === "pages" && metrics && setPageIdx) {
          setPageIdx(pageOfElement(el, metrics));
          return;
        }
        el.scrollIntoView({
          block: "center",
          behavior: ttsFns.current.reducedMotion ? "auto" : "smooth",
        });
      },
      emit: (draft) => ttsFns.current.trackEvent(draft as unknown as VisitEventDraft),
      noteActivity: () => ttsFns.current.noteActivity(true),
      onNotice: (msg) => onShowNotice(msg),
      onSnapshot: (snap) => {
        setTtsSnap(snap);
        if (snap.status === "idle" || snap.status === "stopping") {
          setSleepTimerActive(false);
        }
      },
      onSessionEnd: (reason) => {
        setSleepTimerActive(false);
        if (reason === "error") ttsFns.current.onStatus("No se pudo leer en voz alta.");
      },
      resolveStartIndex: (items) => {
        const landing = landingStartRef.current;
        landingStartRef.current = null;
        const currentIdx = sectionIndexRef?.current ?? 0;
        if (landing && landing.sectionIndex === currentIdx) {
          const at = sentenceIndexForLanding(items, landing);
          if (at >= 0) return at;
        }
        // El ancla guardada nombra un párrafo: si viene cortado por arriba, la
        // voz retrocedía a su primera frase, fuera de la vista. Nunca antes de
        // lo que se ve.
        let visible = -1;
        const root = containerRef.current;
        if (root) {
          const box =
            layoutRef?.current === "pages"
              ? root.closest(".page-viewport")?.getBoundingClientRect()
              : null;
          // La barra superior no se descuenta: tapa a ratos, y la posición de
          // lectura también se mide desde el borde de la ventana.
          visible = firstVisibleSentence(
            items,
            root,
            box ?? { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
          );
        }
        const saved = latestPositionRef?.current;
        const anchor =
          saved?.sectionIndex === currentIdx && saved.anchor
            ? saved.anchor
            : containerRef.current
              ? anchorAtViewTop(containerRef.current)
              : null;
        return Math.max(visible, sentenceIndexForAnchor(items, anchor));
      },
    });

    ttsRef.current = ctl;
    return () => {
      ctl.destroy();
      ttsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef]);

  // Inicialización del controlador standalone si se provee sectionDoc sin containerRef
  useEffect(() => {
    if (containerRef) return;
    const initialSettings = loadTtsSettings();
    const ctrl = new TtsAudioController({
      onStateChange: (snap: {
        status: TtsStatus;
        currentSentenceText: string;
        currentIndex: number;
        totalSentences: number;
      }) => {
        setAudioStatus(snap.status);
        setCurrentSentence(snap.currentSentenceText);
        setSentenceIndex(snap.currentIndex);
        setSentenceCount(snap.totalSentences);
      },
      onVoicesChange: (available: TtsVoiceOption[]) => {
        const allowNeural = isFeatureFlagEnabled('neuralTts');
        const filtered = allowNeural
          ? available
          : available.filter((v) => !v.isNeural && !isKittenVoiceURI(v.id));
        setVoices(filtered);
      },
      onSectionEnd: () => {
        onAdvanceSection?.();
      },
      onDownloadProgress: (pct: number) => {
        setTtsDownloadProgress(pct >= 100 ? null : pct);
      },
      onError: (msg: string) => {
        onShowNotice(msg);
      },
    });

    ctrl.setRate(initialSettings.rate);
    ctrl.setVoice(initialSettings.voiceURI ?? null);
    audioControllerRef.current = ctrl;

    return () => {
      ctrl.stop();
      ctrl.dispose();
      audioControllerRef.current = null;
    };
  }, [containerRef, onAdvanceSection, onShowNotice]);

  useEffect(() => {
    if (!audioControllerRef.current || !sectionDoc) return;
    audioControllerRef.current.attachDocument(sectionDoc);
  }, [sectionDoc]);

  // Pausas automáticas de la sesión (visibilidad, panel abierto, fatiga, consulta léxica)
  useEffect(() => {
    const ctl = ttsRef.current;
    if (!ctl) return;
    if (ttsSnap.status !== "speaking" && ttsSnap.status !== "preparing") return;
    const keepsPlayingHidden = ctl.canPlayInBackground?.() ?? false;
    if (docHidden && !sleepTimerActive && ttsSnap.sleepTimerEndsAt == null && !ttsSnap.sleepAtChapterEnd && !keepsPlayingHidden) ctl.pause("visibility");
    else if (selection) ctl.pause("word_lookup");
    else if (sheet || panelsOpen || prep || companion?.open || companion?.modalOpen) ctl.pause("panel_opened");
    else if (fatigueNotice) ctl.pause("fatigue");
  }, [
    ttsSnap.status,
    ttsSnap.sleepTimerEndsAt,
    ttsSnap.sleepAtChapterEnd,
    ttsSnap.activeEngine,
    docHidden,
    sleepTimerActive,
    backgroundAudio,
    selection,
    sheet,
    panelsOpen,
    prep,
    companion?.open,
    companion?.modalOpen,
    fatigueNotice,
  ]);

  // Sección terminada de pintar
  useEffect(() => {
    if (state === "ready") ttsRef.current?.onSectionRendered();
  }, [state, sectionIndex]);

  // Supresión de audio del compañero mientras TTS habla
  useEffect(() => {
    if (setCompanionAudioSuppressed) {
      setCompanionAudioSuppressed(ttsSnap.status === "speaking");
      return () => setCompanionAudioSuppressed(false);
    }
  }, [ttsSnap.status, setCompanionAudioSuppressed]);

  const startTts = useCallback(() => {
    const ctl = ttsRef.current;
    if (!ctl || state !== "ready") return;
    closeSheet();
    const index = sectionIndexRef?.current ?? 0;
    const range = (catalogRef?.current?.ranges ?? []).find(
      (r) => r.startSection <= index && index < r.endSection,
    );
    ctl.start(
      {
        bookHash,
        targetId: range?.target.id ?? `s${index}`,
        startSection: range?.startSection ?? index,
        endSection: range?.endSection ?? index + 1,
        sectionIndex: index,
        chapterLabel: currentChapterLabelRef.current ?? range?.target.label,
      },
      0,
    );
  }, [state, closeSheet, sectionIndexRef, catalogRef, bookHash]);

  const startTtsRef = useRef(startTts);
  useEffect(() => {
    startTtsRef.current = startTts;
  }, [startTts]);

  useEffect(() => {
    if (!pendingAudioResume || pendingAudioResume.key === appliedAudioResumeKeyRef.current) return;
    const { key, sectionIndex: target, firstListen } = pendingAudioResume;
    if (state !== "ready" || (target !== undefined && sectionIndex !== target)) return;
    if (!ttsRef.current || ttsSnap.status !== "idle") return;
    // «ready» llega antes de restaurar el punto de lectura (un cuadro después,
    // o cuando se mide la página): arrancar ya leería desde el inicio del
    // capítulo. Si entretanto otra navegación recarga la sección, se cancela.
    let timer = 0;
    let tries = 0;
    const begin = () => {
      if (pendingPageRef?.current && tries < AUDIO_RESUME_MAX_TRIES) {
        tries += 1;
        timer = window.setTimeout(begin, AUDIO_RESUME_WAIT_MS);
        return;
      }
      appliedAudioResumeKeyRef.current = key;
      landingStartRef.current = target === undefined ? null : loadTtsLandingPosition(bookHash);
      // El botón de la estantería ya dejó dado el consentimiento.
      startTtsRef.current();
      // Restaurar el punto de lectura baja la página y eso retira las barras.
      onShelfListenStarted?.();
      if (firstListen) ttsFns.current.onStatus(FIRST_LISTEN_NOTICE);
    };
    timer = window.setTimeout(begin, AUDIO_RESUME_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [pendingAudioResume, state, sectionIndex, ttsSnap.status, bookHash, pendingPageRef, onShelfListenStarted]);

  const onTtsRequest = useCallback(() => {
    const ctl = ttsRef.current;
    if (!ctl) return;
    if (backgroundAudio) startSilentKeepAlive();
    if (ttsSnap.status !== "idle") {
      ctl.stop("user");
      return;
    }
    if (loadTtsSettings().consentedAt === null) {
      setTtsConsentOpen(true);
      return;
    }
    startTts();
  }, [ttsSnap.status, startTts, backgroundAudio]);

  const onTtsConsentAccept = useCallback(
    (engineMode?: TtsEngineMode) => {
      consentTts(undefined, engineMode ? { engine: engineMode } : undefined);
      setTtsConsentOpen(false);
      trackEvent({
        kind: "tts_setting_changed",
        enabled: true,
        source: "reader_tools",
      } as unknown as VisitEventDraft);
      startTts();
    },
    [trackEvent, startTts],
  );

  const togglePlayPause = useCallback(() => {
    const ctl = ttsRef.current;
    if (!ctl) return;
    if (ttsSnap.status === "speaking") ctl.pause("user");
    else if (ttsSnap.status === "paused") ctl.resume();
  }, [ttsSnap.status]);

  const prevSentence = useCallback(() => {
    ttsRef.current?.prevSentence();
  }, []);

  const nextSentence = useCallback(() => {
    ttsRef.current?.nextSentence();
  }, []);

  const setSleepTimer = useCallback((opt: number | { chapterEnd: true } | null) => {
    ttsRef.current?.setSleepTimer?.(opt);
  }, []);

  const [autoAdvanceChapter, setAutoAdvanceChapterState] = useState<boolean>(
    () => loadTtsSettings().autoAdvanceChapter,
  );
  const setAutoAdvanceChapter = useCallback((value: boolean) => {
    setAutoAdvanceChapterState(value);
    ttsRef.current?.setAutoAdvanceChapter?.(value);
    if (!ttsRef.current) saveTtsSettings({ autoAdvanceChapter: value });
  }, []);
  const [rhythm, setRhythmState] = useState<TtsRhythm>(() => loadTtsSettings().rhythm);
  const setRhythm = useCallback((value: TtsRhythm) => {
    setRhythmState(value);
    ttsRef.current?.setRhythm?.(value);
    if (!ttsRef.current) saveTtsSettings({ rhythm: value });
  }, []);
  const setBackgroundAudio = useCallback((value: boolean) => {
    setBackgroundAudioState(value);
    ttsRef.current?.setBackgroundAudio?.(value);
    if (!ttsRef.current) saveTtsSettings({ backgroundAudio: value });
  }, []);
  const setWhisperGloss = useCallback((value: boolean) => {
    setWhisperGlossState(value);
    ttsRef.current?.setWhisperGloss?.(value);
    if (!ttsRef.current) saveTtsSettings({ whisperGloss: value });
  }, []);
  const dismissWordLookupResumePrompt = useCallback(() => {
    setWordLookupResumePrompt(false);
  }, []);
  const replayCurrentSentence = useCallback(() => {
    setWordLookupResumePrompt(false);
    ttsRef.current?.replayCurrentSentence?.();
  }, []);
  const getHeardHerbarioWords = useCallback(
    (targetId: string, excludeLower?: ReadonlySet<string>): string[] => {
      const byLemma = heardByTargetRef.current.get(targetId);
      if (!byLemma || byLemma.size === 0) return [];
      const out: string[] = [];
      for (const [lemma, form] of byLemma.entries()) {
        if (excludeLower?.has(lemma) || excludeLower?.has(form.toLowerCase())) continue;
        out.push(form);
      }
      return out;
    },
    [],
  );

  const openVoiceSelector = useCallback(() => setVoiceSelectorOpen(true), []);
  const closeVoiceSelector = useCallback(() => setVoiceSelectorOpen(false), []);
  const selectSystemVoice = useCallback((voiceURI: string | null) => {
    const ctl = ttsRef.current;
    if (ctl?.setSystemVoice) ctl.setSystemVoice(voiceURI);
    else saveTtsSettings({ voiceURI, engine: voiceURI ? "browser" : "auto" });
  }, []);
  const selectNeuralVoice = useCallback((voice: string) => {
    const ctl = ttsRef.current;
    const isPiper = voice === PIPER_VOICE_ID;
    if (!isPiper) {
      if (ctl?.setKittenVoice) ctl.setKittenVoice(voice as KittenVoiceId);
      else saveTtsSettings({ kittenVoice: voice as KittenVoiceId, engine: "kitten-neural" });
    } else if (ctl?.setEngine) ctl.setEngine("kitten-neural");
    else saveTtsSettings({ engine: "kitten-neural" });
  }, []);

  const cycleSpeed = useCallback(() => {
    void ttsRef.current?.cycleRate(TTS_PLAYER_RATES);
  }, []);

  const stopTts = useCallback((reason: "user" | "navigation" | "visibility" = "user") => {
    setSleepTimerActive(false);
    ttsRef.current?.stop(reason);
    audioControllerRef.current?.stop();
  }, []);

  // MediaSession: notificación y controles de pantalla bloqueada (solo con la voz neural en segundo plano).
  useEffect(() => {
    const ctl = ttsRef.current;
    if (!ctl || !backgroundAudio) return;
    if (ttsSnap.status === "idle") {
      mediaSessionReset();
      return;
    }
    // Tras el respaldo a la voz del sistema ya no hay audio en segundo plano: soltar el <audio>
    // silencioso y la sesión de medios.
    if (!ctl.canPlayInBackground?.()) {
      mediaSessionReset();
      return;
    }
    if (ttsSnap.status === "speaking" || ttsSnap.status === "preparing") startSilentKeepAlive();
    syncMediaSession(
      ttsSnap,
      { title: bookTitle || "Lecta", chapter: ttsSnap.chapterLabel ?? null, artwork: "/icons/icon-512.png" },
      {
        play: () => ctl.resume(),
        pause: () => ctl.pause("user"),
        next: () => ctl.nextSentence(),
        prev: () => ctl.prevSentence(),
        stop: () => stopTts("user"),
      },
    );
  }, [ttsSnap, backgroundAudio, bookTitle, stopTts]);

  useEffect(() => mediaSessionReset, []);

  // Un deploy no corta la lectura en voz alta (ni en pausa): la recarga del
  // service worker espera a que se detenga.
  const ttsActive = ttsSnap.status !== "idle" && ttsSnap.status !== "stopping";
  useEffect(() => (ttsActive ? holdServiceWorkerReload() : undefined), [ttsActive]);

  // Métrica de escucha: un evento por sesión al sumar un minuto sonando. Al
  // minuto y no al final: si cierran la pestaña, el final no llega.
  const heardMsRef = useRef(0);
  useEffect(() => {
    if (!ttsActive) heardMsRef.current = 0;
    if (ttsSnap.status !== "speaking" || heardMsRef.current >= LISTEN_SESSION_MS) return;
    const since = Date.now();
    const timer = window.setTimeout(
      () => trackPlanEvent("app:listen-session", { repeat: true }),
      LISTEN_SESSION_MS - heardMsRef.current,
    );
    return () => {
      window.clearTimeout(timer);
      heardMsRef.current += Date.now() - since;
    };
  }, [ttsActive, ttsSnap.status]);

  const onDomMutated = useCallback(() => {
    ttsRef.current?.onDomMutated();
  }, []);

  const noteSavedWord = useCallback(() => {
    ttsRef.current?.noteSavedWord();
  }, []);

  // Métodos standalone para hooks.test.ts
  const ensureModelAndPlay = useCallback(
    async (targetVoiceURI: string | null) => {
      const ctrl = audioControllerRef.current;
      if (!ctrl) return;
      const allowNeural = isFeatureFlagEnabled('neuralTts');
      let effectiveVoice = targetVoiceURI;
      if (!allowNeural && targetVoiceURI && isKittenVoiceURI(targetVoiceURI)) {
        effectiveVoice = null;
        ctrl.setVoice(null);
      }
      if (effectiveVoice && isKittenVoiceURI(effectiveVoice) && allowNeural) {
        try {
          const cached = await isKittenModelCached();
          if (!cached) {
            setTtsDownloadProgress(0);
            await downloadKittenModel((p) => {
              setTtsDownloadProgress(p.percent >= 100 ? null : p.percent);
            });
          }
        } catch {
          setTtsDownloadProgress(null);
          onShowNotice('No se pudo descargar la voz HD; usando voz del sistema.');
        } finally {
          setTtsDownloadProgress(null);
        }
      }
      ctrl.play();
    },
    [onShowNotice],
  );

  const startOrToggleTts = useCallback(() => {
    unlockAudioContext();
    const ctrl = audioControllerRef.current;
    if (!ctrl) return;
    if (audioStatus === 'playing') {
      ctrl.pause();
      return;
    }
    if (audioStatus === 'paused') {
      ctrl.resume();
      return;
    }
    const allowNeural = isFeatureFlagEnabled('neuralTts');
    if (voiceURI && isKittenVoiceURI(voiceURI)) {
      if (!allowNeural) {
        void ensureModelAndPlay(null);
        return;
      }
      if (!hasKittenConsent()) {
        setPendingVoiceURI(voiceURI);
        setShowConsentDialog(true);
        return;
      }
    }
    void ensureModelAndPlay(voiceURI);
  }, [audioStatus, voiceURI, ensureModelAndPlay]);

  const handleConfirmConsent = useCallback(() => {
    unlockAudioContext();
    setKittenConsent(true);
    setShowConsentDialog(false);
    const chosenVoice = pendingVoiceURI ?? voiceURI;
    if (chosenVoice && audioControllerRef.current) {
      audioControllerRef.current.setVoice(chosenVoice);
      setVoiceURI(chosenVoice);
      saveTtsSettings({ rate: rate as TtsRate, voiceURI: chosenVoice });
    }
    setPendingVoiceURI(null);
    void ensureModelAndPlay(chosenVoice);
  }, [pendingVoiceURI, voiceURI, rate, ensureModelAndPlay]);

  const handleCancelConsent = useCallback(() => {
    setShowConsentDialog(false);
    setPendingVoiceURI(null);
  }, []);

  const handleChangeRate = useCallback(
    (nextRate: number) => {
      unlockAudioContext();
      setRate(nextRate);
      audioControllerRef.current?.setRate(nextRate);
      saveTtsSettings({ rate: nextRate as TtsRate, voiceURI });
    },
    [voiceURI],
  );

  const handleChangeVoice = useCallback(
    (nextVoiceURI: string | null) => {
      unlockAudioContext();
      const allowNeural = isFeatureFlagEnabled('neuralTts');
      if (nextVoiceURI && isKittenVoiceURI(nextVoiceURI)) {
        if (!allowNeural) {
          onShowNotice('La voz neural está desactivada en este dispositivo.');
          return;
        }
        if (!hasKittenConsent()) {
          setPendingVoiceURI(nextVoiceURI);
          setShowConsentDialog(true);
          return;
        }
      }
      setVoiceURI(nextVoiceURI);
      audioControllerRef.current?.setVoice(nextVoiceURI);
      saveTtsSettings({ rate: rate as TtsRate, voiceURI: nextVoiceURI });
    },
    [rate, onShowNotice],
  );

  const stepSentence = useCallback((delta: -1 | 1) => {
    unlockAudioContext();
    if (delta < 0) audioControllerRef.current?.prev();
    else audioControllerRef.current?.next();
  }, []);



  const start5MinuteListening = useCallback(() => {
    const ctl = ttsRef.current;
    if (!ctl || state !== "ready") return;

    if (loadTtsSettings().consentedAt === null) {
      consentTts();
    }

    closeSheet();
    setSleepTimerActive(true);

    if (ttsSnap.status !== "idle") {
      ctl.setSleepTimer?.(5 * 60_000);
      return;
    }

    const index = sectionIndexRef?.current ?? 0;
    const range = (catalogRef?.current?.ranges ?? []).find(
      (r) => r.startSection <= index && index < r.endSection,
    );
    ctl.start(
      {
        bookHash,
        targetId: range?.target.id ?? `s${index}`,
        startSection: range?.startSection ?? index,
        endSection: range?.endSection ?? index + 1,
        sectionIndex: index,
        chapterLabel: currentChapterLabelRef.current ?? range?.target.label,
      },
      0,
      { sleepTimerMs: 5 * 60_000 },
    );
  }, [state, closeSheet, sectionIndexRef, catalogRef, bookHash, ttsSnap.status]);

  const handleStartAudio5Min = useCallback(() => {
    capturePosition();
    setFatigueNotice(false);
    setFatigueSuggestion(null);
    start5MinuteListening();
    triggerHaptic("selection");
  }, [capturePosition, start5MinuteListening, setFatigueNotice, setFatigueSuggestion]);

return {
    // Reader.tsx integration
    ttsRef,
    ttsSnap,
    ttsConsentOpen,
    setTtsConsentOpen,
    voiceSelectorOpen,
    openVoiceSelector,
    closeVoiceSelector,
    selectSystemVoice,
    selectNeuralVoice,
    ttsDownloadProgress,
    isKittenModelDownloaded,
    handleDeleteTtsModel,
    startTts,
    onTtsRequest,
    onTtsConsentAccept,
    togglePlayPause,
    prevSentence,
    nextSentence,
    cycleSpeed,
    stopTts,
    onDomMutated,
    noteSavedWord,
    start5MinuteListening,
    handleStartAudio5Min,
    sleepTimerActive,
    setSleepTimer,
    autoAdvanceChapter,
    setAutoAdvanceChapter,
    backgroundAudio,
    setBackgroundAudio,
    rhythm,
    setRhythm,
    whisperGloss,
    setWhisperGloss,
    wordLookupResumePrompt: showWordLookupResumePrompt,
    dismissWordLookupResumePrompt,
    replayCurrentSentence,
    getHeardHerbarioWords,
    heardVersion,

    // Standalone hooks.test.ts integration
    ttsStatus: audioStatus,
    ttsRate: rate,
    ttsVoiceURI: voiceURI,
    ttsVoices: voices,
    ttsCurrentSentence: currentSentence,
    ttsSentenceIndex: sentenceIndex,
    ttsSentenceCount: sentenceCount,
    showTtsConsent: showConsentDialog,
    startOrToggleTts,
    stepSentence,
    handleChangeRate,
    handleChangeVoice,
    handleConfirmConsent,
    handleCancelConsent,
  };
}
