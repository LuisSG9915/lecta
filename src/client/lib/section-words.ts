import type { LexiconEntry } from "./lexicon";
import type { MarkLevel } from "./word-level";
import type { PresentedReason } from "./idb";
import { predictSection } from "./knowledge";
import { capitalOnlyForms, cliticBaseForms, isWordToken, menteBaseForms } from "../../shared/word-form";
import { isStopword } from "../../shared/stopwords";
import { isLearnablePos } from "../../shared/lexicon";
import { preparationAnswerKey, type PreparationRow } from "./preparation";
import {
  betaFromZipf,
} from "./profile-models";

// Utilidades puras del lector predictivo: preparan entradas para
// predictSection (knowledge.ts) y para la tarjeta «Antes de leer».

// Formas que en la sección aparecen SIEMPRE con inicial mayúscula y
// nunca en minúscula: suelen ser nombres propios o extranjerismos.
// predictSection las trata como cualquier otra, pero no gastan el
// lote automático de definiciones con IA. La regla vive en
// shared/word-form (la reutiliza la guía de pantalla); se reexporta
// con su nombre histórico.
export { capitalOnlyForms };

// Primera oración del texto que contiene la forma como palabra
// completa (sin distinguir mayúsculas). Sirve de contexto para la
// ficha y el guardado cuando la palabra se toca desde la tarjeta,
// donde no hay un punto del texto que indique la oración.
// La preparación la llama una vez por palabra sobre el mismo capítulo:
// segmentar el texto entero en cada llamada costaba ~2 s de hilo
// principal en un móvil (medido en un Z Flip5). El índice palabra →
// primera oración se arma una vez por texto e idioma.
let sentenceIndexCache: { text: string; language: string; index: Map<string, string> } | null =
  null;

function sentenceIndexFor(text: string, language: string): Map<string, string> {
  if (sentenceIndexCache?.text === text && sentenceIndexCache.language === language)
    return sentenceIndexCache.index;
  const index = new Map<string, string>();
  const words = new Intl.Segmenter(language, { granularity: "word" });
  for (const sentence of new Intl.Segmenter(language, { granularity: "sentence" }).segment(text)) {
    let trimmed: string | undefined;
    for (const part of words.segment(sentence.segment)) {
      if (!part.isWordLike) continue;
      const lower = part.segment.toLowerCase();
      if (!index.has(lower)) index.set(lower, (trimmed ??= sentence.segment.trim()));
    }
  }
  sentenceIndexCache = { text, language, index };
  return index;
}

export function firstSentenceWith(
  text: string,
  form: string,
  language = "es",
): string | undefined {
  return sentenceIndexFor(text, language).get(form.toLowerCase());
}

// ¿La forma guardada entra al grupo «por aprender» de la preparación?
// Niveles nuevos/aprendiendo, y también una asentada que el lector
// declaró desconocida: la evidencia explícita manda sobre el nivel de
// la tarjeta — entra sin tocar su estabilidad ni su card. Un
// «ya la conozco» la saca del grupo sea cual sea el nivel; una
// dominada (sin nivel) no pasa por aquí — la forma no está en el
// mapa de guardadas y la predice la regla de evidencia de
// predictSection.
export function preparationLearning(
  level: "new" | "learning" | "settled" | null | undefined,
  evidence: { known: boolean } | undefined,
): boolean {
  if (evidence?.known === true) return false;
  if (level === "new" || level === "learning") return true;
  return level === "settled" && evidence?.known === false;
}

// Mapa de evidencia por lema en minúsculas, como lo espera
// predictSection: consulta por lema de la ficha o por la forma misma.
export function toKnowledgeMap(
  rows: readonly { lemma: string; known: boolean }[],
): Map<string, { lemma: string; known: boolean }> {
  const map = new Map<string, { lemma: string; known: boolean }>();
  for (const row of rows) {
    const lemma = row.lemma.toLowerCase();
    map.set(lemma, { lemma, known: row.known });
  }
  return map;
}

// ---------- Utilidad de siguiente capítulo (Next-Chapter Utility) ----------

export interface NextChapterUtilityOptions {
  zipf: number | null | undefined;
  userTheta?: number;
  threshold?: number;
  chapterFreq?: number;
  bookFreq?: number;
  isPhrase?: boolean;
  alpha?: number;
  isSecondLanguage?: boolean;
}

