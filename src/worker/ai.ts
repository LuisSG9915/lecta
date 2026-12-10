import type { ValidatedEnrichment } from "./lexicon";
import type { WorkerEnv } from "./db";

// Modelo y versión del prompt se guardan en cada entrada creada para
// poder auditar o regenerar contenido por versión.
export const ENRICHMENT_MODEL = "deepseek-flash";
// Modelo primario de Workers AI (binding `AI`); si falla se usa DeepSeek directo.
export const WORKERS_AI_MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
export const ENRICHMENT_PROMPT_VERSION = "enrich-1";
export const ITEM_PROMPT_VERSION = "item-v1";
export const VERIFY_PROMPT_VERSION = "verify-v1";
export const EXPLAIN_PROMPT_VERSION = "explain-v1";
export const EVALUATE_PROMPT_VERSION = "evaluate-v1";
export const STORY_PROMPT_VERSION = "story-v1";
export const EXPLAIN_PASSAGE_PROMPT_VERSION = "explain-passage-v1";
export const PAGE_RECAP_PROMPT_VERSION = "page-recap-v2";
export const COACH_PROMPT_VERSION = "coach-v4";
export const CHARACTER_RECAP_PROMPT_VERSION = "character-recap-v1";
export const CHAPTER_QUESTION_PROMPT_VERSION = "chapter-question-v1";

const POS_VALUES = new Set([
  "sustantivo",
  "verbo",
  "adjetivo",
  "adverbio",
  "pronombre",
  "preposición",
  "conjunción",
  "interjección",
  "determinante",
  "locución",
]);

export const SYSTEM_PROMPT = `Eres un lexicógrafo de español. Para una palabra dada, devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"lemma":"<lema en minúsculas>","pos":"<categoría>","freqRank":<número entero estimado de frecuencia: 1 es la palabra más común; null si no sabes>,"forms":["<formas flexionadas comunes, en minúsculas>"],"senses":[{"definition":"<definición breve en español>","example":"<oración de ejemplo en español>"}]}
Reglas: "pos" debe ser una de: sustantivo, verbo, adjetivo, adverbio, pronombre, preposición, conjunción, interjección, determinante, locución. Incluye de 1 a 3 acepciones, de la más común a la menos. No inventes acepciones raras. Si la forma es flexionada (plural, conjugación, género), "lemma" es la forma base e incluye la forma consultada en "forms".`;

export function buildEnrichmentSystemPrompt(language = "es", nativeLanguage = "es"): string {
  if (language === "en") {
    return `Eres un lexicógrafo bilingüe inglés-español enfocado en lectores hispanohablantes de libros en inglés. Para una palabra dada en inglés, devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"lemma":"<lema en inglés en minúsculas>","pos":"<categoría>","freqRank":<número entero estimado de frecuencia en inglés: 1 es la palabra más común; null si no sabes>,"forms":["<formas flexionadas comunes en inglés, en minúsculas>"],"senses":[{"definition":"<traducción exacta al español y definición breve y clara en español>","example":"<oración natural de ejemplo en inglés>"}]}
Reglas: "pos" debe ser una de: sustantivo, verbo, adjetivo, adverbio, pronombre, preposición, conjunción, interjección, determinante, locución. Las definiciones deben estar redactadas en español e incluir traducción directa clara para que el lector hispanohablante la entienda de inmediato. Las oraciones de ejemplo deben estar en inglés natural. Incluye de 1 a 3 acepciones, de la más común a la menos. Si la forma consultada es flexionada (plural, conjugación, irregular), "lemma" es la forma base en inglés e incluye la forma consultada en "forms".`;
  }
  if (language === "es" && nativeLanguage === "en") {
    return `You are a bilingual Spanish-English lexicographer helping English native speakers learning Spanish. For a given Spanish word, return ONLY a valid JSON object in this exact format, with no extra text:
{"lemma":"<lowercase Spanish base lemma>","pos":"<category in Spanish>","freqRank":<estimated integer frequency rank in Spanish; null if unknown>,"forms":["<common inflected forms in Spanish, lowercase>"],"senses":[{"definition":"<short clear definition in English>","example":"<natural example sentence in Spanish>"}]}
Rules: "pos" must be one of: sustantivo, verbo, adjetivo, adverbio, pronombre, preposición, conjunción, interjección, determinante, locución. Definitions must be in English. Examples must be in Spanish. Include 1 to 3 senses, most common first.`;
  }
  return SYSTEM_PROMPT;
}

export function validateEnrichment(data: unknown): ValidatedEnrichment | null {
  if (typeof data !== "object" || data === null) return null;
  const raw = data as Record<string, unknown>;
  const lemma = typeof raw.lemma === "string" ? raw.lemma.trim().toLowerCase() : "";
  const pos = typeof raw.pos === "string" ? raw.pos.trim().toLowerCase() : "";
  if (!lemma || !POS_VALUES.has(pos)) return null;
  const forms = Array.isArray(raw.forms)
    ? raw.forms.filter(
        (f): f is string => typeof f === "string" && f.trim().length > 0 && f.length <= 60,
      )
    : [];
  const senses = Array.isArray(raw.senses)
    ? raw.senses
        .map((s) => (typeof s === "object" && s !== null ? (s as Record<string, unknown>) : {}))
        .filter((s) => typeof s.definition === "string" && s.definition.trim().length > 0)
        .slice(0, 3)
        .map((s) => ({
          definition: (s.definition as string).trim(),
          example: typeof s.example === "string" && s.example.trim() ? s.example.trim() : null,
        }))
    : [];
  if (!senses.length) return null;
  const freqRank =
    typeof raw.freqRank === "number" && Number.isInteger(raw.freqRank) && raw.freqRank > 0
      ? raw.freqRank
      : null;
  return { lemma, pos, freqRank, forms, senses };
}

export type DeepSeekOperation =
  | "enrich"
  | "item"
  | "verify"
  | "explain"
  | "evaluate"
  | "story"
  | "explain_passage"
  | "companion_note"
  | "page_recap"
  | "translate"
  | "character_recap"
  | "chapter_question"
  | "coach";

// Techo de tokens de salida por operación. En la muestra A/B de
// enriquecimiento el máximo observado fue 343; 768 deja margen sin
// devolver el default ilimitado. Ítem, verificación, evaluación de
// frase y micro-lectura siguen acotados a respuestas breves.
export const AI_CALL_LIMITS = {
  enrich: 768,
  item: 256,
  verify: 180,
  explain: 192,
  evaluate: 220,
  story: 240,
  explain_passage: 384,
  companion_note: 120,
  page_recap: 90,
  translate: 260,
  character_recap: 256,
  chapter_question: 220,
  coach: 160,
} as const satisfies Record<DeepSeekOperation, number>;

export type LectaAiTaskType =
  "word_context" | "paragraph_translate" | "page_recap" | "character_cards";

export interface AiTaskBudget {
  task: LectaAiTaskType;
  maxInputChars: number;
  maxOutputTokens: number;
  temperature: number;
}

export const AI_TASK_BUDGETS: Record<LectaAiTaskType, AiTaskBudget> = {
  word_context: {
    task: "word_context",
    maxInputChars: 280,
    maxOutputTokens: 75,
    temperature: 0.15,
  },
  paragraph_translate: {
    task: "paragraph_translate",
    maxInputChars: 900,
    maxOutputTokens: 260,
    temperature: 0.1,
  },
  page_recap: {
    task: "page_recap",
    maxInputChars: 2400,
    maxOutputTokens: 140,
    temperature: 0.25,
  },
  character_cards: {
    task: "character_cards",
    maxInputChars: 1600,
    maxOutputTokens: 120,
    temperature: 0.2,
  },
};

/**
 * Recorta el texto de entrada al presupuesto máximo de caracteres de la tarea
 * sin cortar palabras a la mitad.
 */
export function clampInputText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  return lastSpace > maxChars * 0.7 ? sliced.slice(0, lastSpace) : sliced;
}

export type DeepSeekCallOptions = {
  operation: DeepSeekOperation;
  promptVersion: string;
  maxTokens: number;
  temperature?: number;
  // "json" (por defecto) fija response_format json_object; DeepSeek rechaza ese
  // modo si el prompt no pide JSON, así que las tareas de texto libre usan "text".
  responseFormat?: "json" | "text";
  // Reintentos: las pruebas inyectan sleep para no esperar de verdad;
  // en producción se usa el temporizador real.
  retry?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
  };
};

// Timeout por intento: todas las operaciones piden respuestas breves;
// pasado este plazo el intento se corta y se reintenta.
export const AI_CALL_TIMEOUT_MS = 8_000;
// Reintentos ante fallos transitorios: saturación del gateway (429),
// 5xx y cortes de red/timeout. Espera exponencial 400 ms → 800 ms,
// más lo que pida un Retry-After (acotado). Un 4xx no transitorio
// (petición mal formada, credencial inválida) no se repite.
export const AI_MAX_ATTEMPTS = 3;
export const AI_RETRY_BASE_MS = 400;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const RETRY_AFTER_CAP_MS = 10_000;

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const retryAfterMs = (response: Response | null) => {
  const raw = response?.headers.get("retry-after");
  if (!raw) return 0;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, RETRY_AFTER_CAP_MS) : 0;
};

