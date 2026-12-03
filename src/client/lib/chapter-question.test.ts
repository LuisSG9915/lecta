// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionStore = new Map<string, string>();
const loadUseAiMock = vi.fn(async () => true);
const accountFetchMock = vi.fn();
const listCatalogMock = vi.fn(async () => ({
  books: [{ id: "quijote", epubSha256: "hash-publico" }],
}));

vi.mock("./idb", () => ({
  loadSessionValue: vi.fn(async (key: string) => sessionStore.get(key) ?? null),
  saveSessionValue: vi.fn(async (key: string, value: string) => {
    sessionStore.set(key, value);
  }),
  StaleScopeError: class StaleScopeError extends Error {},
}));

vi.mock("./ai-pref", () => ({
  loadUseAi: () => loadUseAiMock(),
}));

vi.mock("./account-fetch", () => ({
  accountFetch: (...args: unknown[]) => accountFetchMock(...args),
}));

vi.mock("./catalog", () => ({
  listCatalog: () => listCatalogMock(),
}));

import {
  buildLocalChapterQuestion,
  pickKeyPassages,
  requestChapterQuestion,
} from "./chapter-question";

const SAMPLE_CHAPTER = [
  "La casa permanecía en silencio mientras el viento golpeaba los postigos de madera vieja durante toda la tarde.",
  "Clara revisó la carta doblada junto a la lámpara sin decidirse todavía a abrir el sobre lacrado.",
  "Al caer la noche guardó el sobre en el bolsillo del abrigo y salió al patio bajo la lluvia fina.",
].join("\n\n");

describe("chapter-question (H8)", () => {
  beforeEach(() => {
    sessionStore.clear();
    loadUseAiMock.mockReset().mockResolvedValue(true);
    accountFetchMock.mockReset();
    listCatalogMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("buildLocalChapterQuestion genera 3 matices offline con citas reales y sin tono de examen", () => {
    const q = buildLocalChapterQuestion(SAMPLE_CHAPTER, "es");
    expect(q).not.toBeNull();
    expect(q!.source).toBe("local");
    expect(q!.options).toHaveLength(3);
    expect(q!.options[0].anchorQuote).toBeTruthy();
    expect(q!.options[2].anchorQuote).toContain("lluvia fina");
    expect(JSON.stringify(q)).not.toMatch(/correcto|incorrecto|puntaje/i);
  });

  it("pickKeyPassages respeta el presupuesto máximo e incluye el cierre", () => {
    const longChapter = Array.from(
      { length: 20 },
      (_, i) => `Párrafo ${i + 1}: ` + "El sendero avanzaba despacio entre los árboles húmedos. ".repeat(6),
    ).join("\n\n");
    const picked = pickKeyPassages(longChapter, 1200);
    expect(picked.length).toBeLessThanOrEqual(1200);
    expect(picked).toContain("Párrafo 20:");
  });

  it("requestChapterQuestion usa respaldo local sin red cuando useAi es false", async () => {
    loadUseAiMock.mockResolvedValueOnce(false);
    const res = await requestChapterQuestion({
      bookHash: "hash-privado",
      sectionIndex: 2,
      text: SAMPLE_CHAPTER,
    });
    expect(res?.source).toBe("local");
    expect(accountFetchMock).not.toHaveBeenCalled();
  });

  it("requestChapterQuestion cachea en IndexedDB por (bookHash, sectionIndex) y envía catalogId solo para libros públicos", async () => {
    accountFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        question: "¿Qué sugiere que Clara guarde la carta sin abrirla?",
        options: [
          { label: "Prefiere esperar el momento adecuado", reflection: "Postergar a veces protege la calma.", anchorQuote: "guardó el sobre en el bolsillo" },
          { label: "Intuye lo que dice y duda", reflection: "Anticipar una noticia pesa tanto como leerla." },
          { label: "Necesita aire antes de decidir", reflection: "Salir a la lluvia abre un espacio propio." },
        ],
      }),
    });

    const first = await requestChapterQuestion({
      bookHash: "hash-publico",
      sectionIndex: 3,
      text: SAMPLE_CHAPTER,
      bookTitle: "Don Quijote",
      chapterTitle: "Capítulo III",
      language: "es",
      nativeLanguage: "es",
    });

    expect(first?.source).toBe("ai");
    expect(accountFetchMock).toHaveBeenCalledTimes(1);
    const sentBody = JSON.parse(String((accountFetchMock.mock.calls[0][1] as RequestInit).body));
    expect(sentBody.catalogId).toBe("quijote");

    // Segunda petición al mismo punto sale de IndexedDB sin llamar al servidor
    const second = await requestChapterQuestion({
      bookHash: "hash-publico",
      sectionIndex: 3,
      text: SAMPLE_CHAPTER,
    });
    expect(second).toEqual(first);
    expect(accountFetchMock).toHaveBeenCalledTimes(1);
  });

  it("requestChapterQuestion cae al respaldo local cuando el endpoint falla", async () => {
    accountFetchMock.mockResolvedValueOnce({ ok: false, status: 402 });
    const res = await requestChapterQuestion({
      bookHash: "hash-privado",
      sectionIndex: 1,
      text: SAMPLE_CHAPTER,
    });
    expect(res?.source).toBe("local");
    expect(res?.options).toHaveLength(3);
  });
});
