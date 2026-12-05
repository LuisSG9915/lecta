import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_BODY_MAX_BYTES,
  KINDLE_FORM_MAX_BYTES,
  LEXICON_BATCH_MAX_BYTES,
  apiBodyLimitFor,
  app,
  computeAiCacheKey,
  isNativeAppRequest,
  getCachedAiText,
  setCachedAiText,
} from "./app";
import { EPUB_MAX_BYTES } from "../shared/epub-check";
import type { WorkerEnv } from "./db";
import * as dbModule from "./db";
import * as sessionModule from "./session";
import { resetClientErrorLimiters } from "./client-errors";

// Bloque 2 (docs/designs/2026-11-12-planes-y-landing.md): las rutas con gating
// consultan el plan con loadUserPlan. Por defecto la cuenta es fundadora, así
// la consulta no pasa por withClient ni consume los mocks de la base.
const loadUserPlanMock = vi.hoisted(() =>
  vi.fn(async () => ({
    plan: "founder_lifetime" as const,
    starterCoat: null,
    expiresAt: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    degraded: false,
  })),
);
vi.mock("./plan-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./plan-store")>()),
  loadUserPlan: loadUserPlanMock,
}));


describe("GET /api/health", () => {
  it("devuelve 503 con db unreachable si la base de datos no está disponible", async () => {
    vi.spyOn(dbModule, "withClient").mockResolvedValueOnce(undefined);
    const response = await app.request("/api/health");

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, db: "unreachable" });
  });

  it("devuelve 200 con db connected si la base de datos responde SELECT 1", async () => {
    vi.spyOn(dbModule, "withClient").mockImplementationOnce(async (_env, callback) => {
      return callback({
        query: vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] }),
      } as unknown as Parameters<typeof callback>[0]);
    });
    const response = await app.request("/api/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, db: "connected", status: "ok" });
  });

  it("devuelve 503 si la consulta supera el timeout de 2000 ms", async () => {
    vi.spyOn(dbModule, "withClient").mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 3000)),
    );
    vi.useFakeTimers();
    try {
      const promise = app.request("/api/health");
      await vi.advanceTimersByTimeAsync(2100);
      const response = await promise;
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, db: "unreachable" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GET /api/lexicon/lookup", () => {
  it("rejects requests without a form", async () => {
    const response = await app.request("/api/lexicon/lookup");
    expect(response.status).toBe(400);
  });

  it("reports a missing catalog configuration", async () => {
    const response = await app.request("/api/lexicon/lookup?form=perenne", {}, {});
    expect(response.status).toBe(503);
  });

  it("responde desde la Cache API sin tocar el catálogo, con clave normalizada", async () => {
    const match = vi.fn(async (req: Request) =>
      req.url === "http://lectal.app/__edge/lexicon/lookup?v=1&lang=es&form=perenne"
        ? Response.json({ found: true, entries: [{ lemma: "perenne" }] })
        : undefined,
    );
    vi.stubGlobal("caches", { default: { match, put: vi.fn() } });
    try {
      const response = await app.request("http://lectal.app/api/lexicon/lookup?form=%20Perenne%20", {}, {});
      expect(response.status).toBe(200);
      expect(response.headers.get("x-lecta-cache")).toBe("hit");
      expect(response.headers.get("cache-control")).toBe("no-store");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("GET /api/lexicon/sample", () => {
  it("rejects languages without a sample", async () => {
    const response = await app.request("/api/lexicon/sample?language=fr");
    expect(response.status).toBe(400);
  });

  it("responde desde la Cache API por idioma y perfil", async () => {
    const match = vi.fn(async (req: Request) =>
      req.url === "http://lectal.app/__edge/lexicon/sample?v=1&language=en&profile=learner"
        ? Response.json({ words: [], version: "x" })
        : undefined,
    );
    vi.stubGlobal("caches", { default: { match, put: vi.fn() } });
    try {
      const response = await app.request("http://lectal.app/api/lexicon/sample?language=en&profile=learner", {}, {});
      expect(response.status).toBe(200);
      expect(response.headers.get("x-lecta-cache")).toBe("hit");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports a missing catalog configuration", async () => {
    const responseEs = await app.request("/api/lexicon/sample?language=es", {}, {});
    expect(responseEs.status).toBe(503);
    const responseEn = await app.request("/api/lexicon/sample?language=en", {}, {});
    expect(responseEn.status).toBe(503);
  });
});

describe("POST /api/lexicon/batch", () => {
  it("rejects requests without forms", async () => {
    const response = await app.request("/api/lexicon/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: "es" }),
    });
    expect(response.status).toBe(400);
  });

  it("reports a missing catalog configuration", async () => {
    const response = await app.request(
      "/api/lexicon/batch",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ forms: ["perenne", "estrecha"] }),
      },
      {},
    );
    expect(response.status).toBe(503);
  });

  it("slim:true usa la consulta ligera y sin slim la completa", async () => {
    const sqls: string[] = [];
    const fakeWithClient = async (_env: unknown, callback: (client: never) => unknown) =>
      callback({
        query: async (sql: string) => {
          sqls.push(sql);
          return { rows: [] };
        },
      } as never);
    const post = (body: object) =>
      app.request(
        "/api/lexicon/batch",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        {},
      );
    const spy = vi.spyOn(dbModule, "withClient");
    spy.mockImplementationOnce(fakeWithClient as never);
    expect((await post({ forms: ["casa"], language: "es", slim: true })).status).toBe(200);
    spy.mockImplementationOnce(fakeWithClient as never);
    expect((await post({ forms: ["casa"], language: "es" })).status).toBe(200);
    expect(sqls).toHaveLength(2);
    expect(sqls[0]).not.toContain("lexicon_senses");
    expect(sqls[1]).toContain("lexicon_senses");
  });

  it("corta con 413 un cuerpo de más de 128 KB antes de parsearlo", async () => {
    const response = await app.request("/api/lexicon/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ forms: ["x".repeat(200 * 1024)] }),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Payload too large" });
  });
});