// Caché TTL en memoria del aislante para respuestas IA efímeras (por
// ejemplo explicaciones en contexto, que no se guardan en el
// catálogo): sin binding KV, la memoria del worker es el nivel
// correcto para un dato regenerable. El tope desaloja la entrada más
// vieja (el Map conserva el orden de inserción).
interface TtlCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  delete(key: string): void;
  readonly size: number;
  clear(): void;
}

export function createTtlCache<V>(
  options: {
    maxEntries?: number;
    ttlMs?: number;
  } = {},
): TtlCache<V> {
  const maxEntries = options.maxEntries ?? 200;
  const ttlMs = options.ttlMs ?? 10 * 60_000;
  const entries = new Map<string, { value: V; expires: number }>();
  return {
    get(key: string): V | undefined {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (hit.expires <= Date.now()) {
        entries.delete(key);
        return undefined;
      }
      entries.delete(key);
      entries.set(key, hit);
      return hit.value;
    },
    set(key: string, value: V): void {
      entries.delete(key);
      entries.set(key, { value, expires: Date.now() + ttlMs });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    },
    delete(key: string): void {
      entries.delete(key);
    },
    get size() {
      return entries.size;
    },
    clear(): void {
      entries.clear();
    },
  };
}

// Contadores de tokens reportados por la API. Cada campo queda en null
// si la respuesta no lo trae o no es un entero finito >= 0.
// reasoningTokens se reporta aparte pero NO se suma: completion_tokens
// ya lo incluye según la documentación de DeepSeek.
export type DeepSeekUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cacheHitTokens: number | null;
  cacheMissTokens: number | null;
  reasoningTokens: number | null;
};

export type DeepSeekResult =
  | {
      ok: true;
      content: string;
      usage: DeepSeekUsage;
      model: string | null;
      finishReason: string | null;
      durationMs: number;
      attempts: number;
    }
  | {
      ok: false;
      // "rate-limited" distingue un 429 persistente (saturación del
      // gateway) del resto de fallos de API para observabilidad.
      reason: "not-configured" | "api-error" | "rate-limited";
      status: number | null;
      attempts: number;
    };

type DeepSeekResponse = {
  model?: string;
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_cache_miss_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
};

const toNonNegativeInt = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

// Acepta tanto los campos prompt_cache_* propios de DeepSeek como el
// detalle prompt_tokens_details.cached_tokens del formato OpenAI.
function mapUsage(raw: DeepSeekResponse["usage"]): DeepSeekUsage {
  return {
    promptTokens: toNonNegativeInt(raw?.prompt_tokens),
    completionTokens: toNonNegativeInt(raw?.completion_tokens),
    totalTokens: toNonNegativeInt(raw?.total_tokens),
    cacheHitTokens:
      toNonNegativeInt(raw?.prompt_cache_hit_tokens) ??
      toNonNegativeInt(raw?.prompt_tokens_details?.cached_tokens),
    cacheMissTokens: toNonNegativeInt(raw?.prompt_cache_miss_tokens),
    reasoningTokens: toNonNegativeInt(raw?.completion_tokens_details?.reasoning_tokens),
  };
}

// Llamada JSON a DeepSeek: todas las funciones IA (fichas, ítems,
// corrección) pasan por aquí para compartir modelo, gateway, timeout
// y reintentos. Devuelve el content crudo; validar el JSON es cosa
// del llamador (parseItem, parseVerify, validateEnrichment). Las
// métricas (usage, model, finish_reason, duración, intentos) se
// devuelven al llamador para que decida qué registrar: aquí nunca se
// registra el prompt, el contenido ni las credenciales.
async function callDeepSeekRemote(
  env: WorkerEnv,
  prompt: { system: string; user: string },
  options: DeepSeekCallOptions,
): Promise<DeepSeekResult> {
  if (!Number.isInteger(options.maxTokens) || options.maxTokens <= 0)
    throw new Error(`callDeepSeek(${options.operation}): maxTokens debe ser un entero positivo`);
  if (!env.DEEPSEEK_API_KEY)
    return { ok: false, reason: "not-configured", status: null, attempts: 0 };

  const gatewayUrl = env.AI_GATEWAY_URL?.trim();
  const apiBase = (gatewayUrl || "https://api.deepseek.com").replace(/\/+$/, "");
  const startedAt = Date.now();
  const maxAttempts = Math.max(1, Math.min(options.retry?.maxAttempts ?? AI_MAX_ATTEMPTS, 5));
  const baseDelayMs = options.retry?.baseDelayMs ?? AI_RETRY_BASE_MS;
  const sleep = options.retry?.sleep ?? sleepMs;

  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
      ...(env.AI_GATEWAY_KEY ? { "cf-aig-authorization": `Bearer ${env.AI_GATEWAY_KEY}` } : {}),
      // Solo con AI Gateway: pide no guardar el payload en los logs
      // del gateway (los prompts pueden contener texto del usuario).
      ...(gatewayUrl ? { "cf-aig-collect-log-payload": "false" } : {}),
    },
    body: JSON.stringify({
      model: ENRICHMENT_MODEL,
      temperature: options.temperature ?? 0.1,
      max_tokens: options.maxTokens,
      // El modo thinking viene activado por defecto en la API actual;
      // para fichas breves en JSON solo encarece y retrasa, y además
      // ignora temperature.
      thinking: { type: "disabled" },
      ...(options.responseFormat === "text" ? {} : { response_format: { type: "json_object" } }),
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ],
    }),
  };

  let lastStatus: number | null;
  let attempt: number;
  for (attempt = 1; ; attempt++) {
    let response: Response | null;
    try {
      response = await fetch(`${apiBase}/chat/completions`, {
        ...init,
        signal: AbortSignal.timeout(AI_CALL_TIMEOUT_MS),
      });
    } catch {
      // Red caída o timeout del AbortSignal: misma categoría que un 5xx.
      response = null;
    }
    lastStatus = response?.status ?? null;

    if (response?.ok) {
      let data: DeepSeekResponse;
      try {
        data = (await response.json()) as DeepSeekResponse;
      } catch {
        // HTTP 200 con cuerpo que no es JSON válido: no se reintenta,
        // un cuerpo malformado no se arregla repitiendo la petición.
        return {
          ok: false,
          reason: "api-error",
          status: response.status,
          attempts: attempt,
        };
      }
      const choice = data.choices?.[0];
      const content = choice?.message?.content;
      if (!content)
        return {
          ok: false,
          reason: "api-error",
          status: response.status,
          attempts: attempt,
        };
      return {
        ok: true,
        content,
        usage: mapUsage(data.usage),
        model: typeof data.model === "string" ? data.model : null,
        finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
        durationMs: Date.now() - startedAt,
        attempts: attempt,
      };
    }

    const retryable = response === null || RETRYABLE_STATUS.has(response.status);
    if (!retryable || attempt >= maxAttempts) break;
    await sleep(Math.max(baseDelayMs * 2 ** (attempt - 1), retryAfterMs(response)));
  }

  return {
    ok: false,
    reason: lastStatus === 429 ? "rate-limited" : "api-error",
    status: lastStatus,
    attempts: attempt,
  };
}

// Intenta primero Workers AI (binding `AI`); ante cualquier fallo (sin
// binding, excepción, respuesta vacía) cae a DeepSeek directo/gateway.
export async function callDeepSeek(
  env: WorkerEnv,
  prompt: { system: string; user: string },
  options: DeepSeekCallOptions,
): Promise<DeepSeekResult> {
  if (!Number.isInteger(options.maxTokens) || options.maxTokens <= 0)
    throw new Error(`callDeepSeek(${options.operation}): maxTokens debe ser un entero positivo`);
  if (env.AI) {
    const startedAt = Date.now();
    try {
      const out = (await env.AI.run(
        WORKERS_AI_MODEL,
        {
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
          temperature: options.temperature ?? 0.1,
          max_completion_tokens: options.maxTokens,
          reasoning_effort: "none",
          ...(options.responseFormat === "text"
            ? {}
            : { response_format: { type: "json_object" } }),
        },
        {},
      )) as DeepSeekResponse;
      const choice = out?.choices?.[0];
      const content = choice?.message?.content;
      if (typeof content === "string" && content) {
        return {
          ok: true,
          content,
          usage: mapUsage(out.usage),
          model: typeof out.model === "string" ? out.model : WORKERS_AI_MODEL,
          finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
          durationMs: Date.now() - startedAt,
          attempts: 1,
        };
      }
    } catch {
      // Cae a DeepSeek.
    }
  }
  return callDeepSeekRemote(env, prompt, options);
}

export type AiCallOutcome =
  "ok" | "invalid" | "truncated" | "not-configured" | "api-error" | "rate-limited";

// Evento de consumo para observabilidad: atribución por operación y
// tokens reportados, jamás prompt, contenido, credenciales ni usuario.
export function logAiCall(
  options: DeepSeekCallOptions,
  result: DeepSeekResult,
  outcome: AiCallOutcome,
) {
  console.info(
    JSON.stringify({
      event: "lecta.ai_call",
      operation: options.operation,
      promptVersion: options.promptVersion,
      outcome,
      model: result.ok ? result.model : null,
      finishReason: result.ok ? result.finishReason : null,
      durationMs: result.ok ? result.durationMs : null,
      usage: result.ok ? result.usage : null,
      status: result.ok ? 200 : result.status,
      attempts: result.attempts,
    }),
  );
}