/**
 * Función de utilidad Next-Chapter Utility U(w):
 * U(w) = P(unknown | w, theta) * (1 + 1.4 ln(1 + f_cap) + 0.6 ln(1 + f_libro)) * W_zona * B_locucion * W_l2
 */
export function nextChapterUtility(opts: NextChapterUtilityOptions): number {
  const theta =
    opts.userTheta ??
    (opts.threshold != null ? betaFromZipf(opts.threshold) : 0.0);
  const bw =
    opts.zipf != null && Number.isFinite(opts.zipf)
      ? Number((4.0 - opts.zipf).toFixed(2))
      : 1.0;
  const alpha = opts.alpha ?? 1.0;

  // P(unknown | w, theta) = 1 / (1 + exp(alpha * (theta - bw)))
  const pUnknown = 1 / (1 + Math.exp(alpha * (theta - bw)));

  // Recompensa de Frecuencia en la Obra: 1 + 1.4 * ln(1 + f_cap) + 0.6 * ln(1 + f_libro)
  const fCap = Math.max(1, opts.chapterFreq ?? 1);
  const fBook = Math.max(fCap, opts.bookFreq ?? fCap);
  const freqReward = 1 + 1.4 * Math.log(1 + fCap) + 0.6 * Math.log(1 + fBook);

  // W_zona: campana de Zona de Desarrollo Próximo (i+1) en la escala 4 − zipf
  // Premia con 1.25x si 0 <= bw - theta <= 1.2
  // Penaliza con 0.6x si bw - theta > 2.5
  const delta = bw - theta;
  let wZona = 1.0;
  if (delta >= 0 && delta <= 1.2) {
    wZona = 1.25;
  } else if (delta > 2.5) {
    wZona = 0.6;
  }

  // B_locucion: 1.3 si es locución o frase hecha, 1.0 si palabra individual
  const bLocucion = opts.isPhrase ? 1.3 : 1.0;

  // Ponderación de utilidad narrativa L2 (segunda lengua):
  // Prioriza palabras con repetición (frecuencia >= 2) y vocabulario útil (B1-C1)
  // sobre hapax legomena oscuras de una sola aparición.
  let wL2 = 1.0;
  if (opts.isSecondLanguage) {
    const isRepeated = fCap >= 2 || fBook >= 2;
    const isSweetSpotB1C1 =
      (opts.zipf != null && opts.zipf >= 2.5 && opts.zipf <= 4.2) ||
      (bw >= -0.2 && bw <= 1.5);
    const isObscureHapax = !isRepeated && (bw > 1.5 || (opts.zipf != null && opts.zipf < 2.5));

    if (isRepeated) {
      wL2 *= 1.35;
    }
    if (isSweetSpotB1C1) {
      wL2 *= 1.2;
    }
    if (isObscureHapax) {
      wL2 *= 0.65;
    }
  }

  return pUnknown * freqReward * wZona * bLocucion * wL2;
}

// ---------- Filas de la preparación ----------

// Fila de la hoja: la PreparationRow completa vive aparte (por clave)
// para armar evidencia al confirmar; aquí va lo que se muestra y por
// qué se eligió — `reason` alimenta el historial de trayecto.
export type SuggestionRow = {
  key: string;
  form: string;
  lemma?: string | null;
  pos?: string | null;
  meaning?: string;
  context?: string;
  contextSnippet?: string;
  learning?: boolean;
  reason: PresentedReason;
  zipf?: number | null;
};

export type SuggestionRows = {
  // Selección principal: predichas (raras o explícitas) y «por
  // aprender». Son las que piden respuesta al entrar.
  rows: SuggestionRow[];
  // Consulta secundaria: el catálogo no tiene ficha o medición para
  // decidir — se ofrecen colapsadas, sin declararlas raras ni comunes.
  uncertain: SuggestionRow[];
  // Candidatas que no cupieron en la selección principal: la hoja las
  // ofrece en una consulta aparte — no se descartan ni se declaran
  // conocidas por el recorte.
  deferred: SuggestionRow[];
};

// Tope de filas de la consulta secundaria (la lista puede ser larga
// en capítulos con muchas formas fuera del catálogo).
export const UNCERTAIN_ROWS_CAP = 40;