describe("tope de cuerpo de la API", () => {
  it("elige el tope por ruta", () => {
    expect(apiBodyLimitFor("/api/lexicon/batch")).toBe(LEXICON_BATCH_MAX_BYTES);
    expect(apiBodyLimitFor("/api/books")).toBe(EPUB_MAX_BYTES);
    expect(apiBodyLimitFor("/api/books/abc")).toBe(EPUB_MAX_BYTES);
    expect(apiBodyLimitFor("/api/user/books/abc/file")).toBe(EPUB_MAX_BYTES);
    expect(apiBodyLimitFor("/api/books/abc/cover")).toBe(300_000);
    expect(apiBodyLimitFor("/api/vocab")).toBe(API_BODY_MAX_BYTES);
  });

  it("corta con 413 una subida de EPUB de más de 50 MB sin llegar al handler", async () => {
    const response = await app.request("/api/books", {
      method: "POST",
      headers: { "content-length": String(EPUB_MAX_BYTES + 1) },
      body: new Uint8Array(16),
    });
    expect(response.status).toBe(413);
  });

  it("corta con 413 un lote de sync de más de 4 MB", async () => {
    const response = await app.request("/api/vocab", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "x".repeat(API_BODY_MAX_BYTES + 1),
    });
    expect(response.status).toBe(413);
  });
});

describe("/api/annotations", () => {
  it("GET reports a missing storage configuration", async () => {
    const response = await app.request("/api/annotations", {}, {});
    expect(response.status).toBe(503);
  });

  it("PUT reports a missing storage configuration", async () => {
    const response = await app.request(
      "/api/annotations",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ annotations: [] }),
      },
      {},
    );
    expect(response.status).toBe(503);
  });
});

describe("/api/activity", () => {
  it("GET reports a missing storage configuration", async () => {
    const response = await app.request("/api/activity", {}, {});
    expect(response.status).toBe(503);
  });

  it("PUT reports a missing storage configuration", async () => {
    const response = await app.request(
      "/api/activity",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intervals: [] }),
      },
      {},
    );
    expect(response.status).toBe(503);
  });
});

