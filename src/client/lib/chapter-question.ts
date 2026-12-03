// «Una pregunta sobre este capítulo» (cierre H8: comprensión sin examen).
// Una sola pregunta conversacional con tres matices de interpretación; no
// puntúa ni corrige. Con IA: `/api/ai/chapter-question`, guardada por usuario
// en IndexedDB por (libro, sección, huella del tramo). Sin IA, sin red o sin
// cuota: una reflexión serena armada en el dispositivo con el propio texto.
import { accountFetch } from "./account-fetch";
import { loadUseAi } from "./ai-pref";
import { loadSessionValue, saveSessionValue, StaleScopeError } from "./idb";
import type { DbScope } from "./idb";
import { textFingerprint } from "./page-recap";

export interface ChapterQuestionOption {
  label: string;
  reflection: string;
  anchorQuote?: string;
}

export interface ChapterQuestion {
  question: string;
  options: ChapterQuestionOption[];
  /** «local»: armada sin IA a partir del texto del capítulo. */
  source: "ai" | "local";
}

// Tope de texto enviado: coincide con CHAPTER_QUESTION_INPUT_CHARS del worker.
export const CHAPTER_QUESTION_MAX_CHARS = 3600;
const MAX_PARAGRAPH_CHARS = 600;

export const chapterQuestionCacheKey = (bookHash: string, sectionIndex: number, text: string) =>
  `chapterQ:v1:${bookHash}:${sectionIndex}:${textFingerprint(text)}`;

/**
 * Pasajes clave del capítulo dentro del presupuesto: si todo cabe va entero;
 * si no, párrafos repartidos a lo largo del capítulo (siempre el último), en
 * su orden original.
 */
export function pickKeyPassages(text: string, maxChars = CHAPTER_QUESTION_MAX_CHARS): string {
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 60)
    .map((p) => p.slice(0, MAX_PARAGRAPH_CHARS));
  if (paragraphs.length === 0) return text.replace(/\s+/g, " ").trim().slice(0, maxChars);
  const total = paragraphs.reduce((sum, p) => sum + p.length + 2, 0);
  if (total <= maxChars) return paragraphs.join("\n\n");

  const budgetParagraphs = Math.max(1, Math.floor(maxChars / (MAX_PARAGRAPH_CHARS * 0.6)));
  const step = Math.max(1, Math.ceil(paragraphs.length / budgetParagraphs));
  const lastIndex = paragraphs.length - 1;
  const lastParagraph = paragraphs[lastIndex];
  const earlier: number[] = [];
  for (let i = 0; i < lastIndex; i += step) earlier.push(i);
  const out: string[] = [];
  let used = lastParagraph.length;
  for (const index of earlier) {
    const paragraph = paragraphs[index];
    if (used + paragraph.length + 2 > maxChars) continue;
    out.push(paragraph);
    used += paragraph.length + 2;
  }
  out.push(lastParagraph);
  return out.join("\n\n");
}

const splitSentences = (text: string): string[] =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 220);

const COPY = {
  es: {
    question: "¿Qué se quedó contigo de este capítulo?",
    scene: "Una imagen o una escena",
    sceneReflection: "Las escenas que se ven con claridad son las que mejor se guardan; quédate con esa.",
    feeling: "Lo que sentí al leerlo",
    feelingReflection: "Lo que sientes también es una forma de entender: ese tono es parte de lo que el texto quiso decir.",
    pending: "Una duda que sigue abierta",
    pendingReflection: "Una duda abierta es buena compañía para el siguiente capítulo; si no se resuelve, queda como tu pregunta.",
  },
  en: {
    question: "What stayed with you from this chapter?",
    scene: "An image or a scene",
    sceneReflection: "Scenes you can picture clearly are the ones that keep best; hold on to that one.",
    feeling: "How it felt to read it",
    feelingReflection: "What you feel is also a way of understanding: that tone is part of what the text meant.",
    pending: "A question still open",
    pendingReflection: "An open question keeps you company into the next chapter; if it stays open, it becomes yours.",
  },
} as const;

/**
 * Respaldo 100 % local: una pregunta serena con tres matices y, como cita ancla,
 * frases reales del capítulo (una del inicio, una del medio y la última). Nunca
 * juzga ni puntúa. Devuelve `null` si el texto no da para citar nada.
 */