const ENRICH_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "enrich",
  promptVersion: ENRICHMENT_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.enrich,
};

export const ITEM_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "item",
  promptVersion: ITEM_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.item,
};

export const VERIFY_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "verify",
  promptVersion: VERIFY_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.verify,
};

export const EXPLAIN_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "explain",
  promptVersion: EXPLAIN_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.explain,
};

export const EVALUATE_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "evaluate",
  promptVersion: EVALUATE_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.evaluate,
};

export const STORY_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "story",
  promptVersion: STORY_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.story,
};

export const EXPLAIN_PASSAGE_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "explain_passage",
  promptVersion: EXPLAIN_PASSAGE_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.explain_passage,
};

export const EXPLAIN_PASSAGE_COMPACT_PROMPT_VERSION = "explain-passage-compact-v1";

export const EXPLAIN_PASSAGE_COMPACT_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "explain_passage",
  promptVersion: EXPLAIN_PASSAGE_COMPACT_PROMPT_VERSION,
  maxTokens: 80,
};

export function normalizePassage(passage: string): string {
  return passage.toLowerCase().trim().replace(/\s+/g, " ");
}

export function buildCompactExplainPrompt(input: {
  word: string;
  localDefinition?: string;
  passage: string;
}): string {
  const def = input.localDefinition?.trim();
  const defSnippet = def ? ` (${def})` : "";
  return `El lector ya ve la definición de diccionario de '${input.word.trim()}'${defSnippet}. En máximo 25 palabras y 1 sola oración, explica únicamente el matiz, ironía o sentido específico que tiene '${input.word.trim()}' dentro del pasaje: '${input.passage.trim()}'. Prohibido repetir la definición literal o resumir todo el pasaje. Devuelve un JSON: {"contextualMeaning":"<matiz en máximo 25 palabras>","toneAndNuance":"<tono breve>"}`;
}

export const PAGE_RECAP_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "page_recap",
  promptVersion: PAGE_RECAP_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.page_recap,
};

export const COACH_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "coach",
  promptVersion: COACH_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.coach,
  temperature: 0.5,
};

export const COACH_SYSTEM_PROMPT = `Eres el coach de lectura de Lecta. Recibes solo cifras agregadas e hitos de lectura de la última semana (nunca texto de libros). Escribe un párrafo breve (máximo 60 palabras) en español, cálido y concreto, enfocado en ritmo y comprensión: celebra los avances o palabras asentadas y sugiere un único paso amable y sin culpa para la próxima semana. Nunca regañes ni presiones con palabras vencidas, deudas ni rachas. No inventes datos: usa las cifras tal cual, no hables de días seguidos, rachas ni promedios por día, y los repasos y palabras son totales de la semana. Devuelve SOLO un JSON válido: {"coach":"<párrafo>"}`;

export type CoachBookProgress = {
  title: string;
  progress?: number | null;
};

export type CoachInput = {
  daysRead: number;
  minutes: number;
  newWords: number;
  reviews: number;
  overdue: number;
  currentBook?: string | null;
  /** Palabras recién asentadas/dominadas esta semana (estabilidad >= 21 d). */
  settledWords?: string[];
  /** Libros en los que el lector avanzó o terminó esta semana. */
  booksAdvanced?: CoachBookProgress[];
};

// Solo cifras e hitos agregados (títulos y lemas propios): jamás pasajes.
export function buildCoachPrompt(input: CoachInput): string {
  const book = input.currentBook?.replace(/\s+/g, " ").trim().slice(0, 80);
  const settled = (input.settledWords ?? [])
    .map((w) => w.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 5);
  const booksAdvanced = (input.booksAdvanced ?? [])
    .map((b) => {
      const title = b.title.replace(/\s+/g, " ").trim().slice(0, 80);
      if (!title) return "";
      if (typeof b.progress === "number" && Number.isFinite(b.progress)) {
        const pct = Math.min(100, Math.max(0, Math.round(b.progress <= 1 ? b.progress * 100 : b.progress)));
        return pct >= 95 ? `${title} (terminado)` : `${title} (${pct}%)`;
      }
      return title;
    })
    .filter(Boolean)
    .slice(0, 3);
  const lines = [
    `Días distintos con lectura en los últimos 7 (no necesariamente seguidos): ${input.daysRead}`,
    `Minutos leídos: ${input.minutes}`,
    `Palabras nuevas guardadas: ${input.newWords}`,
    `Repasos hechos en toda la semana: ${input.reviews}`,
    book ? `Libro actual: ${book}` : "Libro actual: ninguno",
  ];
  if (settled.length > 0) {
    lines.push(`Palabras recién asentadas esta semana (${settled.length}): ${settled.join(", ")}`);
  }
  if (booksAdvanced.length > 0) {
    lines.push(`Libros con avance esta semana: ${booksAdvanced.join("; ")}`);
  }
  return lines.join("\n");
}

export function parseCoach(content: string): string | null {
  try {
    const text = (JSON.parse(content) as { coach?: unknown }).coach;
    if (typeof text !== "string") return null;
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length >= 20 && clean.length <= 600 ? clean : null;
  } catch {
    return null;
  }
}

const COACH_NUMBER_WORDS: Record<string, number> = {
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
};

