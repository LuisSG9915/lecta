// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Journey from "./Journey";
import type {
  KnownWord,
  ReadingEvent,
  SavedAnnotation,
  SavedBookPosition,
  SavedInterval,
  SavedReview,
  SavedWord,
  StoredBook,
} from "../lib/idb";

import { emptyGameState, type GameState } from "../../shared/gamification";
import { READING_GOAL_KEY, serializeReadingGoal } from "../lib/reading-goal";

// Mocks de idb
let mockIntervals: SavedInterval[] = [];
let mockWords: SavedWord[] = [];
let mockPositions: SavedBookPosition[] = [];
let mockReviews: SavedReview[] = [];
let mockKnowledge: KnownWord[] = [];
let mockReadingEvents: ReadingEvent[] = [];
let mockAnnotations: SavedAnnotation[] = [];
let mockSessionKeys: string[] = [];
let mockSession: Record<string, string> = {};

vi.mock("../lib/idb", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../lib/idb")>();
  return {
    ...mod,
    captureDbScope: vi.fn(() => ({ dbName: "lecta", userId: null })),
    listIntervals: vi.fn(async () => mockIntervals),
    listSavedWords: vi.fn(async () => mockWords),
    listPositions: vi.fn(async () => mockPositions),
    listAllReviews: vi.fn(async () => mockReviews),
    listReadingEvents: vi.fn(async () => mockReadingEvents),
    listKnowledge: vi.fn(async () => mockKnowledge),
    listAnnotations: vi.fn(async () => mockAnnotations),
    listSessionKeys: vi.fn(async () => mockSessionKeys),
    loadSessionValue: vi.fn(async (key: string) => mockSession[key] ?? null),
    saveSessionValue: vi.fn(async () => {}),
  };
});

// Capas de historial simuladas: «atrás» = llamar al callback de la capa superior.
const overlayStack: Array<{ cb: () => void; released: boolean }> = [];
vi.mock("../lib/history", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../lib/history")>();
  return {
    ...mod,
    pushOverlay: vi.fn((cb: () => void) => {
      const entry = { cb, released: false };
      overlayStack.push(entry);
      return {
        release: () => {
          entry.released = true;
          const i = overlayStack.indexOf(entry);
          if (i >= 0) overlayStack.splice(i, 1);
        },
      };
    }),
  };
});
const userBack = () => {
  const top = overlayStack[overlayStack.length - 1];
  if (top) {
    overlayStack.pop();
    top.cb();
  }
};

// Mock de CompanionProvider
let mockCompanionContext: {
  enabled: boolean | null;
  name: string;
  stage: number;
  mood: string;
  state: GameState | null;
} | null = null;

vi.mock("./CompanionProvider", () => ({
  useCompanionSafe: vi.fn(() => mockCompanionContext),
}));

let mockUserPlan: { plan: "free" | "plus" } | null = null;
vi.mock("../lib/account-plan", () => ({
  useUserPlan: vi.fn(() => mockUserPlan),
}));

