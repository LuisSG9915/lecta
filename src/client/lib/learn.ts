import { accountFetch } from "./account-fetch";
import { loadUseAi } from "./ai-pref";
import { isDue } from "./fsrs-light";
import { knowledgeKey, type DbScope, type KnownWord, type SavedWord } from "./idb";

// Primera exposición guiada («Aprender»): qué palabras ya pasaron por
// la ficha y con qué veredicto. Vive en el store de session como
// `learnExposure:v1`; migra anónimo→cuenta y entra al respaldo por la
// lista de export.ts. El sello arbitra en la migración como el resto.
export const LEARN_EXPOSURE_KEY = "learnExposure:v1";

export type LearnVerdict = "known" | "learn";

export type LearnExposure = {
  version: 1;
  // Clave de palabra (`language:form`) → cuándo se expuso y con qué
  // decisión. La palabra expuesta no se vuelve a ofrecer.
  seen: Record<string, { at: number; verdict: LearnVerdict }>;
  updatedAt: number;
};

export function emptyLearnExposure(): LearnExposure {
  return { version: 1, seen: {}, updatedAt: 0 };
}

const isVerdict = (value: unknown): value is LearnVerdict =>
  value === "known" || value === "learn";

// Tolera basura y formatos ajenos: una versión desconocida NO se
// reinterpreta como v1 (igual que el borrador de calibración).
export function parseLearnExposure(raw: string | null | undefined): LearnExposure {
  if (!raw) return emptyLearnExposure();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyLearnExposure();
  }
  if (typeof data !== "object" || data === null) return emptyLearnExposure();
  const obj = data as Record<string, unknown>;
  if (obj.version !== 1) return emptyLearnExposure();
  const seenRaw = typeof obj.seen === "object" && obj.seen !== null ? obj.seen : {};
  const seen: LearnExposure["seen"] = {};
  for (const [key, value] of Object.entries(seenRaw)) {
    if (typeof value !== "object" || value === null) continue;
    const entry = value as Record<string, unknown>;
    if (typeof entry.at === "number" && isVerdict(entry.verdict))
      seen[key] = { at: entry.at, verdict: entry.verdict };
  }
  return {
    version: 1,
    seen,
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : 0,
  };
}

export function withExposure(
  prev: LearnExposure,
  wordKey: string,
  verdict: LearnVerdict,
  at: number,
): LearnExposure {
  return {
    version: 1,
    seen: { ...prev.seen, [wordKey]: { at, verdict } },
    updatedAt: at,
  };
}

// Lemas con evidencia vigente de «conocida»: una fila tombada o
// conocida:false no excluye nada (mejor enseñar de más que ocultar).
export function knownKeysFor(knowledge: KnownWord[]): Set<string> {
  const keys = new Set<string>();
  for (const word of knowledge) {
    if (!word.deleted && word.known)
      keys.add(knowledgeKey(word.language, word.lemma));
  }
  return keys;
}

// Evidencia vigente de «conocida» por lema y por forma: una guardada sin
// lematizar quedó claveada por forma.
export function isWordKnownBy(word: SavedWord, knownKeys: Set<string>): boolean {
  const language = word.language || "es";
  return (
    knownKeys.has(knowledgeKey(language, word.lemma ?? word.form)) ||
    (word.lemma != null && knownKeys.has(knowledgeKey(language, word.form)))
  );
}

// La palabra entra a la cola de Aprender si está viva, nunca se expuso
// en la ficha, no tiene evidencia de «conocida» (por lema y por forma,
// porque una guardada sin lematizar quedó claveada por forma) y no se
// repasó de verdad — una card con reps>0 ya tuvo su primera exposición
// en el repaso mismo.
export function isLearnPending(
  word: SavedWord,
  knownKeys: Set<string>,
  exposure: LearnExposure,
): boolean {
  if (word.deleted) return false;
  // `presentedAt` es el mismo hecho que `learnExposure:v1`, pero viaja con la
  // palabra: en otro dispositivo la ficha no se repite.
  if (exposure.seen[word.key] || (word.presentedAt ?? 0) > 0) return false;
  if ((word.card?.reps ?? 0) > 0) return false;
  return !isWordKnownBy(word, knownKeys);
}