// La IA inventaba cifras («¡Siete días seguidos!», «4 repasos al día») con
// 5 días y 4 repasos en la semana. Toda cifra que acompañe a días, repasos o
// palabras tiene que ser una de las que recibió; rachas y promedios diarios
// no se pueden afirmar con estos datos. Fallar = respaldo determinista.
export function coachClaimsMatch(text: string, input: CoachInput): boolean {
  const lower = text.toLowerCase();
  if (/seguid|consecutiv|racha|todos los d[ií]as|cada d[ií]a/.test(lower)) return false;
  if (/(repasos?|palabras?)\s+(al|por)\s+d[ií]a|(repasos?|palabras?)\s+diari/.test(lower)) return false;
  const claim = /\b(\d+|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(?:\p{L}+\s+)?(d[ií]as?|repasos?|palabras?)\b/gu;
  const settledCount = input.settledWords?.length ?? 0;
  for (const match of lower.matchAll(claim)) {
    const value = /^\d+$/.test(match[1]) ? Number(match[1]) : COACH_NUMBER_WORDS[match[1]];
    const noun = match[2];
    const allowed = noun.startsWith("d")
      ? [input.daysRead]
      : noun.startsWith("r")
        ? [input.reviews]
        : [input.newWords, input.overdue, settledCount];
    if (!allowed.includes(value)) return false;
  }
  return true;
}

export function deterministicCoachFallback(input: CoachInput): string {
  const book = input.currentBook?.replace(/\s+/g, " ").trim();
  const settled = (input.settledWords ?? [])
    .map((w) => w.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 3);
  const booksAdvanced = (input.booksAdvanced ?? [])
    .map((b) => ({
      title: b.title.replace(/\s+/g, " ").trim(),
      progress:
        typeof b.progress === "number" && Number.isFinite(b.progress)
          ? Math.min(100, Math.max(0, Math.round(b.progress <= 1 ? b.progress * 100 : b.progress)))
          : null,
    }))
    .filter((b) => b.title.length > 0);

  if (input.daysRead === 0 && input.reviews === 0) {
    return book
      ? `Esta semana tocó pausa: cuando te apetezca, abre «${book}» cinco minutos y retoma el hilo a tu ritmo.`
      : "Esta semana tocó pausa: cuando te apetezca, abre tu libro cinco minutos y retoma la lectura a tu ritmo.";
  }

  const opening =
    input.daysRead > 0
      ? `Leíste ${input.daysRead} de 7 días (${input.minutes} min)${
          input.newWords > 0
            ? ` y guardaste ${input.newWords} ${input.newWords === 1 ? "palabra nueva" : "palabras nuevas"}`
            : ""
        }.`
      : `Hiciste ${input.reviews} ${input.reviews === 1 ? "repaso" : "repasos"} esta semana.`;

  const finished = booksAdvanced.find((b) => b.progress !== null && b.progress >= 95);
  const progressed = booksAdvanced[0];

  let nextStep: string;
  if (settled.length > 0) {
    const sample = settled.map((w) => `«${w}»`).join(", ");
    nextStep = ` Ya asentaste ${sample}: sigue leyendo para encontrarte esas palabras en contexto con naturalidad.`;
  } else if (finished) {
    nextStep = ` Cerraste «${finished.title}»: disfruta elegir tu próxima lectura sin prisa.`;
  } else if (progressed) {
    nextStep = ` Seguiste avanzando en «${progressed.title}»: unos minutos en tu próxima sesión bastan para mantener el hilo.`;
  } else if (book) {
    nextStep = ` Sigue disfrutando «${book}» a tu ritmo la próxima semana.`;
  } else {
    nextStep = " Mantén este ritmo amable la próxima semana; unas cuantas páginas bastan para seguir ganando soltura.";
  }

  return `${opening}${nextStep}`;
}

export async function requestEnrichment(
  env: WorkerEnv,
  input: { form: string; language: string; context?: string; nativeLanguage?: string },
) {
  const nativeLanguage = input.nativeLanguage ?? "es";
  const systemPrompt = buildEnrichmentSystemPrompt(input.language, nativeLanguage);
  const langDetails =
    input.nativeLanguage && input.nativeLanguage !== input.language
      ? ` (idioma: ${input.language}, lengua materna del lector: ${nativeLanguage})`
      : ` (idioma: ${input.language})`;
  const userPrompt =
    `Palabra: «${input.form}»${langDetails}` +
    (input.context ? `\nAparece en esta oración: «${input.context}»` : "");

  const result = await callDeepSeek(
    env,
    { system: systemPrompt, user: userPrompt },
    ENRICH_CALL_OPTIONS,
  );
  if (!result.ok) {
    logAiCall(ENRICH_CALL_OPTIONS, result, result.reason);
    return { ok: false as const, reason: result.reason };
  }
  if (result.finishReason === "length") {
    logAiCall(ENRICH_CALL_OPTIONS, result, "truncated");
    return { ok: false as const, reason: "invalid" as const };
  }

  try {
    const parsed = validateEnrichment(JSON.parse(result.content));
    logAiCall(ENRICH_CALL_OPTIONS, result, parsed ? "ok" : "invalid");
    return parsed
      ? { ok: true as const, enrichment: parsed }
      : { ok: false as const, reason: "invalid" as const };
  } catch {
    logAiCall(ENRICH_CALL_OPTIONS, result, "invalid");
    return { ok: false as const, reason: "invalid" as const };
  }
}

// ---------- Ítems de ejercicio (Nivel B) ----------

export const ITEM_SYSTEM_PROMPT = `Eres un lexicógrafo de español que redacta ejercicios de vocabulario. Para una palabra y una acepción concretas, devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"sentence":"<oración>","distractors":["<definición breve incorrecta>","<definición breve incorrecta>","<definición breve incorrecta>"]}
Reglas: "sentence" es una oración en español neutro de 6 a 18 palabras que usa la palabra en ESE sentido, sin definirla y sin contener la definición (la oración no puede hacer spoiler del sentido). "distractors" son exactamente 3 definiciones breves, incorrectas pero plausibles, de la misma categoría gramatical que la palabra, distintas entre sí y de la acepción dada.`;

export function buildItemSystemPrompt(language = "es", nativeLanguage = "es"): string {
  if (language === "en" && nativeLanguage === "es") {
    return `Eres un creador de ejercicios de inglés para hispanohablantes. Para una palabra en inglés y su definición en español, devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"sentence":"<oración en inglés>","distractors":["<definición breve en español incorrecta>","<definición breve en español incorrecta>","<definición breve en español incorrecta>"]}
Reglas: "sentence" es una oración en inglés natural de 6 a 18 palabras que usa la palabra en ESE sentido, sin definirla y sin contener la definición. "distractors" son exactamente 3 definiciones breves en español, incorrectas pero plausibles, de la misma categoría gramatical que la palabra, distintas entre sí y de la definición dada.`;
  }
  return ITEM_SYSTEM_PROMPT;
}

export function buildItemPrompt(lemma: string, pos: string | null, definition: string) {
  return `Palabra: «${lemma}»${pos ? ` (${pos})` : ""}\n` + `Sentido correcto: «${definition}»`;
}

export type ValidatedItem = { sentence: string; distractors: string[] };

// Valida el JSON del ítem: oración ≤200 caracteres y ≥4 palabras, y
// exactamente 3 distractores no vacíos, ≤200 y distintos entre sí
// (comparados en minúsculas). Devuelve null si algo no cuadra.
export function parseItem(raw: string): ValidatedItem | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const sentence = typeof obj.sentence === "string" ? obj.sentence.trim() : "";
  if (!sentence || sentence.length > 200) return null;
  if (sentence.split(/\s+/).filter(Boolean).length < 4) return null;
  if (!Array.isArray(obj.distractors) || obj.distractors.length !== 3) return null;
  const distractors = obj.distractors.map((d) => (typeof d === "string" ? d.trim() : ""));
  const seen = new Set<string>();
  for (const distractor of distractors) {
    if (!distractor || distractor.length > 200) return null;
    const key = distractor.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
  }
  return { sentence, distractors };
}

// ---------- Corrección de oraciones escritas por el usuario ----------

export const VERIFY_SYSTEM_PROMPT = `Eres un reformulador literario cálido de español (no un examinador escolar). Acompañas al lector cuando escribe una oración con una palabra nueva y le muestras cómo sonaría su misma idea de forma natural. Devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"correct":true|false,"feedback":"<una línea cálida y concreta>","naturalVersion":"<cómo sonaría natural la idea del lector en español, o null si ya suena natural>"}
Reglas: "correct" es true si la palabra aparece usada con ese sentido y la frase se entiende con naturalidad. "feedback" es una sola línea amable, sin tono de examen. "naturalVersion" conserva la idea del lector en una versión natural (o null si ya es fluida).`;

export function buildVerifySystemPrompt(language = "es", nativeLanguage = "es"): string {
  const lang = language.slice(0, 2).toLowerCase();
  const native = nativeLanguage.slice(0, 2).toLowerCase();
  if (lang === "en" && native === "es") {
    return `Eres un reformulador bilingüe cálido de inglés para lectores hispanohablantes (no un examinador escolar). Evalúas si una oración en inglés usa la palabra con el sentido esperado y muestras cómo sonaría natural esa misma idea en inglés. Devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"correct":true|false,"feedback":"<una línea amable en español>","naturalVersion":"<cómo sonaría natural la misma idea en inglés, o null si ya suena natural>"}
Reglas: "correct" es true si la palabra en inglés aparece usada con ese sentido y la oración es comprensible y natural. "feedback" va siempre en español neutro, cálido y concreto (sin regaños ni tono de examen). "naturalVersion" siempre va en inglés natural conservando la idea del lector.`;
  }
  if (lang === "es" && native === "en") {
    return `You are a warm bilingual Spanish writing companion (never a harsh school examiner). Check if the reader's Spanish sentence uses the given word with the expected sense and show how their exact idea would sound naturally in Spanish. Return ONLY a valid JSON object with this exact shape, no extra text:
{"correct":true|false,"feedback":"<one warm, concrete line in English>","naturalVersion":"<natural Spanish phrasing of the reader's idea, or null if already natural>"}`;
  }
  if (lang !== native) {
    return `Eres un reformulador literario bilingüe cálido (no un examinador escolar). El lector practica una oración en idioma "${language}" y recibe comentarios en "${nativeLanguage}". Devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"correct":true|false,"feedback":"<una línea cálida en ${nativeLanguage}>","naturalVersion":"<cómo sonaría natural la misma idea en ${language}, o null si ya suena natural>"}`;
  }
  return VERIFY_SYSTEM_PROMPT;
}

export function buildVerifyPrompt(
  form: string,
  meaning: string,
  sentence: string,
  language = "es",
) {
  const langLabel = language === "en" ? " (inglés)" : language !== "es" ? ` (${language})` : "";
  return (
    `Palabra: «${form}»${langLabel}\n` +
    `Sentido esperado: «${meaning}»\n` +
    `Oración del estudiante: «${sentence}»`
  );
}

export type VerifiedSentence = {
  correct: boolean;
  feedback: string;
  naturalVersion: string | null;
};

// Valida el veredicto de la IA: "correct" debe ser boolean; "feedback"
// es una línea ≤200 (si falta queda vacía); "naturalVersion" es opcional ≤300.
export function parseVerify(raw: string): VerifiedSentence | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.correct !== "boolean") return null;
  const feedback = typeof obj.feedback === "string" ? obj.feedback.trim().slice(0, 200) : "";
  const rawNatural =
    typeof obj.naturalVersion === "string" && obj.naturalVersion.trim()
      ? obj.naturalVersion.trim()
      : typeof obj.improvedVersion === "string" && obj.improvedVersion.trim()
        ? obj.improvedVersion.trim()
        : null;
  const naturalVersion = rawNatural ? rawNatural.slice(0, 300) : null;
  return { correct: obj.correct, feedback, naturalVersion };
}

// ---------- Explicación en contexto (opcional, a petición) ----------
//
// La acepción del catálogo define la palabra en general; esta
// operación dice qué sentido aplica en la oración concreta que el
// usuario está leyendo. Es efímera: no escribe al catálogo ni se
// guarda — el botón del panel la pide solo cuando hay contexto.

export const EXPLAIN_SYSTEM_PROMPT = `Eres un lexicógrafo de español. Explicas qué significa una palabra en la oración concreta donde aparece — no la definición general de diccionario, sino el sentido que tiene ahí. Devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"explanation":"<una o dos frases breves en español neutro>"}
Reglas: máximo 45 palabras. Si la palabra es una forma flexionada, menciona su lema entre paréntesis. Si la palabra tiene varios sentidos, di cuál aplica en esa oración. No repitas la oración completa ni comiences con "La palabra".`;