// Tope global de la selección principal: incluye predichas, formas
// sin ficha declaradas y palabras ya guardadas. Lo que no cabe va a
// `deferred` — jamás «40 predichas más las aprendiendo ilimitadas».
export const PREPARATION_ROWS_CAP = 40;

// Construye las filas de la hoja desde un análisis listo: predichas
// con ficha, las que ya están en el Cuaderno («aprendiendo») y, en la
// bandeja secundaria, lo que el catálogo no sabe medir. Las formas
// solo capitalizadas sin ficha (nombres propios, extranjerismos como
// «Billy») quedan fuera — siguen consultables en el texto, pero no
// son vocabulario que se prepare. La evidencia explícita
// «no la conozco» manda sobre todo lo demás: entra a la selección
// principal aunque la forma no tenga ficha.
/**
 * Apariciones de cada forma en el texto, contadas como tokens (minúsculas).
 * Las formas que el texto no contiene (o sin texto) valen las veces que
 * aparecen en `forms`, como mínimo 1.
 */
export function countFormTokens(
  text: string | undefined,
  forms: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of forms) {
    const lower = f.toLowerCase();
    counts.set(lower, (counts.get(lower) ?? 0) + 1);
  }
  if (!text) return counts;
  const tokens = new Map<string, number>();
  for (const token of text.toLowerCase().match(/\p{L}+(?:['’]\p{L}+)*/gu) ?? []) {
    tokens.set(token, (tokens.get(token) ?? 0) + 1);
  }
  for (const form of counts.keys()) {
    const n = tokens.get(form);
    if (n && n > 0) counts.set(form, n);
  }
  return counts;
}

export function buildSuggestionRows(input: {
  language: string;
  forms: string[];
  entries: Record<string, LexiconEntry[]>;
  capitalOnly: ReadonlySet<string>;
  text: string;
  saved: ReadonlyMap<string, MarkLevel>;
  knowledge: ReadonlyMap<
    string,
    {
      lemma: string;
      known: boolean;
      status?: "unknown" | "familiar" | "known";
      passiveSeenCount?: number;
      estimatedKnownProb?: number;
    }
  >;
  threshold: number;
  // Datos léxicos completos por clave: los necesita el confirmar para
  // armar evidencia y palabras sin volver a buscarlos.
  lex?: Map<string, PreparationRow>;
  userTheta?: number;
  bookFrequencies?: ReadonlyMap<string, number>;
  isSecondLanguage?: boolean;
}): SuggestionRows {
  const { language, entries, capitalOnly, text, saved, knowledge, threshold, lex } = input;
  // Frecuencias de aparición de formas en el capítulo para Next-Chapter Utility.
  // `forms` llega sin duplicados (el análisis guarda formas únicas), así que
  // las apariciones se cuentan como tokens del texto; sin texto, una por forma.
  // Se agregan por lema: «corrió», «corren» y «corría» suman a «correr».
  const chapterFrequencies = countFormTokens(input.text, input.forms);
  // Un homógrafo acredita a cada lema de sus fichas, salvo que alguna sea
  // frecuente: entonces se lee como esa (misma regla que predictSection) y
  // no infla al lema raro. Sin ficha propia se usa la raíz «-mente» o la
  // base clítica; sin ninguna, la forma es su propio lema.
  const learnableOf = (key: string) =>
    (entries[key] ?? []).filter((entry) => isLearnablePos(entry.pos));
  const lemmaChapterFreq = new Map<string, number>();
  const lemmaBookFreq = new Map<string, number>();
  const seenForms = new Set<string>();
  for (const form of input.forms) {
    const lower = form.toLowerCase();
    if (seenForms.has(lower)) continue;
    seenForms.add(lower);
    let fichas = learnableOf(form);
    if (!fichas.length) fichas = menteBaseForms(form).flatMap(learnableOf);
    if (!fichas.length)
      fichas = cliticBaseForms(form).map(learnableOf).find((list) => list.length) ?? [];
    const frequent = fichas.filter((entry) => entry.zipf != null && entry.zipf >= threshold);
    const lemmas = new Set(
      (frequent.length ? frequent : fichas).map((entry) => entry.lemma.toLowerCase()),
    );
    if (!lemmas.size) lemmas.add(lower);
    const n = chapterFrequencies.get(lower) ?? 1;
    const b = input.bookFrequencies?.get(lower);
    for (const lemma of lemmas) {
      lemmaChapterFreq.set(lemma, (lemmaChapterFreq.get(lemma) ?? 0) + n);
      if (b != null) lemmaBookFreq.set(lemma, (lemmaBookFreq.get(lemma) ?? 0) + b);
    }
  }
  // Barrera local además de la del análisis: dígitos, puntuación
  // residual y palabras funcionales nunca llegan a la hoja, ni a la
  // selección ni a la consulta secundaria.
  const forms = input.forms.filter(
    (form) => isWordToken(form) && !isStopword(form, language),
  );
  const prediction = predictSection(
    forms,
    entries,
    new Set(saved.keys()),
    knowledge,
    threshold,
  );
  // La selección principal se arma por prioridad: evidencia
  // desconocida primero, «por aprender» después y rareza al final.
  // Dentro de cada grupo se conserva el orden de llegada (las
  // candidatas ya vienen ordenadas por rareza).
  const explicit: SuggestionRow[] = [];
  const learning: SuggestionRow[] = [];
  const rarity: SuggestionRow[] = [];
  const uncertain: SuggestionRow[] = [];
  // Una sola candidata por clave de respuesta (lema): dos formas del
  // mismo lema serían dos filas con la misma evidencia.
  const seenKeys = new Set<string>();
  const pushRow = (
    row: PreparationRow,
    extras: { learning?: boolean; reason: PresentedReason; zipf?: number | null },
  ) => {
    const key = preparationAnswerKey(language, row);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const target =
      extras.reason === "explicit_unknown"
        ? explicit
        : extras.reason === "learning"
          ? learning
          : extras.reason === "rarity"
            ? rarity
            : uncertain;
    target.push({
      key,
      form: row.form,
      lemma: row.lemma,
      pos: row.pos,
      meaning: row.meaning,
      context: row.context,
      // El extracto se calcula después del corte (solo se muestran 40).
      contextSnippet: row.contextSnippet,
      learning: extras.learning,
      reason: extras.reason,
      zipf: extras.zipf,
    });
    if (lex && !lex.has(key)) lex.set(key, row);
  };

  // Las claves de evidencia son lemas en minúsculas; la forma puede
  // venir capitalizada («Billy» se guarda como «billy»).
  const evidenceFor = (form: string, lemma?: string | null) =>
    knowledge.get(lemma ?? form) ??
    knowledge.get(form) ??
    knowledge.get(form.toLowerCase());
  const knownExplicitly = (form: string, lemma?: string | null) =>
    evidenceFor(form, lemma)?.known === true;
  const unknownExplicitly = (form: string, lemma?: string | null) =>
    evidenceFor(form, lemma)?.known === false;

  // Candidatas con ficha: las predichas y las que el tope interno
  // dejó diferidas compiten aquí por los lugares principales — una
  // explícita de poca rareza jamás pierde su lugar contra una rara
  // sin evidencia solo por el orden de la lista.
  for (const item of [...prediction.predicted, ...prediction.deferred]) {
    const entry = item.entry;
    const sense = entry.senses[0];
    pushRow(
      {
        form: item.form,
        lemma: entry.lemma,
        pos: entry.pos,
        meaning: sense?.definition,
        context: firstSentenceWith(text, item.form, language),
        senseEntryId: entry.entryId,
        senseOrder: sense?.senseOrder,
      },
      {
        reason: unknownExplicitly(item.form, entry.lemma)
          ? "explicit_unknown"
          : "rarity",
        zipf: entry.zipf,
      },
    );
  }
  // Palabras del capítulo ya en el Cuaderno: nuevas/aprendiendo, y
  // también asentadas declaradas desconocidas — la evidencia manda
  // sin tocar su tarjeta. Conocidas y dominadas se excluyen; un
  // «no la conozco» sobre una dominada no pasa por aquí — la predice
  // la regla de evidencia. Con respuesta explícita cuentan en el
  // grupo de evidencia, no en el de repaso.
  for (const form of forms) {
    const entry = entries[form]?.[0];
    const level =
      saved.get(form) ??
      (entry?.lemma ? saved.get(entry.lemma.toLowerCase()) : undefined);
    if (level == null) continue;
    const evidence = knowledge.get(entry?.lemma ?? form) ?? knowledge.get(form);
    if (!preparationLearning(level, evidence)) continue;
    const sense = entry?.senses[0];
    pushRow(
      {
        form,
        lemma: entry?.lemma,
        pos: entry?.pos,
        meaning: sense?.definition,
        context: firstSentenceWith(text, form, language),
        senseEntryId: entry?.entryId,
        senseOrder: sense?.senseOrder,
      },
      {
        learning: true,
        reason:
          evidence?.known === false ? "explicit_unknown" : "learning",
        zipf: entry?.zipf,
      },
    );
  }
  // Catálogo sin información suficiente: fichas sin medición y formas
  // sin ficha. Con evidencia explícita van a la selección principal;
  // declaradas conocidas se omiten; el resto ofrece consulta
  // secundaria. Los nombres solo capitalizados se descartan.
  const pushUncertain = (form: string, entry?: LexiconEntry) => {
    const explicit = unknownExplicitly(form, entry?.lemma);
    // Un «no la conozco» manda sobre el filtro de nombres: si el
    // lector la declara, la forma entra aunque parezca nombre propio.
    if (capitalOnly.has(form) && !explicit) return;
    if (knownExplicitly(form, entry?.lemma)) return;
    if (!explicit && uncertain.length >= UNCERTAIN_ROWS_CAP) return;
    const sense = entry?.senses[0];
    pushRow(
      {
        form,
        lemma: entry?.lemma,
        pos: entry?.pos,
        meaning: sense?.definition,
        context: firstSentenceWith(text, form, language),
        senseEntryId: entry?.entryId,
        senseOrder: sense?.senseOrder,
      },
      {
        reason: explicit ? "explicit_unknown" : "catalog_uncertain",
        zipf: entry?.zipf ?? null,
      },
    );
  };
  for (const item of prediction.uncertain) pushUncertain(item.form, item.entry);
  for (const form of prediction.missing) pushUncertain(form);

  // Ordenamiento contextual Next-Chapter Utility de las candidatas de rareza:
  // Combina probabilidad logística de desconocimiento, recompensa por frecuencia
  // en la obra, campana de Zona de Desarrollo Próximo (i+1) y bonificación de locución.
  const utilityOf = (row: SuggestionRow) => {
    const lemmaKey = (row.lemma ?? row.form).toLowerCase();
    return nextChapterUtility({
      zipf: row.zipf,
      userTheta: input.userTheta,
      threshold,
      chapterFreq:
        lemmaChapterFreq.get(lemmaKey) ?? chapterFrequencies.get(row.form.toLowerCase()) ?? 1,
      bookFreq: lemmaBookFreq.get(lemmaKey) ?? input.bookFrequencies?.get(row.form.toLowerCase()),
      isPhrase:
        row.pos === "locución" ||
        row.pos?.includes("locución") ||
        row.form.includes(" "),
      isSecondLanguage: input.isSecondLanguage,
    });
  };

  rarity.sort((a, b) => {
    const diff = utilityOf(b) - utilityOf(a);
    if (Math.abs(diff) > 1e-6) return diff;
    const za = a.zipf ?? Number.POSITIVE_INFINITY;
    const zb = b.zipf ?? Number.POSITIVE_INFINITY;
    return za - zb || a.form.localeCompare(b.form);
  });

  // Corte global: 40 lugares por prioridad (evidencia, aprendiendo,
  // rareza); el resto queda consultable en la lista diferida.
  const all = [...explicit, ...learning, ...rarity];
  const rows = all.slice(0, PREPARATION_ROWS_CAP);
  const deferred = all.slice(PREPARATION_ROWS_CAP);
  const fillSnippet = (row: SuggestionRow) => {
    if (row.contextSnippet === undefined && row.context) {
      row.contextSnippet = extractChapterContextSnippet(row.context, row.form);
    }
  };
  rows.forEach(fillSnippet);
  uncertain.forEach(fillSnippet);
  // Las diferidas son cientos: el extracto se calcula al leerlo.
  for (const row of deferred) {
    if (row.contextSnippet !== undefined || !row.context) continue;
    const { context, form } = row;
    Object.defineProperty(row, "contextSnippet", {
      enumerable: true,
      configurable: true,
      get() {
        const value = extractChapterContextSnippet(context, form);
        Object.defineProperty(row, "contextSnippet", {
          value,
          enumerable: true,
          configurable: true,
          writable: true,
        });
        return value;
      },
      set(value: string | undefined) {
        Object.defineProperty(row, "contextSnippet", {
          value,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      },
    });
  }
  return { rows, uncertain, deferred };
}

export type KeyWordCandidate = { form: string; lemma?: string; pos?: string };

export type KeyWordRankOptions = {
  catalogEntries?: Map<string, LexiconEntry | null>;
  /** Frecuencia medida del capítulo (zipf); null si no se conoce. */
  zipfFor?: (form: string) => number | null;
  /** Descarta formas (nombres propios, ya guardadas, ya conocidas). */
  exclude?: (form: string) => boolean;
};

/**
 * Ordena las palabras de una oración por utilidad léxica para la captura al
 * vuelo en TTS (Innovación 4): sin stopwords, puntuación ni números, las más
 * raras primero. Con `zipfFor` manda la frecuencia real del capítulo y la
 * mayúscula inicial ya no suma (los nombres propios se descartan con
 * `exclude`). Una forma aparece una sola vez.
 */
export function rankKeyWordsFromSentence(
  sentence: string,
  language = "es",
  options: KeyWordRankOptions = {},
): KeyWordCandidate[] {
  if (!sentence || typeof sentence !== "string") return [];
  const clean = sentence.trim();
  if (!clean) return [];
  const { catalogEntries, zipfFor, exclude } = options;

  const segmenter =
    typeof Intl !== "undefined" && Intl.Segmenter
      ? new Intl.Segmenter(language, { granularity: "word" })
      : null;

  const rawTokens: string[] = [];
  if (segmenter) {
    for (const part of segmenter.segment(clean)) {
      if (part.isWordLike && isWordToken(part.segment)) {
        rawTokens.push(part.segment);
      }
    }
  } else {
    const matches = clean.match(/[\p{L}\p{M}]+/gu) ?? [];
    for (const m of matches) {
      if (isWordToken(m)) rawTokens.push(m);
    }
  }

  // Filtrar stopwords y palabras demasiado cortas (< 3 letras)
  const seen = new Set<string>();
  const candidates = rawTokens.filter((token) => {
    const lower = token.toLowerCase();
    if (seen.has(lower)) return false;
    seen.add(lower);
    return lower.length >= 3 && !isStopword(lower, language) && !exclude?.(token);
  });

  if (candidates.length === 0) {
    if (exclude) return [];
    const fallback = rawTokens.filter((t) => t.length >= 2).sort((a, b) => b.length - a.length)[0];
    return fallback ? [{ form: fallback }] : [];
  }

  // Puntuación por rareza / catálogo / longitud
  const scored = candidates.map((form) => {
    const lower = form.toLowerCase();
    const entry = catalogEntries?.get(lower);
    const zipf = zipfFor ? zipfFor(lower) : (entry?.zipf ?? null);
    let score = 0;
    if (zipf != null) {
      score += Math.max(0, 7.5 - zipf) * 10;
    } else {
      score += 15;
    }
    score += Math.min(10, form.length);
    if (!zipfFor && form[0] === form[0].toUpperCase() && form[0] !== form[0].toLowerCase()) {
      score += 4;
    }
    return {
      form,
      lemma: entry?.lemma ?? form.toLowerCase(),
      pos: entry?.pos ?? undefined,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map(({ form, lemma, pos }) => ({ form, lemma, pos }));
}

/** La mejor candidata de `rankKeyWordsFromSentence`, o null. */
export function extractKeyWordFromSentence(
  sentence: string,
  language = "es",
  catalogEntries?: Map<string, LexiconEntry | null>,
): KeyWordCandidate | null {
  return rankKeyWordsFromSentence(sentence, language, { catalogEntries })[0] ?? null;
}

// ---------- Selector Científico de Palabras Pre-Capítulo (ZPD + Cowan) ----------

export const MAX_CONTEXT_SNIPPET_CHARS = 140;

/**
 * Extrae la cita real del capítulo donde aparece la palabra (máx. 140 caracteres)
 * sin cortar palabras a la mitad, lista para el priming contextual en SectionPreview.tsx.
 */
export function extractChapterContextSnippet(
  chapterText: string,
  surfaceWord: string,
  maxChars: number = MAX_CONTEXT_SNIPPET_CHARS,
): string {
  if (!chapterText || !surfaceWord) return "";

  const cleanText = chapterText.replace(/\s+/g, " ").trim();
  const escaped = surfaceWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(^|[^\\p{L}])(${escaped})(?=$|[^\\p{L}])`, "iu");
  const match = regex.exec(cleanText);

  if (!match) {
    return cleanText.slice(0, maxChars);
  }

  const wordStart = match.index + match[1].length;
  const wordEnd = wordStart + match[2].length;

  // Delimitar por la oración contenedora (. ! ? ¡ ¿ ; \n)
  let sentenceStart = wordStart;
  while (sentenceStart > 0 && !/[.!?¡¿;\n]/.test(cleanText[sentenceStart - 1])) {
    sentenceStart--;
  }
  let sentenceEnd = wordEnd;
  while (sentenceEnd < cleanText.length && !/[.!?;\n]/.test(cleanText[sentenceEnd])) {
    sentenceEnd++;
  }
  if (sentenceEnd < cleanText.length && /[.!?]/.test(cleanText[sentenceEnd])) {
    sentenceEnd++;
  }

  const sentence = cleanText.slice(sentenceStart, sentenceEnd).trim();
  if (sentence.length <= maxChars) {
    return sentence;
  }

  // Si la oración supera los 140 caracteres, centrar ventana alrededor de la palabra
  const relStart = Math.max(0, wordStart - sentenceStart);
  const halfWindow = Math.floor((maxChars - surfaceWord.length) / 2);
  let sliceStart = Math.max(0, relStart - halfWindow);
  let sliceEnd = Math.min(sentence.length, sliceStart + maxChars);

  if (sliceEnd - sliceStart < maxChars) {
    sliceStart = Math.max(0, sliceEnd - maxChars);
  }

  // Ajustar a límites de palabra para no cortar sílabas
  if (sliceStart > 0) {
    const nextSpace = sentence.indexOf(" ", sliceStart);
    if (nextSpace !== -1 && nextSpace < relStart) {
      sliceStart = nextSpace + 1;
    }
  }
  if (sliceEnd < sentence.length) {
    const prevSpace = sentence.lastIndexOf(" ", sliceEnd);
    if (prevSpace > relStart + surfaceWord.length) {
      sliceEnd = prevSpace;
    }
  }

  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < sentence.length ? "…" : "";
  return `${prefix}${sentence.slice(sliceStart, sliceEnd).trim()}${suffix}`;
}

export interface ChapterPrimingCandidate {
  lemma: string;
  surfaceForm: string;
  lang: string;
  beta: number; // Dificultad intrínseca de la palabra (-3 a +3.5)
  chapterFrequency: number;
  partOfSpeech?: "noun" | "verb" | "adj" | "adv" | "phrase" | "other";
  shortGloss: string; // Glosa breve o traducción contextual (L2)
  contextSentence: string; // Oración real del capítulo (máx. 140 caracteres)
  contextSnippet?: string; // Cita contextual exacta (máx. 140 caracteres)
  fsrsRetrievability?: number; // Si ya está en FSRS (0 a 1)
  isKnownExplicitly?: boolean;
}

export interface ScoredPrimingWord extends ChapterPrimingCandidate {
  utilityScore: number;
  unknownProbability: number;
}


/**
 * Trunca y limpia una oración contextual a un máximo de caracteres sin cortar palabras.
 */
export function cleanContextSentence(
  sentence: string | undefined,
  maxChars = 140,
): string {
  if (!sentence) return "";
  const trimmed = sentence.trim().replace(/\s+/g, " ");
  if (trimmed.length <= maxChars) return trimmed;
  const cut = trimmed.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export function normalizePosCategory(
  pos?: string | null,
): ChapterPrimingCandidate["partOfSpeech"] {
  if (!pos) return "other";
  const p = pos.toLowerCase();
  if (p.includes("phrase") || p.includes("locución") || p.includes("modismo"))
    return "phrase";
  if (p.includes("verb") || p.includes("verbo")) return "verb";
  if (p.includes("adj") || p.includes("adjetivo")) return "adj";
  if (p.includes("adv") || p.includes("adverbio")) return "adv";
  if (p.includes("noun") || p.includes("sustantivo") || p.includes("nombre"))
    return "noun";
  return "other";
}