export function learnQueue(
  words: SavedWord[],
  knowledge: KnownWord[],
  exposure: LearnExposure,
): SavedWord[] {
  const knownKeys = knownKeysFor(knowledge);
  return words
    .filter((word) => isLearnPending(word, knownKeys, exposure))
    .sort((a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0));
}

// Cuántas palabras sirve una sesión de repaso. La cifra vive aquí para que
// la cola y los textos del héroe no puedan desalinearse.
export const REVIEW_SESSION_SIZE = 5;

// Cuántas palabras toma cada tanda de «Aprender»: de a 5 se memoriza
// mejor que una lista larga, y el puente al repaso llega antes de
// perder el hilo. La cola sigue esperando en learnPending para la
// siguiente tanda («Seguir aprendiendo»).
export const LEARN_SESSION_SIZE = 5;

/** A partir de esta cantidad de vencidas se ofrece «Repartir en la semana». */
export const BACKLOG_SPREAD_THRESHOLD = 20;
export const BACKLOG_SPREAD_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

// Recuperabilidad aproximada (curva FSRS R(t, S) = (1 + t/(9·S))^-1) sin
// cargar ts-fsrs en el arranque. Valores más altos = más recuperable hoy.
function estimatedRetrievability(word: SavedWord, nowMs: number): number {
  const card = word.card;
  const stability =
    typeof card?.stability === "number" && Number.isFinite(card.stability) && card.stability > 0
      ? card.stability
      : 0;
  if (stability <= 0) return 0.9;
  const lastReviewMs = card?.last_review ? new Date(card.last_review).getTime() : NaN;
  const dueMs = card?.due ? new Date(card.due).getTime() : nowMs;
  const elapsedDays = Number.isFinite(lastReviewMs)
    ? Math.max(0, (nowMs - lastReviewMs) / DAY_MS)
    : Math.max(0, (nowMs - dueMs) / DAY_MS + stability);
  return 1 / (1 + elapsedDays / (9 * stability));
}

