import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { WorkerEnv } from "./db";
import { coach, coachCacheKey, isoWeekKey, readCachedCoach, weekBucket } from "./coach";
import { buildCoachPrompt, coachClaimsMatch, deterministicCoachFallback, COACH_PROMPT_VERSION } from "./ai";

const getSessionMock = vi.hoisted(() => vi.fn());
const loadUserPlanMock = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn());
const consumeMock = vi.hoisted(() => vi.fn());
const callMock = vi.hoisted(() => vi.fn());

vi.mock("./session", () => ({ getSession: (...a: unknown[]) => getSessionMock(...a) }));
vi.mock("./plan-store", () => ({ loadUserPlan: (...a: unknown[]) => loadUserPlanMock(...a) }));
vi.mock("./rate-limit", () => ({
  consumeRateUnits: (...a: unknown[]) => consumeMock(...a),
  refundRateUnits: vi.fn(async () => undefined),
}));
vi.mock("./ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ai")>()),
  callDeepSeek: (...a: unknown[]) => callMock(...a),
  logAiCall: vi.fn(),
}));
vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  withClient: async (_env: unknown, run: (c: { query: typeof queryMock }) => Promise<unknown>) =>
    run({ query: queryMock }),
}));

function makeEnv() {
  const store = new Map<string, string>();
  const BOOKS = {
    get: vi.fn(async (k: string) => (store.has(k) ? { json: async () => JSON.parse(store.get(k)!) } : null)),
    put: vi.fn(async (k: string, v: string) => void store.set(k, v)),
  };
  return { BOOKS } as unknown as WorkerEnv;
}

const app = () => {
  const a = new Hono<{ Bindings: WorkerEnv }>();
  a.route("/", coach);
  return a;
};

beforeEach(() => {
  getSessionMock.mockReset().mockResolvedValue({ user: { id: "u1" } });
  loadUserPlanMock.mockReset().mockResolvedValue({ plan: "lecta_plus", degraded: false });
  queryMock.mockReset().mockResolvedValue({ rows: [{ days: "3", ms: "1800000", n: "4" }] });
  consumeMock.mockReset().mockResolvedValue(true);
  callMock.mockReset().mockResolvedValue({
    ok: true,
    content: JSON.stringify({ coach: "Leíste tres días esta semana; sigue con diez minutos diarios." }),
    finishReason: "stop",
  });
});

