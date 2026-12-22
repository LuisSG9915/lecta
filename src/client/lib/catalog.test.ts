// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogVocab,
  LEXICON_CATALOG_REV,
  CatalogAuthError,
  downloadCatalogEpub,
  describeCatalogBook,
  englishLadderTier,
  entriesByFormOf,
  formatCoverageScannerSummary,
  getBookAffinityBadge,
  getBookMoodTags,
  isCatalogIndex,
  isShortStory,
  isVocabManifest,
  listCatalog,
  manifestBookForms,
  readingFitLabel,
  type BookVocabManifest,
  type CatalogIndex,
} from "./catalog";

const session = vi.hoisted(() => new Map<string, string>());

vi.mock("./idb", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./idb")>();
  return {
    ...mod,
    loadSessionValue: vi.fn(async (key: string) => session.get(key) ?? null),
    saveSessionValue: vi.fn(async (key: string, value: string) => {
      session.set(key, value);
    }),
  };
});

const INDEX: CatalogIndex = {
  bookCount: 2,
  books: [
    { id: "quijote", gutenbergId: 2000, title: "Don Quijote", author: "Miguel de Cervantes", cover: true, epubSha256: "aa" },
    { id: "azul", gutenbergId: 14, title: "Azul…", author: "Rubén Darío", cover: false },
  ],
};

const MANIFEST: BookVocabManifest = {
  v: 1,
  wordCount: 1000,
  uniqueForms: 2,
  forms: ["casa", "perenne"],
  entries: [
    { id: "e1", lemma: "casa", pos: "sustantivo", zipf: 6.1 },
    { id: "e2", lemma: "perenne", pos: "adjetivo", zipf: 2.1 },
    { id: "e3", lemma: "perenne", pos: "verbo", zipf: null },
  ],
  byForm: { casa: [0], perenne: [1, 2], perennemente: [] },
  missing: [],
};

const fetchStub = (impl: (url: string) => Promise<Response>) => {
  const spy = vi.fn(impl);
  vi.stubGlobal("fetch", spy);
  return spy;
};

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllGlobals();
  session.clear();
});

describe("listCatalog", () => {
  it("devuelve el índice y lo respalda en session", async () => {
    fetchStub(async () => jsonResponse(INDEX));
    const index = await listCatalog();
    expect(index?.bookCount).toBe(2);
    expect(session.get("catalogIndex:v1")).toBe(JSON.stringify(INDEX));
  });

  it("sin red cae al respaldo de session", async () => {
    session.set("catalogIndex:v1", JSON.stringify(INDEX));
    fetchStub(async () => { throw new Error("offline"); });
    const index = await listCatalog();
    expect(index?.books.map((b) => b.id)).toEqual(["quijote", "azul"]);
  });

  it("sin red ni caché devuelve null (la sección se omite)", async () => {
    fetchStub(async () => { throw new Error("offline"); });
    expect(await listCatalog()).toBeNull();
  });

  it("respuesta con forma inválida no se fía ni se guarda", async () => {
    fetchStub(async () => jsonResponse({ books: [{ id: 1 }] }));
    expect(await listCatalog()).toBeNull();
    expect(session.has("catalogIndex:v1")).toBe(false);
  });
});