describe("/api/positions", () => {
  it("GET reports a missing storage configuration", async () => {
    const response = await app.request("/api/positions", {}, {});
    expect(response.status).toBe(503);
  });

  it("PUT reports a missing storage configuration", async () => {
    const response = await app.request(
      "/api/positions",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ positions: [] }),
      },
      {},
    );
    expect(response.status).toBe(503);
  });
});

describe("POST /api/lexicon/enrich", () => {
  it("rejects requests without a form", async () => {
    const response = await app.request("/api/lexicon/enrich", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: "es" }),
    });
    expect(response.status).toBe(400);
  });

  it("reports a missing catalog configuration", async () => {
    const response = await app.request(
      "/api/lexicon/enrich",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ form: "perenne" }),
      },
      {},
    );
    expect(response.status).toBe(503);
  });
});

describe("POST /api/lexicon/items", () => {
  // Con gating (Bloque 2) el middleware exige sesión antes de validar el
  // body: se simula una cuenta para que 400/503 sigan siendo alcanzables.
  beforeEach(() => {
    vi.spyOn(sessionModule, "getSession").mockResolvedValue({
      user: { id: "u-gated" },
      session: {},
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSession>>);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const post = (body: unknown, env?: object) =>
    app.request(
      "/api/lexicon/items",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );

  it("rejects requests without refs", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ refs: [] })).status).toBe(400);
  });

  it("rejects refs that are not valid senses", async () => {
    const response = await post({ refs: [{ entryId: "x", senseOrder: 1 }] });
    expect(response.status).toBe(400);
  });

  // Los entry_id son int8 > 2^53 y viajan como string de dígitos:
  // el validador del cuerpo los acepta (el 503 es por falta de
  // configuración, no por el formato del ref).
  it("accepts entryId as a digit string", async () => {
    const response = await post({ refs: [{ entryId: "1234567890123456789", senseOrder: 1 }] }, {});
    expect(response.status).toBe(503);
  });

  it("rejects a numeric entryId above the safe integer range", async () => {
    // 2^60 como number ya perdió dígitos al serializarse: aceptarlo
    // ligaría otra acepción; se rechaza en la frontera.
    const response = await post({ refs: [{ entryId: 2 ** 60, senseOrder: 1 }] });
    expect(response.status).toBe(400);
  });

  it("rejects ids outside the int8 range and non-positive ids", async () => {
    expect(
      (await post({ refs: [{ entryId: "9223372036854775808", senseOrder: 1 }] })).status,
    ).toBe(400);
    expect((await post({ refs: [{ entryId: "0", senseOrder: 1 }] })).status).toBe(400);
    expect((await post({ refs: [{ entryId: 0, senseOrder: 1 }] })).status).toBe(400);
  });

  it("rejects a senseOrder outside the int4 range", async () => {
    const response = await post({
      refs: [{ entryId: "1234567890123456789", senseOrder: "2147483648" }],
    });
    expect(response.status).toBe(400);
  });

  it("canonicalizes digit strings with leading zeros", async () => {
    const response = await post({ refs: [{ entryId: "007", senseOrder: "01" }] }, {});
    expect(response.status).toBe(503);
  });

  it("reports a missing catalog configuration", async () => {
    const response = await post({ refs: [{ entryId: 1, senseOrder: 1 }] }, {});
    expect(response.status).toBe(503);
  });
});

describe("POST /api/lexicon/items/answer", () => {
  // Con gating (Bloque 2) el middleware exige sesión antes de validar el
  // body: se simula una cuenta para que 400/503 sigan siendo alcanzables.
  beforeEach(() => {
    vi.spyOn(sessionModule, "getSession").mockResolvedValue({
      user: { id: "u-gated" },
      session: {},
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSession>>);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const post = (body: unknown, env?: object) =>
    app.request(
      "/api/lexicon/items/answer",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );

  it("rejects requests without a valid answer", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ id: "abc", correct: "sí" })).status).toBe(400);
  });

  it("reports a missing catalog configuration", async () => {
    const response = await post({ id: "abc", correct: true }, {});
    expect(response.status).toBe(503);
  });
});