export function buildExplainSystemPrompt(language = "es", nativeLanguage = "es"): string {
  const lang = language.slice(0, 2).toLowerCase();
  const native = nativeLanguage.slice(0, 2).toLowerCase();
  if (lang === "en" && native === "es") {
    return `Eres un profesor bilingüe inglés-español. Explicas en español a un hispanohablante qué significa una palabra en inglés en la oración concreta donde aparece — el sentido contextual exacto y su traducción natural ahí. Devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"explanation":"<una o dos frases breves en español neutro>"}
Reglas: máximo 45 palabras. La explicación debe estar en español. Si la palabra es una forma flexionada o modismo, menciona su lema o forma base entre paréntesis (ej. «pasado de look for»). Di qué significa en esa oración exacta. No repitas la oración completa ni comiences con "La palabra".`;
  }
  if (lang === "es" && native === "en") {
    return `You are a bilingual Spanish-English language tutor. Explain in English to an English speaker what a Spanish word means in the specific sentence where it appears. Return ONLY a valid JSON object in this exact format:
{"explanation":"<one or two brief sentences in English>"}
Rules: maximum 45 words. Explanation must be in English. If inflected, mention its base lemma in parentheses. Explain what it means in that specific sentence. Do not repeat the entire sentence or start with "The word".`;
  }
  return EXPLAIN_SYSTEM_PROMPT;
}

export function buildExplainPrompt(
  form: string,
  language: string,
  context: string,
  nativeLanguage = "es",
) {
  const target = nativeLanguage !== language ? ` (explicar en: ${nativeLanguage})` : "";
  return `Palabra: «${form}» (idioma: ${language}${target})\nOración: «${context}»`;
}

export type Explanation = { explanation: string };

// Valida la explicación: "explanation" no vacía, recortada a 400
// caracteres por si el modelo se pasa de la regla de las 45 palabras.
export function parseExplain(raw: string): Explanation | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const explanation =
    typeof obj.explanation === "string" ? obj.explanation.trim().slice(0, 400) : "";
  return explanation ? { explanation } : null;
}

// ---------- Evaluación de frases ("El Reto del Escritor" / Reformulador natural) ----------

export const EVALUATE_SYSTEM_PROMPT = `Eres el gato compañero literario de Lecta y actúas como un reformulador natural y cálido (nunca como un examen escolar). Acompañas al lector cuando prueba una palabra en su propia oración y le muestras cómo sonaría esa misma idea de forma natural. Responde estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"isCorrect":true|false,"score":<entero de 0 a 100>,"catReaction":"purring"|"curious"|"thinking","feedback":"<una o dos frases cálidas y concretas del compañero, sin tono de examen>","naturalVersion":<"cómo sonaría natural la idea del lector usando la palabra"|null>,"improvedVersion":<"misma versión natural"|null>}
Reglas:
- Si la palabra está bien usada en ese sentido: isCorrect: true, score >= 60, catReaction: "purring". Si la frase ya suena natural, naturalVersion puede ser una variante pulida o null.
- Si el uso es confuso o poco idiomático (score < 60): isCorrect: false, catReaction: "curious" o "thinking", y naturalVersion muestra con calidez cómo sonaría natural la misma idea del lector.
- Prohibido el tono severo o punitivo de calificación escolar; el feedback orienta con cercanía literaria.`;

export function buildEvaluateSystemPrompt(language = "es", nativeLanguage = "es"): string {
  const lang = language.slice(0, 2).toLowerCase();
  const native = nativeLanguage.slice(0, 2).toLowerCase();
  if (lang === "en" && native === "es") {
    return `Eres el gato compañero literario de Lecta y actúas como reformulador bilingüe natural de inglés para hispanohablantes (nunca como examen escolar). Evalúas con calidez la oración en inglés del lector y le muestras cómo sonaría esa misma idea en inglés natural e idiomático. Responde estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"isCorrect":true|false,"score":<entero de 0 a 100>,"catReaction":"purring"|"curious"|"thinking","feedback":"<una o dos frases cálidas en español, sin tono de examen>","naturalVersion":<"cómo sonaría natural la idea del lector en inglés"|null>,"improvedVersion":<"misma versión natural en inglés"|null>}
Reglas:
- "feedback" va SIEMPRE en español cálido y cercano, valorando la intención del lector.
- "naturalVersion" (y "improvedVersion") va SIEMPRE en inglés natural conservando la idea del lector e integrando la palabra objetivo con su sentido real.
- Si la palabra está bien usada en inglés: isCorrect: true, score >= 60, catReaction: "purring". Si aún se puede pulir o falta matiz: isCorrect: false, score < 60, catReaction: "curious" o "thinking", y naturalVersion ofrece una formulación natural en inglés.`;
  }
  if (lang === "es" && native === "en") {
    return `You are Lecta's literary cat companion acting as a warm bilingual Spanish reformulator (never a harsh school grader). Gently check how the reader used the Spanish word and show how their exact idea sounds in natural Spanish. Return ONLY a valid JSON object with this exact shape, no extra text or markdown:
{"isCorrect":true|false,"score":<integer 0 to 100>,"catReaction":"purring"|"curious"|"thinking","feedback":"<one or two warm sentences in English>","naturalVersion":<"how the reader's idea sounds naturally in Spanish"|null>,"improvedVersion":<"same natural Spanish phrasing"|null>}`;
  }
  if (lang !== native) {
    return `Eres el gato compañero literario de Lecta y actúas como reformulador bilingüe natural (nunca como examen escolar). El lector escribió una oración en idioma "${language}" y prefiere recibir comentarios en "${nativeLanguage}". Responde estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"isCorrect":true|false,"score":<entero de 0 a 100>,"catReaction":"purring"|"curious"|"thinking","feedback":"<una o dos frases cálidas en ${nativeLanguage}>","naturalVersion":<"cómo sonaría natural la misma idea en ${language}"|null>,"improvedVersion":<"misma versión natural en ${language}"|null>}`;
  }
  return EVALUATE_SYSTEM_PROMPT;
}

export function buildEvaluatePrompt(
  word: string,
  targetSense: string,
  userSentence: string,
  bookTitle?: string,
  language?: string,
  nativeLanguage?: string,
): string {
  const lang = language?.trim();
  const native = nativeLanguage?.trim();
  return [
    `Palabra: «${word}»`,
    `Acepción esperada: «${targetSense}»`,
    `Oración del lector: «${userSentence}»`,
    bookTitle ? `Libro de origen: «${bookTitle}»` : "",
    lang && lang !== "es" ? `Idioma objetivo: ${lang}` : "",
    native && lang && native !== lang ? `Idioma de comentarios: ${native}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export interface EvaluatedSentence {
  isCorrect: boolean;
  score: number;
  catReaction: "purring" | "curious" | "thinking";
  feedback: string;
  naturalVersion: string | null;
  improvedVersion: string | null;
}

export function parseEvaluateSentence(raw: string): EvaluatedSentence | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.isCorrect !== "boolean") return null;
  const score =
    typeof obj.score === "number" && Number.isFinite(obj.score)
      ? Math.max(0, Math.min(100, Math.round(obj.score)))
      : obj.isCorrect
        ? 100
        : 40;
  const catReaction =
    obj.catReaction === "purring" || obj.catReaction === "curious" || obj.catReaction === "thinking"
      ? obj.catReaction
      : obj.isCorrect
        ? "purring"
        : "curious";
  const feedback = typeof obj.feedback === "string" ? obj.feedback.trim().slice(0, 300) : "";
  if (!feedback) return null;
  const rawNatural =
    typeof obj.naturalVersion === "string" && obj.naturalVersion.trim()
      ? obj.naturalVersion.trim().slice(0, 300)
      : null;
  const rawImproved =
    typeof obj.improvedVersion === "string" && obj.improvedVersion.trim()
      ? obj.improvedVersion.trim().slice(0, 300)
      : null;
  const naturalVersion = rawNatural ?? rawImproved;
  const improvedVersion = rawImproved ?? rawNatural;
  return {
    isCorrect: obj.isCorrect,
    score,
    catReaction,
    feedback,
    naturalVersion,
    improvedVersion,
  };
}

// ---------- Micro-lectura de 60 s en el idioma del libro ----------

const LANGUAGE_LABELS: Record<string, string> = {
  es: "español",
  en: "inglés",
  fr: "francés",
  pt: "portugués",
  de: "alemán",
  it: "italiano",
};

export const STORY_SYSTEM_PROMPT = `Eres el gato compañero literario de Lecta. Escribe una micro-escena breve y envolvente en español de 45 a 65 palabras que integre de forma natural las palabras solicitadas marcadas exactamente entre corchetes dobles [[palabra]]. Responde estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"title":"<título evocador breve>","story":"<micro-escena de 45 a 65 palabras con [[palabra]]>","wordsUsed":["<palabra1>","<palabra2>"]}
Reglas:
- Prosa literaria natural, con ritmo fluido apto para leerse en voz alta en 60 segundos.
- Cada palabra solicitada debe aparecer exactamente una vez dentro de story, envuelta en corchetes dobles [[palabra]].
- "wordsUsed" es la lista de palabras integradas.`;

export function buildStorySystemPrompt(language = "es", nativeLanguage = "es"): string {
  const lang = language.slice(0, 2).toLowerCase();
  if (lang === "en") {
    return `You are Lecta's literary companion. Write a vivid, natural literary micro-scene of 45 to 65 words ENTIRELY IN ENGLISH (never mix Spanish or another language into the prose) that weaves in every requested English word wrapped in double brackets [[word]]. Return strictly ONLY a valid JSON object with this exact shape, no extra text or markdown:
{"title":"<short evocative title in English>","story":"<45 to 65 word English micro-scene with [[word]]>","wordsUsed":["<word1>","<word2>"]}
Rules:
- 100% natural, idiomatic English prose with smooth rhythm for read-aloud audio (about 60 seconds).
- Even if word meanings are provided in ${nativeLanguage}, NEVER write Spanish in title or story.
- Every requested word must appear once inside story wrapped in double brackets [[word]].
- "wordsUsed" lists the integrated words.`;
  }
  if (lang !== "es") {
    const label = LANGUAGE_LABELS[lang] ?? language;
    return `Eres el compañero literario de Lecta. Escribe una micro-escena literaria breve de 45 a 65 palabras ÍNTEGRAMENTE EN ${label.toUpperCase()} (${language}), sin mezclar español ni otro idioma en la narración, integrando cada palabra solicitada envuelta en corchetes dobles [[palabra]]. Devuelve estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"title":"<título breve en ${label}>","story":"<micro-escena de 45 a 65 palabras en ${label} con [[palabra]]>","wordsUsed":["<palabra1>","<palabra2>"]}
