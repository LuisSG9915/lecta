import { detectBookLanguage, getBookLanguage, openEpub } from "./epub";
import {
  getStoredBook,
  loadSessionValue,
  saveSessionValue,
  StaleScopeError,
  type DbScope,
} from "./idb";
import { cliticBaseForms, dedupeKey, isWordToken, menteBaseForms } from "../../shared/word-form";
import { LEXICON_CATALOG_REV, reviveVocabManifest, type BookVocabManifest } from "./catalog";
import { accountFetch } from "./account-fetch";
import { BATCH_LOOKUP_LIMIT, type BatchLookupResult, type LexiconEntry } from "./lexicon";
import { extractUniqueWords } from "./segmenter";
import { sanitizeSectionDocument } from "./sanitize";
import { normalizeBlockText } from "./reading-location";
import { formDict } from "./form-dict";
import { isStopword } from "../../shared/stopwords";

// Análisis de vocabulario de un libro propio: produce el mismo
// manifiesto que el seed publica para el catálogo (catalog.ts), así
// la insignia de cobertura lee una sola forma de dato — mismo
// clasificador, misma lectura. El resultado queda en session con
// `bookVocab:v1:{hash}`: es una clave por libro registrada en
// isBookScopedSessionKey (muere con el libro) y BACKUP_SESSION_PREFIXES
// (viaja en el respaldo).
//
// Requiere red para el batchLookup del catálogo: si el análisis no se
// completa no se guarda nada y el próximo intento rehace todo — un
// manifiesto a medias pintaría una cobertura falsa.

export const bookVocabKey = (hash: string) => `bookVocab:v1:${hash}`;

// Deduplica las fichas del catálogo por la misma llave que usa
// predictSection (entryId, o lema+pos sin id) y arma byForm con los
// índices — el formato slim del manifiesto del catálogo.
export function buildBookVocabManifest(
  forms: string[],
  lookupEntries: Record<string, LexiconEntry[]>,
  wordCount: number,
  occurrences?: Record<string, number>,
): BookVocabManifest {
  const entries: BookVocabManifest["entries"] = [];
  const indexOf = new Map<string, number>();
  const entriesByForm = formDict(lookupEntries);
  const byForm = formDict<number[]>();
  const missing: string[] = [];

  const idxOf = (entry: LexiconEntry) => {
    const key = dedupeKey(entry);
    const known = indexOf.get(key);
    if (known != null) return known;
    indexOf.set(key, entries.length);
    entries.push({
      id: entry.entryId ?? null,
      lemma: entry.lemma,
      pos: entry.pos ?? null,
      zipf: entry.zipf ?? null,
    });
    return entries.length - 1;
  };

  for (const form of forms) {
    const idxs = (entriesByForm[form] ?? []).map(idxOf);
    if (idxs.length) {
      byForm[form] = idxs;
      continue;
    }
    // Sin ficha propia: la forma solo cuenta como «cubierta» si una
    // base clítica verificada la rescata (predictSection hace lo mismo).
    const base = cliticBaseForms(form).find(
      (candidate) => (entriesByForm[candidate] ?? []).length > 0,
    );
    if (!base) missing.push(form);
  }
  // Las bases consultadas también van como llaves: predictSection las
  // resuelve en caliente y sin ellas no puede evaluar la raíz.
  for (const [form, list] of Object.entries(entriesByForm)) {
    if (byForm[form] || !list.length) continue;
    byForm[form] = list.map(idxOf);
  }

  return {
    v: 1,
    wordCount,
    uniqueForms: forms.length,
    forms,
    entries,
    byForm,
    missing,
    ...(occurrences ? { occurrences } : {}),
  };
}

// Manifiesto ya guardado para el libro, o null si aún no se analizó o
// si su `catalogRev` quedó atrás de la revisión vigente del catálogo
// para su idioma (los llamadores re-analizan en ese caso). `language`
// es el idioma del libro según el llamador: respaldo para manifiestos
// escritos antes de que el campo existiera.
export async function loadBookVocab(
  hash: string,
  scope?: DbScope,
  language?: string,
): Promise<BookVocabManifest | null> {
  const cached = await loadSessionValue(bookVocabKey(hash), scope).catch(
    () => null,
  );
  if (cached == null) return null;
  try {
    const parsed = JSON.parse(cached) as BookVocabManifest;
    if (parsed?.v !== 1 || !Array.isArray(parsed.forms)) return null;
    const lang = parsed.language ?? language ?? "es";
    const expected = LEXICON_CATALOG_REV[lang] ?? 0;
    if ((parsed.catalogRev ?? 0) !== expected) return null;
    return reviveVocabManifest(parsed);
  } catch {
    return null;
  }
}

/**
 * Apariciones por forma en el libro entero, desde el manifiesto. Los
 * manifiestos anteriores a `occurrences` no traen conteo: null.
 */
