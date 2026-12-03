import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { WorkerEnv } from "./db";
import * as rateLimit from "./rate-limit";
import * as aiDaily from "./ai-daily";
import * as freeCourtesy from "./free-courtesy";

const loadUserPlanMock = vi.hoisted(() => vi.fn());
const getSessionMock = vi.hoisted(() => vi.fn());

vi.mock("./plan-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./plan-store")>()),
  loadUserPlan: loadUserPlanMock,
}));
vi.mock("./session", () => ({
  getSession: (...args: unknown[]) => getSessionMock(...args),
}));

import { aiRoutes } from "./ai-routes";

const testApp = new Hono<{ Bindings: WorkerEnv }>();
testApp.route("/", aiRoutes);

const env = {
  DEEPSEEK_API_KEY: "test-key",
  DATABASE_URL: "postgres://mock",
} as unknown as WorkerEnv;

let seq = 0;

function post(path: string, body: Record<string, unknown>) {
  return testApp.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    env,
  );
}

describe("ai-routes · reformulador bilingüe, micro-lectura en idioma del libro y logging IA", () => {
  const refundDaily = vi.fn(async () => undefined);
  let capturedBodies: Array<Record<string, unknown>>;
  let aiResponseContent: string;

  beforeEach(() => {
    seq += 1;
    capturedBodies = [];
    aiResponseContent = "";
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ user: { id: `u-plus-${seq}` }, session: {} });
    loadUserPlanMock.mockResolvedValue({
      plan: "lecta_plus",
      starterCoat: null,
      expiresAt: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      degraded: false,
    });
    vi.spyOn(rateLimit, "consumeRateUnitsAt").mockResolvedValue({
      ok: true,
      bucketHour: 100,
    });
    vi.spyOn(aiDaily, "guardDailyAi").mockResolvedValue({
      refund: refundDaily,
    });
    vi.spyOn(freeCourtesy, "consumeFreeAiCourtesy").mockResolvedValue(true);
    vi.spyOn(freeCourtesy, "refundFreeAiCourtesy").mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: { body?: string }) => {
        if (init?.body) capturedBodies.push(JSON.parse(init.body));
        return new Response(
          JSON.stringify({
            model: "deepseek-chat",
            choices: [{ message: { content: aiResponseContent }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 15, total_tokens: 25 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("POST /api/ai/evaluate-sentence pasa language/nativeLanguage y devuelve naturalVersion", async () => {
    aiResponseContent = JSON.stringify({
      isCorrect: true,
      score: 90,
      catReaction: "purring",
      feedback: "Se entiende con claridad; así suena aún más natural en inglés.",
      naturalVersion: "We lingered by the harbor until dusk.",
    });

    const res = await post("/api/ai/evaluate-sentence", {
      word: "linger",
      targetSense: "quedarse más tiempo",
      userSentence: `We linger in the harbor at sunset ${seq}.`,
      bookTitle: "Treasure Island",
      language: "en",
      nativeLanguage: "es",
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.naturalVersion).toBe("We lingered by the harbor until dusk.");
    expect(data.improvedVersion).toBe("We lingered by the harbor until dusk.");
    expect(capturedBodies).toHaveLength(1);
    const messages = capturedBodies[0]!.messages as Array<{ role: string; content: string }>;
    expect(messages[0]!.content).toContain("inglés");
    expect(messages[1]!.content).toContain("Idioma objetivo: en");
    expect(messages[1]!.content).toContain("Idioma de comentarios: es");
  });

  it("POST /api/ai/micro-story genera micro-escena en el idioma del libro (hasta 5 palabras)", async () => {
    aiResponseContent = JSON.stringify({
      title: "Dusk at the Harbor",
      story:
        "Under the pale [[lantern]], we [[linger]] near the [[harbor]] while the [[mist]] drifts over the quiet [[wharf]].",
      wordsUsed: ["lantern", "linger", "harbor", "mist", "wharf"],
    });

    const res = await post("/api/ai/micro-story", {
      words: [
        { word: "lantern", meaning: "farol" },
        { word: "linger", meaning: "demorarse" },
        { word: "harbor", meaning: "puerto" },
        { word: "mist", meaning: "niebla" },
        { word: "wharf", meaning: "muelle" },
        { word: "extra", meaning: "sobra" },
      ],
      language: "en",
      nativeLanguage: "es",
      bookTitle: `Treasure Island ${seq}`,
      styleHint: "Atmospheric",
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as { title: string; story: string; wordsUsed: string[]; language: string };
    expect(data.language).toBe("en");
    expect(data.wordsUsed).toHaveLength(5);
    const messages = capturedBodies[0]!.messages as Array<{ role: string; content: string }>;
    expect(messages[0]!.content).toContain("ENTIRELY IN ENGLISH");
    expect(messages[1]!.content).toContain("Treasure Island");
    expect(messages[1]!.content).toContain("wharf");
    expect(messages[1]!.content).not.toContain("extra");
  });

  it("POST /api/ai/translate registra logAiCall con operation 'translate'", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    aiResponseContent = "El viento soplaba desde el mar.";

    const res = await post("/api/ai/translate", {
      text: `The wind blew in from the sea ${seq}.`,
      from: "en",
      to: "es",
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ translation: "El viento soplaba desde el mar." });
    const logged = infoSpy.mock.calls
      .map((args) => {
        try {
          return JSON.parse(String(args[0])) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((entry) => entry?.event === "lecta.ai_call");
    expect(logged).toMatchObject({
      event: "lecta.ai_call",
      operation: "translate",
      outcome: "ok",
    });
  });

  it("POST /api/ai/page-recap registra logAiCall con operation 'page_recap'", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    aiResponseContent = JSON.stringify({
      bullets: ["Jim descubre el mapa en el cofre.", "Parten hacia la posada al anochecer."],
    });

    const res = await post("/api/ai/page-recap", {
      text: `Jim opened the sea chest and found the oilskin packet ${seq}.`,
      bookTitle: "Treasure Island",
      chapterTitle: "Chapter 4",
    });

    expect(res.status).toBe(200);
    const logged = infoSpy.mock.calls
      .map((args) => {
        try {
          return JSON.parse(String(args[0])) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((entry) => entry?.event === "lecta.ai_call");
    expect(logged).toMatchObject({
      event: "lecta.ai_call",
      operation: "page_recap",
      outcome: "ok",
    });
  });

  it("POST /api/ai/companion-note responde 200 determinista sin llamar a DeepSeek ni gastar cuota", async () => {
    const res = await post("/api/ai/companion-note", {
      catName: "Luna",
      bookTitle: "Pedro Páramo",
      masteredWord: "sosiego",
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as { title: string; note: string; signOff: string };
    expect(data.title).toBeTruthy();
    expect(data.note).toContain("sosiego");
    expect(data.signOff).toContain("Luna");
    expect(capturedBodies).toHaveLength(0);
    expect(rateLimit.consumeRateUnitsAt).not.toHaveBeenCalled();
    expect(aiDaily.guardDailyAi).not.toHaveBeenCalled();
  });

  it("POST /api/ai/chapter-question genera 3 matices, registra logAiCall y no escribe en R2 para libros privados", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const r2Put = vi.fn(async () => undefined);
    const r2Head = vi.fn(async () => null);
    const r2Get = vi.fn(async () => null);
    const envWithR2 = {
      ...env,
      BOOKS: { head: r2Head, get: r2Get, put: r2Put },
    } as unknown as WorkerEnv;
    const chapterText = `El marinero guardó el mapa bajo la tabla suelta del camarote ${seq}.`;
    aiResponseContent = JSON.stringify({
      question: "¿Por qué ocultó el mapa antes de bajar a tierra?",
      options: [
        {
          label: "Desconfiaba de la tripulación",
          reflection: "Esconder algo tan valioso habla de recelo hacia quienes lo rodean.",
          anchorQuote: "guardó el mapa bajo la tabla suelta",
        },
        {
          label: "Temía perderlo en el puerto",
          reflection: "A veces la cautela nace más del riesgo del camino que de sospecha.",
        },
        {
          label: "Quería ganar tiempo para pensar",
          reflection: "Guardar el mapa le da una pausa antes de decidir el rumbo.",
        },
      ],
    });

    const res = await testApp.request(
      "/api/ai/chapter-question",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: chapterText,
          bookTitle: "La isla",
          chapterTitle: "Capítulo 2",
          language: "es",
          nativeLanguage: "es",
          catalogId: "libro-privado-falso",
        }),
      },
      envWithR2,
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as { question: string; options: Array<{ label: string; reflection: string; anchorQuote?: string }> };
    expect(data.question).toContain("mapa");
    expect(data.options).toHaveLength(3);
    expect(data.options[0].anchorQuote).toContain("tabla suelta");
    expect(r2Head).toHaveBeenCalled();
    expect(r2Put).not.toHaveBeenCalled();
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0]!.max_tokens).toBeLessThanOrEqual(220);
    const logged = infoSpy.mock.calls
      .map((args) => {
        try {
          return JSON.parse(String(args[0])) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((entry) => entry?.event === "lecta.ai_call");
    expect(logged).toMatchObject({
      event: "lecta.ai_call",
      operation: "chapter_question",
      outcome: "ok",
    });
  });

  it("POST /api/ai/chapter-question cachea en R2 únicamente para libros públicos verificados y reembolsa en error", async () => {
    const r2Store = new Map<string, string>();
    const r2Books = {
      head: vi.fn(async (key: string) => (key === "catalog/v2/quijote.epub" ? { key } : null)),
      get: vi.fn(async (key: string) => {
        const val = r2Store.get(key);
        return val ? { text: async () => val } : null;
      }),
      put: vi.fn(async (key: string, val: string) => {
        r2Store.set(key, val);
      }),
    };
    const envWithR2 = { ...env, BOOKS: r2Books } as unknown as WorkerEnv;
    const chapterText = `En un lugar de la Mancha el hidalgo limpió las armas antiguas ${seq}.`;
    aiResponseContent = JSON.stringify({
      question: "¿Qué empuja al hidalgo a preparar unas armas tan viejas?",
      options: [
        { label: "El deseo de vivir una aventura", reflection: "Lo viejo cobra sentido cuando sostiene un sueño." },
        { label: "La nostalgia de otro tiempo", reflection: "Aferrarse a lo antiguo también busca dignidad." },
        { label: "Una necesidad de salir de la rutina", reflection: "Romper el encierro empieza por un gesto simbólico." },
      ],
    });

    const first = await testApp.request(
      "/api/ai/chapter-question",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: chapterText, catalogId: "quijote", language: "es", nativeLanguage: "es" }),
      },
      envWithR2,
    );
    expect(first.status).toBe(200);
    expect(r2Books.put).toHaveBeenCalledTimes(1);
    const putKey = (r2Books.put.mock.calls[0] as unknown as [string])[0];
    expect(putKey).toMatch(/^ai-cache\/chapter-q\/quijote\/[a-f0-9]+\.json$/);

    // Respuesta inválida reembolsa cuota diaria
    aiResponseContent = JSON.stringify({ question: "¿Cuál es la respuesta correcta?", options: [] });
    const bad = await testApp.request(
      "/api/ai/chapter-question",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: `Otro capítulo distinto ${seq}.`, language: "es", nativeLanguage: "es" }),
      },
      envWithR2,
    );
    expect(bad.status).toBe(502);
    expect(refundDaily).toHaveBeenCalledTimes(1);
  });
});
