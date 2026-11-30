// Tipos, umbrales y etiquetas puras de cobertura sin arrastrar knowledge/lexicon.

export type BookCoverage = {
  // 0–100 redondeado: fracción del libro que el lector ya conoce o
  // tiene guardada (predicted + missing + uncertain = lo que falta).
  percent: number;
  total: number; // formas únicas analizadas
  missing: number; // sin ficha en el catálogo
  uncertain: number; // con ficha pero sin medición ni evidencia
  // 0–1: fracción de las formas que el catálogo sí pudo medir (ficha
  // con frecuencia o evidencia propia). Debajo de COVERAGE_MEASURED_MIN
  // el porcentaje no se sostiene — «sin ficha» no es «no la conoce» —
  // y la UI muestra COVERAGE_UNMEASURED_LABEL en lugar del número.
  measuredShare: number;
  newWordsCount?: number; // nuevas palabras útiles que aportaría al cuaderno
  // Formas del libro que el lector ya tiene en su Cuaderno: la promesa
  // de «reencuentro» al elegir la siguiente lectura.
  reencuentrosCount?: number;
  reencuentrosPonderados?: number;
};

// Bajo esta fracción el número de cobertura no es confiable: casi
// todas las formas quedaron «sin medir» y un porcentaje pintaría una
// certeza falsa (un libro en inglés sin catálogo marcaría «0 %
// conocido» como si el lector no conociera nada).
export const COVERAGE_MEASURED_MIN = 0.6;
export const COVERAGE_UNMEASURED_LABEL = "Vocabulario aún sin medir";

export function coverageIsReliable(
  coverage: Pick<BookCoverage, "measuredShare">,
): boolean {
  return coverage.measuredShare >= COVERAGE_MEASURED_MIN;
}

// Escala única de afinidad: la estantería, Explora y la vista previa
// leen los mismos umbrales y los mismos textos. «Lectura fluida» desde
// el 95 %, «Reto a tu medida» del 86 al 94 % y «Con apoyo» por debajo.
export const COVERAGE_FLUID_MIN = 95;
export const COVERAGE_IDEAL_MIN = 86;

export type CoverageConfidence = "low" | "mid" | "high";

// Orden de recomendación: los libros en zona fluida o ideal (≥ 86 %)
// van antes que los que piden más apoyo; dentro de esa zona gana el
// que repite más palabras del Cuaderno del lector, y a empate manda el
// mayor porcentaje de cobertura.
export function compareBookCoverages(a: BookCoverage, b: BookCoverage): number {
  // Los libros que el catálogo sí pudo medir van antes que los que
  // aún no tienen porcentaje confiable.
  const aOk = coverageIsReliable(a) ? 1 : 0;
  const bOk = coverageIsReliable(b) ? 1 : 0;
  if (aOk !== bOk) return bOk - aOk;
  const aInZone = a.percent >= COVERAGE_IDEAL_MIN ? 1 : 0;
  const bInZone = b.percent >= COVERAGE_IDEAL_MIN ? 1 : 0;
  if (aInZone !== bInZone) return bInZone - aInZone;
  if (aInZone === 1) {
    const aRe = a.reencuentrosPonderados ?? a.reencuentrosCount ?? 0;
    const bRe = b.reencuentrosPonderados ?? b.reencuentrosCount ?? 0;
    if (aRe !== bRe) return bRe - aRe;
  }
  return b.percent - a.percent;
}

export type AffinityTier = "fluida" | "reto" | "apoyo";

export type CoverageAffinity = {
  tier: AffinityTier;
  // Corto a propósito: cabe en la insignia de la portada.
  label: string;
  // Una línea para el título (tooltip); sin prometer «sin esfuerzo».
  description: string;
};

const AFFINITY: Record<AffinityTier, CoverageAffinity> = {
  fluida: {
    tier: "fluida",
    label: "Lectura fluida",
    description: "Conoces casi todas sus palabras: pocas pausas para consultar",
  },
  reto: {
    tier: "reto",
    label: "Reto a tu medida",
    description: "Algunas palabras nuevas por página, a tu medida",
  },
  apoyo: {
    tier: "apoyo",
    label: "Con apoyo",
    description: "Muchas palabras nuevas: la ficha y la preparación te acompañan",
  },
};

export function affinityTierOf(percent: number): AffinityTier {
  if (percent >= COVERAGE_FLUID_MIN) return "fluida";
  if (percent >= COVERAGE_IDEAL_MIN) return "reto";
  return "apoyo";
}

// La etiqueta sale siempre del número que se muestra. Con confianza
// baja el número se ve solo (o como estimación): null en vez de una
// etiqueta que el perfil aún no sostiene.
export function coverageAffinity(
  percent: number,
  confidence: CoverageConfidence = "mid",
): CoverageAffinity | null {
  if (confidence === "low") return null;
  return AFFINITY[affinityTierOf(percent)];
}

// Misma escala sin número (dificultad estimada del libro).
export function affinityOfTier(tier: AffinityTier): CoverageAffinity {
  return AFFINITY[tier];
}

export const COVERAGE_ESTIMATE_LABEL = "Estimación";

export function affinityBadgeLabel(percent: number): string {
  return AFFINITY[affinityTierOf(percent)].label;
}

export function coverageLabel(percent: number, confidence: CoverageConfidence) {
  return coverageAffinity(percent, confidence)?.label ?? null;
}

// Cobertura medida junto con la confianza del perfil que la midió: la
// estantería se la pasa a Explora para que la misma obra diga lo mismo.
export type RatedCoverage = BookCoverage & { confidence: CoverageConfidence };
