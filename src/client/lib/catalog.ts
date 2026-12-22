import {
  loadSessionValue,
  saveSessionValue,
  StaleScopeError,
  type DbScope,
} from "./idb";
import type { LexiconEntry } from "./lexicon";
import {
  coverageIsReliable,
  COVERAGE_FLUID_MIN,
  COVERAGE_IDEAL_MIN,
  defaultLevelTheta,
  type BookCoverage,
} from "./coverage";
import {
  affinityOfTier,
  affinityTierOf,
  coverageAffinity,
  type AffinityTier,
  type CoverageConfidence,
} from "./coverage-display";
import { formDict } from "./form-dict";
import { loadNativeLanguage, readerProfileFor } from "./settings";

// Catálogo público de Lecta: clásicos de dominio público servidos por
// el worker desde R2 (`/api/catalog*` en src/worker/catalog.ts). Las
// respuestas se respaldan en la cuenta local (session keys) para que la
// estantería con Descubre siga dibujando sin conexión; el manifiesto de
// vocabulario de cada libro se cachea aparte — se usa para la insignia
// de cobertura y no se vuelve a pedir.

export type CatalogBook = {
  id: string;
  gutenbergId: number;
  title: string;
  author: string;
  language?: string;
  // Sinopsis corta curada (≤320 caracteres) para la vista previa del
  // catálogo; viaja en `catalog/index.json`, nunca texto del EPUB.
  synopsis?: string;
  issued?: string | null;
  subjects?: string[];
  wordCount?: number;
  uniqueForms?: number;
  epubBytes?: number | null;
  // SHA-256 del EPUB publicado: coincide con el hash que saveBook
  // asigna al guardarlo — la insignia «Ya lo tienes» y el botón
  // «Abrir» salen de esta comparación sin descargar nada.
  epubSha256?: string;
  cover: boolean;
  moodTags?: string[];
  difficulty?: number | string;
};

export type CatalogIndex = {
  generatedAt?: string;
  bookCount: number;
  books: CatalogBook[];
};

// Manifiesto resuelto que emite catalog-seed.mjs (--seed): entradas del
// léxico deduplicadas y, por forma, los índices que la reconocen. Las
// bases clíticas/«-mente» también vienen como llaves para que
// predictSection resuelva igual que con un análisis en vivo.
// Revisión del catálogo léxico por idioma: sube cuando cambian las
// fichas contra las que se analizó (entradas, formas o zipfs). Un
// manifiesto con otra rev se descarta en loadBookVocab y el libro se
// re-analiza — p. ej. `en` pasa de 0 a 1 al cargar el catálogo inglés.
export const LEXICON_CATALOG_REV: Record<string, number> = {
  es: 1,
  en: 7,
};

export type BookVocabManifest = {
  v: number;
  wordCount: number;
  uniqueForms: number;
  // Idioma detectado del análisis y revisión del catálogo usada:
  // opcionales porque los manifiestos previos a la Fase 7 no los traen.
  language?: string;
  catalogRev?: number;
  // Formas propias del libro analizadas (sin stopwords). `byForm` lleva
  // además las bases clíticas/«-mente» como llaves de respaldo — no son
  // formas del libro y por eso no van en `forms`.
  forms: string[];
  entries: { id: string | null; lemma: string; pos: string | null; zipf: number | null }[];
  byForm: Record<string, number[]>;
  missing: string[];
  occurrences?: Record<string, number>;
};

const INDEX_KEY = "catalogIndex:v1";
// La revisión del catálogo léxico del idioma va en la llave: al subir
// LEXICON_CATALOG_REV el manifiesto cacheado deja de servirse y se
// vuelve a pedir, igual que loadBookVocab descarta los suyos.
const vocabKey = (id: string, language?: string) =>
  `catalogVocab:v2:${id}:r${LEXICON_CATALOG_REV[(language || "es").slice(0, 2).toLowerCase()] ?? 0}`;

const fetchJson = async (path: string) => {
  const response = await fetch(path);
  if (!response.ok) return null;
  return response.json();
};

export function isCatalogIndex(data: unknown): data is CatalogIndex {
  if (typeof data !== "object" || data === null) return false;
  const books = (data as CatalogIndex).books;
  return (
    Array.isArray(books) &&
    books.every(
      (b) =>
        typeof b?.id === "string" &&
        typeof b?.title === "string" &&
        typeof b?.author === "string",
    )
  );
}

