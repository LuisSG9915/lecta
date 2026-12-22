import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "./app";
import { resetCommunityGuidesCacheForTests } from "./community-guides";
import type { WorkerEnv } from "./db";
import * as dbModule from "./db";
import type { PaperBookGuide } from "../shared/paper-guide";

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


const getSessionMock = vi.hoisted(() => vi.fn());

vi.mock("./session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./session")>();
  return {
    ...actual,
    getSession: (...args: unknown[]) => getSessionMock(...args),
    getSessionUser: async (...args: unknown[]) => {
      const s = await getSessionMock(...args);
      return s?.user ?? null;
    },
  };
});

const sampleGuide = (hash: string): PaperBookGuide => ({
  version: 1,
  bookHash: hash,
  title: "El Quijote",
  author: "Cervantes",
  language: "es",
  updatedAt: 1,
  chapters: [
    {
      id: "cap/uno.xhtml",
      label: "Capítulo uno",
      depth: 0,
      kind: "chapter",
      forms: ["antigua", "casa", "perenne"],
      capitalOnly: [],
    },
  ],
});

// Biblioteca comunitaria «solo papel» (modelo A1): compartir marca la
// fila `user_books` y sube la GUÍA de papel a `guides/{hash}.json`;
// adjuntar NO copia el EPUB — crea la fila paper_only (size_bytes=0) y
// devuelve la guía en la respuesta.
describe("Biblioteca comunitaria (/api/books/community + /share)", () => {
  const minimalPath = resolve(__dirname, "../../fixtures/minimal.epub");
  const minimalBytes = new Uint8Array(readFileSync(minimalPath));
  let minimalHash = "";

  let mockBucket: {
    put: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    list: ReturnType<typeof vi.fn>;
  };
  let r2Objects: Map<
    string,
    { body: ArrayBuffer; customMetadata?: Record<string, string>; uploaded?: Date }
  >;

  const stubDb = (impl: (sql: string, params?: unknown[]) => Promise<unknown>) => {
    const queryMock = vi.fn(impl);
    vi.spyOn(dbModule, "withClient").mockImplementation(async (_env, callback) => {
      return callback({ query: queryMock } as unknown as Parameters<typeof callback>[0]);
    });
    return queryMock;
  };

  const donorRow = () => ({
    user_id: "user-donor",
    title: "El Quijote",
    author: "Cervantes",
    language: "es",
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    resetCommunityGuidesCacheForTests();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", minimalBytes));
    minimalHash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");

    r2Objects = new Map();
    mockBucket = {
      put: vi.fn(async (key: string, data: ArrayBuffer, opts?: { customMetadata?: Record<string, string> }) => {
        r2Objects.set(key, { body: data, customMetadata: opts?.customMetadata, uploaded: new Date() });
        return {};
      }),
      get: vi.fn(async (key: string) => {
        const obj = r2Objects.get(key);
        if (!obj) return null;
        return {
          body: obj.body,
          customMetadata: obj.customMetadata,
          arrayBuffer: async () => obj.body,
          json: async () => JSON.parse(new TextDecoder().decode(obj.body)),
        };
      }),
      delete: vi.fn(async (key: string) => {
        r2Objects.delete(key);
      }),
      list: vi.fn(async () => ({ objects: [] })),
    };
  });

  it("PUT /api/books/:hash/share exige sesión", async () => {
    getSessionMock.mockResolvedValueOnce(null);
    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      { method: "PUT" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"] },
    );
    expect(res.status).toBe(401);
  });

  it("PUT /share marca shared en la fila del dueño (y nadie más)", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-dueno" } });
    const queryMock = stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("UPDATE user_books")) return { rowCount: 1 };
      return { rows: [] };
    });

    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      { method: "PUT" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; shared: boolean };
    expect(json).toEqual({ ok: true, shared: true });
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("SET shared"),
      expect.arrayContaining(["user-dueno", minimalHash, true]),
    );
  });

  it("PUT /share con guía la guarda validada en guides/{hash}.json", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-dueno" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("UPDATE user_books")) return { rowCount: 1 };
      return { rows: [] };
    });

    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          guide: {
            ...sampleGuide(minimalHash),
            // Campo ajeno al contrato: debe ser descartado al guardar.
            text: "oración del libro que jamás viaja",
          },
        }),
      },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);

    const key = `guides/${minimalHash}.json`;
    expect(r2Objects.has(key)).toBe(true);
    const rawBody = r2Objects.get(key)!.body;
    const stored = JSON.parse(
      typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody),
    ) as Record<string, unknown>;
    expect(stored.text).toBeUndefined();
    expect(stored.bookHash).toBe(minimalHash);
  });

  it("PUT /share con guía malformada responde 400 y no escribe", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-dueno" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      return { rows: [] };
    });

    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ guide: { version: 1, bookHash: "otro" } }),
      },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(400);
    expect(r2Objects.has(`guides/${minimalHash}.json`)).toBe(false);
  });

  it("DELETE /share retira la marca; libro ajeno responde 404", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-dueno" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      return { rowCount: 0, rows: [] };
    });
    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      { method: "DELETE" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(404);
  });

  it("share responde 503 amable si falta la columna (pre-migración 024)", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-dueno" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      const err = new Error("column shared does not exist") as Error & { code: string };
      err.code = "42703";
      throw err;
    });
    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      { method: "PUT" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain("comunidad");
  });

  it("GET /community deduplica por book_id, exige sesión y no promete portada", async () => {
    getSessionMock.mockResolvedValueOnce(null);
    const anon = await app.request("/api/books/community", { method: "GET" }, {});
    expect(anon.status).toBe(401);

    // La entrada solo aparece si la guía está aprobada (guides-approved/).
    mockBucket.list = vi.fn(async () => ({
      objects: [{ key: `guides-approved/${minimalHash}.json` }],
      truncated: false,
    }));
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    const queryMock = stubDb(async () => ({
      rows: [
        {
          book_id: minimalHash,
          title: "El Quijote",
          author: "Cervantes",
          language: "es",
          size_bytes: 12345,
          has_cover: true,
          shared_at: 1000,
          sharers: 3,
        },
      ],
    }));
    const res = await app.request(
      "/api/books/community",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { books: Array<Record<string, unknown>> };
    expect(json.books).toHaveLength(1);
    expect(json.books[0]).toMatchObject({
      hash: minimalHash,
      title: "El Quijote",
      sharers: 3,
      // A1: jamás portada del donante — la tipográfica es del cliente.
      hasCover: false,
    });
    // El catálogo excluye las copias del propio lector: son libros que
    // ya tiene — mostrarlos solo daba un 409 al pulsar «Usar en papel».
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("user_id <>");
    expect(params).toEqual(["user-lector"]);
  });

  it("GET /community omite filas compartidas cuya guía no está publicada", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    // Fila shared sin guides/{hash}.json (share viejo o PUT sin guía):
    // antes se listaba y su attach respondía 404 — mejor no mostrarla.
    mockBucket.list = vi.fn(async () => ({ objects: [], truncated: false }));
    stubDb(async () => ({
      rows: [
        {
          book_id: minimalHash,
          title: "El Quijote",
          author: "Cervantes",
          language: "es",
          size_bytes: 12345,
          has_cover: false,
          shared_at: 1000,
          sharers: 1,
        },
      ],
    }));
    const res = await app.request(
      "/api/books/community",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { books: unknown[] };
    expect(json.books).toEqual([]);
  });

  it("GET /community devuelve el género y tolera la columna ausente (pre-025)", async () => {
    // La guía publicada permite que la entrada sea adjuntable.
    mockBucket.list = vi.fn(async () => ({
      objects: [{ key: `guides-approved/${minimalHash}.json` }],
      truncated: false,
    }));
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    const queryMock = stubDb(async () => ({
      rows: [
        {
          book_id: minimalHash,
          title: "El Quijote",
          author: "Cervantes",
          language: "es",
          size_bytes: 12345,
          has_cover: false,
          shared_at: 1000,
          sharers: 2,
          genre: "Clásicos",
        },
      ],
    }));
    const res = await app.request(
      "/api/books/community",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { books: Array<Record<string, unknown>> };
    expect(json.books[0]?.genre).toBe("Clásicos");
    expect(queryMock.mock.calls[0]?.[0]).toContain("genre");
  });

  it("GET /community sin columna genre reintenta y devuelve la lista con género vacío", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    let calls = 0;
    stubDb(async (sql: string) => {
      calls += 1;
      if (sql.includes("genre")) {
        const err = new Error("column genre does not exist") as Error & { code: string };
        err.code = "42703";
        throw err;
      }
      return {
        rows: [
          {
            book_id: minimalHash,
            title: "El Quijote",
            author: "Cervantes",
            language: "es",
            size_bytes: 1,
            has_cover: false,
            shared_at: 1,
            sharers: 1,
          },
        ],
      };
    });
    const res = await app.request(
      "/api/books/community",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { books: Array<Record<string, unknown>> };
    // No hubo guía publicada (list vacío) → queda filtrada, pero la
    // consulta base sí se ejecutó tras el fallo de la columna.
    expect(calls).toBe(2);
    expect(json.books).toEqual([]);
  });

  it("PUT /share con género lo escribe en la fila; valor ajeno se normaliza a vacío", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-dueno" } });
    const queryMock = stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("UPDATE user_books")) return { rowCount: 1 };
      return { rows: [] };
    });
    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ genre: "Fantasía" }),
      },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("genre = $6"),
      expect.arrayContaining(["user-dueno", minimalHash, true, "Fantasía"]),
    );

    queryMock.mockClear();
    const resBad = await app.request(
      `/api/books/${minimalHash}/share`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ genre: "Género inventado" }),
      },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(resBad.status).toBe(200);
    // Un valor fuera de BOOK_GENRES se guarda como "" — nunca texto libre.
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("genre = $6"),
      expect.arrayContaining([""]),
    );
  });

  it("GET /community con columna ausente devuelve lista vacía, no 500", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    stubDb(async () => {
      const err = new Error("column shared does not exist") as Error & { code: string };
      err.code = "42703";
      throw err;
    });
    const res = await app.request(
      "/api/books/community",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { books: unknown[] };
    expect(json.books).toEqual([]);
  });

  it("POST /community/:hash/attach devuelve la guía y crea fila paper_only SIN copiar EPUB", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-nuevo" } });

    // El donante tiene su EPUB privado y la guía publicada.
    r2Objects.set(`books/user-donor/${minimalHash}.epub`, {
      body: minimalBytes.buffer as ArrayBuffer,
      customMetadata: { title: "El Quijote" },
      uploaded: new Date(),
    });
    r2Objects.set(`guides-approved/${minimalHash}.json`, {
      body: new TextEncoder().encode(JSON.stringify(sampleGuide(minimalHash)))
        .buffer as ArrayBuffer,
      uploaded: new Date(),
    });

    const queryMock = stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("FROM user_books") && sql.includes("shared = true")) {
        return { rows: [donorRow()] };
      }
      if (sql.includes("SELECT 1 FROM user_books")) return { rows: [] };
      if (sql.includes("INSERT INTO user_books")) return { rowCount: 1 };
      return { rows: [] };
    });

    const res = await app.request(
      `/api/books/community/${minimalHash}/attach`,
      { method: "POST" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      hash: string;
      guide: PaperBookGuide;
    };
    expect(json.ok).toBe(true);
    expect(json.hash).toBe(minimalHash);
    expect(json.guide.chapters[0].forms).toContain("casa");

    // A1: ningún EPUB se escribió en el espacio del usuario nuevo — ni
    // el del donante se leyó para copiar (solo guides/ se consultó).
    for (const [key] of r2Objects) {
      expect(key.startsWith(`books/user-nuevo/`)).toBe(false);
    }
    const getCalls = mockBucket.get.mock.calls.map(([key]) => String(key));
    expect(getCalls).toEqual([`guides-approved/${minimalHash}.json`]);
    expect(getCalls.some((k) => k.endsWith(".epub"))).toBe(false);

    // La fila nace paper_only con la guía como r2_key y sin bytes.
    const insertCall = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO user_books"),
    );
    expect(insertCall?.[0]).toContain("paper_only");
    expect(insertCall?.[1]).toEqual(
      expect.arrayContaining([
        "user-nuevo",
        minimalHash,
        "El Quijote",
        `guides/${minimalHash}.json`,
        0,
      ]),
    );
  });

  it("POST /attach sin guía publicada responde 404 (libro compartido viejo)", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-nuevo" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("shared = true")) return { rows: [donorRow()] };
      return { rows: [] };
    });
    const res = await app.request(
      `/api/books/community/${minimalHash}/attach`,
      { method: "POST" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(404);
  });

  it("POST /attach a un libro que no está compartido responde 404", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-nuevo" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      return { rows: [] };
    });
    const res = await app.request(
      `/api/books/community/${minimalHash}/attach`,
      { method: "POST" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(404);
  });

  it("POST /attach sobre el propio libro compartido responde 409", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-donor" } });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("shared = true")) {
        return { rows: [donorRow()] };
      }
      return { rows: [] };
    });
    const res = await app.request(
      `/api/books/community/${minimalHash}/attach`,
      { method: "POST" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(409);
    expect(mockBucket.put).not.toHaveBeenCalled();
  });

  it("GET /api/books/:hash/guide sirve la guía a quien tiene la fila o si está compartida", async () => {
    r2Objects.set(`guides/${minimalHash}.json`, {
      body: new TextEncoder().encode(JSON.stringify(sampleGuide(minimalHash)))
        .buffer as ArrayBuffer,
      uploaded: new Date(),
    });
    getSessionMock.mockResolvedValue({ user: { id: "user-con-guia" } });
    stubDb(async (sql: string) => {
      if (sql.includes("book_id, shared, paper_only")) {
        return { rows: [{ book_id: minimalHash, shared: false, paper_only: true }] };
      }
      return { rows: [] };
    });
    const res = await app.request(
      `/api/books/${minimalHash}/guide`,
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const guide = (await res.json()) as PaperBookGuide;
    expect(guide.bookHash).toBe(minimalHash);
  });

  it("la guía pendiente no se lista, no se adjunta ni la lee otra cuenta", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    r2Objects.set(`guides/${minimalHash}.json`, {
      body: new TextEncoder().encode(JSON.stringify(sampleGuide(minimalHash)))
        .buffer as ArrayBuffer,
    });
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("GROUP BY book_id"))
        return { rows: [{ book_id: minimalHash, title: "El Quijote", sharers: 1 }] };
      if (sql.includes("shared = true")) return { rows: [donorRow()] };
      return { rows: [] };
    });
    const env = { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" };
    // Con R2 sin listar tampoco se muestra nada.
    mockBucket.list = vi.fn(async () => {
      throw new Error("r2 down");
    });
    const list = await app.request("/api/books/community", {}, env);
    expect(await list.json()).toEqual({ books: [] });
    const attach = await app.request(
      `/api/books/community/${minimalHash}/attach`,
      { method: "POST" },
      env,
    );
    expect(attach.status).toBe(404);
    const guide = await app.request(`/api/books/${minimalHash}/guide`, {}, env);
    expect(guide.status).toBe(404);
  });

  it("PUT /share de un libro ajeno no pisa su guía", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-ajeno" } });
    stubDb(async (sql: string) =>
      sql.includes("reset_at") ? { rows: [{ reset_at: 0 }] } : { rows: [], rowCount: 0 },
    );
    const res = await app.request(
      `/api/books/${minimalHash}/share`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ guide: sampleGuide(minimalHash) }),
      },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(404);
    expect(mockBucket.put).not.toHaveBeenCalled();
  });

  it("GET /api/books/:hash/guide sin fila ni libro compartido responde 404", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-ajeno" } });
    stubDb(async () => ({ rows: [] }));
    const res = await app.request(
      `/api/books/${minimalHash}/guide`,
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(404);
  });

  it("GET /api/books/:hash niega la descarga del EPUB en filas paper_only", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    // Aun con un objeto en su llave (no debería existir), la fila manda.
    r2Objects.set(`books/user-lector/${minimalHash}.epub`, {
      body: minimalBytes.buffer as ArrayBuffer,
      uploaded: new Date(),
    });
    stubDb(async (sql: string) => {
      if (sql.includes("book_id, shared, paper_only")) {
        return { rows: [{ book_id: minimalHash, shared: false, paper_only: true }] };
      }
      return { rows: [] };
    });
    const res = await app.request(
      `/api/books/${minimalHash}`,
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(403);
  });

  it("GET /api/books incluye entradas paper_only sin objeto R2", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-flags" } });
    mockBucket.list = vi.fn(async () => ({ objects: [] }));
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      // Una sola consulta de resumen (listUserBooksSummary).
      if (sql.includes("FROM user_books WHERE user_id")) {
        return {
          rows: [
            {
              book_id: minimalHash,
              title: "El Quijote",
              author: "Cervantes",
              language: "es",
              r2_key: "",
              created_at: 1000,
              updated_at: 1000,
              shared: false,
              paper_only: true,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const res = await app.request(
      "/api/books",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      books: Array<{ hash: string; paperOnly?: boolean; hasCover?: boolean }>;
    };
    expect(json.books).toHaveLength(1);
    expect(json.books[0].hash).toBe(minimalHash);
    expect(json.books[0].paperOnly).toBe(true);
    expect(json.books[0].hasCover).toBe(false);
  });

  it("GET /api/books fusiona flags shared/paperOnly de la fila", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-flags" } });
    mockBucket.list = vi.fn(async () => ({
      objects: [
        {
          key: `books/user-flags/${minimalHash}.epub`,
          uploaded: new Date(),
          customMetadata: { title: "Mi libro" },
        },
      ],
    }));
    stubDb(async (sql: string) => {
      if (sql.includes("reset_at")) return { rows: [{ reset_at: 0 }] };
      if (sql.includes("FROM user_books WHERE user_id")) {
        return {
          rows: [
            {
              book_id: minimalHash,
              title: "Mi libro",
              author: "",
              language: "es",
              r2_key: `books/user-flags/${minimalHash}.epub`,
              created_at: 1000,
              updated_at: 1000,
              shared: true,
              paper_only: false,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const res = await app.request(
      "/api/books",
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      books: Array<{ hash: string; shared?: boolean; paperOnly?: boolean }>;
    };
    expect(json.books[0].shared).toBe(true);
    expect(json.books[0].paperOnly).toBeUndefined();
  });

  it("GET /community/:hash/cover siempre 404 (portada tipográfica en el cliente)", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-lector" } });
    const res = await app.request(
      `/api/books/community/${minimalHash}/cover`,
      { method: "GET" },
      { BOOKS: mockBucket as unknown as WorkerEnv["BOOKS"], DATABASE_URL: "postgres://mock" },
    );
    expect(res.status).toBe(404);
  });
});