describe("POST /api/lexicon/verify-sentence", () => {
  // Con gating (Bloque 2) el middleware exige sesión antes de validar el
  // body: se simula una cuenta para que 400/503 sigan siendo alcanzables.
  beforeEach(() => {
    vi.spyOn(sessionModule, "getSession").mockResolvedValue({
      user: { id: "u-gated" },
      session: {},
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSession>>);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const post = (body: unknown, env?: object) =>
    app.request(
      "/api/lexicon/verify-sentence",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );

  it("rejects requests without the pieces", async () => {
    expect((await post({})).status).toBe(400);
    expect(
      (await post({ form: "perenne", meaning: "que dura", sentence: "" })).status,
    ).toBe(400);
  });

  it("rejects sentences over 300 characters", async () => {
    const response = await post({
      form: "perenne",
      meaning: "que dura mucho",
      sentence: "x".repeat(301),
    });
    expect(response.status).toBe(400);
  });

  it("reports a missing catalog configuration", async () => {
    const response = await post(
      { form: "perenne", meaning: "que dura mucho", sentence: "La sierra es perenne." },
      {},
    );
    expect(response.status).toBe(503);
  });
});

describe("POST /api/ai/evaluate-sentence", () => {
  // Con gating (Bloque 2) el middleware exige sesión antes de validar el
  // body: se simula una cuenta para que 400/503 sigan siendo alcanzables.
  beforeEach(() => {
    vi.spyOn(sessionModule, "getSession").mockResolvedValue({
      user: { id: "u-gated" },
      session: {},
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSession>>);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const post = (body: unknown, env?: object) =>
    app.request(
      "/api/ai/evaluate-sentence",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );

  it("rejects requests without word, targetSense, or userSentence", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ word: "efímero" })).status).toBe(400);
    expect((await post({ word: "efímero", targetSense: "Pasajero" })).status).toBe(400);
    expect((await post({ word: "efímero", targetSense: "Pasajero", userSentence: "" })).status).toBe(400);
  });

  it("rejects userSentence over 400 characters", async () => {
    const response = await post({
      word: "efímero",
      targetSense: "Pasajero",
      userSentence: "x".repeat(401),
    });
    expect(response.status).toBe(400);
  });

  it("requires authenticated session", async () => {
    vi.mocked(sessionModule.getSession).mockResolvedValue(null);
    const response = await post({
      word: "efímero",
      targetSense: "Pasajero",
      userSentence: "El atardecer fue efímero pero hermoso.",
    });
    expect(response.status).toBe(401);
  });
});

describe("POST /api/ai/micro-story", () => {
  // Con gating (Bloque 2) el middleware exige sesión antes de validar el
  // body: se simula una cuenta para que 400/503 sigan siendo alcanzables.
  beforeEach(() => {
    vi.spyOn(sessionModule, "getSession").mockResolvedValue({
      user: { id: "u-gated" },
      session: {},
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSession>>);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const post = (body: unknown, env?: object) =>
    app.request(
      "/api/ai/micro-story",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );

  it("rejects requests without valid words", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ words: [] })).status).toBe(400);
    expect((await post({ words: [{ word: "" }] })).status).toBe(400);
  });

  it("requires authenticated session", async () => {
    vi.mocked(sessionModule.getSession).mockResolvedValue(null);
    const response = await post({
      words: [{ word: "tinta", meaning: "Líquido para escribir" }],
    });
    expect(response.status).toBe(401);
  });
});

