import type { SavedWord } from "./idb";
import { speakWord, stopSpeaking } from "./speech";
import { loadTtsSettings } from "./ttsSettings";

export type AudioReviewPhase = "prompt" | "pause" | "reveal";
export type AudioReviewStatus = "idle" | "playing" | "paused" | "done";
export type AudioReviewScope = "dose" | "book" | "all";

export const AUDIO_REVIEW_DAILY_DOSE = 5;

export type AudioReviewContextLike = string | { text: string };

export type AudioReviewWord = Pick<
  SavedWord,
  "key" | "form" | "lemma" | "meaning" | "language" | "context"
> &
  Partial<Pick<SavedWord, "card" | "presentedAt" | "bookHash" | "bookTitle">> & {
    contexts?: ReadonlyArray<AudioReviewContextLike>;
  };

export interface AudioReviewSnapshot {
  status: AudioReviewStatus;
  index: number;
  total: number;
  phase: AudioReviewPhase;
  currentWord: AudioReviewWord | null;
}

export interface AudioReviewOptions {
  /** Idioma en que se dice el significado (la lengua materna). */
  glossLanguage?: string;
  /**
   * «Repaso activo»: tras revelar, el runner espera a que el lector califique
   * (la promesa se resuelve con el botón o el auricular). null = no espera.
   */
  awaitGrade?: (word: AudioReviewWord) => Promise<void> | null;
  /**
   * «Escucha fluida»: mantiene un solo idioma y motor TTS continuo (sin
   * alternar Kitten↔Piper al revelar la glosa en otro idioma; el significado
   * se muestra en pantalla).
   */
  singleLanguageFlow?: boolean;
  pauseMs?: number;
  revealPauseMs?: number;
  includeContext?: boolean;
  speak?: (text: string, language?: string, rate?: number) => Promise<void>;
  stop?: () => void;
  wait?: (ms: number) => Promise<void>;
  onChange?: (snapshot: AudioReviewSnapshot) => void;
}

export function pickPrimaryBook(
  words: AudioReviewWord[],
  preferredBookHash?: string | null,
): { bookHash: string; bookTitle?: string } | null {
  if (preferredBookHash) {
    const found = words.find((w) => w.bookHash === preferredBookHash);
    if (found) return { bookHash: preferredBookHash, bookTitle: found.bookTitle };
  }
  const counts = new Map<string, { count: number; title?: string }>();
  for (const w of words) {
    if (!w.bookHash) continue;
    const prev = counts.get(w.bookHash);
    counts.set(w.bookHash, {
      count: (prev?.count ?? 0) + 1,
      title: prev?.title || w.bookTitle,
    });
  }
  let best: { bookHash: string; count: number; bookTitle?: string } | null = null;
  for (const [bookHash, info] of counts.entries()) {
    if (!best || info.count > best.count) {
      best = { bookHash, count: info.count, bookTitle: info.title };
    }
  }
  return best ? { bookHash: best.bookHash, bookTitle: best.bookTitle } : null;
}

export function filterAudioReviewWords(
  words: AudioReviewWord[],
  scope: AudioReviewScope,
  options?: { bookHash?: string | null; doseSize?: number },
): AudioReviewWord[] {
  const doseSize = Math.max(1, options?.doseSize ?? AUDIO_REVIEW_DAILY_DOSE);
  if (scope === "book") {
    const hash = options?.bookHash ?? pickPrimaryBook(words)?.bookHash ?? null;
    if (!hash) return [...words];
    const inBook = words.filter((w) => w.bookHash === hash);
    return inBook.length > 0 ? inBook : [...words];
  }
  if (scope === "dose") {
    return words.slice(0, doseSize);
  }
  return [...words];
}

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function trimSentence(sentence?: string): string {
  const clean = sentence?.replace(/\s+/g, " ").trim() ?? "";
  if (!clean) return "";
  return clean.length <= 180 ? clean : `${clean.slice(0, 177).trimEnd()}…`;
}

