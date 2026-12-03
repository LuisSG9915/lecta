import { useCallback, useEffect, useRef, useState } from "react";
import { accountFetch } from "./account-fetch";
import { loadSessionValue, saveSessionValue, StaleScopeError } from "./idb";
import type { DbScope } from "./idb";
import { isLikelyProperNoun } from "./character-helper";
import { speakWord, stopSpeaking } from "./speech";

export interface PageRecapResult {
  bullets: string[];
  hookQuestion: string;
  fallback?: boolean;
  /** 402: el resumen con IA es de Lecta+ (o se acabó la cortesía); `bullets` es el determinista. */
  planRequired?: boolean;
  /** 401: sin sesión; `bullets` es el determinista. */
  authRequired?: boolean;
}

export interface SceneReturnRecap {
  lastReadSnippet: string;
  activeCharactersInScene: string[];
  hoursSinceLastRead: number;
  shouldShowAutomatically: boolean;
}

export const CHARACTER_MEMORY_KEY = "lecta:character-memory-enabled";

export function loadCharacterMemoryEnabled(): boolean {
  try {
    const val = localStorage.getItem(CHARACTER_MEMORY_KEY);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export function saveCharacterMemoryEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CHARACTER_MEMORY_KEY, String(enabled));
  } catch {
    // Quota o ambiente sin localStorage
  }
}

/**
 * Genera el resumen episódico de retorno CERO SPOILERS analizando únicamente los
 * últimos ~650 caracteres antes del cursor del lector.
 */
export function generateZeroSpoilerSceneRecap(
  textBeforeCursor: string,
  lastReadTimestampMs: number,
  nowMs = Date.now(),
  lang = "es",
): SceneReturnRecap {
  const hoursSinceLastRead = Math.max(0, (nowMs - lastReadTimestampMs) / 3_600_000);
  // Tomar los últimos ~650 caracteres antes del cursor del lector
  const recentWindow = textBeforeCursor.slice(-650).trim();

  const sentences = recentWindow
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);

  const lastReadSnippet =
    sentences.length > 0 ? sentences[sentences.length - 1] : recentWindow.slice(-140);

  // Extraer personajes presentes en los últimos párrafos leídos
  const characterCounts = new Map<string, number>();
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/);
    for (const rawWord of words) {
      if (isLikelyProperNoun(rawWord, sentence, lang)) {
        const clean = rawWord.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
        if (clean.length >= 3) {
          characterCounts.set(clean, (characterCounts.get(clean) ?? 0) + 1);
        }
      }
    }
  }

  const activeCharactersInScene = Array.from(characterCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name]) => name);

  const isEnabled = loadCharacterMemoryEnabled();

  return {
    lastReadSnippet,
    activeCharactersInScene,
    hoursSinceLastRead: Number(hoursSinceLastRead.toFixed(1)),
    shouldShowAutomatically: isEnabled && hoursSinceLastRead >= 12 && lastReadSnippet.length > 0,
  };
}

export function deterministicPageRecapFallback(
  text: string,
  maxBullets = 2,
): PageRecapResult {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);
  const b1 = sentences[0]
    ? (sentences[0].length > 80 ? sentences[0].slice(0, 77) + "..." : sentences[0])
    : "La lectura transcurre en este punto de la obra.";
  const b2 = sentences[1]
    ? (sentences[1].length > 80 ? sentences[1].slice(0, 77) + "..." : sentences[1])
    : "Los personajes y reflexiones continúan desenvolviéndose.";
  const bullets = [b1, b2];
  if (maxBullets >= 3 && sentences[2]) {
    bullets.push(
      sentences[2].length > 80 ? sentences[2].slice(0, 77) + "..." : sentences[2],
    );
  } else if (maxBullets >= 3 && sentences.length >= 2) {
    bullets.push("El hilo narrativo sigue su curso sin interrupciones.");
  }
  return {
    bullets,
    hookQuestion: "¿Cómo continúa el hilo de este pasaje?",
    fallback: true,
  };
}

/** Huella corta (FNV-1a) del tramo: distingue un punto de lectura de otro sin guardar texto. */
export function textFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}

const pageRecapCacheKey = (bookHash: string, sectionIndex: number, text: string) =>
  `pageRecap:v1:${bookHash}:${sectionIndex}:${textFingerprint(text)}`;

async function loadCachedRecap(key: string, scope?: DbScope): Promise<PageRecapResult | null> {
  try {
    const raw = await loadSessionValue(key, scope);
    if (!raw) return null;
    const data = JSON.parse(raw) as { bullets?: unknown; hookQuestion?: unknown };
    if (
      Array.isArray(data.bullets) &&
      data.bullets.length > 0 &&
      data.bullets.every((b) => typeof b === "string") &&
      typeof data.hookQuestion === "string" &&
      data.hookQuestion.trim()
    ) {
      return { bullets: data.bullets as string[], hookQuestion: data.hookQuestion };
    }
  } catch {
    // Caché ilegible o sin almacén: se pide de nuevo.
  }
  return null;
}

/**
 * Pide el resumen de retorno. Con `bookHash` y `sectionIndex` el resultado de la
 * IA queda guardado por usuario y por huella del tramo: reabrir el mismo punto
 * no vuelve a gastar cuota. Los respaldos deterministas nunca se guardan.
 */
