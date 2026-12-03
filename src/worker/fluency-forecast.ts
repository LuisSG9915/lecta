// Predicción de fluidez (Lecta+, F17): GET /api/fluency-forecast?lang=es|en.
// Lee fechas reales de consolidación (`lecta_user_words`) y evidencia declarada
// (`lecta_user_knowledge`); sin IA ni texto de libros. Cálculo puro en
// src/shared/fluency-forecast.ts.
import { Hono } from "hono";
import { isMissingTableError, withClient, type WorkerEnv } from "./db";
import { requireLectaPlus, type PlanVariables } from "./plan-middleware";
import { buildFluencyForecast, estimateBaseVocab } from "../shared/fluency-forecast";

// Corte «asentada» de fsrsStage (src/shared/admin-insights.ts).
const SETTLED_STABILITY_DAYS = 21;

export const fluencyForecast = new Hono<{ Bindings: WorkerEnv; Variables: PlanVariables }>();

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * Resuelve cuándo quedó consolidada la palabra: prioriza el último repaso
 * FSRS (`card->>'last_review'`), luego `updated_at`, y cae a `saved_at` solo
 * cuando faltan ambos. Evita falsos `no-data` para palabras guardadas meses
 * atrás pero consolidadas recientemente.
 */
export function resolveConsolidatedAt(row: Record<string, unknown>): number | null {
  if (typeof row.last_review === "string" && row.last_review.trim()) {
    const parsed = Date.parse(row.last_review);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const updated = Number(row.updated_at);
  if (Number.isFinite(updated) && updated > 0) return updated;
  const saved = Number(row.saved_at);
  if (Number.isFinite(saved) && saved > 0) return saved;
  return null;
}

fluencyForecast.get("/api/fluency-forecast", requireLectaPlus, async (c) => {
  const userId = c.get("session").user.id;
  const requested = (c.req.query("lang") ?? "").trim().slice(0, 2).toLowerCase();
  const now = Date.now();
  try {
    const result = await withClient(c.env, async (raw) => {
      const client = raw as unknown as Queryable;
      let rows: Record<string, unknown>[] = [];
      try {
        // Consolidada = estabilidad FSRS de al menos 21 días (el corte
        // «asentada» de fsrsStage). Un solo repaso, aunque fallado, no basta.
        // Tomamos la fecha real de repaso/actualización para medir el ritmo reciente.
        rows = (
          await client.query(
            `SELECT language, saved_at, updated_at, card->>'last_review' AS last_review, lemma, form
               FROM lecta_user_words
              WHERE user_id = $1 AND deleted = false
                AND COALESCE((card->>'stability')::FLOAT8, 0) >= $2
              ORDER BY updated_at DESC, saved_at DESC, language ASC
              LIMIT 20000`,
            [userId, SETTLED_STABILITY_DAYS],
          )
        ).rows;
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
      }

      // Vocabulario base previo desde `lecta_user_knowledge` (palabras
      // declaradas/calibradas conocidas) para no asumir que solo conoce
      // sus N tarjetas guardadas.
      const baseVocabByLang = new Map<string, number>();
      try {
        const knowRows = (
          await client.query(
            `SELECT language,
                    SUM(CASE WHEN known THEN 1 ELSE 0 END)::INT8 AS known_count,
                    SUM(CASE WHEN NOT known THEN 1 ELSE 0 END)::INT8 AS unknown_count
               FROM lecta_user_knowledge
              WHERE user_id = $1 AND deleted = false
              GROUP BY language`,
            [userId],
          )
        ).rows;
        for (const kr of knowRows) {
          const lang = String(kr.language ?? "").slice(0, 2).toLowerCase();
          const knownCount = Number(kr.known_count);
          const unknownCount = Number(kr.unknown_count);
          if (!lang || !Number.isFinite(knownCount) || knownCount <= 0) continue;
          baseVocabByLang.set(
            lang,
            estimateBaseVocab(knownCount, Number.isFinite(unknownCount) ? unknownCount : 0),
          );
        }
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
      }

      // Una palabra por lema (y la fecha de consolidación más reciente de sus
      // formas): la curva y los peldaños son por lemas y contar «cascada» y
      // «cascadas» por separado sobreestimaría el avance.
      const byLemma = new Map<string, { lang: string; at: number }>();
      rows.forEach((r, i) => {
        const lang = String(r.language ?? "").slice(0, 2).toLowerCase();
        const at = resolveConsolidatedAt(r);
        if (!lang || at === null) return;
        const head = String(r.lemma || r.form || "").trim().toLowerCase();
        const key = head ? `${lang}:${head}` : `${lang}:#${i}`;
        const prev = byLemma.get(key);
        if (!prev || at > prev.at) byLemma.set(key, { lang, at });
      });
      const byLang = new Map<string, number[]>();
      for (const { lang, at } of byLemma.values()) {
        const list = byLang.get(lang) ?? [];
        list.push(at);
        byLang.set(lang, list);
      }
      // Sin `lang` válido: el idioma con más palabras consolidadas.
      const lang =
        requested && /^[a-z]{2}$/.test(requested)
          ? requested
          : ([...byLang.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? "es");
      return {
        lang,
        forecast: buildFluencyForecast({
          now,
          consolidatedAt: byLang.get(lang) ?? [],
          baseVocab: baseVocabByLang.get(lang) ?? 0,
        }),
      };
    });
    if (!result) return c.json({ error: "El almacenamiento no está configurado." }, 503);
    c.header("Cache-Control", "no-store");
    return c.json(result);
  } catch {
    return c.json({ error: "Servicio temporalmente no disponible" }, 503);
  }
});