describe("tope de formularios del portal Kindle", () => {
  const bigForm = () => "email=" + "x".repeat(KINDLE_FORM_MAX_BYTES);
  const form = { "content-type": "application/x-www-form-urlencoded" };

  it("corta con 413 un POST /k/login de más de 64 KB", async () => {
    const response = await app.request("/k/login", { method: "POST", headers: form, body: bigForm() });
    expect(response.status).toBe(413);
    expect(await response.text()).toBe("Formulario demasiado grande.");
  });

  it("corta también la ruta /kindle/*", async () => {
    const response = await app.request("/kindle/login", { method: "POST", headers: form, body: bigForm() });
    expect(response.status).toBe(413);
  });
});

describe("Kindle HTML routes anti-cache headers", () => {
  it("includes no-store, no-cache, must-revalidate in HTML responses", async () => {
    const response = await app.request("/k/login");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    expect(response.headers.get("Pragma")).toBe("no-cache");
    expect(response.headers.get("Expires")).toBe("0");
  });
});

describe("Blindaje de rutas IA (Tarea 1.1)", () => {
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("page-recap responde 401 sin sesión", async () => {
    const res = await post("/api/ai/page-recap", {
      text: "Una página cualquiera.",
      bookTitle: "Libro",
      chapterTitle: "Capítulo 1",
    });
    expect(res.status).toBe(401);
  });

  it("translate responde 401 sin sesión", async () => {
    const res = await post("/api/ai/translate", {
      text: "The wind was rising.",
      from: "en",
      to: "es",
    });
    expect(res.status).toBe(401);
  });

  it("companion-note responde 401 sin sesión", async () => {
    const res = await post("/api/ai/companion-note", { catName: "Michi" });
    expect(res.status).toBe(401);
  });

  it("corta cuerpos de más de 64 KB con 413 antes de parsear el JSON", async () => {
    const res = await post("/api/ai/page-recap", "x".repeat(65 * 1024));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Payload too large" });
  });
});

describe("Fase 3: Caché por Hash SHA-256 en Worker", () => {
  it("computeAiCacheKey genera llaves deterministas por tarea y hash de 12 bytes hex", async () => {
    const key1 = await computeAiCacheKey("paragraph_translate", "Hello world");
    const key2 = await computeAiCacheKey("paragraph_translate", "  hello   world  ");
    expect(key1).toBe(key2);
    expect(key1).toMatch(/^ai:paragraph_translate:[0-9a-f]{24}$/);

    const diffTask = await computeAiCacheKey("word_context", "Hello world");
    expect(diffTask).not.toBe(key1);
    expect(diffTask).toMatch(/^ai:word_context:[0-9a-f]{24}$/);
  });

  it("setCachedAiText y getCachedAiText almacenan y recuperan valores", async () => {
    const key = await computeAiCacheKey("test_task", "sample payload");
    expect(getCachedAiText(key)).toBeNull();

    setCachedAiText(key, "Traducción almacenada");
    expect(getCachedAiText(key)).toBe("Traducción almacenada");
  });

  it("limita el caché a 300 entradas desalojando la más antigua (LRU)", () => {
    for (let i = 0; i < 305; i++) {
      setCachedAiText(`test_key_${i}`, `val_${i}`);
    }
    // Las primeras 5 claves deberían haber sido desalojadas
    expect(getCachedAiText("test_key_0")).toBeNull();
    expect(getCachedAiText("test_key_4")).toBeNull();
    // Las más recientes deben seguir en memoria
    expect(getCachedAiText("test_key_304")).toBe("val_304");
  });

  it("POST /api/ai/translate exige sesión incluso si la respuesta está en caché", async () => {
    const text = "A gentle breeze rustled the leaves.";
    const key = await computeAiCacheKey("paragraph_translate", "en:es:" + text);
    setCachedAiText(key, "Una suave brisa susurró las hojas.");

    const res = await app.request("/api/ai/translate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, from: "en", to: "es" }),
    });

    // La caché no es una puerta trasera: sin sesión válida no se sirve.
    expect(res.status).toBe(401);
  });

  it("POST /api/ai/page-recap exige sesión incluso si la respuesta está en caché", async () => {
    const text = "Página descriptiva para resumen.";
    const key = await computeAiCacheKey("page_recap", "Libro A::Capítulo 1::" + text);
    const sampleRecap = {
      bullets: ["Acontecimiento 1.", "Acontecimiento 2."],
      hookQuestion: "¿Qué sucederá luego?",
    };
    setCachedAiText(key, JSON.stringify(sampleRecap));

    const res = await app.request("/api/ai/page-recap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        bookTitle: "Libro A",
        chapterTitle: "Capítulo 1",
      }),
    });

    // La caché no es una puerta trasera: sin sesión válida no se sirve.
    expect(res.status).toBe(401);
  });
});