describe("Journey (Camino — Anillos y Píldoras)", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    mockIntervals = [
      {
        id: "int-1",
        bookHash: "book-1",
        startedAt: new Date("2026-10-10T10:00:00Z").getTime(),
        endedAt: new Date("2026-10-10T10:30:00Z").getTime(),
      },
    ];
    mockWords = [
      {
        key: "es:casa",
        form: "casa",
        lemma: "casa",
        language: "es",
        card: { state: 2, reps: 3, lapses: 0, stability: 100, difficulty: 3, due: 0, last_review: 0 },
        savedAt: new Date("2026-10-10T10:05:00Z").getTime(),
        contextSnippet: "Regresó a la casa antes del anochecer.",
        bookHash: "book-1",
      } as unknown as SavedWord,
      {
        key: "es:perro",
        form: "perro",
        lemma: "perro",
        language: "es",
        card: { state: 0, reps: 0, lapses: 0, stability: 0, difficulty: 0, due: 0, last_review: 0 },
        savedAt: new Date("2026-10-10T10:10:00Z").getTime(),
        bookHash: "book-1",
      } as unknown as SavedWord,
    ];
    mockPositions = [
      {
        bookHash: "book-1",
        sectionIndex: 10,
        progress: 1.0,
        scrollTop: 0,
        updatedAt: Date.now(),
      },
    ];
    mockReviews = [
      {
        id: "rev-1",
        language: "es",
        form: "casa",
        kind: "word",
        rating: "good",
        hints: 0,
        createdAt: new Date("2026-10-10T12:00:00Z").getTime(),
      },
    ];
    mockKnowledge = [];
    mockReadingEvents = [];
    mockAnnotations = [];
    mockCompanionContext = null;
    mockUserPlan = null;
    mockSessionKeys = [];
    mockSession = {};
  });

  afterEach(() => {
    if (root && container) {
      act(() => root?.unmount());
      container.remove();
    }
    root = null;
    container = null;
    vi.clearAllMocks();
  });

  const sampleBooks: Pick<StoredBook, "hash" | "name" | "title" | "author" | "language" | "cover">[] = [
    {
      hash: "book-1",
      name: "El Quijote.epub",
      title: "Don Quijote",
      author: "Miguel de Cervantes",
      language: "es",
    },
  ];

  const clickPill = async (label: string) => {
    const tabs = Array.from(
      container?.querySelectorAll<HTMLButtonElement>(".journey-pill-dock [role='tab']") ?? [],
    );
    const target = tabs.find((btn) => btn.textContent?.trim() === label);
    expect(target, `No se encontró la píldora «${label}»`).toBeTruthy();
    await act(async () => {
      target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  it("muestra en vista inicial Hoy: Seguir leyendo, anillos Hoy y 7 mini-anillos Esta semana", async () => {
    mockSession[READING_GOAL_KEY] = serializeReadingGoal(5, Date.now(), 1, null, 15 * 60_000);
    mockPositions = [
      {
        bookHash: "book-active",
        sectionIndex: 4,
        progress: 0.64,
        scrollTop: 0,
        updatedAt: Date.now(),
      },
      {
        bookHash: "book-second",
        sectionIndex: 2,
        progress: 0.28,
        scrollTop: 0,
        updatedAt: Date.now() - 10_000,
      },
    ];
    mockIntervals = [
      {
        id: "int-today",
        bookHash: "book-active",
        startedAt: Date.now() - 12 * 60_000,
        endedAt: Date.now(),
      },
    ];

    const booksWithActive: typeof sampleBooks = [
      ...sampleBooks,
      {
        hash: "book-active",
        name: "great-gatsby.epub",
        title: "The Great Gatsby",
        author: "F. Scott Fitzgerald",
        language: "en",
      },
      {
        hash: "book-second",
        name: "soledad.epub",
        title: "Cien años de soledad",
        author: "Gabriel García Márquez",
        language: "es",
      },
    ];

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: booksWithActive }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Barra inferior de 5 píldoras con «Hoy» activa por defecto
    const dockTabs = Array.from(
      container?.querySelectorAll(".journey-pill-dock [role='tab']") ?? [],
    );
    expect(dockTabs.map((t) => t.textContent?.trim())).toEqual([
      "Hoy",
      "Mes y ritmo",
      "Vocabulario",
      "Libros",
      "Compañero",
    ]);
    expect(dockTabs[0]?.getAttribute("aria-selected")).toBe("true");

    // Tarjeta 1: Seguir leyendo + alternador 1/2
    const continueCard = container?.querySelector(".journey-continue-card");
    expect(continueCard?.textContent).toContain("Seguir leyendo");
    expect(continueCard?.textContent).toContain("The Great Gatsby");
    expect(continueCard?.textContent).toContain("64%");
    expect(continueCard?.textContent).toContain("1/2");

    // Alternar al segundo libro en curso
    const nextBookBtn = container?.querySelector("button[aria-label='Siguiente libro en curso']");
    await act(async () => {
      nextBookBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(continueCard?.textContent).toContain("Cien años de soledad");
    expect(continueCard?.textContent).toContain("2/2");

    // Tarjeta 2: Hoy con anillos concéntricos SVG
    const todayCard = container?.querySelector(".journey-today");
    expect(todayCard?.querySelector(".journey-rings-svg")).toBeTruthy();
    expect(todayCard?.textContent).toContain("Meta: 15 min");
    expect(todayCard?.textContent).toContain("Lectura");
    expect(todayCard?.textContent).toContain("Herbario");
    expect(todayCard?.textContent).toContain("Racha");

    // Tarjeta 3: Esta semana con 7 mini-anillos L M X J V S D y Escudo de Ronroneo
    const weekCard = container?.querySelector(".journey-week-card");
    const dayLabels = Array.from(weekCard?.querySelectorAll(".journey-day-label") ?? []).map(
      (el) => el.textContent?.trim(),
    );
    expect(dayLabels).toEqual(["L", "M", "X", "J", "V", "S", "D"]);
    expect(weekCard?.querySelectorAll(".journey-mini-ring").length).toBe(7);
    expect(weekCard?.textContent).toContain("Escudo de Ronroneo");
    expect(weekCard?.textContent).toContain("de 5 días");
    expect(weekCard?.textContent).toContain("Media");
  });

  it("navega entre las 5 píldoras y muestra el contenido correcto en cada una", async () => {
    mockUserPlan = { plan: "free" };
    const baseState = emptyGameState();
    mockCompanionContext = {
      enabled: true,
      name: "Michi",
      stage: 2,
      mood: "awake",
      state: { ...baseState, xp: 120 },
    };

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container?.querySelector("[data-pane='today']")).toBeTruthy();
    expect(container?.querySelector("[data-pane='month']")).toBeNull();

    // Mes y ritmo
    await clickPill("Mes y ritmo");
    expect(container?.querySelector("[data-pane='month']")).toBeTruthy();
    expect(container?.querySelector("[data-testid='journey-insights']")).toBeTruthy();
    expect(container?.textContent).toContain("Récords personales");
    expect(container?.querySelector("[data-testid='journey-plus-note']")).toBeTruthy();

    // Vocabulario
    await clickPill("Vocabulario");
    expect(container?.querySelector("[data-pane='vocab']")).toBeTruthy();
    expect(container?.textContent).toContain("Vocabulario por etapas");
    expect(container?.textContent).toContain("Asentada");
    expect(container?.textContent).toContain("Aprendiendo");
    expect(container?.textContent).toContain("Nueva");
    expect(container?.querySelector("[data-testid='flowing-words-evidence']")).toBeTruthy();
    expect(container?.textContent).not.toContain("repasos vencidos");

    // Libros
    await clickPill("Libros");
    expect(container?.querySelector("[data-pane='books']")).toBeTruthy();
    expect(container?.textContent).toContain("Tiempo leído");
    expect(container?.textContent).toContain("Libro terminado");
    expect(container?.textContent).toContain("Libros concluidos");
    expect(container?.textContent).toContain("Don Quijote");

    // Compañero
    await clickPill("Compañero");
    expect(container?.querySelector("[data-pane='companion']")).toBeTruthy();
    expect(container?.textContent).toContain("Compañero · Michi");
    expect(container?.textContent).toContain("Pasaporte de Sellos");
  });

  it("ejecuta 1-toque en Continuar (onOpenBook) y Repasar (onOpenVocab)", async () => {
    const onOpenBook = vi.fn();
    const onOpenVocab = vi.fn();

    mockPositions = [
      {
        bookHash: "book-active",
        sectionIndex: 3,
        progress: 0.42,
        scrollTop: 0,
        updatedAt: Date.now(),
      },
    ];
    mockWords = [
      {
        key: "es:alba",
        form: "alba",
        lemma: "alba",
        language: "es",
        card: { state: 2, reps: 1, lapses: 0, stability: 2, difficulty: 5, due: 1, last_review: 1 },
        savedAt: 1_000,
        bookHash: "book-active",
      } as unknown as SavedWord,
    ];

    const booksWithActive: typeof sampleBooks = [
      {
        hash: "book-active",
        name: "pedro-paramo.epub",
        title: "Pedro Páramo",
        author: "Juan Rulfo",
        language: "es",
      },
    ];

    await act(async () => {
      root?.render(
        h(Journey, {
          onClose: vi.fn(),
          books: booksWithActive,
          onOpenBook,
          onOpenVocab,
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const continueBtn = Array.from(container?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.trim() === "Continuar",
    );
    expect(continueBtn).toBeTruthy();
    await act(async () => {
      continueBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onOpenBook).toHaveBeenCalledWith("book-active");

    const reviewBtn = Array.from(container?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.trim() === "Repasar",
    );
    expect(reviewBtn).toBeTruthy();
    await act(async () => {
      reviewBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onOpenVocab).toHaveBeenCalledTimes(1);

    // También desde la píldora Libros
    await clickPill("Libros");
    const booksContinueBtn = Array.from(container?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.trim() === "Continuar",
    );
    await act(async () => {
      booksContinueBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onOpenBook).toHaveBeenCalledTimes(2);
    expect(onOpenBook).toHaveBeenLastCalledWith("book-active");
  });

  it("acota la dosis de hoy a 5 palabras (~2 min) cuando hay backlog grande", async () => {
    mockWords = Array.from({ length: 24 }, (_, idx) => ({
      key: `es:w${idx}`,
      form: `palabra${idx}`,
      lemma: `palabra${idx}`,
      language: "es",
      card: { state: 2, reps: 1, lapses: 0, stability: 2, difficulty: 5, due: 1, last_review: 1 },
      savedAt: 1_000 + idx,
      bookHash: "book-1",
    })) as unknown as SavedWord[];

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    const todayBlock = container?.querySelector(".journey-today")?.textContent ?? "";
    expect(todayBlock).toContain("Dosis diaria amable: 5 palabras (~2 min)");
    expect(todayBlock).toContain("El resto se reparte con calma");
    expect(todayBlock).not.toContain("24 repasos vencidos");
  });

  it("termina la carga y ofrece reintentar cuando una lectura no responde", async () => {
    const idbModule = await import("../lib/idb");
    vi.mocked(idbModule.listIntervals).mockImplementationOnce(
      () => new Promise<SavedInterval[]>(() => {}),
    );
    vi.useFakeTimers();
    const onClose = vi.fn();
    await act(async () => {
      root?.render(h(Journey, { onClose, books: sampleBooks }));
    });

    expect(container?.textContent).toContain("Cargando tu camino");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_100);
    });

    expect(container?.textContent).not.toContain("Cargando tu camino");
    expect(container?.textContent).toContain("Camino");
    expect(container?.textContent).toContain("Reintentar");
    vi.useRealTimers();
  });

  it("llama a onClose al pulsar el botón Cerrar", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root?.render(h(Journey, { onClose, books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    const closeBtn = container?.querySelector("button[aria-label='Cerrar camino']");
    expect(closeBtn).toBeTruthy();
    await act(async () => {
      closeBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onClose).toHaveBeenCalled();
  });

  it("respeta companionEnabled = false (oculta nota en Hoy y Santuario en Compañero)", async () => {
    mockCompanionContext = {
      enabled: false,
      name: "Michi",
      stage: 1,
      mood: "sleepy",
      state: null,
    };

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    // En Hoy no hay nota del compañero
    expect(container?.querySelector(".journey-cat-strip")).toBeNull();
    expect(container?.textContent).not.toContain("Michi");

    // En Compañero no se renderiza santuario ni sellos
    await clickPill("Compañero");
    expect(container?.textContent).not.toContain("Compañero · Michi");
    expect(container?.querySelector(".journey-sanctuary")).toBeNull();
    expect(container?.querySelector(".journey-companion-section")).toBeNull();
  });

  it("muestra la sección del compañero con nivel y sellos sin duplicar Sendero de Tinta", async () => {
    const baseState = emptyGameState();
    mockCompanionContext = {
      enabled: true,
      name: "Michi",
      stage: 2,
      mood: "awake",
      state: {
        ...baseState,
        xp: 120,
        stats: {
          ...baseState.stats,
          streakDays: 4,
        },
        achievements: { palabra_1: Date.now() },
      },
    };

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Nota discreta en Hoy lleva a la píldora Compañero
    const catStrip = container?.querySelector(".journey-cat-strip");
    expect(catStrip).toBeTruthy();
    await act(async () => {
      catStrip?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const text = container?.textContent ?? "";
    expect(text).toContain("Compañero · Michi");
    expect(text).toContain("Nivel del compañero");
    expect(container?.querySelector(".journey-companion-section")).toBeTruthy();
    expect(container?.querySelectorAll(".journey-seal-item").length).toBe(8);
    expect(text).not.toContain("Rango Literario");
    expect(text).not.toContain("El Sendero de Tinta");
    expect(text).not.toContain("pts de tinta");
  });

  it("pinta el sol bermellón solo en la etapa máxima del gato (bibliotecario)", async () => {
    const baseState = emptyGameState();
    const renderAt = async (stage: number) => {
      mockCompanionContext = {
        enabled: true,
        name: "Michi",
        stage,
        mood: "awake",
        state: { ...baseState, xp: stage === 4 ? 2200 : 120 },
      };
      await act(async () => {
        root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
      });
      await act(async () => {
        await Promise.resolve();
      });
      await clickPill("Compañero");
      return container?.querySelector(".journey-sanctuary-sun") ?? null;
    };

    expect(await renderAt(2)).toBeNull();
    const sun = await renderAt(4);
    expect(sun).toBeTruthy();
    expect(sun?.getAttribute("aria-hidden")).toBe("true");
  });

  it("muestra «Antes te detuvo, hoy fluye» con palabras reales y omite la curva sintética SVG", async () => {
    mockKnowledge = [
      {
        key: "es:vislumbrar",
        language: "es",
        lemma: "vislumbrar",
        known: true,
        source: "passive_frontier",
        updatedAt: 1,
      },
      {
        key: "es:alborada",
        language: "es",
        lemma: "alborada",
        known: true,
        source: "preparation",
        updatedAt: 1,
      },
      {
        key: "es:inmarcesible",
        language: "es",
        lemma: "inmarcesible",
        known: true,
        source: "in-chapter-lookup",
        updatedAt: 1,
      },
    ];
    mockReviews.push({
      id: "rev-reenc-1",
      language: "es",
      form: "casa",
      kind: "reencounter",
      rating: "good",
      hints: 0,
      createdAt: new Date("2026-10-12T12:00:00Z").getTime(),
    });

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickPill("Vocabulario");

    const flowing = container?.querySelector("[data-testid='flowing-words-evidence']");
    expect(flowing?.textContent).toContain("Antes te detuvo, hoy fluye");
    expect(flowing?.textContent).toContain("casa");
    expect(flowing?.textContent).toContain("Reencontrada sin pausa");
    expect(flowing?.textContent).toContain("Don Quijote");

    expect(container?.querySelector(".journey-lexical-curve")).toBeNull();
    expect(container?.textContent).not.toContain("Nivel léxico ·");
    expect(container?.textContent).toContain("Absorbidas de corrido (2)");
    expect(container?.textContent).toContain("Exploradas al tocar (3)");
  });

  it("muestra cuántos capítulos sentiste al día y reconoce con honestidad si aún faltan sesiones", async () => {
    mockSessionKeys = [
      "chapterFollow:v1:book-1:Cap%201",
      "chapterFollow:v1:book-1:Cap%202",
    ];
    mockSession = {
      "chapterFollow:v1:book-1:Cap%201": JSON.stringify({ version: 1, level: "al-dia", updatedAt: 1 }),
      "chapterFollow:v1:book-1:Cap%202": JSON.stringify({ version: 1, level: "perdido", updatedAt: 2 }),
    };

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await clickPill("Vocabulario");

    expect(container?.textContent).toContain("Seguiste el hilo en 1 de 2 capítulos (50%)");
    expect(container?.querySelector("[data-testid='real-lookup-trend']")?.textContent).toContain(
      "Aún reunimos sesiones suficientes",
    );
  });

  it("renderiza píldoras de idioma y tarjetas honestas para multilingüe (Español e Inglés) sin curva sintética", async () => {
    mockKnowledge = [
      {
        key: "es:vislumbrar",
        language: "es",
        lemma: "vislumbrar",
        known: true,
        source: "passive",
        updatedAt: 1,
      },
      {
        key: "en:whisper",
        language: "en",
        lemma: "whisper",
        known: true,
        source: "passive",
        updatedAt: 1,
      },
    ];

    const multilingualBooks: Pick<StoredBook, "hash" | "name" | "title" | "author" | "language" | "cover">[] = [
      ...sampleBooks,
      {
        hash: "book-en",
        name: "Great Gatsby.epub",
        title: "The Great Gatsby",
        author: "F. Scott Fitzgerald",
        language: "en",
      },
    ];

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: multilingualBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickPill("Vocabulario");

    const pills = container?.querySelectorAll(".journey-lang-pill");
    expect(pills?.length).toBeGreaterThanOrEqual(2);
    const cards = container?.querySelectorAll(".journey-lang-card");
    expect(cards?.length).toBe(2);
    expect(container?.querySelectorAll(".journey-lexical-curve").length).toBe(0);

    const enPill = Array.from(pills || []).find((p) => p.textContent?.includes("Inglés"));
    await act(async () => {
      enPill?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const filteredCards = container?.querySelectorAll(".journey-lang-card");
    expect(filteredCards?.length).toBe(1);
    expect(filteredCards?.[0].textContent).toContain("Inglés");
  });

  it("Buzón del Gato muestra cartas vivas con hechos reales (libro concluido y palabra dominada)", async () => {
    mockCompanionContext = {
      enabled: true,
      name: "Michi",
      stage: 2,
      mood: "awake",
      state: emptyGameState(),
    };

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickPill("Compañero");

    const inboxBtn = container?.querySelector("button[aria-label^='Buzón del Gato']");
    expect(inboxBtn).toBeTruthy();
    await act(async () => {
      inboxBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const inbox = container?.querySelector(".journey-inbox-list")?.textContent ?? "";
    expect(inbox).toContain("Cerraste «Don Quijote»");
    expect(inbox).toContain("¡Dominaste «casa»!");
    expect(inbox).not.toContain("Sendero de tinta");
  });

  it("Buzón del Gato muestra carta inicial serena solo cuando aún no hay hechos reales", async () => {
    mockWords = [];
    mockPositions = [];
    mockReviews = [];
    mockCompanionContext = {
      enabled: true,
      name: "Michi",
      stage: 1,
      mood: "awake",
      state: emptyGameState(),
    };

    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickPill("Compañero");

    const inboxBtn = container?.querySelector("button[aria-label^='Buzón del Gato']");
    await act(async () => {
      inboxBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const inbox = container?.querySelector(".journey-inbox-list")?.textContent ?? "";
    expect(inbox).toContain("Bienvenido a tu rincón de lectura");
    expect(inbox).not.toContain("Sendero de tinta");
  });

  it("permite abrir el Colofón y el Exlibris en «Libros concluidos»", async () => {
    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickPill("Libros");

    const colophonBtn = [...(container?.querySelectorAll("button.exlibris-action-btn") ?? [])].find((b) =>
      b.textContent?.includes("Ver colofón"),
    );
    expect(colophonBtn).toBeTruthy();

    await act(async () => {
      (colophonBtn as HTMLButtonElement).click();
    });
    for (let i = 0; i < 200; i += 1) {
      if (document.body.textContent?.includes("Colofón")) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    }
    expect(document.body.textContent).toContain("Colofón");
    expect(document.body.textContent).toContain("Don Quijote");

    const closeColophon = [...document.body.querySelectorAll(".colophon-sheet button")].find((b) =>
      b.textContent?.includes("Cerrar"),
    );
    await act(async () => {
      (closeColophon as HTMLButtonElement)?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });

    const exlibrisBtn = [...(container?.querySelectorAll("button.exlibris-action-btn") ?? [])].find((b) =>
      b.textContent?.includes("Guardar Exlibris"),
    );
    expect(exlibrisBtn).toBeTruthy();
    await act(async () => {
      (exlibrisBtn as HTMLButtonElement).click();
    });
    for (let i = 0; i < 200; i += 1) {
      if (document.body.textContent?.includes("Descargar PNG")) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    }
    expect(document.body.textContent).toContain("Exlibris");
    expect(document.body.textContent).toContain("30 min");
  });

  it("tocar un sello abre su detalle y «atrás» lo cierra", async () => {
    mockCompanionContext = {
      enabled: true,
      name: "Michi",
      stage: 2,
      mood: "awake",
      state: emptyGameState(),
    };
    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickPill("Compañero");

    const seal = container?.querySelector<HTMLButtonElement>("button.journey-seal-item");
    expect(seal).toBeTruthy();
    await act(async () => {
      seal?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const dlg = document.querySelector(".journey-seal-detail");
    expect(dlg).toBeTruthy();
    expect(dlg?.textContent).toContain("Llevas 0");
    await act(async () => userBack());
    await act(async () => {
      await Promise.resolve();
    });
    const after = document.querySelector(".journey-seal-detail");
    expect(after === null || after.getAttribute("data-closing") === "true").toBe(true);
  });

  it("renderiza iconos SVG sin emojis ni símbolos Unicode de sistema en el DOM", async () => {
    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container?.textContent ?? "").not.toMatch(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]|\uFE0F/u,
    );
  });
});