export async function requestPageRecap(
  options: { text: string; bookTitle?: string; chapterTitle?: string },
  scope?: DbScope,
  extra: { bookHash?: string; sectionIndex?: number; maxBullets?: number } = {},
): Promise<PageRecapResult> {
  const text = options.text.trim();
  const maxBullets = extra.maxBullets ?? 2;
  if (!text) {
    return deterministicPageRecapFallback("", maxBullets);
  }
  const cacheKey =
    extra.bookHash && extra.sectionIndex !== undefined
      ? pageRecapCacheKey(extra.bookHash, extra.sectionIndex, text)
      : null;
  if (cacheKey) {
    const cached = await loadCachedRecap(cacheKey, scope);
    if (cached) return cached;
  }
  try {
    const res = await accountFetch(
      "/api/ai/page-recap",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(options),
      },
      scope,
    );
    if (res.status === 402) {
      return { ...deterministicPageRecapFallback(text, maxBullets), planRequired: true };
    }
    if (res.status === 401) {
      return { ...deterministicPageRecapFallback(text, maxBullets), authRequired: true };
    }
    if (!res.ok) {
      return deterministicPageRecapFallback(text, maxBullets);
    }
    const data = (await res.json()) as {
      bullets?: string[];
      hookQuestion?: string;
      fallback?: boolean;
    };
    if (
      Array.isArray(data.bullets) &&
      data.bullets.length > 0 &&
      typeof data.hookQuestion === "string" &&
      data.hookQuestion.trim()
    ) {
      if (cacheKey && !data.fallback) {
        void saveSessionValue(
          cacheKey,
          JSON.stringify({ bullets: data.bullets, hookQuestion: data.hookQuestion, savedAt: Date.now() }),
          scope,
        ).catch((error) => {
          if (error instanceof StaleScopeError) return;
        });
      }
      return {
        bullets: data.bullets,
        hookQuestion: data.hookQuestion,
        fallback: data.fallback,
      };
    }
    return deterministicPageRecapFallback(text, maxBullets);
  } catch {
    return deterministicPageRecapFallback(text, maxBullets);
  }
}

/**
 * Analiza estrictamente las últimas 3 páginas leídas para generar un resumen
 * de 3 viñetas al volver a la lectura tras un periodo de inactividad.
 */
export async function requestLastPagesRecap(
  options: {
    lastPagesText: string[];
    bookTitle?: string;
    chapterTitle?: string;
    /** Con ambos, el resumen queda en caché por usuario y huella del tramo. */
    bookHash?: string;
    sectionIndex?: number;
  },
  scope?: DbScope,
): Promise<PageRecapResult> {
  const pages = options.lastPagesText
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(-3); // Estrictamente las últimas 3 páginas

  if (pages.length === 0) {
    return deterministicPageRecapFallback("", 3);
  }

  const combinedText = pages.join("\n\n---\n\n");
  const recap = await requestPageRecap(
    {
      text: combinedText,
      bookTitle: options.bookTitle,
      chapterTitle: options.chapterTitle,
    },
    scope,
    { bookHash: options.bookHash, sectionIndex: options.sectionIndex, maxBullets: 3 },
  );

  return recap;
}

// ---------- Reentrada en 15 s: fragmentos recientes y lectura en voz alta ----------

/**
 * Fragmentos para «¿Quién era…?»: menciones de capítulos anteriores (ya vienen
 * sin spoilers), luego lo reciente del capítulo que mencione al personaje (o
 * todo lo reciente si ninguno lo nombra) y por último la frase donde quedó.
 * Sin duplicados y como máximo `limit` (el servidor acepta 6).
 */
export function buildRecapExcerpts(input: {
  name: string;
  priorMentions?: string[];
  recentExcerpts?: string[];
  lastReadSentences?: string;
  limit?: number;
}): string[] {
  const { name, limit = 6 } = input;
  const lower = name.trim().toLowerCase();
  const recent = (input.recentExcerpts ?? []).map((e) => e.trim()).filter(Boolean);
  const named = lower ? recent.filter((e) => e.toLowerCase().includes(lower)) : [];
  const picked = [
    ...(input.priorMentions ?? []).map((e) => e.trim()).filter(Boolean).slice(0, 2),
    ...(named.length > 0 ? named : recent).slice(-3),
    input.lastReadSentences?.trim() ?? "",
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const excerpt of picked) {
    const key = excerpt.toLowerCase();
    if (!excerpt || seen.has(key)) continue;
    seen.add(key);
    out.push(excerpt.slice(0, 300));
  }
  return out.slice(0, limit);
}

export interface RecapSpeechLine {
  text: string;
  language: string;
}

/**
 * «Escuchar» / «Detener» del resumen: dice cada línea con su idioma, una tras
 * otra, y se detiene al tocar de nuevo, al terminar y al desmontar.
 */
export function useRecapSpeech(): {
  speaking: boolean;
  toggle: (lines: RecapSpeechLine[]) => void;
  stop: () => void;
} {
  const [speaking, setSpeaking] = useState(false);
  const speakingRef = useRef(false);
  const runRef = useRef(0);

  const stop = useCallback(() => {
    runRef.current += 1;
    speakingRef.current = false;
    setSpeaking(false);
    stopSpeaking();
  }, []);

  const toggle = useCallback(
    (lines: RecapSpeechLine[]) => {
      if (speakingRef.current) {
        stop();
        return;
      }
      const queue = lines.filter((line) => line.text.trim());
      if (queue.length === 0) return;
      runRef.current += 1;
      const run = runRef.current;
      speakingRef.current = true;
      setSpeaking(true);
      void (async () => {
        for (const line of queue) {
          if (runRef.current !== run) return;
          const outcome = await speakWord(line.text, line.language, 0.95);
          if (outcome) break;
        }
        if (runRef.current === run) {
          speakingRef.current = false;
          setSpeaking(false);
        }
      })();
    },
    [stop],
  );

  useEffect(
    () => () => {
      if (speakingRef.current) {
        runRef.current += 1;
        speakingRef.current = false;
        stopSpeaking();
      }
    },
    [],
  );

  return { speaking, toggle, stop };
}