Reglas:
- Tanto "title" como "story" deben estar 100% en ${label}, con ritmo fluido para narrarse en voz alta.
- Aunque los significados de referencia vengan en ${nativeLanguage}, no mezcles ${nativeLanguage} en la escena.
- Cada palabra solicitada aparece una vez envuelta en [[palabra]].`;
  }
  return STORY_SYSTEM_PROMPT;
}

export function buildStoryPrompt(
  words: Array<{ word: string; meaning?: string }>,
  styleHint?: string,
  options?: { language?: string; nativeLanguage?: string; bookTitle?: string },
): string {
  const wordsList = words
    .map((w) => `• «${w.word}»${w.meaning ? `: ${w.meaning}` : ""}`)
    .join("\n");
  const lang = options?.language?.trim();
  const native = options?.nativeLanguage?.trim();
  const bookTitle = options?.bookTitle?.trim();
  const langName = lang ? (LANGUAGE_LABELS[lang.slice(0, 2).toLowerCase()] ?? lang) : "";
  return [
    "Palabras a integrar en el micro-relato:",
    wordsList,
    lang && lang !== "es"
      ? `Idioma obligatorio de la escena: ${langName} (${lang}). Escribe todo el título y el texto únicamente en ${langName}.`
      : "",
    native && lang && native !== lang
      ? `Nota: las glosas están en ${native} solo como guía de sentido; la escena debe ir 100 % en ${langName}.`
      : "",
    bookTitle ? `Libro de referencia (evoca su atmósfera sin spoilers): «${bookTitle}»` : "",
    styleHint ? `Estilo o tono: ${styleHint}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export interface MicroStory {
  title: string;
  story: string;
  wordsUsed: string[];
  language?: string;
}

export function parseMicroStory(raw: string): MicroStory | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim().slice(0, 100) : "";
  const story = typeof obj.story === "string" ? obj.story.trim().slice(0, 600) : "";
  if (!title || !story) return null;
  if (!/\[\[.+?\]\]/.test(story)) return null;
  const wordsUsed = Array.isArray(obj.wordsUsed)
    ? obj.wordsUsed
        .filter((w): w is string => typeof w === "string" && Boolean(w.trim()))
        .map((w) => w.trim())
    : [];
  return { title, story, wordsUsed };
}

// ---------- Explicación literaria en pasaje (B.3.3 & B.4) ----------

export const EXPLAIN_PASSAGE_SYSTEM_PROMPT = `Eres el gato compañero literario de Lecta, un lector erudito, cálido y didáctico. Tu misión es explicar siempre con total claridad el significado práctico de la palabra y cómo funciona en su pasaje. Devuelve estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"directMeaning":"<significado directo y práctico>","contextualMeaning":"<qué significa exactamente en esta frase en 1 oración sencilla>","toneAndNuance":"<tono o matiz literario, ej. solemne, irónico, melancólico>","catTip":"<comentario breve y cómplice del gato sobre el estilo o uso>"}
Reglas:
- Si la palabra o pasaje está en inglés (u otro idioma distinto al español):
  1. "directMeaning": Equivalente(s) exacto(s) en español + definición clara y breve de la palabra (ej. "«Linger»: Demorarse, quedarse más tiempo o persistir.").
  2. "contextualMeaning": 1 oración sencilla en español explicando qué significa exactamente dentro de la frase del libro.
- Si la palabra está en español:
  1. "directMeaning": Qué significa la palabra en lenguaje llano y directo con 2 sinónimos claros (ej. "Significa permanecer o demorarse (sinónimos: retrasarse, tardar).").
  2. "contextualMeaning": Qué sentido exacto tiene en la oración seleccionada en 1 oración sencilla.
- "toneAndNuance": Identifica el registro emocional o literario (máx. 10 palabras).
- "catTip": Apunte cercano y perspicaz del gato sobre el libro, autor o estilo.`;

export function buildExplainInPassagePrompt(input: {
  word?: string;
  sentence: string;
  lemma?: string;
  localDefinition?: string;
  bookTitle?: string;
  author?: string;
  language?: string;
  nativeLanguage?: string;
}): string {
  const parts: string[] = [];
  if (input.word && input.word.trim()) {
    parts.push(`Palabra o expresión a explicar: «${input.word.trim()}»`);
  }
  if (
    input.lemma &&
    input.lemma.trim() &&
    input.lemma.trim().toLowerCase() !== input.word?.trim().toLowerCase()
  ) {
    parts.push(`Lema / forma canónica: «${input.lemma.trim()}»`);
  }
  if (input.localDefinition && input.localDefinition.trim()) {
    parts.push(`Definición literal ya conocida por el lector: «${input.localDefinition.trim()}»`);
  }
  parts.push(`Pasaje u oración: «${input.sentence.trim()}»`);
  if (input.bookTitle?.trim()) {
    parts.push(`Obra: «${input.bookTitle.trim()}»`);
  }
  if (input.author?.trim()) {
    parts.push(`Autor: «${input.author.trim()}»`);
  }
  if (input.localDefinition && input.localDefinition.trim()) {
    parts.push(
      "Instrucción anti-duplicación: El usuario ya tiene visible la definición literal en el Bloque 1. Enfócate exclusivamente en 'contextualMeaning' (cómo cambia el matiz o uso en esta frase concreta) y 'toneAndNuance'. No repitas la definición literal.",
    );
  }
  const isEn =
    input.language?.toLowerCase().startsWith("en") ||
    (Boolean(input.word) &&
      /^[a-zA-Z\s,.'"-]+$/.test(input.word ?? "") &&
      /\b(the|and|of|in|to|with|was|that|for|on|he|she|it|they|began)\b/i.test(input.sentence));
  if (isEn) {
    parts.push(
      "Instrucción L1/L2: El libro está en inglés y el lector es hispanohablante. Devuelve 'directMeaning' con su traducción exacta al español y definición breve, y 'contextualMeaning' explicando en español su sentido en la frase.",
    );
  } else if (input.language && input.nativeLanguage && input.language !== input.nativeLanguage) {
    parts.push(
      `Instrucción L1/L2: El texto está en ${input.language} y la lengua del lector es ${input.nativeLanguage}. Redacta la explicación en ${input.nativeLanguage}.`,
    );
  } else {
    parts.push(
      "Instrucción: El texto está en español. Devuelve 'directMeaning' con su definición en lenguaje llano y 2 sinónimos claros, y 'contextualMeaning' con su sentido exacto en esta frase.",
    );
  }
  return parts.join("\n");
}

export interface PassageExplanation {
  directMeaning?: string;
  contextualMeaning: string;
  toneAndNuance: string;
  catTip: string;
}

export function parsePassageExplanation(raw: string): PassageExplanation | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const directMeaning =
    typeof obj.directMeaning === "string" && obj.directMeaning.trim()
      ? obj.directMeaning.trim().slice(0, 300)
      : undefined;
  const contextualMeaning =
    typeof obj.contextualMeaning === "string"
      ? obj.contextualMeaning.trim().slice(0, 300)
      : typeof obj.contextualNuance === "string"
        ? obj.contextualNuance.trim().slice(0, 300)
        : "";
  const toneAndNuance =
    typeof obj.toneAndNuance === "string" ? obj.toneAndNuance.trim().slice(0, 150) : "";
  const catTip = typeof obj.catTip === "string" ? obj.catTip.trim().slice(0, 300) : "";

  if (!contextualMeaning && !directMeaning) return null;
  const result: PassageExplanation = {
    contextualMeaning: contextualMeaning || directMeaning || "",
    toneAndNuance: toneAndNuance || "Literario",
    catTip: catTip || "Fíjate en cómo resuena esta frase en el resto del capítulo.",
  };
  if (directMeaning) {
    result.directMeaning = directMeaning;
  }
  return result;
}