describe("GET y HEAD /models/:filename", () => {
  it("rejects path traversal in filename with 400", async () => {
    const res = await app.request("/models/..%2Fsecret.txt");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid model filename" });
  });

  it("retorna 404 cuando el modelo no existe o no hay bucket", async () => {
    const res = await app.request("/models/inexistente.onnx");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Model not found");
  });

  it("serves binary stream with immutable cache headers and ETag when present in BOOKS binding", async () => {
    const fakeData = new Uint8Array([1, 2, 3, 4, 5]);
    const mockBucket = {
      get: async (key: string) => {
        if (key === "models/kitten-tts-nano-0.8-int8-v1.onnx") {
          return {
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(fakeData);
                controller.close();
              },
            }),
            size: fakeData.byteLength,
            httpEtag: '"mock-etag-123"',
          };
        }
        return null;
      },
    };

    const res = await app.request(
      "/models/kitten-tts-nano-0.8-int8-v1.onnx",
      {},
      { BOOKS: mockBucket as unknown as R2Bucket },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-length")).toBe(String(fakeData.byteLength));
    expect(res.headers.get("etag")).toBe('"mock-etag-123"');
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body).toEqual(fakeData);
  });

  it("responde a HEAD con 200, Content-Length y body vacío usando head() sin abrir el cuerpo", async () => {
    const fakeData = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const headMock = vi.fn(async (key: string) =>
      key === "models/kitten-tts-nano-0.8-int8-v1.onnx"
        ? { size: fakeData.byteLength, httpEtag: '"mock-etag-head"' }
        : null,
    );
    const getMock = vi.fn(async () => {
      throw new Error("HEAD no debe descargar el cuerpo del modelo");
    });

    const res = await app.request(
      "/models/kitten-tts-nano-0.8-int8-v1.onnx",
      { method: "HEAD" },
      { BOOKS: { head: headMock, get: getMock } as unknown as R2Bucket },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-length")).toBe(String(fakeData.byteLength));
    expect(res.headers.get("etag")).toBe('"mock-etag-head"');
    expect(headMock).toHaveBeenCalledWith("models/kitten-tts-nano-0.8-int8-v1.onnx");
    expect(getMock).not.toHaveBeenCalled();
    expect(await res.text()).toBe("");
  });
});

describe("app.onError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registra solo metadatos seguros y no el detalle de Postgres", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(
      new Error("duplicate key value violates unique constraint"),
      {
        name: "PostgresError",
        code: "23505",
        detail: "Key (email)=(user@test.com) already exists",
      },
    );
    const env = {
      BOOKS: {
        get: () => {
          throw error;
        },
      },
    } as unknown as WorkerEnv;

    const res = await app.request("/models/fallo.onnx", {}, env);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal Server Error" });
    expect(errorSpy).toHaveBeenCalledWith(
      "[worker-error] GET /models/fallo.onnx:",
      {
        name: "PostgresError",
        code: "23505",
        message: "duplicate key value violates unique constraint",
      },
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("user@test.com");
  });
});