// Índice del catálogo: red primero, caché de sesión como respaldo
// offline. Null cuando no hay ni red ni caché — la sección Descubre se
// omite entera en ese caso (descubrimiento nunca bloquea la estantería).
export async function listCatalog(scope?: DbScope): Promise<CatalogIndex | null> {
  const fresh = await fetchJson("/api/catalog").catch(() => null);
  if (isCatalogIndex(fresh)) {
    void saveSessionValue(INDEX_KEY, JSON.stringify(fresh), scope).catch(
      (error) => {
        if (error instanceof StaleScopeError) return;
      },
    );
    return fresh;
  }
  const cached = await loadSessionValue(INDEX_KEY, scope).catch(() => null);
  if (cached == null) return null;
  try {
    const parsed = JSON.parse(cached);
    return isCatalogIndex(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isVocabManifest(data: unknown): data is BookVocabManifest {
  const m = data as BookVocabManifest;
  return (
    typeof m === "object" &&
    m !== null &&
    m.v === 1 &&
    Array.isArray(m.forms) &&
    Array.isArray(m.entries) &&
    typeof m.byForm === "object" &&
    m.byForm !== null &&
    Array.isArray(m.missing)
  );
}

// Manifiesto recién leído de JSON: sus diccionarios por forma recuperan la
// protección de `formDict`. Los conteos que no son número se descartan: los
// guardados antes traían «function Object…1» en «constructor».
export function reviveVocabManifest(manifest: BookVocabManifest): BookVocabManifest {
  return {
    ...manifest,
    byForm: formDict(manifest.byForm),
    ...(manifest.occurrences
      ? {
          occurrences: formDict(
            Object.fromEntries(
              Object.entries(manifest.occurrences).filter(([, n]) => typeof n === "number"),
            ),
          ),
        }
      : {}),
  };
}

// Reconstruye la vista que predictSection consume: a cada forma sus
// entradas ya deduplicadas. Los campos que la cobertura no usa
// (freqRank, senses) quedan vacíos — no viajaron en el manifiesto.
export function entriesByFormOf(
  manifest: BookVocabManifest,
): Record<string, LexiconEntry[]> {
  const out = formDict<LexiconEntry[]>();
  for (const [form, idxs] of Object.entries(manifest.byForm)) {
    const entries: LexiconEntry[] = [];
    for (const idx of idxs) {
      const slim = manifest.entries[idx];
      if (!slim) continue;
      entries.push({
        entryId: slim.id,
        lemma: slim.lemma,
        pos: slim.pos,
        freqRank: null,
        zipf: slim.zipf,
        senses: [],
      });
    }
    if (entries.length) out[form] = entries;
  }
  return out;
}

// Formas del libro para la cobertura: la lista explícita del manifiesto
// (sin stopwords). Las llaves extra de `byForm` son solo bases de
// respaldo para predictSection — no son formas propias del libro.
export function manifestBookForms(manifest: BookVocabManifest): string[] {
  return manifest.forms;
}

// El manifiesto es inmutable para un id (el libro no cambia): caché
// primero, red solo si falta. Un fetch por montaje por cada libro del
// riel saldría carísimo.
export async function catalogVocab(
  id: string,
  scope?: DbScope,
  language?: string,
): Promise<BookVocabManifest | null> {
  const key = vocabKey(id, language);
  const cached = await loadSessionValue(key, scope).catch(() => null);
  if (cached != null) {
    try {
      const parsed = JSON.parse(cached);
      if (isVocabManifest(parsed)) return reviveVocabManifest(parsed);
    } catch {
      // Caché corrupto: se re-descarga.
    }
  }
  const fresh = await fetchJson(`/api/catalog/${id}/vocab`).catch(() => null);
  if (!isVocabManifest(fresh)) return null;
  void saveSessionValue(key, JSON.stringify(fresh), scope).catch(
    (error) => {
      if (error instanceof StaleScopeError) return;
    },
  );
  return reviveVocabManifest(fresh);
}

export const catalogCoverUrl = (id: string) => `/api/catalog/${id}/cover`;

// Extensión estimada de lectura para las tarjetas del catálogo: ~200
// palabras por minuto, redondeada a pasos de 5 min / 15 min. Null cuando
// el índice no trae `wordCount` (no inventamos cifras).
const WORDS_PER_MINUTE = 200;

export function formatBookLength(wordCount?: number): string | null {
  if (!wordCount || !Number.isFinite(wordCount) || wordCount <= 0) return null;
  const totalMin = Math.max(5, Math.round(wordCount / WORDS_PER_MINUTE));
  if (totalMin < 60) {
    const rounded = Math.max(5, Math.round(totalMin / 5) * 5);
    return `~${rounded} min`;
  }
  const hours = Math.floor(totalMin / 60);
  const mins = Math.round((totalMin % 60) / 15) * 15;
  if (mins === 0 || mins === 60 || hours >= 8) {
    const totalHours = mins === 60 ? hours + 1 : hours;
    return `~${totalHours} h`;
  }
  return `~${hours} h ${mins} min`;
}

export const CURATED_MOOD_TAGS: Record<string, string[]> = {
  quijote: ["Vocabulario Elevado", "Clásico Universal"],
  lazarillo: ["Ideal para sesiones de 10 min", "Picaresca"],
  regenta: ["Narrativa Profunda", "Vocabulario Elevado"],
  "fortunata-jacinta": ["Novela de Época", "Vocabulario Elevado"],
  marianela: ["Ideal para sesiones de 10 min", "Realismo"],
  "cuentos-amor": ["Ideal para sesiones de 10 min", "Cuentos de Amor"],
  "poemas-dario": ["Poesía y Modernismo", "Ideal para sesiones de 10 min"],
  "fuente-ovejuna": ["Ideal para sesiones de 10 min", "Teatro Clásico"],
  "si-de-las-ninas": ["Ideal para sesiones de 10 min", "Comedia"],
  buscon: ["Picaresca", "Vocabulario Elevado"],
  ariel: ["Vocabulario Elevado", "Ensayo Filosófico"],
  "cuentos-mi-tiempo": ["Ideal para sesiones de 10 min", "Cuentos"],
  "cuentos-ingenuos": ["Ideal para sesiones de 10 min", "Narrativa Breve"],
  "alice-wonderland": ["Fantasía", "Clásico Universal"],
  "picture-dorian-gray": ["Gótico", "Clásico Universal"],
  frankenstein: ["Gótico", "Ciencia ficción", "Vocabulario Elevado"],
  "christmas-carol": ["Cuentos y teatro", "Navidad", "Clásico Universal"],
  "jekyll-hyde": ["Gótico", "Ciencia ficción", "Clásico Universal"],
  "call-of-the-wild": ["Aventura", "Naturaleza", "Clásico Universal"],
  "tom-sawyer": ["Aventura", "Humor", "Clásico Universal"],
};

export function getBookMoodTags(book: CatalogBook): string[] {
  if (book.moodTags && book.moodTags.length > 0) return book.moodTags;
  if (CURATED_MOOD_TAGS[book.id]) return CURATED_MOOD_TAGS[book.id];
  const tags: string[] = [];
  if (book.wordCount && book.wordCount < 25_000) {
    tags.push("Ideal para sesiones de 10 min");
  } else if (book.wordCount && book.wordCount > 90_000) {
    tags.push("Vocabulario Elevado");
  }
  const haystack = `${book.title} ${(book.subjects ?? []).join(" ")}`.toLowerCase();
  if (/poes[ií]a|poetry|poem|modernism/.test(haystack)) {
    tags.push("Poesía y Modernismo");
  }
  // Cuentos, relatos, teatro y obras breves: «short stories» y «tales»
  // sí; «stories» a secas no (p. ej. «Children's stories» de Alicia).
  if (
    /cuento|relato|teatro|drama|comed|traged|short stor|\btales?\b|\bplays?\b|theatre|theater/.test(
      haystack,
    )
  ) {
    tags.push("Cuentos y teatro");
  }
  if (tags.length === 0) {
    tags.push("Clásico Literario");
  }
  return tags;
}

// Texto editorial corto para la vista previa: la sinopsis curada del
// índice manda; si el libro no la trae se arma una nota con extensión y
// etiquetas ya calculadas (sin inventar argumentos). `issued` no entra: en
// el RDF del catálogo es la fecha de alta del libro digital, no la de la
// obra («Publicado en 2005» para La Regenta).
export function describeCatalogBook(book: CatalogBook): string {
  const synopsis = book.synopsis?.trim();
  if (synopsis) return synopsis;
  const tags = getBookMoodTags(book).filter((tag) => tag !== "Clásico Literario");
  const parts = [
    formatBookLength(book.wordCount),
    ...tags,
  ].filter(Boolean);
  if (parts.length) return `${parts.join(" · ")}.`;
  return "Clásico de dominio público en el catálogo de Lecta.";
}

// La descarga de un EPUB pg- (Gutenberg) exige sesión en el worker:
// el 401 se distingue del fallo genérico para que «Más clásicos»
// ofrezca «Iniciar sesión» en vez del error de red. Los libros del
// índice curado nunca lo reciben (su ruta no pide sesión).
export class CatalogAuthError extends Error {
  constructor() {
    super("catalog auth required");
    this.name = "CatalogAuthError";
  }
}

// Descarga el EPUB del catálogo y lo devuelve como File listo para el
// flujo normal de «Añadir libro» (misma validación y dedup por hash que
// cualquier EPUB local).
export async function downloadCatalogEpub(
  book: Pick<CatalogBook, "id" | "title" | "author">,
): Promise<File | null> {
  // ?v=2: el EPUB sin la marca Project Gutenberg. La URL nueva evita que
  // el navegador reuse la copia vieja (con marca) cacheada como immutable.
  const response = await fetch(`/api/catalog/${book.id}/epub?v=2`).catch(
    () => null,
  );
  if (response?.status === 401) throw new CatalogAuthError();
  if (!response?.ok) return null;
  const data = await response.blob();
  const name = `${book.title} — ${book.author}.epub`;
  return new File([data], name, { type: "application/epub+zip" });
}

export interface BookAffinityBadge {
  tone: "ideal" | "relaxed" | "supported";
  label: string; // La escala única de coverage-display: «Lectura fluida» | «Reto a tu medida» | «Con apoyo»
  description: string; // Explicación breve de 1 línea
}

const TONE_OF_TIER: Record<AffinityTier, BookAffinityBadge["tone"]> = {
  fluida: "relaxed",
  reto: "ideal",
  apoyo: "supported",
};
const TIER_OF_TONE: Record<BookAffinityBadge["tone"], AffinityTier> = {
  relaxed: "fluida",
  ideal: "reto",
  supported: "apoyo",
};

function badgeOfTier(tier: AffinityTier): BookAffinityBadge {
  const { label, description } = affinityOfTier(tier);
  return { tone: TONE_OF_TIER[tier], label, description };
}

/**
 * Afinidad del libro en la escala única (coverage-display): con un
 * porcentaje de cobertura la etiqueta sale de ese número; sin él, de la
 * dificultad estimada del libro frente al nivel del lector (θ).
 */
export function getBookAffinityBadge(
  bookLang = "es",
  bookDifficultyOrLevel?: string | number,
  userTheta?: number,
): BookAffinityBadge {
  const normLang = (bookLang || "es").slice(0, 2).toLowerCase();
  const theta =
    typeof userTheta === "number" && Number.isFinite(userTheta)
      ? userTheta
      : defaultLevelTheta(normLang);
  // Segunda lengua respecto de la materna del lector, no respecto del español.
  const isL2 = readerProfileFor(loadNativeLanguage(), normLang) !== "native";

  // Atajos si se especifica el tono de forma directa
  if (
    bookDifficultyOrLevel === "ideal" ||
    bookDifficultyOrLevel === "relaxed" ||
    bookDifficultyOrLevel === "supported"
  ) {
    return badgeOfTier(TIER_OF_TONE[bookDifficultyOrLevel]);
  }

  // Si se pasa un porcentaje de cobertura de vocabulario (0 a 100)
  if (typeof bookDifficultyOrLevel === "number" && bookDifficultyOrLevel > 10) {
    return badgeOfTier(affinityTierOf(bookDifficultyOrLevel));
  }

  // Dificultad estimada intrínseca (escala beta de Rasch / nivel MCER)
  let diffValue = 0.0;
  if (typeof bookDifficultyOrLevel === "number") {
    diffValue = bookDifficultyOrLevel;
  } else if (typeof bookDifficultyOrLevel === "string") {
    const upper = bookDifficultyOrLevel.toUpperCase().trim();
    if (upper === "A1") diffValue = -1.5;
    else if (upper === "A2") diffValue = -0.8;
    else if (upper === "B1") diffValue = 0.0;
    else if (upper === "B2") diffValue = 0.8;
    else if (upper === "C1") diffValue = 1.6;
    else if (upper === "C2") diffValue = 2.4;
    else {
      const parsed = parseFloat(bookDifficultyOrLevel);
      if (Number.isFinite(parsed)) {
        diffValue = parsed;
      } else if (/f[aá]cil|easy|principiante|b[aá]sico/i.test(bookDifficultyOrLevel)) {
        diffValue = -1.0;
      } else if (/dif[ií]cil|hard|avanzado|elevado/i.test(bookDifficultyOrLevel)) {
        diffValue = 1.2;
      } else {
        diffValue = 0.0;
      }
    }
  }

  const delta = diffValue - theta;

  if (delta > 0.4 || (isL2 && theta < 0.2 && delta >= -0.2)) {
    return badgeOfTier("apoyo");
  }
  if (delta < -0.4) {
    return badgeOfTier("fluida");
  }
  return badgeOfTier("reto");
}

export const SHORT_STORY_MAX_WORDS = 5500;

export function isShortStory(book: Pick<CatalogBook, "wordCount">): boolean {
  return (
    typeof book.wordCount === "number" &&
    Number.isFinite(book.wordCount) &&
    book.wordCount > 0 &&
    book.wordCount <= SHORT_STORY_MAX_WORDS
  );
}

export type EnglishLadderTier = "start" | "fluent" | "unfiltered";

export const ENGLISH_LADDER_TIERS = [
  { id: "start", label: "Para soltarse" },
  { id: "fluent", label: "Para crecer" },
  { id: "unfiltered", label: "Literatura sin filtros" },
] as const;

/**
 * Clasifica un libro en uno de los 3 peldaños de la escalera de inglés
 * usando primero cobertura medida confiable y, si aún falta, dificultad/extensión.
 */
export function englishLadderTier(
  book: Pick<CatalogBook, "difficulty" | "wordCount">,
  coverage?: Pick<BookCoverage, "percent" | "measuredShare"> | null,
): EnglishLadderTier {
  if (coverage && coverageIsReliable(coverage)) {
    if (coverage.percent >= COVERAGE_FLUID_MIN) return "start";
    if (coverage.percent >= COVERAGE_IDEAL_MIN) return "fluent";
    return "unfiltered";
  }

  let diffValue: number | null = null;
  if (typeof book.difficulty === "number" && Number.isFinite(book.difficulty)) {
    diffValue = book.difficulty;
  } else if (typeof book.difficulty === "string" && book.difficulty.trim()) {
    const raw = book.difficulty.trim();
    const upper = raw.toUpperCase();
    if (upper === "A1" || upper === "A2") diffValue = -1.0;
    else if (upper === "B1" || upper === "B2") diffValue = 0.2;
    else if (upper === "C1" || upper === "C2") diffValue = 1.6;
    else if (/f[aá]cil|easy|principiante|b[aá]sico/i.test(raw)) diffValue = -1.0;
    else if (/intermedio|medium/i.test(raw)) diffValue = 0.2;
    else if (/dif[ií]cil|hard|avanzado|elevado/i.test(raw)) diffValue = 1.6;
    else {
      const parsed = parseFloat(raw);
      if (Number.isFinite(parsed)) diffValue = parsed;
    }
  }

  if (diffValue !== null) {
    if (diffValue <= -0.3) return "start";
    if (diffValue <= 1.0) return "fluent";
    return "unfiltered";
  }

  if (typeof book.wordCount === "number" && book.wordCount > 0) {
    if (book.wordCount <= 25_000) return "start";
    if (book.wordCount <= 75_000) return "fluent";
  }
  return "unfiltered";
}

// Con confianza baja solo el número: la etiqueta no se adelanta al perfil.
export function readingFitLabel(
  coverageRatio: number | null | undefined,
  confidence?: CoverageConfidence,
): string | null {
  if (
    typeof coverageRatio !== "number" ||
    !Number.isFinite(coverageRatio) ||
    coverageRatio <= 0
  ) {
    return null;
  }
  const pct = Math.max(
    0,
    Math.min(
      100,
      Math.round(coverageRatio <= 1 ? coverageRatio * 100 : coverageRatio),
    ),
  );
  const affinity = coverageAffinity(pct, confidence);
  return affinity ? `Entiendes ~${pct} % · ${affinity.label}` : `Entiendes ~${pct} %`;
}

export function formatCoverageScannerSummary(
  coverage:
    | Pick<BookCoverage, "percent" | "measuredShare" | "newWordsCount">
    | null
    | undefined,
  wordCount?: number,
  confidence?: CoverageConfidence,
): string | null {
  if (!coverage || !coverageIsReliable(coverage)) return null;
  const fit = readingFitLabel(coverage.percent / 100, confidence);
  if (!fit) return null;
  if (typeof coverage.newWordsCount === "number" && coverage.newWordsCount > 0) {
    if (typeof wordCount === "number" && wordCount > 3500) {
      const ch1New = Math.max(
        1,
        Math.round(coverage.newWordsCount * Math.min(1, 2500 / wordCount)),
      );
      return `${fit} · ~${ch1New} palabras nuevas en el cap. 1`;
    }
    return `${fit} · ~${coverage.newWordsCount} palabras nuevas`;
  }
  return fit;
}

