// Predicción de fluidez (Lecta+, F17). Cálculo puro: lo usa el worker con datos
// de la base y las pruebas sin red. Sin IA. Nunca inventa una fecha: sin ritmo
// medido devuelve «no-data».

export const FLUENCY_TARGET_COVERAGE = 0.95;
/** Más allá de esto no se promete fecha: «más de 5 años». */
export const FLUENCY_MAX_WEEKS = 52 * 5;
/** Semanas que se miran hacia atrás para medir el ritmo. */
export const FLUENCY_WINDOW_WEEKS = 8;
/** Mínimos para hablar de ritmo: palabras en total y en las últimas 4 semanas. */
export const FLUENCY_MIN_TOTAL = 30;
export const FLUENCY_MIN_RECENT = 8;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Cobertura aproximada del texto corrido según lemas conocidos (cifras de
 * orden de magnitud de la literatura de cobertura léxica, Nation y otros; es
 * un modelo, no una medición del libro concreto). Interpolación lineal en ln(n).
 */
const COVERAGE_CURVE: ReadonlyArray<readonly [number, number]> = [
  [100, 0.5],
  [500, 0.72],
  [1000, 0.8],
  [2000, 0.87],
  [3000, 0.91],
  [4500, 0.95],
  [6500, 0.97],
  [9000, 0.98],
  [20000, 0.995],
];

export function coverageForVocab(words: number): number {
  const first = COVERAGE_CURVE[0];
  const last = COVERAGE_CURVE[COVERAGE_CURVE.length - 1];
  if (!Number.isFinite(words) || words <= 0) return 0;
  if (words <= first[0]) return first[1] * (words / first[0]);
  if (words >= last[0]) return last[1];
  for (let i = 1; i < COVERAGE_CURVE.length; i++) {
    const [n1, c1] = COVERAGE_CURVE[i];
    if (words <= n1) {
      const [n0, c0] = COVERAGE_CURVE[i - 1];
      const t = (Math.log(words) - Math.log(n0)) / (Math.log(n1) - Math.log(n0));
      return c0 + t * (c1 - c0);
    }
  }
  return last[1];
}

/** Lemas necesarios para alcanzar `coverage` (inversa de `coverageForVocab`). */
export function vocabForCoverage(coverage: number): number {
  const first = COVERAGE_CURVE[0];
  const last = COVERAGE_CURVE[COVERAGE_CURVE.length - 1];
  if (coverage <= first[1]) return Math.round((coverage / first[1]) * first[0]);
  if (coverage >= last[1]) return last[0];
  for (let i = 1; i < COVERAGE_CURVE.length; i++) {
    const [n1, c1] = COVERAGE_CURVE[i];
    if (coverage <= c1) {
      const [n0, c0] = COVERAGE_CURVE[i - 1];
      const t = (coverage - c0) / (c1 - c0);
      return Math.round(Math.exp(Math.log(n0) + t * (Math.log(n1) - Math.log(n0))));
    }
  }
  return last[0];
}

/**
 * Estima el vocabulario base previo del lector a partir de su evidencia en
 * `lecta_user_knowledge` (palabras declaradas o calibradas como conocidas),
 * para no asumir que solo conoce las tarjetas guardadas en su Herbario.
 */
export function estimateBaseVocab(knownCount: number, unknownCount = 0): number {
  const known = Number.isFinite(knownCount) && knownCount > 0 ? Math.floor(knownCount) : 0;
  const unknown = Number.isFinite(unknownCount) && unknownCount > 0 ? Math.floor(unknownCount) : 0;
  if (known === 0) return 0;
  const total = known + unknown;
  const ratio = known / total;
  // Escala conservadora: con ≥12 señales declaradas, la proporción conocida
  // proyecta hasta 2 500 lemas de base; si hay más lemas declarados directos, manda el conteo.
  const weight = Math.min(1, total / 12);
  const extrapolated = Math.round(ratio * 2500 * weight);
  return Math.max(known, extrapolated);
}

export interface FluencyMilestone {
  /** Meta de palabras consolidadas en el Herbario para el siguiente peldaño. */
  targetConsolidated: number;
  /** Palabras que faltan para alcanzar este peldaño. */
  remaining: number;
  /** Etiqueta breve y realista del peldaño (sin jerga psicométrica). */
  label: string;
  /** Fecha estimada (ms) al ritmo actual, o null si excede el horizonte. */
  at: number | null;
  /** Semanas estimadas redondeadas hacia arriba, o null si excede el horizonte. */
  weeks: number | null;
}

const CONSOLIDATED_MILESTONES: ReadonlyArray<{ target: number; label: string }> = [
  { target: 50, label: "un relato corto con soltura" },
  { target: 100, label: "una novela breve con menos pausas" },
  { target: 200, label: "un clásico entero con fluidez" },
  { target: 350, label: "varios libros seguidos sin frenar" },
  { target: 500, label: "un salto notable en literatura extensa" },
  { target: 750, label: "vocabulario literario sólido" },
  { target: 1000, label: "dominio amplio en lecturas exigentes" },
];

