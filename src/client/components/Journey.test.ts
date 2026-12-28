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

describe("Journey (Camino)", () => {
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

  // Abre el detalle desde su fila; si ya hay otro abierto, vuelve antes.
  const openRow = async (label: string) => {
    const press = (btn?: HTMLButtonElement | null) =>
      act(async () => {
        btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
      });
    const back = container?.querySelector<HTMLButtonElement>("button[aria-label='Volver a Camino']");
    if (back) await press(back);
    const target = [...(container?.querySelectorAll<HTMLButtonElement>(".page-row") ?? [])].find(
      (btn) => btn.firstChild?.textContent === label,
    );
    expect(target, `No se encontró la fila «${label}»`).toBeTruthy();
    await press(target);
  };
  const render = async (props: Partial<Parameters<typeof Journey>[0]> = {}) => {
    await act(async () => {
      root?.render(h(Journey, { onClose: vi.fn(), books: sampleBooks, ...props }));
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  };
  const text = () => container?.textContent ?? "";

  it("la portada dice lo de hoy, la semana, dos cifras y las filas de detalle", async () => {
    mockSession[READING_GOAL_KEY] = serializeReadingGoal(5, Date.now(), 1, null, 15 * 60_000);
    const noon = new Date();
    noon.setHours(0, 0, 0, 0);
    mockIntervals = [
      { id: "hoy", bookHash: "book-1", startedAt: noon.getTime(), endedAt: noon.getTime() + 9 * 60_000 },
    ] as SavedInterval[];
    mockReviews = ["casa", "casa", "perro"].map((form, i) => ({
      id: `r${i}`,
      language: "es",
      form,
      kind: "word",
      rating: "good",
      hints: 0,
      createdAt: Date.now(),
    })) as unknown as SavedReview[];
    await render({ presentation: "page" });

    expect(text()).toContain("9 de 15 min");
    expect(container?.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("60");
    // 9 minutos no llegan a la meta de 15: el día queda empezado, no cumplido.
    expect(text()).toContain("0 de 5 días");
    const days = [...container!.querySelectorAll(".journey-day")];
    expect(days.map((d) => d.firstChild?.textContent)).toEqual(["L", "M", "X", "J", "V", "S", "D"]);
    expect(container?.querySelectorAll('.journey-day[data-state="some"]')).toHaveLength(1);
    expect(container?.querySelector(".journey-day[aria-current='date']")?.textContent).toContain("9 min");
    expect(container?.querySelector(".journey-stats")?.textContent).toBe(
      "2palabras guardadas1libro terminado",
    );
    // La misma palabra repasada dos veces cuenta una.
    expect(text()).toContain("Leíste 9 min en 1 día y repasaste 2 palabras.");
    expect(text()).toContain("Escudo de Ronroneo");
    expect([...container!.querySelectorAll(".page-row")].map((b) => b.textContent)).toEqual([
      "Ritmo del mes",
      "Vocabulario",
      "Libros terminados",
    ]);
    expect(text()).not.toContain("Seguir leyendo");
  });

  it("como página no es una ventana: ni diálogo, ni botón «Cerrar»", async () => {
    await render({ presentation: "page" });
    expect(container?.querySelector("[role='dialog']")).toBeNull();
    expect(container?.querySelector("button[aria-label='Cerrar camino']")).toBeNull();
  });

  it("una cuenta sin lectura ni palabras ve la invitación en vez de ceros", async () => {
    mockIntervals = [];
    mockWords = [];
    mockPositions = [];
    mockReviews = [];
    const onClose = vi.fn();
    await render({ presentation: "page", onClose });
    expect(text()).toContain("Lee unos minutos y aquí verás tu camino.");
    expect(container?.querySelector("[data-pane='today']")).toBeNull();
    const pick = [...container!.querySelectorAll("button")].find((b) => b.textContent === "Elegir un libro");
    await act(async () => pick?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("cada fila abre su detalle y «atrás» vuelve a la portada con el foco en ella", async () => {
    mockUserPlan = { plan: "free" };
    mockCompanionContext = {
      enabled: true,
      name: "Michi",
      stage: 2,
      mood: "awake",
      state: { ...emptyGameState(), xp: 120 },
    };
    await render();

    await openRow("Ritmo del mes");
    expect(container?.querySelector("[data-pane='today']")).toBeNull();
    expect(container?.querySelector(".journey-title")?.textContent).toBe("Ritmo del mes");
    expect(container?.querySelector("[data-testid='journey-insights']")).toBeTruthy();
    expect(text()).toContain("Récords personales");
    expect(container?.querySelector("[data-testid='journey-plus-note']")).toBeTruthy();
    await act(async () => userBack());
    expect(container?.querySelector("[data-pane='today']")).toBeTruthy();
    expect(document.activeElement?.id).toBe("journey-row-month");

    await openRow("Vocabulario");
    expect(text()).toContain("Vocabulario por etapas");
    expect(container?.querySelector("[data-testid='flowing-words-evidence']")).toBeTruthy();
    expect(text()).not.toContain("repasos vencidos");

    await openRow("Libros terminados");
    expect(text()).toContain("Tiempo leído");
    expect(text()).toContain("Libros concluidos");
    expect(text()).toContain("Don Quijote");

    await openRow("Tu gato");
    expect(text()).toContain("Compañero · Michi");
    expect(text()).toContain("Pasaporte de Sellos");
  });

  it("cuenta las palabras como los filtros del Herbario", async () => {
    const saved = (form: string, over = {}) =>
      ({ key: `es:${form}`, form, lemma: form, language: "es", savedAt: 1, bookHash: "book-1", ...over }) as unknown as SavedWord;
    const card = (stability: number, reps: number) => ({ state: 2, reps, lapses: 0, stability, difficulty: 5, due: 0, last_review: 0 });
    mockWords = [
      saved("nunca-vista"),
      // Vista en la ficha y aún sin repasos: ya no es nueva.
      saved("vista", { card: card(0, 0) }),
      saved("firme", { card: card(20, 4) }),
    ];
    mockSession["learnExposure:v1"] = JSON.stringify({ version: 1, seen: { "es:vista": { at: 1, verdict: "learn" } }, updatedAt: 1 });
    await render();
    await openRow("Vocabulario");
    expect(container?.querySelector(".vocab-progress-legend")?.textContent).toBe("Dominadas1En práctica1Nuevas1");
  });

  it("abre el Herbario y un libro en curso desde los detalles", async () => {
    const onOpenBook = vi.fn();
    const onOpenVocab = vi.fn();
    mockPositions = [
      { bookHash: "book-1", sectionIndex: 3, progress: 0.42, scrollTop: 0, updatedAt: Date.now() },
    ] as unknown as SavedBookPosition[];
    await render({ onOpenBook, onOpenVocab });
    const press = (label: string) =>
      act(async () =>
        [...container!.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)?.click(),
      );
    await openRow("Vocabulario");
    await press("Abrir Herbario");
    expect(onOpenVocab).toHaveBeenCalledTimes(1);
    await openRow("Libros terminados");
    await press("Continuar");
    expect(onOpenBook).toHaveBeenCalledWith("book-1");
  });

  it("acota la dosis a 5 palabras cuando hay muchas vencidas", async () => {
    mockWords = Array.from({ length: 24 }, (_, idx) => ({
      key: `es:w${idx}`,
      form: `palabra${idx}`,
      lemma: `palabra${idx}`,
      language: "es",
      card: { state: 2, reps: 1, lapses: 0, stability: 2, difficulty: 5, due: 1, last_review: 1 },
      savedAt: 1_000 + idx,
      bookHash: "book-1",
    })) as unknown as SavedWord[];
    await render();
    await openRow("Vocabulario");
    expect(text()).toContain("5 palabras listas para repasar");
    expect(text()).not.toContain("24 repasos vencidos");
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

  it("con el compañero apagado no se pinta el gato ni su fila", async () => {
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

    expect(container?.querySelector(".journey-cat")).toBeNull();
    expect(container?.querySelector("#journey-row-companion")).toBeNull();
    expect(container?.textContent).not.toContain("Michi");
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

    // El gato de la portada lleva a su detalle.
    const catStrip = container?.querySelector(".journey-cat");
    expect(catStrip?.textContent).toContain("Nivel");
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
      await openRow("Tu gato");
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
    await openRow("Vocabulario");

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
    await openRow("Vocabulario");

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
    await openRow("Vocabulario");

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
    await openRow("Tu gato");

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
    await openRow("Tu gato");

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
    await openRow("Libros terminados");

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
    await openRow("Tu gato");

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
