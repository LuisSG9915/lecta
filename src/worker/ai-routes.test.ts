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
});