export function buildLocalChapterQuestion(text: string, nativeLanguage = "es"): ChapterQuestion | null {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return null;
  const copy = nativeLanguage.toLowerCase().startsWith("en") ? COPY.en : COPY.es;
  const first = sentences[Math.min(1, sentences.length - 1)];
  const middle = sentences[Math.floor(sentences.length / 2)];
  const last = sentences[sentences.length - 1];
  return {
    question: copy.question,
    options: [
      { label: copy.scene, reflection: copy.sceneReflection, anchorQuote: first },
      { label: copy.feeling, reflection: copy.feelingReflection, anchorQuote: middle },
      { label: copy.pending, reflection: copy.pendingReflection, anchorQuote: last },
    ],
    source: "local",
  };
}

function parseStored(raw: string | null | undefined): ChapterQuestion | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<ChapterQuestion>;
    if (
      typeof data.question === "string" &&
      data.question &&
      Array.isArray(data.options) &&
      data.options.length === 3 &&
      data.options.every(
        (o) => o && typeof o.label === "string" && typeof o.reflection === "string",
      )
    ) {
      return {
        question: data.question,
        options: data.options.map((o) => ({
          label: o.label,
          reflection: o.reflection,
          ...(typeof o.anchorQuote === "string" && o.anchorQuote ? { anchorQuote: o.anchorQuote } : {}),
        })),
        source: data.source === "local" ? "local" : "ai",
      };
    }
  } catch {
    // Caché ilegible: se pide de nuevo.
  }
  return null;
}

// El `epubSha256` del catálogo coincide con el hash del libro guardado: así se
// sabe si el libro es público (y su pregunta se puede compartir) sin mandar
// nada del libro. Cualquier fallo → sin id → solo caché local.
async function resolveCatalogId(bookHash: string, scope?: DbScope): Promise<string | undefined> {
  try {
    const { listCatalog } = await import("./catalog");
    const index = await listCatalog(scope);
    return index?.books.find((book) => book.epubSha256 === bookHash)?.id;
  } catch {
    return undefined;
  }
}

export interface ChapterQuestionRequest {
  bookHash: string;
  sectionIndex: number;
  /** Texto plano del capítulo (se recorta a sus pasajes clave). */
  text: string;
  bookTitle?: string;
  chapterTitle?: string;
  language?: string;
  nativeLanguage?: string;
}

/**
 * Pregunta del capítulo: caché local → IA (si «Usar IA» está activo) → respaldo
 * local. Nunca lanza; devuelve `null` solo si el capítulo no tiene texto citable.
 */
export async function requestChapterQuestion(
  request: ChapterQuestionRequest,
  scope?: DbScope,
): Promise<ChapterQuestion | null> {
  const nativeLanguage = request.nativeLanguage ?? "es";
  const passages = pickKeyPassages(request.text);
  if (!passages) return null;
  const local = () => buildLocalChapterQuestion(passages, nativeLanguage);

  const key = chapterQuestionCacheKey(request.bookHash, request.sectionIndex, passages);
  try {
    const cached = parseStored(await loadSessionValue(key, scope));
    if (cached) return cached;
  } catch {
    // Sin almacén: se sigue sin caché.
  }

  if (!(await loadUseAi(scope))) return local();
  if (typeof navigator !== "undefined" && navigator.onLine === false) return local();

  try {
    const catalogId = await resolveCatalogId(request.bookHash, scope);
    const res = await accountFetch(
      "/api/ai/chapter-question",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: passages,
          bookTitle: request.bookTitle,
          chapterTitle: request.chapterTitle,
          language: request.language,
          nativeLanguage,
          ...(catalogId ? { catalogId } : {}),
        }),
      },
      scope,
    );
    if (!res.ok) return local();
    const data = (await res.json()) as Partial<ChapterQuestion>;
    const parsed = parseStored(JSON.stringify({ ...data, source: "ai" }));
    if (!parsed) return local();
    void saveSessionValue(key, JSON.stringify(parsed), scope).catch((error) => {
      if (error instanceof StaleScopeError) return;
    });
    return parsed;
  } catch {
    return local();
  }
}