describe("GET /api/coach/weekly", () => {
  it("free: 402 y no llama a la IA", async () => {
    loadUserPlanMock.mockResolvedValue({ plan: "free", degraded: false });
    const res = await app().request("/api/coach/weekly", {}, makeEnv());
    expect(res.status).toBe(402);
    expect(callMock).not.toHaveBeenCalled();
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("plus: una llamada IA por semana; la segunda va a caché", async () => {
    const env = makeEnv();
    const first = await app().request("/api/coach/weekly", {}, env);
    expect(first.status).toBe(200);
    expect(((await first.json()) as { source: string }).source).toBe("ai");
    const second = await app().request("/api/coach/weekly", {}, env);
    expect(((await second.json()) as { text: string }).text).toContain("tres días");
    expect(callMock).toHaveBeenCalledTimes(1);
    expect(consumeMock).toHaveBeenCalledWith(env, "u1", 1, 1, "coach", expect.any(Number));
  });

  it("IA falla: respaldo determinista, sin guardar", async () => {
    callMock.mockResolvedValue({ ok: false, reason: "api-error", status: 500, attempts: 1 });
    const env = makeEnv();
    const res = await app().request("/api/coach/weekly", {}, env);
    expect(((await res.json()) as { source: string }).source).toBe("fallback");
    expect(env.BOOKS!.put).not.toHaveBeenCalled();
  });

  it("cuota semanal gastada sin caché: 429", async () => {
    consumeMock.mockResolvedValue(false);
    const res = await app().request("/api/coach/weekly", {}, makeEnv());
    expect(res.status).toBe(429);
    expect(callMock).not.toHaveBeenCalled();
  });
});

describe("coach: cuota, caché y JSON inválido", () => {
  it("el bucket semanal es la hora del lunes UTC: sobrevive a la limpieza de 30 días", () => {
    const now = Date.UTC(2026, 10, 25, 15); // miércoles
    expect(weekBucket(now)).toBe(Date.UTC(2026, 10, 23) / 3_600_000);
    expect(weekBucket(now)).toBeGreaterThan(Math.floor((now - 30 * 86_400_000) / 3_600_000));
  });

  it("lee la semana anterior (el cron del lunes)", async () => {
    const env = makeEnv();
    const monday = Date.UTC(2026, 10, 30, 5);
    const prev = isoWeekKey(monday - 7 * 86_400_000);
    await env.BOOKS!.put(coachCacheKey("u1", prev), JSON.stringify({ text: "semana pasada", source: "ai", createdAt: 1, promptVersion: COACH_PROMPT_VERSION }));
    expect(await readCachedCoach(env, "u1", monday)).toBeNull();
    expect((await readCachedCoach(env, "u1", monday - 7 * 86_400_000))?.text).toBe("semana pasada");
  });

  it("IA responde con JSON inválido: no devuelve cuota diaria y guarda respaldo con TTL", async () => {
    callMock.mockResolvedValue({ ok: true, content: "no es json", finishReason: "stop" });
    const env = makeEnv();
    const refund = vi.fn(async () => undefined);
    const rate = await import("./rate-limit");
    const spy = vi.spyOn(rate, "refundRateUnits").mockImplementation(refund);
    const res = await app().request("/api/coach/weekly", {}, env);
    expect(((await res.json()) as { source: string }).source).toBe("fallback");
    expect(env.BOOKS!.put).toHaveBeenCalledTimes(1);
    // solo se devuelve la unidad semanal, nunca la diaria
    for (const call of refund.mock.calls as unknown[][]) expect(call[3]).toBe("coach");
    // segunda petición: sirve el respaldo, sin otra llamada a la IA
    await app().request("/api/coach/weekly", {}, env);
    expect(callMock).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe("coach: textos de IA guardados con otro prompt", () => {
  const now = Date.UTC(2026, 10, 25, 15);
  const key = coachCacheKey("u1", isoWeekKey(now));
  // Texto real de producción (2026-11-30) generado antes de validar cifras.
  const fake =
    "¡Siete días seguidos leyendo Alma vasca! Mantener el hábito diario es lo más difícil y lo has logrado.";

  it("sin versión y con cifras falsas: respaldo determinista guardado toda la semana, sin IA ni cuota", async () => {
    const env = makeEnv();
    await env.BOOKS!.put(key, JSON.stringify({ text: fake, source: "ai", createdAt: now - 3_600_000 }));
    const first = await readCachedCoach(env, "u1", now);
    expect(first?.source).toBe("fallback");
    expect(first?.text).not.toMatch(/seguidos/);
    const saved = JSON.parse(String((env.BOOKS!.put as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1]));
    expect(saved).toMatchObject({ source: "fallback", promptVersion: COACH_PROMPT_VERSION, keep: true });
    // Pasado el TTL de los respaldos sigue sirviéndose (la cuota semanal ya se gastó).
    queryMock.mockClear();
    const later = await readCachedCoach(env, "u1", now + 2 * COACH_HOUR);
    expect(later?.source).toBe("fallback");
    expect(queryMock).not.toHaveBeenCalled();
    expect(callMock).not.toHaveBeenCalled();
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("la ruta tampoco sirve el texto falso", async () => {
    const env = makeEnv();
    await env.BOOKS!.put(
      coachCacheKey("u1", isoWeekKey(Date.now())),
      JSON.stringify({ text: fake, source: "ai", createdAt: Date.now() - 60_000, promptVersion: "coach-v1" }),
    );
    const res = await app().request("/api/coach/weekly", {}, env);
    const body = (await res.json()) as { source: string; text: string };
    expect(body.source).toBe("fallback");
    expect(body.text).not.toMatch(/seguidos/);
    expect(callMock).not.toHaveBeenCalled();
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("sin versión pero con cifras que cuadran: se queda como IA y se guarda con la versión vigente", async () => {
    const env = makeEnv();
    const ok = "Leíste tres días; guardaste 4 palabras nuevas. Sigue así.";
    await env.BOOKS!.put(key, JSON.stringify({ text: ok, source: "ai", createdAt: now - 3_600_000 }));
    expect(await readCachedCoach(env, "u1", now)).toEqual({ text: ok, source: "ai", week: isoWeekKey(now) });
    queryMock.mockClear();
    expect((await readCachedCoach(env, "u1", now))?.text).toBe(ok);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("la base falla al revalidar: null (el correo omite el coach)", async () => {
    const env = makeEnv();
    await env.BOOKS!.put(key, JSON.stringify({ text: fake, source: "ai", createdAt: now - 3_600_000 }));
    queryMock.mockRejectedValue(new Error("db caída"));
    expect(await readCachedCoach(env, "u1", now)).toBeNull();
  });
});

const COACH_HOUR = 3_600_000;

describe("prompt del coach", () => {
  it("solo cifras y título: sin texto de pasaje", () => {
    const p = buildCoachPrompt({ daysRead: 3, minutes: 30, newWords: 4, reviews: 9, overdue: 2, currentBook: "Marianela" });
    expect(p).toContain("Días distintos con lectura en los últimos 7 (no necesariamente seguidos): 3");
    expect(p).toContain("Repasos hechos en toda la semana: 9");
    expect(p).toContain("Libro actual: Marianela");
    expect(p).not.toMatch(/pasaje|passage/i);
  });
  it("rechaza cifras inventadas, rachas y promedios por día", () => {
    const input = { daysRead: 5, minutes: 13, newWords: 4, reviews: 4, overdue: 0, currentBook: "Alma vasca" };
    // Texto real generado en producción (2026-11-30) con estas cifras.
    expect(
      coachClaimsMatch(
        "¡Siete días seguidos leyendo Alma vasca! Mantener el hábito diario es lo más difícil y lo has logrado, con 4 palabras nuevas guardadas y 4 repasos al día, sin pendientes vencidos.",
        input,
      ),
    ).toBe(false);
    expect(coachClaimsMatch("Leíste 7 días esta semana.", input)).toBe(false);
    expect(coachClaimsMatch("Hiciste 4 repasos al día.", input)).toBe(false);
    expect(coachClaimsMatch("Llevas una racha estupenda.", input)).toBe(false);
    expect(
      coachClaimsMatch(
        "Leíste cinco días y guardaste 4 palabras nuevas con 4 repasos. Prueba a sumar diez minutos diarios.",
        input,
      ),
    ).toBe(true);
  });

  it("una respuesta con cifras que no cuadran se sirve como respaldo", async () => {
    callMock.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ coach: "¡Siete días seguidos leyendo! Gran semana con tus repasos." }),
      finishReason: "stop",
    });
    const res = await app().request("/api/coach/weekly", {}, makeEnv());
    const body = (await res.json()) as { source: string; text: string };
    expect(body.source).toBe("fallback");
    expect(body.text).not.toMatch(/seguidos/);
  });

  it("cuenta días con división entera en día de CDMX", async () => {
    await app().request("/api/coach/weekly", {}, makeEnv());
    const sql = queryMock.mock.calls.map((c) => String(c[0])).find((s) => s.includes("lecta_user_activity")) ?? "";
    expect(sql).toContain("(started_at - 21600000) // 86400000");
    expect(sql).not.toMatch(/started_at\s*\/\s*86400000/);
  });

  it("descarta un texto viejo con «7 de 7 días» cuando el conteo real es 4", async () => {
    const now = Date.UTC(2026, 10, 30, 15);
    const env = makeEnv();
    const key = coachCacheKey("u1", isoWeekKey(now));
    queryMock.mockResolvedValue({ rows: [{ days: "4", ms: "1800000", n: "4" }] });
    await env.BOOKS!.put(key, JSON.stringify({ text: "Leíste 7 días esta semana, gran ritmo.", source: "ai", createdAt: now - 3_600_000, promptVersion: "coach-v2" }));
    const r = await readCachedCoach(env, "u1", now);
    expect(r?.source).toBe("fallback");
    expect(r?.text).toContain("4 de 7 días");
    const env2 = makeEnv();
    await env2.BOOKS!.put(key, JSON.stringify({ text: "Leíste 7 de 7 días (30 min) y guardaste 4 palabras nuevas.", source: "fallback", createdAt: now - 3_600_000, keep: true, promptVersion: "coach-v2" }));
    expect((await readCachedCoach(env2, "u1", now))?.text).toContain("4 de 7 días");
  });

  it("respaldo con singular correcto, sin culpa ni deuda de palabras vencidas", () => {
    const base = { daysRead: 2, minutes: 10, newWords: 1, reviews: 0, overdue: 12, currentBook: null };
    const t = deterministicCoachFallback(base);
    expect(t).toContain("1 palabra nueva.");
    expect(t).not.toMatch(/vencid|repásalas primero|atrasad/i);
    expect(deterministicCoachFallback({ ...base, newWords: 2, overdue: 3 })).toContain("2 palabras nuevas");
  });

  it("respaldo y prompt incluyen hitos cualitativos (palabras asentadas y libros avanzados)", () => {
    const input = {
      daysRead: 3,
      minutes: 45,
      newWords: 4,
      reviews: 6,
      overdue: 8,
      currentBook: "Marianela",
      settledWords: ["sosiego", "perenne"],
      booksAdvanced: [{ title: "Marianela", progress: 72 }],
    };
    const prompt = buildCoachPrompt(input);
    expect(prompt).toContain("Palabras recién asentadas esta semana (2): sosiego, perenne");
    expect(prompt).toContain("Libros con avance esta semana: Marianela (72%)");
    expect(prompt).not.toMatch(/vencid/i);
    expect(coachClaimsMatch("Leíste 3 días y asentaste 2 palabras nuevas.", input)).toBe(true);

    const fb = deterministicCoachFallback(input);
    expect(fb).toContain("«sosiego»");
    expect(fb).toContain("«perenne»");
    expect(fb).not.toMatch(/vencid|repásalas primero/i);

    const fbBook = deterministicCoachFallback({ ...input, settledWords: [] });
    expect(fbBook).toContain("«Marianela»");
    expect(fbBook).not.toMatch(/vencid/i);

    const fbPause = deterministicCoachFallback({
      daysRead: 0,
      minutes: 0,
      newWords: 0,
      reviews: 0,
      overdue: 10,
      currentBook: "Marianela",
    });
    expect(fbPause).toContain("«Marianela»");
    expect(fbPause).not.toMatch(/no leíste|vencid/i);
  });

  it("semana ISO", () => {
    expect(isoWeekKey(Date.UTC(2026, 10, 25))).toBe("2026-W48");
  });
});
