import {
  listKnowledge,
  listSavedWords,
  loadSessionValue,
  type DbScope,
  type KnownWord,
  type SavedWord,
} from "./idb";
import {
  cliticBasesFor,
  estimateProfile,
  isCredibleKnowledge,
  loadCalibrationBank,
  predictSection,
  PROFILE_ADJUST_KEY,
  resolveEvidence,
  DEFAULT_THRESHOLD_NATIVE,
  DEFAULT_THRESHOLD_LEARNER,
  type KnowledgeEvidence,
} from "./knowledge";
import { formDict } from "./form-dict";
import { batchLookup, type LexiconEntry } from "./lexicon";
import { loadNativeLanguage, readerProfileFor } from "./settings";
import {
  COVERAGE_FLUID_MIN,
  COVERAGE_IDEAL_MIN,
  COVERAGE_MEASURED_MIN,
  COVERAGE_UNMEASURED_LABEL,
  affinityBadgeLabel,
  affinityTierOf,
  compareBookCoverages,
  coverageIsReliable,
  coverageLabel,
  type AffinityTier,
  type BookCoverage,
} from "./coverage-display";

export {
  COVERAGE_FLUID_MIN,
  COVERAGE_IDEAL_MIN,
  COVERAGE_MEASURED_MIN,
  COVERAGE_UNMEASURED_LABEL,
  affinityBadgeLabel,
  affinityTierOf,
  compareBookCoverages,
  coverageIsReliable,
  coverageLabel,
  type AffinityTier,
  type BookCoverage,
};

// Cobertura de vocabulario por libro: qué fracción de sus formas únicas
// el lector ya conoce según su perfil. Una envoltura sobre predictSection
// — el mismo clasificador que decide las sugerencias de una sección,
// aplicado al libro completo. La usa la insignia del catálogo (manifiesto
// precomputado por el seed) y la de los libros propios (análisis local
// con la misma forma de datos).

export type CoverageInputs = {
  // Formas y lemas guardados en el cuaderno, en minúsculas — mismo
  // conjunto que el lector (savedFormLevels de Reader).
  saved: Set<string>;
  // Evidencia creíble por lema: «ya la sé» / «no la sé» explícitas e
  // inferidas con respaldo — mismo filtro isCredibleKnowledge.
  knowledge: Map<string, { lemma: string; known: boolean }>;
  threshold: number;
  confidence: "low" | "mid" | "high";
  // Cuántas filas de evidencia alimentaron el perfil: sirve para no
  // presumir una cobertura medida con casi nada detrás.
  evidenceCount: number;
};

// Reúne las tres fuentes del perfil — cuaderno, conocimiento declarado/
// inferido y el ajuste manual — con la misma cadena que el lector
// (refreshProfile): mismas reglas = misma lectura de nivel.
export async function inputsForCoverage(
  language: string,
  scope?: DbScope,
): Promise<CoverageInputs> {
  const [rows, words] = await Promise.all([
    listKnowledge(language, scope).catch(() => [] as KnownWord[]),
    listSavedWords(language, scope).catch(() => [] as SavedWord[]),
  ]);

  const saved = new Set<string>();
  for (const word of words) {
    for (const term of [word.form, word.lemma]) {
      if (term) saved.add(term.toLowerCase());
    }
  }

  const credible = rows.filter((row) => isCredibleKnowledge(row, saved));
  const knowledge = new Map<string, { lemma: string; known: boolean }>();
  const evidence: KnowledgeEvidence[] = [];

  if (credible.length) {
    // resolveEvidence usa el banco de calibración como respaldo de zipf:
    // sin esperarlo, un catálogo rápido deja esas palabras sin frecuencia.
    const [result] = await Promise.all([
      batchLookup(
        credible.map((item) => item.lemma),
        language,
        scope,
      ).catch(() => null),
      loadCalibrationBank().catch(() => undefined),
    ]);
    const entries = result?.ok ? result.entries : formDict<LexiconEntry[]>();
    // Formas sin ficha cuya base clítica existe: declaran sobre el lema
    // base («abrirlo» → «abrir»), igual que en el lector.
    const bases = cliticBasesFor(credible, entries);
    const baseResult = bases.length
      ? await batchLookup(bases, language, scope).catch(() => null)
      : null;
    const resolved = resolveEvidence(
      credible,
      entries,
      baseResult?.ok ? baseResult.entries : {},
      language,
    );
    for (const [lemma, item] of resolved) {
      knowledge.set(lemma, { lemma, known: item.known });
      evidence.push({ zipf: item.zipf, known: item.known });
    }
  }

  const storedAdjust = Number(
    await loadSessionValue(PROFILE_ADJUST_KEY, scope).catch(() => null),
  );
  const baseThreshold = baseThresholdFor(language);
  const profile = estimateProfile(
    evidence,
    Number.isFinite(storedAdjust) ? storedAdjust : 0,
    baseThreshold,
  );
  return {
    saved,
    knowledge,
    threshold: profile.threshold,
    confidence: profile.confidence,
    evidenceCount: evidence.length,
  };
}

// Idioma de la cobertura: el de la evidencia por lema («es», «en»).
// Las etiquetas regionales del EPUB («en-US») se reducen a dos letras.
export function coverageLanguageOf(language?: string | null): string {
  return (language || "es").slice(0, 2).toLowerCase();
}

// Perfil por idioma, leído una sola vez por idioma y lote: cada libro se
// mide contra lo que el lector sabe de SU idioma. Un fallo deja ese
// idioma sin insignias (null), sin apagar los demás.
export function createCoverageInputsLoader(
  scope: DbScope | undefined,
  load: (
    language: string,
    scope?: DbScope,
  ) => Promise<CoverageInputs | null> = inputsForCoverage,
): (language?: string | null) => Promise<CoverageInputs | null> {
  const cache = new Map<string, Promise<CoverageInputs | null>>();
  return (language) => {
    const lang = coverageLanguageOf(language);
    let pending = cache.get(lang);
    if (!pending) {
      pending = load(lang, scope).catch(() => null);
      cache.set(lang, pending);
    }
    return pending;
  };
}