// Vencidas que YA pasaron por la ficha («Quiero aprenderla») o por un repaso
// real: una palabra con reps 0 y sin exposición no se examina. Sin vencidas
// no hay respaldo: adelantar repasos escribiría FSRS fuera de plazo.
// Orden: primero prioridad explícita, luego palabras del libro activo,
// después mayor recuperabilidad / vencimiento más reciente (evita abrir con
// las más olvidadas tras una pausa); el desempate por clave mantiene la cola estable.
export function reviewQueue(
  words: SavedWord[],
  knownKeys: Set<string>,
  exposure: LearnExposure,
  now = new Date(),
  options?: { preferredBookHash?: string | null },
): SavedWord[] {
  const nowMs = now.getTime();
  const preferred = options?.preferredBookHash || null;
  const dueOf = (word: SavedWord) => {
    const due = word.card?.due;
    return due ? new Date(due).getTime() : 0;
  };
  return words
    .filter(
      (word) =>
        !word.deleted &&
        !isWordKnownBy(word, knownKeys) &&
        exposure.seen[word.key]?.verdict !== "known" &&
        !isLearnPending(word, knownKeys, exposure) &&
        isDue(word.card, now),
    )
    .sort((a, b) => {
      const prioDiff = (b.priority ? 1 : 0) - (a.priority ? 1 : 0);
      if (prioDiff !== 0) return prioDiff;
      if (preferred) {
        const bookDiff = (b.bookHash === preferred ? 1 : 0) - (a.bookHash === preferred ? 1 : 0);
        if (bookDiff !== 0) return bookDiff;
      }
      const rDiff = estimatedRetrievability(b, nowMs) - estimatedRetrievability(a, nowMs);
      if (Math.abs(rDiff) > 1e-6) return rDiff;
      const dueDiff = dueOf(b) - dueOf(a);
      if (dueDiff !== 0) return dueDiff;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
}

/**
 * Redistribuye las fechas `card.due` de las palabras vencidas en los próximos
 * `days` días sin alterar estabilidad, dificultad ni repeticiones.
 * Mantiene `keepToday` (por defecto la dosis diaria de 5) para hoy y devuelve
 * únicamente las palabras cuya fecha de vencimiento se desplazó.
 */
export function spreadBacklogAcrossWeek(
  dueWords: SavedWord[],
  now = new Date(),
  options?: { days?: number; keepToday?: number },
): SavedWord[] {
  const keepToday = Math.max(0, options?.keepToday ?? REVIEW_SESSION_SIZE);
  const days = Math.max(1, options?.days ?? BACKLOG_SPREAD_DAYS);
  const rest = dueWords.slice(keepToday);
  if (rest.length === 0) return [];
  const nowMs = now.getTime();
  return rest.map((word, index) => {
    // Bloques contiguos: las más recuperables/libro activo quedan en días 1–2
    // y el resto se reparte con suavidad hasta el día `days`.
    const dayOffset = 1 + Math.floor((index * days) / rest.length);
    const nextDue = new Date(nowMs + dayOffset * DAY_MS);
    const baseCard = word.card ?? {
      due: nextDue,
      stability: 0,
      difficulty: 0,
      elapsed_days: 0,
      scheduled_days: 0,
      learning_steps: 0,
      reps: 0,
      lapses: 0,
      state: 0,
    };
    return {
      ...word,
      card: {
        ...baseCard,
        due: nextDue,
      },
    };
  });
}

// ---------- El Reto del Escritor (Reformulador natural) ----------

export interface EvaluateSentenceInput {
  word: string;
  targetSense: string;
  userSentence: string;
  bookTitle?: string;
  lemma?: string;
  language?: string;
  nativeLanguage?: string;
}

export interface EvaluateSentenceResult {
  ok: boolean;
  isCorrect: boolean;
  score: number;
  catReaction: "purring" | "curious" | "thinking";
  feedback: string;
  naturalVersion?: string | null;
  improvedVersion: string | null;
  offlineFallback?: boolean;
  error?: string;
  /** Quién produjo el resultado (solo lo fijan las funciones `...WithAi`). */
  source?: "ai" | "local";
  /** true solo si el respaldo local vino de un 402 LECTA_PLUS_REQUIRED. */
  locked?: boolean;
}

// Fallback determinista local para cuando no hay conexión o la IA está desactivada
export function evaluateSentenceLocally(
  input: EvaluateSentenceInput,
): EvaluateSentenceResult {
  const sentence = input.userSentence.trim();
  const lowerSentence = sentence.toLowerCase();
  const word = input.word.trim().toLowerCase();
  const lemma = input.lemma?.trim().toLowerCase();

  const wordsInSentence = sentence.split(/\s+/).filter(Boolean);
  const containsWord =
    (Boolean(word) && lowerSentence.includes(word)) ||
    (Boolean(lemma) && lowerSentence.includes(lemma!));

  if (wordsInSentence.length >= 5 && containsWord) {
    return {
      ok: true,
      isCorrect: true,
      score: 95,
      catReaction: "purring",
      feedback: `¡Miau! Has usado «${input.word}» con soltura y armonía en tu frase.`,
      naturalVersion: null,
      improvedVersion: null,
      offlineFallback: true,
    };
  }

  if (!containsWord) {
    return {
      ok: true,
      isCorrect: false,
      score: 40,
      catReaction: "curious",
      feedback: `Miau... no veo la palabra «${input.word}» en tu texto. Intenta incluirla explícitamente.`,
      naturalVersion: null,
      improvedVersion: input.targetSense
        ? `Recuerda que «${input.word}» significa: ${input.targetSense}.`
        : null,
      offlineFallback: true,
    };
  }

  return {
    ok: true,
    isCorrect: false,
    score: 50,
    catReaction: "curious",
    feedback: `Miau... tu frase es un poco breve. Intenta escribir al menos 5 palabras para desplegar el sentido de «${input.word}».`,
    naturalVersion: null,
    improvedVersion: null,
    offlineFallback: true,
  };
}

export async function evaluateSentenceWithAi(
  input: EvaluateSentenceInput,
  scope?: DbScope,
): Promise<EvaluateSentenceResult> {
  const useAi = await loadUseAi(scope);
  const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;

  if (!useAi || !isOnline) {
    return { ...evaluateSentenceLocally(input), source: "local", locked: false };
  }

  try {
    const response = await accountFetch(
      "/api/ai/evaluate-sentence",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          word: input.word,
          targetSense: input.targetSense,
          userSentence: input.userSentence,
          bookTitle: input.bookTitle,
          language: input.language,
          nativeLanguage: input.nativeLanguage,
        }),
      },
      scope,
    );

    if (!response.ok) {
      return {
        ...evaluateSentenceLocally(input),
        source: "local",
        locked: await isPlusRequired(response),
      };
    }

    const data = (await response.json()) as {
      isCorrect?: boolean;
      score?: number;
      catReaction?: "purring" | "curious" | "thinking";
      feedback?: string;
      naturalVersion?: string | null;
      improvedVersion?: string | null;
      error?: string;
    };

    if (typeof data.isCorrect !== "boolean" || !data.feedback) {
      return { ...evaluateSentenceLocally(input), source: "local", locked: false };
    }

    const naturalVersion = data.naturalVersion ?? data.improvedVersion ?? null;
    return {
      ok: true,
      isCorrect: data.isCorrect,
      score: typeof data.score === "number" ? data.score : data.isCorrect ? 100 : 40,
      catReaction: data.catReaction ?? (data.isCorrect ? "purring" : "curious"),
      feedback: data.feedback,
      naturalVersion,
      improvedVersion: data.improvedVersion ?? naturalVersion,
      source: "ai",
      locked: false,
    };
  } catch {
    return { ...evaluateSentenceLocally(input), source: "local", locked: false };
  }
}