export function bookFrequenciesOf(
  manifest: BookVocabManifest | null | undefined,
): Map<string, number> | null {
  if (!manifest?.occurrences) return null;
  return new Map(Object.entries(manifest.occurrences).map(([k, v]) => [k.toLowerCase(), v]));
}

// Consulta ligera para el análisis del libro: `slim` pide al catálogo solo
// id, lema, categoría y frecuencia (sin acepciones; ~la mitad de RU por lote).
// Deliberadamente NO toca batchMemory ni la caché IndexedDB: guardarían
// entradas sin acepciones como si fueran fichas completas. Sin red o ante un
// error devuelve ok:false (el análisis se reintenta más tarde).
export async function slimBatchLookup(
  forms: string[],
  language = "es",
  scope?: DbScope,
): Promise<BatchLookupResult> {
  const unique = [...new Set(forms.filter(Boolean))];
  if (!unique.length) return { ok: true, entries: {} };
  if (typeof navigator !== "undefined" && !navigator.onLine)
    return { ok: false, error: "Sin conexión con el catálogo.", entries: {} };
  const entries = formDict<LexiconEntry[]>();
  for (let i = 0; i < unique.length; i += BATCH_LOOKUP_LIMIT) {
    const chunk = unique.slice(i, i + BATCH_LOOKUP_LIMIT);
    try {
      const response = await accountFetch(
        "/api/lexicon/batch",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ forms: chunk, language, slim: true }),
        },
        scope,
      );
      const data = (await response.json()) as {
        entries?: Record<string, LexiconEntry[]>;
        error?: string;
      };
      if (!response.ok)
        return { ok: false, error: data.error ?? "No se pudo consultar el catálogo.", entries: {} };
      Object.assign(entries, data.entries ?? {});
    } catch {
      return { ok: false, error: "Sin conexión con el catálogo.", entries: {} };
    }
  }
  return { ok: true, entries };
}

// Analiza el EPUB guardado de punta a punta: texto por sección con el
// mismo saneamiento del lector, formas únicas con las mismas barreras
// (token de palabra, no stopword, minúsculas) y las bases derivadas en
// el mismo lote de consulta. Null si el libro no está, no parsea o la
// red no responde — el llamador reintenta más tarde.
export async function analyzeStoredBook(
  hash: string,
  scope?: DbScope,
  deps: {
    open?: typeof openEpub;
    lookup?: (
      forms: string[],
      language?: string,
      scope?: DbScope,
    ) => Promise<BatchLookupResult>;
    extractWords?: typeof extractUniqueWords;
  } = {},
): Promise<BookVocabManifest | null> {
  const {
    open = openEpub,
    lookup = slimBatchLookup,
    extractWords = extractUniqueWords,
  } = deps;

  const stored = await getStoredBook(hash, scope).catch(() => undefined);
  if (!stored) return null;

  let epub;
  try {
    epub = await open(stored.data);
  } catch {
    return null;
  }
  const { book, close } = epub;
  const language =
    (await detectBookLanguage(book).catch(() => getBookLanguage(book))) ||
    stored.language ||
    "es";

  const parts: string[] = [];
  let wordCount = 0;
  try {
    for (const section of book.sections) {
      try {
        const clean = sanitizeSectionDocument(await section.createDocument());
        const text = normalizeBlockText(
          [...clean.childNodes].map((node) => node.textContent ?? "").join(" "),
        );
        if (!text) continue;
        parts.push(text);
        wordCount += text.split(/\s+/).length;
      } catch {
        continue; // una sección ilegible no frena el análisis
      }
      // Ceder el hilo entre secciones: el análisis nunca compite con la lectura.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    // El loader del zip queda abierto: se cierra analice o no.
    await Promise.resolve(close()).catch(() => undefined);
  }
  if (!parts.length) return null;

  const words = await extractWords(parts.join("\n"), language);
  const forms = [...new Set(words.map((word) => word.toLowerCase()))].filter(
    (form) => isWordToken(form) && !isStopword(form, language),
  );
  const lookupForms = new Set(forms);
  if (language === "es") {
    for (const form of forms) {
      for (const base of menteBaseForms(form)) lookupForms.add(base);
      for (const base of cliticBaseForms(form)) lookupForms.add(base);
    }
  }
  const result = lookupForms.size
    ? await lookup([...lookupForms], language, scope)
    : ({ ok: true as const, entries: {} });
  if (!result.ok) return null;

  const formSet = new Set(forms);
  const occurrences = formDict<number>();
  for (const word of words) {
    const form = word.toLowerCase();
    if (formSet.has(form)) occurrences[form] = (occurrences[form] ?? 0) + 1;
  }
  const manifest = buildBookVocabManifest(forms, result.entries, wordCount, occurrences);
  manifest.language = language;
  manifest.catalogRev = LEXICON_CATALOG_REV[language] ?? 0;
  void saveSessionValue(
    bookVocabKey(hash),
    JSON.stringify(manifest),
    scope,
  ).catch((error) => {
    if (error instanceof StaleScopeError) return;
  });
  return manifest;
}
