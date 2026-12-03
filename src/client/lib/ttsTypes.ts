// Tipos del modo «Leer en voz alta»: lectura bimodal voluntaria con
// las voces del dispositivo (Web Speech API). Diseño y decisiones:
// plan-tts-readalong + docs/concentracion-y-lectura.md. Sin IA, sin
// texto hacia servidores — los eventos solo llevan identificadores.

export type TtsRate = 0.8 | 0.9 | 1 | 1.15 | 1.2 | 1.3 | 1.5 | 1.75 | 2;
export const TTS_RATES: TtsRate[] = [0.8, 1, 1.2];
export const TTS_PLAYER_RATES: TtsRate[] = [0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
export const TTS_ALL_RATES: TtsRate[] = [0.8, 0.9, 1, 1.15, 1.2, 1.3, 1.5, 1.75, 2];

// Resaltado del MVP: oración. `line_focus` queda como fase opcional
// posterior (gated por foco + regla activos).
export type TtsHighlightMode = "sentence";

export type TtsStatus = "idle" | "preparing" | "speaking" | "playing" | "paused" | "stopping";

export type TtsPauseReason =
  | "user"
  | "word_lookup"
  | "panel_opened"
  | "fatigue"
  | "visibility"
  | "render_change"
  | "error";

export type TtsEndReason =
  | "user"
  | "navigation"
  | "chapter_end"
  | "fatigue"
  | "visibility"
  | "render_change"
  | "error"
  | "sleep_timer"
  | "book_end";

// Territorio de la sesión: el target (capítulo) que la contiene.
// El TTS avanza entre secciones físicas dentro de [startSection,
// endSection) y termina con «chapter_end» al alcanzar endSection.
export type TtsTargetContext = {
  bookHash: string;
  targetId: string;
  startSection: number;
  endSection: number; // exclusivo
  sectionIndex: number;
  chapterLabel?: string;
};

// Índices de childNodes desde la raíz de la sección.
export type NodePath = number[];

// Una oración del mapa de la sección. Guarda path+offsets+fingerprint
// para re-anclar tras un re-render — nunca un Range vivo (partir
// nodos de texto al marcar invalidaría los rangos materializados).
// `start`/`end` son offsets absolutos sobre el texto concatenado de
// la sección: es la ancla robusta, porque envolver en <mark> cambia
// la estructura de nodos pero jamás el texto concatenado.
export type SentenceLayoutItem = {
  sectionIndex: number;
  sentenceIndex: number;
  // Ruta del primer nodo de texto cubierto — verificación tras
  // re-render junto con `fingerprint`.
  nodePath: NodePath;
  start: number;
  end: number;
  // normalizedFirstChars + ":" + lengthBucket — solo verifica
  // identidad, no describe contenido.
  fingerprint: string;
  // Texto de la oración para la utterance (memoria sola: jamás va a
  // eventos ni a red).
  text: string;
};

export type TtsEngineMode = "auto" | "kitten-neural" | "browser";

export type KittenVoiceId =
  | "expr-voice-2-m"
  | "expr-voice-2-f"
  | "expr-voice-3-m"
  | "expr-voice-3-f"
  | "expr-voice-4-m"
  | "expr-voice-4-f"
  | "expr-voice-5-m"
  | "expr-voice-5-f";

export type KittenVoice = {
  id: KittenVoiceId;
  name: string;
  lang: "en";
  gender: "m" | "f";
  description?: string;
};

export const KITTEN_VOICES: readonly KittenVoice[] = [
  { id: "expr-voice-2-m", name: "Leo (Cálida)", lang: "en", gender: "m" },
  { id: "expr-voice-2-f", name: "Clara (Narrativa)", lang: "en", gender: "f" },
  { id: "expr-voice-3-m", name: "Arthur (Profunda)", lang: "en", gender: "m" },
  { id: "expr-voice-3-f", name: "Elena (Suave)", lang: "en", gender: "f" },
  { id: "expr-voice-4-m", name: "George (Elegante)", lang: "en", gender: "m" },
  { id: "expr-voice-4-f", name: "Ada (Expresiva)", lang: "en", gender: "f" },
  { id: "expr-voice-5-m", name: "Oliver (Joven)", lang: "en", gender: "m" },
  { id: "expr-voice-5-f", name: "Maya (Cristalina)", lang: "en", gender: "f" },
] as const;

export type ModelDownloadProgress = {
  status: "idle" | "downloading" | "ready" | "error";
  percent: number;
  errorMessage?: string;
};

// Lo que la UI expone: estado de la máquina más el contexto de la
// sesión en curso (para el chip y los eventos).
export type TtsSnapshot = {
  status: TtsStatus;
  sessionId: string | null;
  rate: TtsRate;
  highlight: TtsHighlightMode;
  // Razón de la última pausa (para mensajes y telemetría).
  pauseReason: TtsPauseReason | null;
  engine?: TtsEngineMode;
  voiceURI?: string | null;
  kittenVoice?: KittenVoiceId;
  activeEngine?: "kitten-neural" | "piper-neural" | "browser";
  chapterLabel?: string | null;
  // Fin del sleep timer por tiempo (epoch ms) o corte en el próximo fin de capítulo.
  sleepTimerEndsAt?: number | null;
  sleepAtChapterEnd?: boolean;
};

export const TTS_IDLE: TtsSnapshot = {
  status: "idle",
  sessionId: null,
  rate: 1,
  highlight: "sentence",
  pauseReason: null,
  engine: "auto",
  kittenVoice: "expr-voice-2-f",
  voiceURI: null,
  activeEngine: "browser",
  chapterLabel: null,
  sleepTimerEndsAt: null,
  sleepAtChapterEnd: false,
};

export interface TtsVoiceOption {
  id: string;
  name: string;
  lang: string;
  isNeural?: boolean;
  isDefault?: boolean;
}