describe("Infraestructura de sesión (503 vs 401)", () => {
  it("responde 503 con DB_UNAVAILABLE cuando la base de datos no está disponible", async () => {
    // Cookie firmada con el secreto: Better Auth la acepta y va a la base
    // a buscar la sesión. Una sin firma válida se descarta antes de tocar
    // la base (401), así que no prueba la caída de infraestructura.
    const secret = "secreto-de-prueba-503-0123456789abcdef";
    const token = "token-de-prueba";
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token));
    const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
    const res = await app.request(
      "/api/annotations",
      {
        headers: {
          cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`,
        },
      },
      {
        DATABASE_URL: "postgres://usuario:pass@unreachable.invalid:5432/db",
        BETTER_AUTH_SECRET: secret,
      },
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; code: string };
    expect(body.code).toBe("DB_UNAVAILABLE");
    expect(body.error).toContain("Base de datos temporalmente no disponible");
  });
});





describe("POST /api/client-errors", () => {
  const valid = {
    name: "TypeError",
    code: "window.error",
    route: "/reader?book=abc#x",
    version: "prod",
  };
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "1.2.3.4", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetClientErrorLimiters();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  const logged = (): Record<string, unknown>[] =>
    (errorSpy.mock.calls as unknown[][])
      .map((call) => {
        try {
          return JSON.parse(String(call[0])) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter(
        (entry): entry is Record<string, unknown> =>
          entry !== null && entry.event === "client_error",
      );

  it("acepta un reporte válido, responde 204 y sanea la ruta", async () => {
    const response = await post(valid);
    expect(response.status).toBe(204);
    expect(logged()).toEqual([
      {
        event: "client_error",
        name: "TypeError",
        code: "window.error",
        route: "/reader",
        version: "prod",
      },
    ]);
  });

  it("no toca la base: responde 204 incluso sin DATABASE_URL", async () => {
    const response = await app.request(
      "/api/client-errors",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(valid),
      },
      {} as WorkerEnv,
    );
    expect(response.status).toBe(204);
  });

  it("descarta en silencio un campo extra", async () => {
    const response = await post({ ...valid, stack: "at foo()" });
    expect(response.status).toBe(204);
    expect(logged()).toHaveLength(0);
  });

  it("descarta en silencio un mensaje enorme", async () => {
    const response = await post({ ...valid, message: "x".repeat(10_000) });
    expect(response.status).toBe(204);
    expect(logged()).toHaveLength(0);
  });

  it("descarta JSON inválido", async () => {
    const response = await post("{no-es-json");
    expect(response.status).toBe(204);
    expect(logged()).toHaveLength(0);
  });

  it("limita a 30 registros por minuto y por IP", async () => {
    for (let i = 0; i < 40; i += 1) {
      // Cambia el nombre para no chocar con el dedupe del cliente (que aquí no aplica).
      const response = await post({ ...valid, name: `Error${i}` });
      expect(response.status).toBe(204);
    }
    expect(logged()).toHaveLength(30);
  });
});

describe("POST /api/client-errors y lecta_error_signatures", () => {
  const valid = {
    name: "TypeError",
    code: "window.error",
    route: "/reader?book=98123",
    version: "prod",
    frames: ["index-ABC.js:1:234"],
  };
  const post = (env: WorkerEnv) =>
    app.request(
      "/api/client-errors",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "7.7.7.7",
        },
        body: JSON.stringify(valid),
      },
      env,
    );

  beforeEach(() => {
    resetClientErrorLimiters();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("suma el reporte a la fila del día", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    vi.spyOn(dbModule, "withClient").mockImplementation(async (_env, run) =>
      run({ query } as unknown as Parameters<typeof run>[0]),
    );

    const response = await post({
      DATABASE_URL: "postgres://user:pass@host:5432/db",
    } as WorkerEnv);

    expect(response.status).toBe(204);
    await vi.waitFor(() => expect(query).toHaveBeenCalled());
    // El mock acumula llamadas de otros casos del archivo: la última es la mía.
    const [sql, params] = query.mock.calls.at(-1) as [string, unknown[]];
    expect(sql).toContain("INSERT INTO lecta_error_signatures");
    // `sanitizeRoute` ya colapsó el id antes de llegar aquí; la normalización
    // a `:id` es la segunda red (cubierta en client-errors.test.ts).
    expect(params?.[2]).toBe("/reader");
    expect(params?.[6]).toBe("index-ABC.js:1:234");
  });

  it("un fallo al escribir no cambia la respuesta 204", async () => {
    vi.spyOn(dbModule, "withClient").mockImplementation(async () => {
      throw new Error("hyperdrive caído");
    });

    const response = await post({
      DATABASE_URL: "postgres://user:pass@host:5432/db",
    } as WorkerEnv);

    expect(response.status).toBe(204);
  });
});

describe("GET /api/error-reports", () => {
  const owner = { LECTA_OWNER_EMAIL: "dueno@example.com" } as WorkerEnv;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("404 cuando no hay correo de dueño configurado", async () => {
    const response = await app.request("/api/error-reports", {}, {} as WorkerEnv);
    expect(response.status).toBe(404);
  });

  it("404 cuando la sesión no es la del dueño", async () => {
    vi.spyOn(sessionModule, "getSessionUser").mockResolvedValue({
      email: "otra-persona@example.com",
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSessionUser>>);

    const response = await app.request("/api/error-reports", {}, owner);
    expect(response.status).toBe(404);
  });

  it("devuelve el agregado al dueño", async () => {
    vi.spyOn(sessionModule, "getSessionUser").mockResolvedValue({
      email: "DUENO@example.com",
      emailVerified: true,
    } as unknown as Awaited<ReturnType<typeof sessionModule.getSessionUser>>);
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          signature: "abcd1234ef567890",
          day: "2026-10-29",
          route: "/reader/*",
          name: "TypeError",
          code: "window.error",
          version: "prod",
          hits: "3",
          sample_frames: "a.js:1:2",
          last_message: null,
          first_seen: "2026-10-29 10:00:00+00",
          last_seen: "2026-10-29 12:00:00+00",
        },
      ],
      rowCount: 1,
    });
    vi.spyOn(dbModule, "withClient").mockImplementation(async (_env, run) =>
      run({ query } as unknown as Parameters<typeof run>[0]),
    );

    const response = await app.request("/api/error-reports?days=7", {}, owner);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { days: number; rows: Array<{ hits: number }> };
    expect(body.days).toBe(7);
    expect(body.rows[0]?.hits).toBe(3);
  });
});

describe("CORS de /api/* para la app nativa", () => {
  const preflight = (origin: string) =>
    app.request("/api/positions", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization,x-lecta-user-id",
      },
    });

  it("responde al preflight del origen de la app con las cabeceras permitidas", async () => {
    const res = await preflight("https://localhost");
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://localhost");
    expect(res.headers.get("access-control-allow-headers")).toContain("authorization");
    expect(res.headers.get("access-control-allow-headers")).toContain("x-lecta-reset");
    expect(res.headers.get("access-control-expose-headers")).toContain("set-auth-token");
  });

  it("no concede ningún origen ajeno", async () => {
    const res = await preflight("https://evil.example");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("isNativeAppRequest (set-auth-token solo para la app)", () => {
  const req = (h: Record<string, string>) =>
    new Request("https://x/api/auth/sign-in/email", { headers: h });

  it("exige origen de la lista cerrada y cabecera android/", () => {
    const ok = { origin: "https://localhost", "x-lecta-client": "android/1.0" };
    expect(isNativeAppRequest(req(ok))).toBe(true);
    expect(isNativeAppRequest(req({ ...ok, origin: "https://lectal.app" }))).toBe(false);
    expect(isNativeAppRequest(req({ origin: "https://localhost" }))).toBe(false);
    expect(isNativeAppRequest(req({}))).toBe(false);
  });
});

describe("CORS de /models/* para la app nativa", () => {
  const get = (origin: string) =>
    app.request("/models/inexistente.onnx", { headers: { origin } });

  it("permite GET desde el origen de la app y nada a un origen ajeno", async () => {
    expect((await get("https://localhost")).headers.get("access-control-allow-origin")).toBe(
      "https://localhost",
    );
    expect((await get("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
  });
});