// ---------- Micro-lectura de 60 s en el idioma del libro ----------

export type MicroStoryContextLike = string | { text: string };

export interface MicroStoryWordInput {
  word: string;
  meaning?: string;
  context?: string;
  contexts?: ReadonlyArray<MicroStoryContextLike>;
  bookTitle?: string;
  language?: string;
}

export interface MicroStoryInput {
  words: MicroStoryWordInput[];
  styleHint?: string;
  language?: string;
  nativeLanguage?: string;
  bookTitle?: string;
}

export interface MicroStoryResult {
  ok: boolean;
  title: string;
  story: string;
  wordsUsed: string[];
  language?: string;
  isMosaic?: boolean;
  offlineFallback?: boolean;
  error?: string;
  source?: "ai" | "local";
  locked?: boolean;
}

async function isPlusRequired(response: Response): Promise<boolean> {
  if (response.status !== 402) return false;
  try {
    const body = (await response.clone().json()) as { code?: string };
    return body.code === "LECTA_PLUS_REQUIRED";
  } catch {
    return false;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function markWordInQuote(quote: string, word: string): string {
  const clean = quote.replace(/\s+/g, " ").trim();
  const target = word.trim();
  if (!clean || !target) return `[[${target}]]`;
  const escaped = escapeRegExp(target);
  const whole = new RegExp(`(^|[^\\p{L}\\p{N}_])(${escaped})(?=$|[^\\p{L}\\p{N}_])`, "iu");
  let marked: string;
  if (whole.test(clean)) {
    marked = clean.replace(whole, "$1[[$2]]");
  } else {
    const loose = new RegExp(`(${escaped})`, "i");
    marked = loose.test(clean) ? clean.replace(loose, "[[$1]]") : `[[${target}]] — ${clean}`;
  }
  if (marked.length <= 180) return marked;
  const tagIdx = marked.indexOf("[[");
  const start = Math.max(0, tagIdx - 70);
  const end = Math.min(marked.length, start + 175);
  const slice = marked.slice(start, end).trim();
  return `${start > 0 ? "…" : ""}${slice}${end < marked.length ? "…" : ""}`;
}

function pickRealQuote(word: MicroStoryWordInput): string | null {
  const candidates = [
    ...(Array.isArray(word.contexts)
      ? word.contexts.map((q) => (typeof q === "string" ? q : q?.text))
      : []),
    ...(word.context ? [word.context] : []),
  ]
    .map((q) => (typeof q === "string" ? q.replace(/\s+/g, " ").trim() : ""))
    .filter(Boolean);
  if (candidates.length === 0) return null;
  const lower = word.word.trim().toLowerCase();
  return candidates.find((q) => q.toLowerCase().includes(lower)) ?? candidates[0]!;
}

// Mosaico honesto 100 % offline: arma la micro-lectura con las citas reales
// de los libros del usuario (sin inventar frases rotas ni mezclar idiomas).
export function generateMicroStoryLocally(
  input: MicroStoryInput,
): MicroStoryResult {
  const cleanWords = input.words
    .filter((w) => Boolean(w.word?.trim()))
    .slice(0, 5);

  const language =
    input.language?.trim().slice(0, 2).toLowerCase() ||
    cleanWords.find((w) => w.language?.trim())?.language?.trim().slice(0, 2).toLowerCase() ||
    "es";

  if (cleanWords.length === 0) {
    return {
      ok: true,
      title: "Página en Blanco",
      story:
        language === "en"
          ? "Save a few words while reading to build your 60-second micro-reading."
          : "Guarda algunas palabras al leer para armar tu micro-lectura de 60 s.",
      wordsUsed: [],
      language,
      offlineFallback: true,
    };
  }

  const wordsUsed = cleanWords.map((w) => w.word.trim());
  const quoteLines: string[] = [];
  const unquotedWords: string[] = [];

  for (const item of cleanWords) {
    const quote = pickRealQuote(item);
    if (quote) {
      quoteLines.push(markWordInQuote(quote, item.word.trim()));
    } else {
      unquotedWords.push(item.word.trim());
    }
  }

  const bookLabel =
    input.bookTitle?.trim() ||
    cleanWords.find((w) => w.bookTitle?.trim())?.bookTitle?.trim();

  if (quoteLines.length > 0) {
    const parts = [...quoteLines];
    if (unquotedWords.length > 0) {
      const tagged = unquotedWords.map((w) => `[[${w}]]`).join(", ");
      parts.push(
        language === "en"
          ? `Also in your notes: ${tagged}.`
          : `También en tu Herbario: ${tagged}.`,
      );
    }
    return {
      ok: true,
      title: bookLabel ? `Mosaico de ${bookLabel}` : "Mosaico de tus libros",
      story: parts.join("\n"),
      wordsUsed,
      language,
      isMosaic: true,
      offlineFallback: true,
    };
  }

  const tagged = wordsUsed.map((w) => `[[${w}]]`).join(" · ");
  const story =
    language === "en"
      ? `From your notebook: ${tagged}.`
      : `De tu Herbario: ${tagged}.`;

  return {
    ok: true,
    title: bookLabel ? `Palabras de ${bookLabel}` : "Mosaico de tu Herbario",
    story,
    wordsUsed,
    language,
    isMosaic: true,
    offlineFallback: true,
  };
}

export async function generateMicroStoryWithAi(
  input: MicroStoryInput,
  scope?: DbScope,
): Promise<MicroStoryResult> {
  const useAi = await loadUseAi(scope);
  const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;

  if (!useAi || !isOnline) {
    return { ...generateMicroStoryLocally(input), source: "local", locked: false };
  }

  const language =
    input.language?.trim().slice(0, 2).toLowerCase() ||
    input.words.find((w) => w.language?.trim())?.language?.trim().slice(0, 2).toLowerCase() ||
    "es";
  const bookTitle =
    input.bookTitle?.trim() ||
    input.words.find((w) => w.bookTitle?.trim())?.bookTitle?.trim();

  try {
    const response = await accountFetch(
      "/api/ai/micro-story",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          words: input.words.slice(0, 5).map(({ word, meaning }) => ({ word, meaning })),
          styleHint: input.styleHint,
          language,
          nativeLanguage: input.nativeLanguage,
          bookTitle,
        }),
      },
      scope,
    );

    if (!response.ok) {
      return {
        ...generateMicroStoryLocally(input),
        source: "local",
        locked: await isPlusRequired(response),
      };
    }

    const data = (await response.json()) as {
      title?: string;
      story?: string;
      wordsUsed?: string[];
      language?: string;
      error?: string;
    };

    if (!data.title || !data.story) {
      return { ...generateMicroStoryLocally(input), source: "local", locked: false };
    }

    return {
      ok: true,
      title: data.title,
      story: data.story,
      wordsUsed: data.wordsUsed ?? [],
      language: data.language ?? language,
      source: "ai",
      locked: false,
    };
  } catch {
    return { ...generateMicroStoryLocally(input), source: "local", locked: false };
  }
}