export function nextConsolidatedMilestone(
  consolidated: number,
  weeklyRate: number,
  now: number,
): FluencyMilestone {
  const next =
    CONSOLIDATED_MILESTONES.find((m) => m.target > consolidated) ??
    (() => {
      const target = Math.ceil((consolidated + 1) / 250) * 250;
      return { target, label: "un nuevo tramo en tu Herbario" };
    })();
  const remaining = Math.max(1, next.target - consolidated);
  const rawWeeks = weeklyRate > 0 ? remaining / weeklyRate : Infinity;
  const at = stampAfter(now, rawWeeks);
  const weeks = at !== null ? Math.max(1, Math.ceil(rawWeeks)) : null;
  return {
    targetConsolidated: next.target,
    remaining,
    label: next.label,
    at,
    weeks,
  };
}

export interface FluencyForecastInput {
  now: number;
  /** Instante (ms) en que cada palabra del idioma quedó consolidada. */
  consolidatedAt: number[];
  /** Vocabulario base previo estimado del lector (p. ej. desde `lecta_user_knowledge`). */
  baseVocab?: number;
  targetCoverage?: number;
}

export type FluencyForecast =
  | { status: "no-data"; consolidated: number; baseVocab?: number; note: string }
  | {
      status: "reached" | "projection" | "far";
      consolidated: number;
      baseVocab?: number;
      estimatedVocab?: number;
      currentCoverage: number;
      targetCoverage: number;
      targetWords: number;
      /** Palabras consolidadas por semana (media de las últimas semanas activas). */
      weeklyRate: number;
      /** Fechas en ms; `null` = más de 5 años (o ritmo pesimista sin avance). */
      at: number | null;
      earliestAt: number | null;
      latestAt: number | null;
      /** Siguiente peldaño realista sobre palabras consolidadas. */
      nextMilestone?: FluencyMilestone;
      note: string;
    };

export const FLUENCY_NOTE = "Con tu ritmo actual";

function mean(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function stampAfter(now: number, weeks: number): number | null {
  if (!Number.isFinite(weeks) || weeks > FLUENCY_MAX_WEEKS) return null;
  return now + Math.ceil(weeks * WEEK_MS);
}

export function buildFluencyForecast(input: FluencyForecastInput): FluencyForecast {
  const { now } = input;
  const target = input.targetCoverage ?? FLUENCY_TARGET_COVERAGE;
  const baseVocab =
    typeof input.baseVocab === "number" && Number.isFinite(input.baseVocab) && input.baseVocab > 0
      ? Math.round(input.baseVocab)
      : 0;
  const stamps = input.consolidatedAt.filter((t) => Number.isFinite(t) && t <= now);
  const consolidated = stamps.length;
  const noData: FluencyForecast = {
    status: "no-data",
    consolidated,
    baseVocab,
    note:
      consolidated > 0
        ? `Llevas ${consolidated} ${consolidated === 1 ? "palabra consolidada" : "palabras consolidadas"}. Sigue leyendo y repasando unas semanas y aquí verás tu siguiente peldaño.`
        : "Aún sin datos: guarda y repasa palabras unas semanas y aquí aparece tu siguiente peldaño.",
  };

  // Ritmo: cubetas de 7 días hacia atrás desde ahora.
  const buckets = new Array<number>(FLUENCY_WINDOW_WEEKS).fill(0);
  for (const t of stamps) {
    const idx = Math.floor((now - t) / WEEK_MS);
    if (idx >= 0 && idx < FLUENCY_WINDOW_WEEKS) buckets[idx] += 1;
  }
  const recent = buckets.slice(0, 4).reduce((a, b) => a + b, 0);
  const activeWeeks = buckets.filter((n) => n > 0).length;
  if (consolidated < FLUENCY_MIN_TOTAL || recent < FLUENCY_MIN_RECENT || activeWeeks < 2) return noData;

  // La serie arranca en la semana activa más antigua: las semanas previas al
  // primer uso no cuentan como ritmo cero.
  const oldestActive = buckets.reduce((acc, n, i) => (n > 0 ? i : acc), 0);
  const series = buckets.slice(0, oldestActive + 1);
  const weeklyRate = mean(series);
  const sorted = [...series].sort((a, b) => a - b);
  const half = Math.max(1, Math.floor(sorted.length / 2));
  const lowRate = mean(sorted.slice(0, half));
  const highRate = Math.max(weeklyRate, mean(sorted.slice(sorted.length - half)));

  const estimatedVocab = consolidated + baseVocab;
  const targetWords = vocabForCoverage(target);
  const currentCoverage = coverageForVocab(estimatedVocab);
  const nextMilestone = nextConsolidatedMilestone(consolidated, weeklyRate, now);
  const base = {
    consolidated,
    baseVocab,
    estimatedVocab,
    currentCoverage,
    targetCoverage: target,
    targetWords,
    weeklyRate,
    nextMilestone,
    note: FLUENCY_NOTE,
  };
  const remaining = targetWords - estimatedVocab;
  if (remaining <= 0) {
    return { status: "reached", ...base, at: now, earliestAt: now, latestAt: now };
  }
  const weeksAt = (rate: number) => (rate > 0 ? remaining / rate : Infinity);
  const at = stampAfter(now, weeksAt(weeklyRate));
  return {
    status: at === null ? "far" : "projection",
    ...base,
    at,
    earliestAt: stampAfter(now, weeksAt(highRate)),
    latestAt: stampAfter(now, weeksAt(lowRate)),
  };
}