function pickWordContext(item: AudioReviewWord): string {
  if (Array.isArray(item.contexts)) {
    for (const ctx of item.contexts) {
      const raw = typeof ctx === "string" ? ctx : ctx?.text;
      const trimmed = trimSentence(raw);
      if (trimmed) return trimmed;
    }
  }
  return trimSentence(item.context);
}

export function createAudioReviewRunner(
  words: AudioReviewWord[],
  options: AudioReviewOptions = {},
) {
  const list = [...words];
  const pauseMs = options.pauseMs ?? 2800;
  const revealPauseMs = options.revealPauseMs ?? 1200;
  const includeContext = options.includeContext ?? true;
  const speak = options.speak ?? speakWord;
  const stopAudio = options.stop ?? stopSpeaking;
  const wait = options.wait ?? defaultWait;
  const onChange = options.onChange;
  const glossLanguage = options.glossLanguage ?? "es";
  const awaitGrade = options.awaitGrade;
  const singleLanguageFlow = options.singleLanguageFlow ?? false;

  let status: AudioReviewStatus = "idle";
  let index = 0;
  let phase: AudioReviewPhase = "prompt";
  let runGen = 0;

  const getSnapshot = (): AudioReviewSnapshot => ({
    status,
    index,
    total: list.length,
    phase,
    currentWord: status === "done" ? null : (list[index] ?? null),
  });

  const emit = () => {
    onChange?.(getSnapshot());
  };

  const runFromCurrent = async () => {
    const gen = ++runGen;
    if (list.length === 0) {
      status = "done";
      emit();
      return;
    }
    status = "playing";

    while (gen === runGen && index < list.length) {
      const item = list[index]!;
      const lang = item.language || "es";
      phase = "prompt";
      emit();

      await speak(item.form, lang, 0.9);
      if (gen !== runGen) return;

      const sentence = includeContext ? pickWordContext(item) : "";
      if (sentence) {
        await speak(sentence, lang, 0.95);
        if (gen !== runGen) return;
      }

      phase = "pause";
      emit();
      if (pauseMs > 0) {
        await wait(pauseMs);
        if (gen !== runGen) return;
      }

      phase = "reveal";
      emit();
      const gloss = item.meaning?.trim();
      const sameLanguage =
        lang.slice(0, 2).toLowerCase() === glossLanguage.slice(0, 2).toLowerCase();
      if (gloss && (!singleLanguageFlow || sameLanguage)) {
        await speak(gloss, glossLanguage, 0.95);
        if (gen !== runGen) return;
      }
      if (!singleLanguageFlow) {
        const grading = awaitGrade?.(item);
        if (grading) {
          await grading;
          if (gen !== runGen) return;
        }
      }
      if (revealPauseMs > 0) {
        await wait(revealPauseMs);
        if (gen !== runGen) return;
      }

      index += 1;
    }

    if (gen !== runGen) return;
    status = "done";
    phase = "prompt";
    emit();
  };

  return {
    getSnapshot,
    start(startIndex = 0) {
      runGen += 1;
      stopAudio();
      index = Math.max(0, Math.min(startIndex, Math.max(0, list.length - 1)));
      phase = "prompt";
      if (list.length === 0) {
        status = "done";
        emit();
        return Promise.resolve();
      }
      return runFromCurrent();
    },
    pause() {
      if (status !== "playing") return;
      runGen += 1;
      stopAudio();
      status = "paused";
      emit();
    },
    resume() {
      if (status !== "paused") return Promise.resolve();
      return runFromCurrent();
    },
    next() {
      if (list.length === 0) return Promise.resolve();
      runGen += 1;
      stopAudio();
      if (index + 1 >= list.length) {
        index = list.length;
        status = "done";
        phase = "prompt";
        emit();
        return Promise.resolve();
      }
      index += 1;
      phase = "prompt";
      if (status === "paused") {
        emit();
        return Promise.resolve();
      }
      return runFromCurrent();
    },
    prev() {
      if (list.length === 0) return Promise.resolve();
      runGen += 1;
      stopAudio();
      index = Math.max(0, index - 1);
      phase = "prompt";
      if (status === "paused") {
        emit();
        return Promise.resolve();
      }
      return runFromCurrent();
    },
    stop() {
      runGen += 1;
      stopAudio();
      status = "idle";
      index = 0;
      phase = "prompt";
      emit();
    },
  };
}