// Cobertura de un libro a partir de sus formas + el mapa de fichas
// (del manifiesto del catálogo o del análisis local — misma forma de
// dato, mismo resultado).
export function coverageOfBook(
  forms: string[],
  entriesByForm: Record<string, LexiconEntry[]>,
  inputs: CoverageInputs,
  occurrences?: Record<string, number>,
): BookCoverage {
  const prediction = predictSection(
    forms,
    entriesByForm,
    inputs.saved,
    inputs.knowledge,
    inputs.threshold,
  );
  // «Cubierta» = ya en el cuaderno o clasificada como conocida. Las
  // predichas y diferidas son vocabulario que el lector aún no tiene;
  // missing/uncertain no se pueden afirmar conocidas tampoco.
  const covered = prediction.savedCount + prediction.knownCount;
  const newWordsCount =
    prediction.predicted.length + (prediction.deferred?.length ?? 0);

  // Cuando el manifiesto trae `occurrences`, ponderamos la cobertura por
  // apariciones (tokens) para reflejar la comprensión del texto corrido en
  // lugar de subestimarla por formas únicas raras que salen una sola vez.
  let percent: number;
  let measuredShare: number;
  if (occurrences && forms.length > 0) {
    const uncoveredForms = new Set<string>();
    for (const item of prediction.predicted) uncoveredForms.add(item.form);
    for (const item of prediction.deferred ?? []) uncoveredForms.add(item.form);
    for (const form of prediction.missing) uncoveredForms.add(form);
    for (const item of prediction.uncertain) uncoveredForms.add(item.form);

    const unmeasuredForms = new Set<string>(prediction.missing);
    for (const item of prediction.uncertain) unmeasuredForms.add(item.form);

    let totalWeight = 0;
    let coveredWeight = 0;
    let measuredWeight = 0;
    for (const form of forms) {
      const raw = occurrences[form];
      const weight = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 1;
      totalWeight += weight;
      if (!uncoveredForms.has(form)) coveredWeight += weight;
      if (!unmeasuredForms.has(form)) measuredWeight += weight;
    }
    percent = totalWeight > 0 ? Math.round((coveredWeight / totalWeight) * 100) : 0;
    measuredShare = totalWeight > 0 ? measuredWeight / totalWeight : 0;
  } else {
    percent = prediction.total
      ? Math.round((covered / prediction.total) * 100)
      : 0;
    measuredShare = prediction.total
      ? (prediction.total -
          prediction.missing.length -
          prediction.uncertain.length) /
        prediction.total
      : 0;
  }

  const reencounterLemmas = new Map<string, number>();
  for (const form of forms) {
    const lower = form.toLowerCase();
    const matched = (entriesByForm[form] ?? []).find((entry) =>
      inputs.saved.has(entry.lemma.toLowerCase()),
    );
    const lemma = matched
      ? matched.lemma.toLowerCase()
      : inputs.saved.has(lower)
        ? entriesByForm[form]?.[0]?.lemma?.toLowerCase() || lower
        : null;
    if (!lemma) continue;
    if (occurrences) reencounterLemmas.set(lemma, (reencounterLemmas.get(lemma) ?? 0) + (occurrences[form] ?? 1));
    else reencounterLemmas.set(lemma, 1);
  }
  return {
    percent,
    total: prediction.total,
    missing: prediction.missing.length,
    uncertain: prediction.uncertain.length,
    measuredShare,
    newWordsCount,
    reencuentrosCount: reencounterLemmas.size,
    reencuentrosPonderados: [...reencounterLemmas.values()].reduce((sum, n) => sum + n, 0),
  };
}

// ---------- Nivel único por idioma ----------
//
// El nivel visible (Cuenta, Camino, Explora) y la preparación salen del
// mismo umbral zipf que decide las marcas: θ = 4 − umbral (P(conoce) = 0.5
// donde zipf = umbral, la escala de betaFromZipf). Así hay una sola fuente,
// por cuenta y sincronizada; θ en localStorage ya no se lee para esto.
export function levelThetaOf(threshold: number): number {
  return 4 - threshold;
}

const SEEDED_LEVEL_THRESHOLD_KEY = "lecta:seeded_level_threshold:v1";

function readSeededThreshold(language: string): number | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(SEEDED_LEVEL_THRESHOLD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const norm = coverageLanguageOf(language);
    const val = parsed?.[norm];
    return typeof val === "number" && Number.isFinite(val) && val >= 1.0 && val <= 4.5
      ? val
      : null;
  } catch {
    return null;
  }
}

// Punto de partida sin evidencia: respeta la semilla de /nivel (?nivel=)
// si el lector llegó desde ahí; si no, nativo 2.0 y segunda lengua 3.0.
export function baseThresholdFor(language: string): number {
  const seeded = readSeededThreshold(language);
  if (seeded !== null) return seeded;
  return readerProfileFor(loadNativeLanguage(), coverageLanguageOf(language)) === "native"
    ? DEFAULT_THRESHOLD_NATIVE
    : DEFAULT_THRESHOLD_LEARNER;
}

// Nivel de partida sin evidencia: el umbral base del lector (nativo 2.0,
// segunda lengua 3.0, o la semilla de /nivel), el mismo que usa estimateProfile.
export function defaultLevelTheta(language: string): number {
  return levelThetaOf(baseThresholdFor(language));
}