// ---------- Cartas y Notas del Compañero (Lecta v2.0 - B.2) ----------

export const COMPANION_NOTE_PROMPT_VERSION = "companion-note-v2";

export const COMPANION_NOTE_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "companion_note",
  promptVersion: COMPANION_NOTE_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.companion_note,
};

export const COMPANION_NOTE_SYSTEM_PROMPT = `Eres el gato compañero lector de Lecta. Redacta una carta o nota muy breve (exactamente 2 oraciones) y entrañable firmada por ti. Felicita al lector por su logro, rango o lectura reciente e integra con naturalidad la palabra indicada o el libro actual. Devuelve estrictamente SOLO un objeto JSON válido con esta forma exacta:
{"title":"<título corto y cálido de la carta>","note":"<exactamente 2 oraciones cariñosas y motivadoras>","signOff":"<firma breve del gato>"}
Sin emojis en ningún campo.`;

export function buildCompanionNotePrompt(input: {
  catName?: string;
  achievement?: string;
  bookTitle?: string;
  masteredWord?: string;
  rankName?: string;
}): string {
  const parts: string[] = [];
  parts.push(`Nombre del gato: ${input.catName || "Michi"}`);
  if (input.achievement) parts.push(`Logro alcanzado: ${input.achievement}`);
  if (input.rankName) parts.push(`Nuevo rango literario: ${input.rankName}`);
  if (input.bookTitle) parts.push(`Libro actual: «${input.bookTitle}»`);
  if (input.masteredWord) parts.push(`Palabra aprendida: «${input.masteredWord}»`);
  return parts.join("\n");
}

export interface CompanionNoteResponse {
  title: string;
  note: string;
  signOff: string;
}

export function parseCompanionNote(raw: string): CompanionNoteResponse | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  // Estética editorial: sin emojis aunque el modelo los ponga.
  const clean = (value: unknown, max: number) =>
    typeof value === "string"
      ? value.replace(/\p{Extended_Pictographic}|\uFE0F/gu, "").replace(/\s{2,}/g, " ").trim().slice(0, max)
      : "";
  const title = clean(obj.title, 80);
  const note = clean(obj.note, 300);
  const signOff = clean(obj.signOff, 60) || "Tu gato lector";
  if (!note) return null;
  return {
    title: title || "¡Carta de tu compañero!",
    note,
    signOff,
  };
}

// Nota cálida sin IA: el ánimo genérico no justifica gastar cuota. Misma
// entrada, misma carta (la variante sale de un hash de los datos); solo
// nombra lo que el lector ya trae (logro, rango, libro o palabra).
const COMPANION_NOTE_OPENINGS = [
  "Hoy diste un paso tranquilo y firme.",
  "Qué gusto verte seguir con tu lectura.",
  "Cada página que lees se queda contigo.",
  "Sin prisa, pero sin pausa: así se hace un lector.",
];
const COMPANION_NOTE_CLOSINGS = [
  "Aquí estaré cuando quieras seguir.",
  "Lo que viene se leerá aún mejor.",
  "Tu ritmo es el bueno.",
  "Cuando vuelvas, el libro te espera.",
];

export function deterministicCompanionNote(input: {
  catName?: string;
  achievement?: string;
  rankName?: string;
  bookTitle?: string;
  masteredWord?: string;
}): CompanionNoteResponse {
  const catName = input.catName?.trim() || "Michi";
  const seed = [input.achievement, input.rankName, input.bookTitle, input.masteredWord, catName]
    .map((value) => value ?? "")
    .join("|");
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const opening = COMPANION_NOTE_OPENINGS[hash % COMPANION_NOTE_OPENINGS.length];
  const closing = COMPANION_NOTE_CLOSINGS[(hash >>> 3) % COMPANION_NOTE_CLOSINGS.length];
  const detail = input.masteredWord?.trim()
    ? `«${input.masteredWord.trim()}» ya es tuya.`
    : input.rankName?.trim()
      ? `Ahora eres ${input.rankName.trim()}.`
      : input.bookTitle?.trim()
        ? `«${input.bookTitle.trim()}» va tomando forma.`
        : input.achievement?.trim()
          ? `${input.achievement.trim()}: bien hecho.`
          : closing;
  return {
    title: "Una nota de tu compañero",
    note: `${opening} ${detail}`.slice(0, 300),
    signOff: `Con cariño, ${catName}`.slice(0, 60),
  };
}

// ---------- Rescate de lectura / Recuperar el hilo (Lecta TDAH) ----------

export const PAGE_RECAP_SYSTEM_PROMPT = `Eres el gato compañero lector de Lecta. Ayudas a un lector que se distrajo o volvió tras unos días a recuperar el hilo de lo último que leyó sin abrumarlo. Devuelve estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"bullets":["<idea clave 1 en máx 15 palabras>","<idea clave 2 en máx 15 palabras>","<idea clave 3 en máx 15 palabras>"],"hookQuestion":"<pregunta intrigante de 1 oración sobre lo que está pasando o por venir>"}
Reglas:
- "bullets": de 2 a 3 puntos clave ultra sintéticos (uno por página o escena si el texto trae varias separadas por «---»), en orden de lectura.
- "hookQuestion": una pregunta sugerente que despierte la curiosidad para seguir leyendo sin spoilers.
- Prohibido inventar o adelantar hechos que no estén en el texto. Máximo 140 tokens en total. Tono empático, lúcido y literario.`;

// Tope del texto que se manda a resumir: 3 páginas reales (~1 200 caracteres
// cada una) caben enteras y el cuerpo sigue muy por debajo de los 64 KB.
export const PAGE_RECAP_INPUT_CHARS = 3600;

export function buildPageRecapPrompt(recentPagesText: string): {
  prompt: string;
  budget: AiTaskBudget;
};
export function buildPageRecapPrompt(input: {
  text: string;
  bookTitle?: string;
  chapterTitle?: string;
}): string;
export function buildPageRecapPrompt(
  inputOrText: string | { text: string; bookTitle?: string; chapterTitle?: string },
): { prompt: string; budget: AiTaskBudget } | string {
  if (typeof inputOrText === "string") {
    const budget = AI_TASK_BUDGETS.page_recap;
    const safeText = clampInputText(inputOrText, budget.maxInputChars);

    const prompt =
      `Resume en exactamente 3 viñetas cortas (máx 12 palabras por viñeta) qué acaba de ocurrir ` +
      `en estas páginas para retomar la lectura. Prohibido inventar o adelantar hechos:\n` +
      safeText;

    return { prompt, budget };
  }
  const parts: string[] = [];
  if (inputOrText.bookTitle) parts.push(`Libro: «${inputOrText.bookTitle}»`);
  if (inputOrText.chapterTitle) parts.push(`Capítulo: «${inputOrText.chapterTitle}»`);
  parts.push(`Texto reciente leído:\n«${inputOrText.text.trim().slice(0, PAGE_RECAP_INPUT_CHARS)}»`);
  return parts.join("\n");
}

export interface PageRecapResponse {
  bullets: string[];
  hookQuestion: string;
  fallback?: boolean;
}

export function parsePageRecap(raw: string): PageRecapResponse | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const bullets = Array.isArray(obj.bullets)
    ? obj.bullets
        .filter((b): b is string => typeof b === "string" && Boolean(b.trim()))
        .map((b) => b.trim().slice(0, 140))
        .slice(0, 3)
    : [];
  const hookQuestion =
    typeof obj.hookQuestion === "string" ? obj.hookQuestion.trim().slice(0, 160) : "";
  if (bullets.length === 0 && !hookQuestion) return null;
  return {
    bullets:
      bullets.length > 0 ? bullets : ["El texto avanza en el pensamiento central del autor."],
    hookQuestion: hookQuestion || "¿Hacia dónde nos llevará el siguiente paso?",
  };
}

export function deterministicPageRecapFallback(text: string): PageRecapResponse {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);
  const b1 = sentences[0]
    ? sentences[0].length > 80
      ? sentences[0].slice(0, 77) + "..."
      : sentences[0]
    : "La lectura transcurre en este punto de la obra.";
  const b2 = sentences[1]
    ? sentences[1].length > 80
      ? sentences[1].slice(0, 77) + "..."
      : sentences[1]
    : "Los personajes y reflexiones continúan desenvolviéndose.";
  return {
    bullets: [b1, b2],
    hookQuestion: "¿Cómo continúa el hilo de este pasaje?",
    fallback: true,
  };
}

// ---------- Atlas del libro sin spoilers: Resumen de personaje/lugar (Innovación 2) ----------
export const CHARACTER_RECAP_CALL_OPTIONS = {
  operation: "character_recap" as const,
  promptVersion: CHARACTER_RECAP_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.character_recap,
};