// Respaldo por velocidad del repaso, por motor y para esta pestaña. El del
// lector (getSynthRtf) no sirve aquí: el repaso alterna Kitten y Piper, y cada
// cambio de motor reinicia sus muestras. Medido en un Z Flip5: Kitten tardaba
// más de 12 s en frases inglesas largas (vencía, se reintentaba y caía a la voz
// del sistema), unos 24 s de silencio por palabra.
export const NEURAL_SLOW_WAIT_MS = 4000;
const NEURAL_SLOW_STRIKES = 2;
const neuralStrikes = { kitten: 0, piper: 0 };
let lastNeuralKind: "kitten" | "piper" | null = null;

// Sube con cada parada: una habla en curso que ya no toca no debe sonar
// (sin esto, la frase de la palabra anterior caía a la voz del sistema
// encima de la siguiente).
let speakGeneration = 0;

/** Solo pruebas. */
export function resetBestVoiceState(): void {
  neuralStrikes.kitten = 0;
  neuralStrikes.piper = 0;
  lastNeuralKind = null;
  speakGeneration = 0;
}

export function splitSceneSentences(text: string): string[] {
  const clean = text.replace(/\[\[|\]\]/g, "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const rawParts = clean
    .split(/\n+|(?<=[.!?…])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return rawParts.length > 0 ? rawParts : [clean];
}

/**
 * Narra una micro-escena completa de corrido con un único motor TTS en el
 * idioma del libro (con lookahead neural cuando está descargado, sin alternar
 * Kitten↔Piper ni cortar entre frases).
 */
export async function speakSceneWithSingleEngine(
  text: string,
  language = "es",
  rate = 0.92,
  now: () => number = () => performance.now(),
): Promise<void> {
  const sentences = splitSceneSentences(text);
  if (sentences.length === 0) return;

  stopBestVoice();
  const generation = speakGeneration;
  const stale = () => generation !== speakGeneration;
  const lang = language.slice(0, 2).toLowerCase();
  const kind = lang === "es" ? "piper" : lang === "en" ? "kitten" : null;
  const settings = loadTtsSettings();

  if (kind && settings.engine !== "browser" && neuralStrikes[kind] < NEURAL_SLOW_STRIKES) {
    try {
      const { kittenTtsEngine } = await import("./kittenTtsEngine");
      if (stale()) return;
      if (await kittenTtsEngine.isEngineModelDownloaded(kind)) {
        const { PIPER_VOICE_ID } = await import("./piperModel");
        if (stale()) return;
        const voiceId = kind === "piper" ? PIPER_VOICE_ID : settings.kittenVoice;
        lastNeuralKind = kind;
        for (let i = 0; i < sentences.length; i += 1) {
          if (stale()) return;
          const started = now();
          let waited: number | null = null;
          await kittenTtsEngine.speakSentenceWithLookahead({
            sentences,
            currentIndex: i,
            voiceId,
            speed: rate,
            engine: kind,
            onSentenceAudioStart: () => {
              waited = now() - started;
            },
          });
          if (i > 0 && waited !== null && waited > NEURAL_SLOW_WAIT_MS) {
            neuralStrikes[kind] += 1;
          }
        }
        return;
      }
    } catch {
      if (stale()) return;
      neuralStrikes[kind] = NEURAL_SLOW_STRIKES;
    }
  }

  for (const sentence of sentences) {
    if (stale()) return;
    await speakWord(sentence, language, rate, { neural: false });
  }
}

// Voz del repaso: la neural (Piper en español, Kitten en inglés) solo si su
// modelo ya está en este dispositivo, el lector no eligió la del sistema y no
// ha ido lenta; nunca descarga nada. Si falla o no está, la voz del sistema.
export async function speakWithBestVoice(
  text: string,
  language = "es",
  rate = 1,
  now: () => number = () => performance.now(),
): Promise<void> {
  const generation = speakGeneration;
  const stale = () => generation !== speakGeneration;
  const lang = language.slice(0, 2).toLowerCase();
  const kind = lang === "es" ? "piper" : lang === "en" ? "kitten" : null;
  const settings = loadTtsSettings();
  if (kind && settings.engine !== "browser" && neuralStrikes[kind] < NEURAL_SLOW_STRIKES) {
    try {
      const { kittenTtsEngine } = await import("./kittenTtsEngine");
      if (stale()) return;
      if (await kittenTtsEngine.isEngineModelDownloaded(kind)) {
        const { PIPER_VOICE_ID } = await import("./piperModel");
        if (stale()) return;
        const switchedEngine = lastNeuralKind !== null && lastNeuralKind !== kind;
        lastNeuralKind = kind;
        const started = now();
        let waited: number | null = null;
        await kittenTtsEngine.speakSentenceWithLookahead({
          sentences: [text],
          currentIndex: 0,
          voiceId: kind === "piper" ? PIPER_VOICE_ID : settings.kittenVoice,
          speed: rate,
          engine: kind,
          onSentenceAudioStart: () => {
            waited = now() - started;
          },
        });
        if (!switchedEngine && waited !== null && waited > NEURAL_SLOW_WAIT_MS) {
          neuralStrikes[kind] += 1;
        }
        return;
      }
    } catch {
      if (stale()) return;
      // No llegó a tiempo o falló: no se vuelve a intentar en esta pestaña.
      neuralStrikes[kind] = NEURAL_SLOW_STRIKES;
    }
  }
  if (stale()) return;
  // Chrome en Android no deja hablar a la voz del sistema con la app en segundo
  // plano: cada frase fallaba al instante (synthesis-failed) y el repaso recorría
  // las palabras en silencio (visto en un Z Flip5). Se espera a que la pestaña
  // vuelva y, como ese móvil seguía diciendo «visible», además se reintenta la
  // misma frase cada 2 s mientras falle así. La que sonaba al pasar a segundo
  // plano llega como «interrupted» y también se repite.
  for (;;) {
    await whenVisible(stale);
    if (stale()) return;
    // La neural ya se decidió arriba: speakWord no debe volver a Kitten.
    const outcome = await speakWord(text, language, rate, { neural: false });
    // Una parada nuestra deja la generación vieja (stale): esa no se repite.
    if (!outcome || stale()) return;
    await waitUnlessStale(SYSTEM_VOICE_RETRY_MS, stale);
    if (stale()) return;
  }
}

export const SYSTEM_VOICE_RETRY_MS = 2000;

function waitUnlessStale(ms: number, stale: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (stale() || Date.now() - start >= ms) {
        clearInterval(timer);
        resolve();
      }
    }, 250);
  });
}

function whenVisible(stale: () => boolean): Promise<void> {
  if (typeof document === "undefined" || !document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    // Una parada mientras espera también la suelta.
    const timer = setInterval(() => check(), 1000);
    function check() {
      if (document.hidden && !stale()) return;
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
      resolve();
    }
    document.addEventListener("visibilitychange", check);
  });
}

export function stopBestVoice(): void {
  speakGeneration += 1;
  stopSpeaking();
  void import("./kittenTtsEngine")
    .then(({ kittenTtsEngine }) => kittenTtsEngine.stop())
    .catch(() => undefined);
}
