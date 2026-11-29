// Predicción de fluidez (Lecta+, F17): GET /api/fluency-forecast?lang=es|en.
// Lee solo fechas de palabras consolidadas (`lecta_user_words`); sin IA ni
// texto de libros. Cálculo puro en src/shared/fluency-forecast.ts.
import { Hono } from "hono";
import { isMissingTableError, withClient, type WorkerEnv } from "./db";
import { requireLectaPlus, type PlanVariables } from "./plan-middleware";
import { buildFluencyForecast } from "../shared/fluency-forecast";

// Corte «asentada» de fsrsStage (src/shared/admin-insights.ts).
const SETTLED_STABILITY_DAYS = 21;

export const fluencyForecast = new Hono<{ Bindings: WorkerEnv; Variables: PlanVariables }>();

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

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
        // Su fecha sigue siendo la del guardado.
        rows = (
          await client.query(
            `SELECT language, saved_at, lemma, form FROM lecta_user_words
              WHERE user_id = $1 AND deleted = false
                AND COALESCE((card->>'stability')::FLOAT8, 0) >= $2
              ORDER BY saved_at DESC, language ASC
              LIMIT 20000`,
            [userId, SETTLED_STABILITY_DAYS],
          )
        ).rows;
      } catch (err) {
        if (!isMissingTableError(err)) throw err;
      }
      // Una palabra por lema (y la fecha de su primera forma): la curva de
      // cobertura es por lemas y contar «cascada» y «cascadas» por separado
      // sobreestimaba el avance.
      const firstByLemma = new Map<string, { lang: string; at: number }>();
      rows.forEach((r, i) => {
        const lang = String(r.language ?? "").slice(0, 2).toLowerCase();
        const at = Number(r.saved_at);
        if (!lang || !Number.isFinite(at)) return;
        const head = String(r.lemma || r.form || "").trim().toLowerCase();
        const key = head ? `${lang}:${head}` : `${lang}:#${i}`;
        const prev = firstByLemma.get(key);
        if (!prev || at < prev.at) firstByLemma.set(key, { lang, at });
      });
      const byLang = new Map<string, number[]>();
      for (const { lang, at } of firstByLemma.values()) {
        const list = byLang.get(lang) ?? [];
        list.push(at);
        byLang.set(lang, list);
      }
      // Sin `lang` válido: el idioma con más palabras consolidadas.
      const lang =
        requested && /^[a-z]{2}$/.test(requested)
          ? requested
          : ([...byLang.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? "es");
      return { lang, forecast: buildFluencyForecast({ now, consolidatedAt: byLang.get(lang) ?? [] }) };
    });
    if (!result) return c.json({ error: "El almacenamiento no está configurado." }, 503);
    c.header("Cache-Control", "no-store");
    return c.json(result);
  } catch {
    return c.json({ error: "Servicio temporalmente no disponible" }, 503);
  }
});