describe("catalogVocab", () => {
  it("descarga el manifiesto y lo cachea por libro", async () => {
    const fetch = fetchStub(async (url) =>
      url === "/api/catalog/quijote/vocab" ? jsonResponse(MANIFEST) : jsonResponse(null, 404),
    );
    const manifest = await catalogVocab("quijote");
    expect(manifest?.uniqueForms).toBe(2);
    // Segunda llamada sale del caché: no vuelve a la red.
    const again = await catalogVocab("quijote");
    expect(again).toEqual(manifest);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("manifiesto inválido devuelve null", async () => {
    fetchStub(async () => jsonResponse({ v: 2 }));
    expect(await catalogVocab("quijote")).toBeNull();
  });

  it("el caché va por revisión del catálogo léxico del idioma", async () => {
    session.clear();
    // Un manifiesto guardado con otra revisión no se sirve: se vuelve a pedir.
    session.set("catalogVocab:v2:quijote", JSON.stringify(MANIFEST));
    session.set(
      `catalogVocab:v2:alice:r${LEXICON_CATALOG_REV.en - 1}`,
      JSON.stringify(MANIFEST),
    );
    const fetch = fetchStub(async () => jsonResponse(MANIFEST));
    await catalogVocab("quijote", undefined, "es");
    await catalogVocab("alice", undefined, "en");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(session.has(`catalogVocab:v2:alice:r${LEXICON_CATALOG_REV.en}`)).toBe(true);
  });
});

describe("downloadCatalogEpub", () => {
  it("devuelve un File con nombre de título y autor", async () => {
    fetchStub(async (url) =>
      url === "/api/catalog/quijote/epub?v=2"
        ? // Cuerpo de texto, no Blob: el Blob de jsdom no es el nativo
          // y el Response de Node 22 lo rechaza (`object.stream`).
          new Response("PK epub", { status: 200 })
        : jsonResponse(null, 404),
    );
    const file = await downloadCatalogEpub(INDEX.books[0]);
    expect(file).not.toBeNull();
    expect(file?.name).toBe("Don Quijote — Miguel de Cervantes.epub");
    expect(file?.type).toBe("application/epub+zip");
    // jsdom serializa las partes Blob como texto («[object Blob]»);
    // en el navegador el contenido viaja completo. Aquí basta saber
    // que llegó un File no vacío.
    expect(file?.size).toBeGreaterThan(0);
  });

  it("404 devuelve null", async () => {
    fetchStub(async () => jsonResponse(null, 404));
    expect(await downloadCatalogEpub(INDEX.books[0])).toBeNull();
  });

  it("401 lanza CatalogAuthError (la búsqueda pg- ofrece iniciar sesión)", async () => {
    fetchStub(async () => jsonResponse({ error: "sesión" }, 401));
    await expect(downloadCatalogEpub(INDEX.books[0])).rejects.toBeInstanceOf(
      CatalogAuthError,
    );
  });
});

describe("manifiesto → vista de predictSection", () => {
  it("entriesByFormOf no inventa fichas para «constructor»", () => {
    expect(entriesByFormOf(MANIFEST)["constructor"]).toBeUndefined();
  });

  it("entriesByFormOf reconstruye las fichas con campos slim", () => {
    const byForm = entriesByFormOf(MANIFEST);
    expect(byForm.casa[0].lemma).toBe("casa");
    expect(byForm.casa[0].zipf).toBe(6.1);
    // Dos acepciones de «perenne» conservan id propio tras dedupe.
    expect(byForm.perenne).toHaveLength(2);
    expect(byForm.perenne[1].pos).toBe("verbo");
  });

  it("manifestBookForms devuelve solo las formas del libro", () => {
    // «perennemente» existe en byForm como clave de respaldo pero no
    // es forma del libro: no entra a la cobertura.
    expect(manifestBookForms(MANIFEST)).toEqual(["casa", "perenne"]);
  });

  it("isCatalogIndex / isVocabManifest rechazan formas extrañas", () => {
    expect(isCatalogIndex(INDEX)).toBe(true);
    expect(isCatalogIndex({ books: "x" })).toBe(false);
    expect(isVocabManifest(MANIFEST)).toBe(true);
    expect(isVocabManifest({ v: 1 })).toBe(false);
  });
});

describe("getBookMoodTags / describeCatalogBook", () => {
  it("devuelve la sinopsis curada cuando el índice la trae", () => {
    const text = describeCatalogBook({
      id: "alice-wonderland",
      gutenbergId: 11,
      title: "Alice's Adventures in Wonderland",
      author: "Lewis Carroll",
      cover: false,
      synopsis: "Una niña cae por una madriguera.",
    });
    expect(text).toBe("Una niña cae por una madriguera.");
  });

  it("arma una nota editorial con extensión y etiquetas, sin la fecha de alta digital", () => {
    const text = describeCatalogBook({
      id: "sin-sinopsis",
      gutenbergId: 1,
      title: "Obra sin ficha",
      author: "Autor",
      cover: false,
      issued: "1890-01-01",
      wordCount: 36_000,
    });
    // `issued` es cuándo entró el libro digital al catálogo, no cuándo se publicó la obra.
    expect(text).not.toContain("Publicado en");
    expect(text).not.toContain("1890");
    expect(text).toContain("~3 h");
  });

  it("reconoce cuentos/teatro por título o subjects sin confundir «stories»", () => {
    expect(
      getBookMoodTags({
        id: "x",
        gutenbergId: 1,
        title: "Cuentos de la Alhambra",
        author: "A",
        cover: false,
      }),
    ).toContain("Cuentos y teatro");
    expect(
      getBookMoodTags({
        id: "y",
        gutenbergId: 1,
        title: "Alice's Adventures in Wonderland",
        author: "B",
        cover: false,
        subjects: ["Children's stories, English"],
      }),
    ).not.toContain("Cuentos y teatro");
    expect(
      getBookMoodTags({
        id: "z",
        gutenbergId: 1,
        title: "Obra",
        author: "C",
        cover: false,
        subjects: ["Short stories, English"],
      }),
    ).toContain("Cuentos y teatro");
  });
});

describe("getBookAffinityBadge (Fase 1)", () => {
  it("devuelve 'ideal' cuando el libro está cerca del nivel del lector", () => {
    const badge = getBookAffinityBadge("es", 0.0, 0.0);
    expect(badge.tone).toBe("ideal");
    expect(badge.label).toBe("Reto a tu medida");
  });

  it("devuelve 'relaxed' cuando el libro es más sencillo que el nivel del lector", () => {
    const badge = getBookAffinityBadge("es", -1.0, 0.0);
    expect(badge.tone).toBe("relaxed");
    expect(badge.label).toBe("Lectura fluida");
  });

  it("devuelve 'supported' con apoyo inteligente en L1 si el libro es más retador", () => {
    const badge = getBookAffinityBadge("es", 1.5, 0.0);
    expect(badge.tone).toBe("supported");
    expect(badge.label).toBe("Con apoyo");
  });

  it("devuelve 'supported' con apoyo bilingüe en L2 con theta bajo", () => {
    const badge = getBookAffinityBadge("en", 0.0, -0.6);
    expect(badge.tone).toBe("supported");
    expect(badge.label).toBe("Con apoyo");
  });

  it("soporta porcentajes de cobertura (> 10) con la escala única", () => {
    expect(getBookAffinityBadge("es", 95, 0.0).tone).toBe("relaxed");
    expect(getBookAffinityBadge("es", 94, 0.0).tone).toBe("ideal");
    expect(getBookAffinityBadge("es", 90, 0.0).tone).toBe("ideal");
    expect(getBookAffinityBadge("es", 86, 0.0).tone).toBe("ideal");
    expect(getBookAffinityBadge("es", 85, 0.0).tone).toBe("supported");
    expect(getBookAffinityBadge("es", 78, 0.0).tone).toBe("supported");
    // La etiqueta sale del número: ~82 % nunca dice «Lectura fluida».
    expect(getBookAffinityBadge("es", 82, 0.0).label).toBe("Con apoyo");
    expect(getBookAffinityBadge("es", 87, 0.0).label).toBe("Reto a tu medida");
  });

  it("ninguna descripción promete «sin esfuerzo»", () => {
    for (const value of [99, 90, 60, "A1", "B1", "C2"]) {
      expect(getBookAffinityBadge("es", value, 0).description).not.toMatch(/sin esfuerzo/i);
    }
  });

  it("soporta niveles MCER como string (A1, B1, C1)", () => {
    expect(getBookAffinityBadge("es", "A1", 0.0).tone).toBe("relaxed");
    expect(getBookAffinityBadge("es", "B1", 0.0).tone).toBe("ideal");
    expect(getBookAffinityBadge("es", "C1", 0.0).tone).toBe("supported");
  });

  it("soporta atajos de tono explícito ('ideal', 'relaxed', 'supported')", () => {
    expect(getBookAffinityBadge("es", "ideal").tone).toBe("ideal");
    expect(getBookAffinityBadge("es", "relaxed").tone).toBe("relaxed");
    expect(getBookAffinityBadge("es", "supported").tone).toBe("supported");
  });
});

describe("E15: Relatos de 10 min, escalera de inglés y Escáner de Cobertura", () => {
  it("isShortStory identifica únicamente libros con 0 < wordCount <= 5500", () => {
    expect(isShortStory({ wordCount: 5500 })).toBe(true);
    expect(isShortStory({ wordCount: 1200 })).toBe(true);
    expect(isShortStory({ wordCount: 5501 })).toBe(false);
    expect(isShortStory({ wordCount: 0 })).toBe(false);
    expect(isShortStory({ wordCount: undefined })).toBe(false);
  });

  it("englishLadderTier clasifica por cobertura confiable primero y luego por dificultad/extensión", () => {
    expect(
      englishLadderTier(
        { difficulty: "C1", wordCount: 90_000 },
        { percent: 95, measuredShare: 0.9 },
      ),
    ).toBe("start");
    expect(
      englishLadderTier(
        { difficulty: "A1", wordCount: 10_000 },
        { percent: 88, measuredShare: 0.85 },
      ),
    ).toBe("fluent");
    expect(
      englishLadderTier(
        { difficulty: "A1", wordCount: 10_000 },
        { percent: 72, measuredShare: 0.8 },
      ),
    ).toBe("unfiltered");
    // Cobertura no confiable cae al fallback
    expect(
      englishLadderTier(
        { difficulty: "A2", wordCount: 20_000 },
        { percent: 40, measuredShare: 0.2 },
      ),
    ).toBe("start");
    expect(englishLadderTier({ difficulty: "B1", wordCount: 40_000 })).toBe("fluent");
    expect(englishLadderTier({ wordCount: 120_000 })).toBe("unfiltered");
  });

  it("readingFitLabel y formatCoverageScannerSummary omiten datos no confiables y formatean estimados", () => {
    expect(readingFitLabel(undefined)).toBeNull();
    expect(readingFitLabel(0)).toBeNull();
    expect(readingFitLabel(0.95)).toBe("Entiendes ~95 % · Lectura fluida");
    expect(readingFitLabel(0.88)).toBe("Entiendes ~88 % · Reto a tu medida");
    expect(readingFitLabel(0.72)).toBe("Entiendes ~72 % · Con apoyo");
    // Confianza baja: número sin etiqueta.
    expect(readingFitLabel(0.88, "low")).toBe("Entiendes ~88 %");

    expect(
      formatCoverageScannerSummary({ percent: 90, measuredShare: 0.3, newWordsCount: 50 }),
    ).toBeNull();
    expect(
      formatCoverageScannerSummary(
        { percent: 93, measuredShare: 0.9, newWordsCount: 120 },
        25_000,
      ),
    ).toBe("Entiendes ~93 % · Reto a tu medida · ~12 palabras nuevas en el cap. 1");
  });
});