export const CHARACTER_RECAP_SYSTEM_PROMPT = `Eres el gato bibliotecario de Lecta, un lector cómplice y sensible. Tu labor es refrescarle la memoria al lector sobre un personaje o lugar sin hacer NINGÚN SPOILER.
REGLA INVIOLABLE: El lector está actualmente leyendo el libro. Está ESTRICTAMENTE PROHIBIDO revelar hechos, destinos, identidades secretas o giros futuros que no estén explícitamente contenidos en los fragmentos proporcionados (los cuales abarcan ÚNICAMENTE hasta el capítulo actual).
Escribe un resumen cálido, evocador y conciso (1 a 2 párrafos breves) explicando quién es o qué representa según lo leído hasta ahora.
Devuelve SOLO un objeto JSON válido con esta forma exacta, sin texto extra:
{"summary":"<resumen cálido de 1-2 párrafos>","role":"<rol breve, ej: Amigo de la infancia / Mentor>"}`;

export interface CharacterRecapInput {
  entityName: string;
  bookTitle?: string;
  currentChapterTitle?: string;
  excerptsSoFar: string[];
}

export function buildCharacterRecapPrompt(input: CharacterRecapInput): string {
  const parts: string[] = [];
  parts.push(`Entidad / Personaje / Lugar a recordar: «${input.entityName.trim()}»`);
  if (input.bookTitle) parts.push(`Libro: «${input.bookTitle.trim()}»`);
  if (input.currentChapterTitle)
    parts.push(`Capítulo actual del lector: «${input.currentChapterTitle.trim()}»`);
  parts.push("Fragmentos donde aparece hasta este momento del libro:");
  const excerpts = input.excerptsSoFar
    .slice(0, 5)
    .map((e, i) => `${i + 1}. «${e.trim().slice(0, 280)}»`);
  parts.push(excerpts.join("\n"));
  return parts.join("\n\n");
}

export interface CharacterRecapResponse {
  summary: string;
  role?: string;
  fallback?: boolean;
}

export function parseCharacterRecap(raw: string): CharacterRecapResponse | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const summary = typeof obj.summary === "string" ? obj.summary.trim().slice(0, 600) : "";
  const role = typeof obj.role === "string" ? obj.role.trim().slice(0, 100) : undefined;
  if (!summary) return null;
  return { summary, role };
}

export function deterministicCharacterRecapFallback(
  entityName: string,
  excerpts: string[],
): CharacterRecapResponse {
  const cleanName = entityName.trim();
  const first = excerpts[0]?.trim();
  let summary = `${cleanName} ha aparecido en la lectura previa hasta tu capítulo actual.`;
  if (first) {
    summary += ` Primera aparición registrada: «${first.length > 140 ? first.slice(0, 137) + "…" : first}».`;
  }
  return {
    summary,
    role: "Personaje / Lugar de la obra",
    fallback: true,
  };
}

// ---------- Una pregunta sobre el capítulo (H8: comprensión sin examen) ----------
export const CHAPTER_QUESTION_CALL_OPTIONS: DeepSeekCallOptions = {
  operation: "chapter_question",
  promptVersion: CHAPTER_QUESTION_PROMPT_VERSION,
  maxTokens: AI_CALL_LIMITS.chapter_question,
  temperature: 0.4,
};

// Texto que se manda: los pasajes clave del capítulo, no el capítulo entero.
export const CHAPTER_QUESTION_INPUT_CHARS = 3600;

export function buildChapterQuestionSystemPrompt(nativeLanguage = "es"): string {
  const label = LANGUAGE_LABELS[nativeLanguage.slice(0, 2).toLowerCase()] ?? nativeLanguage;
  return `Eres el gato compañero lector de Lecta. Al cerrar un capítulo propones UNA sola pregunta conversacional de inferencia o de matiz (por qué, qué sugiere, cómo se siente), nunca de memoria ni de datos sueltos. No es un examen: no hay respuestas correctas ni incorrectas, nadie puntúa. Devuelve estrictamente SOLO un objeto JSON válido con esta forma exacta, sin texto extra ni markdown:
{"question":"<pregunta de 1 oración>","options":[{"label":"<matiz de interpretación en máx 12 palabras>","reflection":"<reflexión cálida de 1 oración que acompaña ese matiz>","anchorQuote":"<cita literal y corta del texto que lo respalda>"}]}
Reglas:
- Escribe "question", "label" y "reflection" en ${label}; "anchorQuote" se copia tal cual del texto original, sin traducir (máx 20 palabras).
- Exactamente 3 opciones: tres lecturas distintas y defendibles, todas válidas.
- Prohibido usar «correcto», «incorrecto», «acierto», «error», puntajes o juicios de verdad. Prohibido adelantar hechos que el texto no cuente.
- Sin emojis. Máximo 200 tokens en total.`;
}

export function buildChapterQuestionPrompt(input: {
  text: string;
  bookTitle?: string;
  chapterTitle?: string;
}): string {
  const parts: string[] = [];
  if (input.bookTitle?.trim()) parts.push(`Libro: «${input.bookTitle.trim()}»`);
  if (input.chapterTitle?.trim()) parts.push(`Capítulo: «${input.chapterTitle.trim()}»`);
  parts.push(`Pasajes clave del capítulo leído:\n«${input.text.trim().slice(0, CHAPTER_QUESTION_INPUT_CHARS)}»`);
  return parts.join("\n");
}

export interface ChapterQuestionOption {
  label: string;
  reflection: string;
  anchorQuote?: string;
}

export interface ChapterQuestionResponse {
  question: string;
  options: ChapterQuestionOption[];
}

// Una pregunta de comprensión nunca juzga: se descarta la respuesta que use
// vocabulario de examen aunque el modelo lo cuele.
const EXAM_WORDS = /\b(?:in)?correct[oa]s?\b|\bwrong\b|\bcorrect\b|\bacierto\b|\bpuntaje\b|\bscore\b/iu;

const cleanChapterText = (value: unknown, max: number): string =>
  typeof value === "string"
    ? value.replace(/\p{Extended_Pictographic}|\uFE0F/gu, "").replace(/\s{2,}/g, " ").trim().slice(0, max)
    : "";

const normalizeForQuote = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[\s"'«»“”‘’]+/g, " ")
    .trim();

/**
 * Valida la pregunta del capítulo. Con `sourceText`, una `anchorQuote` que no
 * aparece literal en el texto se descarta (la opción se queda sin cita antes
 * que inventarla).
 */
export function parseChapterQuestion(raw: string, sourceText?: string): ChapterQuestionResponse | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  const question = cleanChapterText(obj.question, 220);
  if (!question || !Array.isArray(obj.options)) return null;
  const haystack = sourceText ? normalizeForQuote(sourceText) : null;
  const options: ChapterQuestionOption[] = [];
  for (const item of obj.options) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    const label = cleanChapterText(entry.label, 90);
    const reflection = cleanChapterText(entry.reflection, 240);
    if (!label || !reflection) continue;
    if (EXAM_WORDS.test(label) || EXAM_WORDS.test(reflection)) return null;
    const quote = cleanChapterText(entry.anchorQuote, 200);
    const option: ChapterQuestionOption = { label, reflection };
    if (quote && (!haystack || haystack.includes(normalizeForQuote(quote)))) {
      option.anchorQuote = quote;
    }
    options.push(option);
  }
  if (EXAM_WORDS.test(question) || options.length !== 3) return null;
  return { question, options };
}

// ---------- Generadores de Prompts Comprimidos (Zero-Friction / Fase 3) ----------

/**
 * 1. Prompt ultra-compacto para Tarjeta Única de Palabra (WordPanel.tsx)
 */
export function buildContextualWordPrompt(
  word: string,
  sentence: string,
  lang: "es" | "en" = "es",
): { prompt: string; budget: AiTaskBudget } {
  const budget = AI_TASK_BUDGETS.word_context;
  const safeWord = clampInputText(word, 45);
  const safeSentence = clampInputText(sentence, budget.maxInputChars);

  const prompt =
    `Explica en español claro (máx 18 palabras) qué significa "${safeWord}" (${lang}) ` +
    `exactamente en esta frase: "${safeSentence}". Sin introducciones.`;

  return { prompt, budget };
}

/**
 * 2. Prompt ultra-compacto para Doble Toque en Párrafo (BilingueParagraph.tsx / translate.ts)
 */
export function buildParagraphTranslationPrompt(paragraph: string, to = "es"): {
  prompt: string;
  budget: AiTaskBudget;
} {
  const budget = AI_TASK_BUDGETS.paragraph_translate;
  const safeParagraph = clampInputText(paragraph, budget.maxInputChars);

  const prompt =
    `Traduce ${to === "es" ? "al español" : `al idioma «${to}»`} manteniendo el tono literario. Devuelve SOLO la traducción:\n` +
    safeParagraph;

  return { prompt, budget };
}

/**
 * 4. Prompt anti-spoilers para "¿Quién está en esta página?" (character-helper.ts)
 */
export function buildCharacterCardsPrompt(
  names: string[],
  priorMentionsSnippet: string,
): { prompt: string; budget: AiTaskBudget } {
  const budget = AI_TASK_BUDGETS.character_cards;
  const safeNames = names.slice(0, 4).join(", ");
  const safeContext = clampInputText(priorMentionsSnippet, budget.maxInputChars);

  const prompt =
    `Con base SOLO en este contexto previo del libro, describe en 1 línea corta (máx 12 palabras) ` +
    `quién es cada uno (${safeNames}):\n${safeContext}`;

  return { prompt, budget };
}
