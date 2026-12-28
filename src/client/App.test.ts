// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { authClient } from "./lib/auth";
import {
  deleteAccountDb,
  getStoredBook,
  listBookOps,
  listStoredBooks,
  loadSessionValue,
} from "./lib/idb";
import { PENDING_DELETE_KEY } from "./lib/account-cleanup";
import { listRemoteBooks } from "./lib/books";
import { syncPositions } from "./lib/positions-sync";
import { downloadCatalogEpub } from "./lib/catalog";
import { readFileSync } from "node:fs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock("./lib/auth", () => ({
  authClient: {
    useSession: vi.fn(() => ({ data: null, isPending: false })),
  },
}));

// Orden observable del cierre: el lector guarda su posición, después se
// desmonta y solo entonces sincroniza. Con «atrás» del navegador el
// cierre no pasa por el guardado del lector, y el sync llegaba a leer
// la fila vieja (ver el comentario de closeReader en App.tsx).
const closeOrder: string[] = [];

vi.mock("./components/Reader", async () => {
  const { createElement, useEffect } = await import("react");
  const ReaderStub = ({
    bookHash,
    positionFlushRef,
  }: {
    bookHash: string;
    positionFlushRef?: { current: (() => Promise<unknown>) | null };
  }) => {
    useEffect(() => {
      if (!positionFlushRef) return;
      positionFlushRef.current = async () => {
        closeOrder.push("flush");
        return { bookHash, sectionIndex: 0, scrollTop: 0, progress: 0.42 };
      };
      return () => {
        positionFlushRef.current = null;
      };
    }, [positionFlushRef, bookHash]);
    return createElement("div", { className: "reader-stub" });
  };
  return { default: ReaderStub };
});

// La estantería real jala portadas y metadatos del EPUB; la prueba es del
// aviso de conflicto, así que el estante queda reducido a su contrato.
vi.mock("./components/Shelf", async () => {
  const { createElement } = await import("react");
  return {
    default: ({
      library,
      checking,
      onOpen,
      onRemove,
    }: {
      library: { hash: string; name: string }[];
      checking?: boolean;
      onOpen: (item: never) => void;
      onRemove?: (hash: string) => void;
    }) => {
      if (checking) {
        return createElement("p", { className: "status" }, "Preparando tu estantería…");
      }
      return createElement(
        "ul",
        { className: "shelf-stub" },
        library.map((item) =>
          createElement(
            "li",
            { key: item.hash },
            createElement(
              "button",
              {
                className: "shelf-book-cover",
                onClick: () => onOpen(item as never),
              },
              item.name,
            ),
            createElement(
              "span",
              { className: "shelf-item-lang" },
              (item as { language?: string }).language ?? "",
            ),
            createElement(
              "button",
              {
                className: "shelf-book-remove",
                onClick: () => onRemove?.(item.hash),
              },
              "Quitar",
            ),
          ),
        ),
      );
    },
  };
});

vi.mock("./lib/idb", () => ({
  captureDbScope: vi.fn(() => ({ userId: null as string | null, generation: 0 })),
  isDbScopeActive: vi.fn(() => true),
  markBookOpened: vi.fn(async () => undefined),
  classifyDbError: vi.fn((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    const code = msg.includes("otra pestaña") ? "blocked" : "corrupt";
    return { code, message: msg };
  }),
  resetDbConnection: vi.fn(),
  StaleScopeError: class StaleScopeError extends Error {
    constructor() {
      super("La cuenta activa cambió durante la operación.");
      this.name = "StaleScopeError";
    }
  },
  CompanionEventConflictError: class CompanionEventConflictError extends Error {
    constructor() {
      super("companion event conflict");
      this.name = "CompanionEventConflictError";
    }
  },
  GAME_STATE_KEY: "gameState",
  GAME_KEY: "companion",
  COMPANION_BASELINES_KEY: "companionBaselines:v1",
  COMPANION_PROFILE_KEY: "companionProfile:v1",
  COMPANION_DEVICE_PREFS_KEY: "companionDevicePrefs:v1",
  COMPANION_MIGRATION_KEY: "companionMigration:v1",
  COMPANION_ACKED_KEY: "companionAcked:v1",
  appendCompanionEvents: vi.fn(async () => undefined),
  commitCompanionEvent: vi.fn(async () => undefined),
  listCompanionEvents: vi.fn(async () => []),
  listCompanionReceipts: vi.fn(async () => []),
  mergeCompanionReceipts: vi.fn(async () => []),
  migrateGameStateV1: vi.fn(async () => ({ already: true })),
  putCompanionBaseline: vi.fn(async () => undefined),
  putCompanionRegisters: vi.fn(async () => []),
  readCompanionAcked: vi.fn(async () => ({
    baselines: [],
    events: [],
    fields: [],
    receipts: [],
  })),
  readCompanionBaselines: vi.fn(async () => ({})),
  readCompanionDevicePrefs: vi.fn(async () => null),
  readCompanionRegisters: vi.fn(async () => []),
  saveCompanionAcked: vi.fn(async () => undefined),
  saveCompanionDevicePrefs: vi.fn(async () => undefined),
  deleteAccountDb: vi.fn(async () => true),
  deleteStoredBook: vi.fn(async () => undefined),
  getStoredBook: vi.fn(async () => undefined),
  listBookOps: vi.fn(async () => []),
  getActiveUserId: vi.fn(() => null),
  listKnowledge: vi.fn(async () => []),
  listIntervals: vi.fn(async () => []),
  listAllReviews: vi.fn(async () => []),
  listReadingEvents: vi.fn(async () => []),
  countCachedLexicon: vi.fn(async () => 0),
  clearDictionaryCache: vi.fn(async () => undefined),
  listPositions: vi.fn(async () => []),
  listReadingDays: vi.fn(async () => []),
  listSavedWords: vi.fn(async () => []),
  listStoredBooks: vi.fn(async () => []),
  loadBookPosition: vi.fn(async () => undefined),
  loadLatestBookHash: vi.fn(async () => undefined),
  loadSessionValue: vi.fn(async () => "1"),
  loadShelfBootstrap: vi.fn(async () => ({
    positions: [],
    savedWords: [],
    latestHash: undefined,
    readingDays: [],
    intervals: [],
    rawGoal: null,
  })),
  saveBook: vi.fn(async () => undefined),
  saveBookPosition: vi.fn(async () => undefined),
  saveSessionValue: vi.fn(async () => undefined),
  setDbUser: vi.fn(async () => undefined),
  updateBookMeta: vi.fn(async () => undefined),
}));

vi.mock("./lib/books", () => ({
  downloadBook: vi.fn(async () => null),
  listRemoteBooks: vi.fn(async () => []),
}));

vi.mock("./lib/book-queue", () => ({
  queueBookDelete: vi.fn(async () => undefined),
  queueBookSync: vi.fn(async () => undefined),
  queueBookUpload: vi.fn(async () => undefined),
  runBookQueue: vi.fn(async () => undefined),
}));

vi.mock("./lib/positions-sync", () => ({
  syncPositions: vi.fn(async () => null),
}));

vi.mock("./lib/vocab", () => ({ syncSavedWords: vi.fn(async () => undefined) }));
// «Probar con un clásico»: la descarga devuelve un EPUB real mínimo.
vi.mock("./lib/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/catalog")>()),
  listCatalog: vi.fn(async () => ({
    bookCount: 1,
    books: [{ id: "marianela", gutenbergId: 1, title: "Marianela", author: "Galdós", language: "es", cover: false }],
  })),
  downloadCatalogEpub: vi.fn(
    async () =>
      new File([readFileSync("fixtures/minimal.epub")], "Marianela.epub", {
        type: "application/epub+zip",
      }),
  ),
}));

vi.mock("./lib/reading-sync", () => ({
  syncActivity: vi.fn(async () => undefined),
  syncAnnotations: vi.fn(async () => undefined),
  syncKnowledge: vi.fn(async () => undefined),
  syncReviews: vi.fn(async () => undefined),
  pullMissingUserBooksFromCloud: vi.fn(async () => 0),
  syncUserBookUpload: vi.fn(async () => true),
  registerReadingSyncRunner: vi.fn(),
  flushPendingReadingSync: vi.fn(async () => {}),
  scheduleReadingSyncPush: vi.fn(),
}));

vi.mock("./lib/companion-sync", () => ({
  scheduleCompanionSync: vi.fn(),
  requestCompanionSync: vi.fn(),
  syncCompanion: vi.fn(async () => null),
}));

vi.mock("./lib/calibration", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./lib/calibration")>();
  return {
    ...mod,
    fetchCalibrationSample: vi.fn(async () => ({ ok: false, words: [] })),
  };
});

let host: HTMLDivElement;
let root: Root;

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));
// Espera con sondeo (tope ~2 s): un solo `setTimeout(0)` puede vencer antes de
// la tarea de jsdom que despacha `popstate` cuando la máquina va cargada.
const waitUntil = async (condition: () => boolean, attempts = 100) => {
  for (let i = 0; i < attempts && !condition(); i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
};
const popBack = () =>
  act(() => {
    history.replaceState({}, "");
    window.dispatchEvent(new Event("popstate"));
  });

// Retroceso real de una sola entrada: el historial vuelve al lector y
// solo se cierra la capa que estaba encima.
const popOneEntry = async () => {
  await act(async () => {
    history.back();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const CONFLICT = {
  bookHash: "h1",
  previous: { bookHash: "h1", sectionIndex: 1, updatedAt: 5 },
  merged: { bookHash: "h1", sectionIndex: 3, progress: 0.4, updatedAt: 9 },
};

beforeEach(() => {
  sessionStorage.removeItem("lecta:resume-trial-book");
  window.history.replaceState({}, "", "/");
  window.scrollTo = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  // La cuenta es obligatoria (docs/designs/2026-11-12-planes-y-landing.md):
  // las pruebas de la app parten con sesión; las de la bienvenida la quitan.
  vi.mocked(authClient.useSession).mockReturnValue({
    data: { user: { id: "u1" } },
    isPending: false,
  } as never);
  vi.mocked(listStoredBooks).mockResolvedValue([
    { hash: "h1", name: "b.epub", addedAt: 1, data: new Blob() },
  ] as never);
  vi.mocked(getStoredBook).mockResolvedValue({
    hash: "h1",
    name: "b.epub",
    addedAt: 1,
    data: new Blob(),
  } as never);
  vi.mocked(listBookOps).mockResolvedValue([] as never);
  vi.mocked(listRemoteBooks).mockResolvedValue([] as never);
  vi.mocked(loadSessionValue).mockResolvedValue("1");
  vi.mocked(syncPositions).mockResolvedValue({ conflicts: [CONFLICT] } as never);
});

afterEach(() => {
  sessionStorage.removeItem("lecta:resume-trial-book");
  act(() => {
    history.replaceState({}, "", "/");
    window.dispatchEvent(new Event("popstate"));
    root.unmount();
  });
  host.remove();
  document.body.innerHTML = "";
});

const openConflict = async () => {
  renderRoot();
  await flush();
  const card = host.querySelector<HTMLButtonElement>(".shelf-book-cover");
  expect(card).toBeTruthy();
  await act(async () => card!.click());
  await flush();
  expect(host.querySelector(".dialog-scrim")).toBeTruthy();
  // La apertura ya no espera al sync: el lector está montado detrás.
  expect(host.querySelector(".reader-stub")).toBeTruthy();
};

const renderRoot = () => act(() => root.render(h(App)));

describe("App · apertura sin esperar a la red", () => {
  it("monta el lector antes de que termine el sync de posiciones", async () => {
    let release!: (value: { pulled: number; conflicts: never[] }) => void;
    vi.mocked(syncPositions).mockImplementation(
      () => new Promise((resolve) => { release = resolve; }),
    );
    renderRoot();
    await flush();
    const card = host.querySelector<HTMLButtonElement>(".shelf-book-cover");
    expect(card).toBeTruthy();
    await act(async () => card!.click());
    await flush();
    // El sync sigue pendiente y el libro ya está abierto.
    expect(host.querySelector(".reader-stub")).toBeTruthy();
    await act(async () => release({ pulled: 0, conflicts: [] }));
  });
});

describe("App · cierre del lector", () => {
  it("al volver atrás guarda la posición antes de sincronizar", async () => {
    vi.mocked(syncPositions).mockImplementation(async () => {
      closeOrder.push("sync");
      return { pulled: 0, conflicts: [] };
    });
    renderRoot();
    await flush();
    const card = host.querySelector<HTMLButtonElement>(".shelf-book-cover");
    expect(card).toBeTruthy();
    await act(async () => card!.click());
    await flush();
    expect(host.querySelector(".reader-stub")).toBeTruthy();

    closeOrder.length = 0;
    popBack();
    await flush();
    await flush();

    expect(host.querySelector(".reader-stub")).toBeNull();
    expect(closeOrder).toContain("flush");
    expect(closeOrder.indexOf("flush")).toBeLessThan(
      closeOrder.indexOf("sync"),
    );
  });
});

describe("App · mini-barra «Continuar»", () => {
  it("tras cerrar el libro muestra el progreso guardado, no el 0 % de la apertura", async () => {
    renderRoot();
    await flush();
    const card = host.querySelector<HTMLButtonElement>(".shelf-book-cover");
    await act(async () => card!.click());
    await flush();
    popBack();
    await flush();
    await flush();
    const vocab = host.querySelector<HTMLButtonElement>('nav.app-nav [data-dest="vocabulary"]');
    await act(async () => vocab!.click());
    await flush();
    expect(host.textContent).toContain("42% leído");
  });
});

describe("App · aviso de conflicto de posición", () => {
  it("atrás cierra solo la capa del aviso y deja el libro abierto", async () => {
    await openConflict();
    await popOneEntry();
    await waitUntil(() => host.querySelector(".dialog-scrim") === null);
    expect(host.querySelector(".dialog-scrim")).toBeNull();
    expect(host.querySelector(".reader-stub")).toBeTruthy();
  });

  it("cerrar el aviso mantiene el libro abierto en la posición local", async () => {
    await openConflict();
    const close = [...host.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Cerrar aviso",
    );
    expect(close).toBeTruthy();
    await act(async () => close!.click());
    expect(host.querySelector(".dialog-scrim")).toBeNull();
    // La apertura ya no espera al sync: el libro está detrás del aviso.
    expect(host.querySelector(".reader-stub")).toBeTruthy();
  });

  it("elegir continuar abre el libro y atrás vuelve a la estantería", async () => {
    await openConflict();
    const go = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Continuar desde ahí",
    );
    expect(go).toBeTruthy();
    await act(async () => go!.click());
    await flush();
    expect(host.querySelector(".reader-stub")).toBeTruthy();
    expect(host.querySelector(".dialog-scrim")).toBeNull();
    // Atrás desde el lector vuelve a la estantería: el aviso no reaparece.
    closeOrder.length = 0;
    popBack();
    await flush();
    await flush();
    expect(host.querySelector(".reader-stub")).toBeNull();
    expect(host.querySelector(".dialog-scrim")).toBeNull();
    // Y guarda la posición antes de salir, como el cierre normal.
    expect(closeOrder).toContain("flush");
  });
});

describe("App · aviso de conflicto (quedarse donde estaba)", () => {
  it("atrás tras «Quedarme donde estaba» guarda la posición antes de salir", async () => {
    await openConflict();
    const keep = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Quedarme donde estaba",
    );
    expect(keep).toBeTruthy();
    await act(async () => keep!.click());
    await flush();
    expect(host.querySelector(".reader-stub")).toBeTruthy();
    // Un solo «atrás»: la entrada del aviso pasó a ser la del libro.
    closeOrder.length = 0;
    await popOneEntry();
    await flush();
    await flush();
    expect(host.querySelector(".reader-stub")).toBeNull();
    expect(closeOrder).toContain("flush");
  });
});

describe("App · quitar libro", () => {
  it("no reaparece como «En la nube» mientras el borrado remoto corre en la cola", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: false,
    } as never);
    // El servidor todavía lista el libro: el DELETE viaja en la cola.
    vi.mocked(listRemoteBooks).mockResolvedValue([
      { hash: "h1", uploaded: "2026-10-01T00:00:00Z", name: "b.epub" },
    ] as never);
    renderRoot();
    await flush();
    expect(host.querySelectorAll(".shelf-book-cover").length).toBe(1);

    // Al quitarlo, la base local ya no lo tiene pero la op de borrado
    // remoto queda pendiente en bookOps — la respuesta del servidor aún
    // incluiría el libro.
    vi.mocked(listStoredBooks).mockResolvedValue([] as never);
    vi.mocked(listBookOps).mockResolvedValue([
      { id: "op1", kind: "delete", hash: "h1", createdAt: 1 },
    ] as never);
    const remove = host.querySelector<HTMLButtonElement>(".shelf-book-remove");
    expect(remove).toBeTruthy();
    await act(async () => remove!.click());
    await flush();

    expect(host.querySelectorAll(".shelf-book-cover").length).toBe(0);
  });

  it("sale de la vista sin esperar a la red aunque el GET remoto se cuelgue", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: false,
    } as never);
    // La primera lista remota responde (montaje); la del borrado queda
    // colgada — el libro debe desaparecer igual, sin esperar la red.
    let remoteCalls = 0;
    vi.mocked(listRemoteBooks).mockImplementation(() => {
      remoteCalls += 1;
      return remoteCalls === 1
        ? Promise.resolve([
            { hash: "h1", uploaded: "2026-10-01T00:00:00Z", name: "b.epub" },
          ] as never)
        : new Promise(() => {});
    });
    renderRoot();
    await flush();
    expect(host.querySelectorAll(".shelf-book-cover").length).toBe(1);

    const remove = host.querySelector<HTMLButtonElement>(".shelf-book-remove");
    await act(async () => remove!.click());
    await flush();

    expect(host.querySelectorAll(".shelf-book-cover").length).toBe(0);
    expect(remoteCalls).toBeGreaterThan(1); // el refresco sí se pidió
  });
});

describe("App · cuenta obligatoria (tabla de decisión)", () => {
  const setOnline = (value: boolean) =>
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => value });

  afterEach(() => {
    setOnline(true);
    localStorage.clear();
  });

  const waitWelcome = async () => {
    await waitUntil(() => host.querySelector(".welcome") !== null);
  };

  it("sin sesión y en línea muestra la bienvenida y no la estantería", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    renderRoot();
    await waitWelcome();
    expect(host.querySelector(".welcome")).toBeTruthy();
    expect(host.querySelector(".shelf-stub")).toBeNull();
    expect(host.querySelector("nav.app-nav")).toBeNull();
  });

  it("sin sesión, sin red y sin cuenta previa muestra el aviso de conexión única", async () => {
    setOnline(false);
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    renderRoot();
    await waitWelcome();
    expect(host.querySelector("[data-testid='welcome-offline']")).toBeTruthy();
  });

  it("sin red pero con cuenta previa abre la base local", async () => {
    setOnline(false);
    localStorage.setItem("lecta:last-user", "u-prev");
    vi.mocked(authClient.useSession).mockReturnValue({
      data: null,
      isPending: false,
      error: { status: 0 },
    } as never);
    renderRoot();
    await flush();
    expect(host.querySelector(".welcome")).toBeNull();
    expect(host.querySelector(".shelf-stub")).toBeTruthy();
  });

  it("?gato= se guarda antes de limpiar la URL", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?gato=calico");
    renderRoot();
    await waitWelcome();
    expect(localStorage.getItem("lecta:gato")).toBe("calico");
    expect(window.location.search).toBe("");
  });

  it("el refetch de sesión (isPending otra vez true) no esconde la bienvenida", async () => {
    // better-auth, sin sesión, pone isPending: true en cada refetch por
    // foco (máx. uno cada 5 s): la bienvenida parpadeaba hacia la estantería.
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    renderRoot();
    await waitWelcome();
    expect(host.querySelector(".welcome")).toBeTruthy();

    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: true } as never);
    renderRoot();
    await flush();
    expect(host.querySelector(".welcome")).toBeTruthy();
    expect(host.querySelector(".shelf-stub")).toBeNull();
  });

  it("?probar=marianela sin sesión abre el lector, no la bienvenida ni la estantería", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?probar=marianela&src=google.com");
    renderRoot();
    for (let i = 0; i < 100 && !host.querySelector(".reader-stub"); i += 1) await flush();
    expect(vi.mocked(downloadCatalogEpub)).toHaveBeenCalledWith(
      expect.objectContaining({ id: "marianela" }),
    );
    expect(host.querySelector(".reader-stub")).toBeTruthy();
    expect(host.querySelector(".welcome")).toBeNull();
    expect(host.querySelector(".shelf-stub")).toBeNull();
    expect(window.location.search).toBe("");

    // Cerrar el libro («atrás») termina la prueba: vuelve la bienvenida
    // con el aviso de crear cuenta y recuerda el libro para reabrirlo al entrar.
    await act(async () => window.history.back());
    await waitWelcome();
    expect(
      JSON.parse(localStorage.getItem("lecta:resume-trial-book") ?? "{}").value,
    ).toBe("marianela");
    expect(host.querySelector(".welcome")?.textContent).toContain(
      "seguir leyendo «Marianela»",
    );
  });

  it("tras crear cuenta desde ?probar=, reabre el libro probado en vez de dejar en la estantería", async () => {
    vi.mocked(downloadCatalogEpub).mockClear();
    sessionStorage.setItem("lecta:resume-trial-book", "marianela");
    renderRoot();
    for (let i = 0; i < 100 && !host.querySelector(".reader-stub"); i += 1) await flush();
    expect(vi.mocked(downloadCatalogEpub)).toHaveBeenCalledWith(
      expect.objectContaining({ id: "marianela" }),
    );
    expect(host.querySelector(".reader-stub")).toBeTruthy();
    expect(sessionStorage.getItem("lecta:resume-trial-book")).toBeNull();
  });

  it("la cuenta creada en la misma pestaña de ?probar= reabre el libro probado", async () => {
    const withSession = vi.mocked(authClient.useSession).getMockImplementation();
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?probar=marianela");
    renderRoot();
    for (let i = 0; i < 100 && !host.querySelector(".reader-stub"); i += 1) await flush();
    await act(async () => window.history.back());
    await waitWelcome();
    vi.mocked(downloadCatalogEpub).mockClear();

    if (withSession) vi.mocked(authClient.useSession).mockImplementation(withSession);
    renderRoot();
    for (let i = 0; i < 100 && !host.querySelector(".reader-stub"); i += 1) await flush();
    expect(host.querySelector(".reader-stub")).toBeTruthy();
    expect(localStorage.getItem("lecta:resume-trial-book")).toBeNull();
  });

  it("?probar= con un id que no está en el índice del catálogo muestra la bienvenida", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?probar=quijote");
    renderRoot();
    await waitWelcome();
    expect(host.querySelector(".welcome")).toBeTruthy();
    expect(vi.mocked(downloadCatalogEpub)).not.toHaveBeenCalled();
  });

  it("?src= de la landing se guarda antes de limpiar la URL", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?src=google.com");
    renderRoot();
    await waitWelcome();
    expect(localStorage.getItem("lecta:src")).toBe("google.com");
    expect(window.location.search).toBe("");
  });

  it("?carne=1 abre «Tú»", async () => {
    window.history.replaceState({}, "", "/?carne=1");
    renderRoot();
    await flush();
    const nav = host.querySelector("nav.app-nav");
    const accountBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="account"]');
    expect(accountBtn?.getAttribute("aria-current")).toBe("page");
  });

  it.each(["gracias", "cancelado"])("?carne=%s abre «Tú» y limpia la URL", async (value) => {
    window.history.replaceState({}, "", `/?carne=${value}`);
    renderRoot();
    await flush();
    const accountBtn = host.querySelector<HTMLButtonElement>('nav.app-nav [data-dest="account"]');
    expect(accountBtn?.getAttribute("aria-current")).toBe("page");
    expect(window.location.search).toBe("");
  });

  it("el evento lecta:open-carne abre «Tú» sin recargar", async () => {
    renderRoot();
    await flush();
    const accountBtn = host.querySelector<HTMLButtonElement>('nav.app-nav [data-dest="account"]');
    expect(accountBtn?.getAttribute("aria-current")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new CustomEvent("lecta:open-carne"));
    });
    await flush();
    expect(accountBtn?.getAttribute("aria-current")).toBe("page");
  });
});

describe("App · navegación principal (Fase 2)", () => {
  it("cabecera solo contiene la marca Lecta y la pastilla del compañero (sin navegación ni menú de tema)", async () => {
    renderRoot();
    await flush();
    const header = host.querySelector("header.app-header");
    expect(header).toBeTruthy();
    expect(header?.querySelector(".brand")?.textContent).toBe("Lecta");
    expect(header?.querySelector("nav")).toBeNull();
    const headerButtons = Array.from(header?.querySelectorAll("button") ?? []);
    expect(headerButtons.length).toBe(1);
    const companionPill = header?.querySelector<HTMLButtonElement>(".app-header-companion");
    expect(companionPill).toBeTruthy();
    expect(headerButtons[0]).toBe(companionPill);

    await import("./components/CompanionPanel");
    await act(async () => companionPill!.click());
    for (let i = 0; i < 100 && !host.querySelector(".sheet.sheet--stage"); i += 1) {
      await flush();
    }
    expect(host.querySelector(".sheet.sheet--stage")).toBeTruthy();
    expect(host.querySelector("#companion-panel-care")).toBeTruthy();
  });

  it("barra de navegación tiene 4 destinos y Biblioteca está activa inicialmente", async () => {
    renderRoot();
    await flush();
    const nav = host.querySelector("nav.app-nav");
    expect(nav).toBeTruthy();
    const items = nav?.querySelectorAll(".app-nav-item");
    expect(items?.length).toBe(4);

    const shelfBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="shelf"]');
    const vocabBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="vocabulary"]');
    const journeyBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="journey"]');
    const accountBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="account"]');

    expect(shelfBtn?.getAttribute("aria-current")).toBe("page");
    expect(vocabBtn?.getAttribute("aria-current")).toBeNull();
    expect(journeyBtn?.getAttribute("aria-current")).toBeNull();
    expect(accountBtn?.getAttribute("aria-current")).toBeNull();
  });

  it("Biblioteca → Cuaderno → Perfil → atrás vuelve a Biblioteca con un solo paso de historial", async () => {
    renderRoot();
    await flush();
    const nav = host.querySelector("nav.app-nav");
    const vocabBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="vocabulary"]');
    const accountBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="account"]');
    const shelfBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="shelf"]');

    // Navegar a Cuaderno
    await act(async () => vocabBtn!.click());
    await flush();
    expect(vocabBtn?.getAttribute("aria-current")).toBe("page");
    expect(shelfBtn?.getAttribute("aria-current")).toBeNull();

    // Navegar a Perfil
    await act(async () => accountBtn!.click());
    await act(async () => {
      await import("./components/Account");
    });
    await flush();
    expect(accountBtn?.getAttribute("aria-current")).toBe("page");
    expect(vocabBtn?.getAttribute("aria-current")).toBeNull();
    expect(shelfBtn?.getAttribute("aria-current")).toBeNull();
    expect(host.querySelector(".account-page")).toBeTruthy();

    // Atrás del navegador debe regresar a Biblioteca en un solo paso
    popBack();
    await flush();
    expect(shelfBtn?.getAttribute("aria-current")).toBe("page");
    expect(accountBtn?.getAttribute("aria-current")).toBeNull();
    expect(host.querySelector(".account-page")).toBeNull();
  });

  it("Tu recorrido abierto desde Perfil regresa a Perfil al cerrarse", async () => {
    renderRoot();
    await flush();
    const nav = host.querySelector("nav.app-nav");
    const accountBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="account"]');

    // Abrir Perfil
    await act(async () => accountBtn!.click());
    await act(async () => {
      await import("./components/Account");
    });
    await flush();
    expect(host.querySelector(".account-page")).toBeTruthy();

    const idBeforeDetail =
      (history.state as { lecta?: number } | null)?.lecta ?? 0;

    // Abrir un detalle de Tú y cerrarlo con «atrás»
    await act(async () => host.querySelector<HTMLButtonElement>("#account-row-cat")!.click());
    await flush();
    expect(host.querySelector(".account-page-title")?.textContent).toBe("Tu gato");
    act(() => {
      const cur = history.state as { s?: string } | null;
      history.replaceState({ lecta: idBeforeDetail, s: cur?.s }, "");
      window.dispatchEvent(new Event("popstate"));
    });
    await flush();

    // «Atrás» cierra el detalle, no la página
    expect(host.querySelector(".account-page-title")?.textContent).toBe("Tú");
    expect(accountBtn?.getAttribute("aria-current")).toBe("page");
  });

  it("en Recorrido al presionar vestidor del gato abre la hoja del compañero en el armario", async () => {
    renderRoot();
    await flush();

    const nav = host.querySelector("nav.app-nav");
    const journeyBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="journey"]');
    expect(journeyBtn).toBeTruthy();

    await import("./components/Journey");
    await act(async () => journeyBtn!.click());
    await flush();
    await flush();

    // Es una página: la barra de navegación sigue a la vista.
    expect(host.querySelector(".journey-page")).toBeTruthy();
    expect(host.querySelector(".journey-sheet")).toBeNull();
    expect(journeyBtn?.getAttribute("aria-current")).toBe("page");

    const companionTab = host.querySelector<HTMLButtonElement>(".journey-empty-cat");
    expect(companionTab).toBeTruthy();
    await act(async () => companionTab!.click());
    await flush();

    const closetBtn = host.querySelector<HTMLButtonElement>(
      "button[aria-label='Abrir vestidor del gato']",
    );
    expect(closetBtn).toBeTruthy();

    // El chunk de la hoja se resuelve antes del clic: ahora arrastra el
    // store del plan y su primera transformación tarda más que el bucle.
    await import("./components/CompanionPanel");
    await act(async () => closetBtn!.click());
    // La hoja es diferida (React.lazy): se espera a que resuelva el chunk.
    for (let i = 0; i < 100 && !host.querySelector(".sheet.sheet--stage"); i += 1) {
      await flush();
    }

    // La hoja del compañero se monta y muestra el armario
    expect(host.querySelector(".sheet.sheet--stage")).toBeTruthy();
    expect(host.querySelector("#companion-panel-closet")).toBeTruthy();
  });

  it("en Perfil el botón Abrir armario abre la hoja del compañero en el armario", async () => {
    renderRoot();
    await flush();

    const nav = host.querySelector("nav.app-nav");
    const accountBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="account"]');
    expect(accountBtn).toBeTruthy();

    await import("./components/Account");
    await act(async () => accountBtn!.click());
    await flush();

    await act(async () => host.querySelector<HTMLButtonElement>("#account-row-cat")!.click());
    const customizeBtn = host.querySelector<HTMLButtonElement>(".account-companion-customize-btn");
    expect(customizeBtn).toBeTruthy();

    await import("./components/CompanionPanel");
    await act(async () => customizeBtn!.click());
    for (let i = 0; i < 100 && !host.querySelector(".sheet.sheet--stage"); i += 1) {
      await flush();
    }

    expect(host.querySelector(".sheet.sheet--stage")).toBeTruthy();
    expect(host.querySelector("#companion-panel-closet")).toBeTruthy();
  });

  it("enlace con token sin sesión abre la bienvenida en modo restablecer", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?token=reset123");
    renderRoot();
    for (let i = 0; i < 50 && !host.querySelector(".welcome"); i += 1) await flush();

    expect(host.querySelector(".welcome")).toBeTruthy();
    expect(host.querySelector("#modal-reset-password")).toBeTruthy();
    expect(host.querySelector("nav.app-nav")).toBeNull();
  });

  it("enlace con token con sesión abre directamente el destino Perfil", async () => {
    window.history.replaceState({}, "", "/?token=reset123");
    renderRoot();
    await flush();

    const nav = host.querySelector("nav.app-nav");
    const accountBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="account"]');
    expect(accountBtn?.getAttribute("aria-current")).toBe("page");
    expect(host.querySelector(".account-page")).toBeTruthy();
  });

  it("cada rótulo de AppNav (Biblioteca · Herbario · Camino · Tú) coincide con la vista que abre", async () => {
    renderRoot();
    await flush();
    const nav = host.querySelector("nav.app-nav")!;
    const labels = [...nav.querySelectorAll(".app-nav-label")].map((el) =>
      el.textContent?.trim(),
    );
    expect(labels).toEqual(["Biblioteca", "Herbario", "Camino", "Tú"]);

    const vocabBtn = nav.querySelector<HTMLButtonElement>('[data-dest="vocabulary"]')!;
    await import("./components/Vocabulary");
    await act(async () => vocabBtn.click());
    await flush();
    expect(host.querySelector(".notebook-title")?.textContent?.trim()).toBe("Herbario");

    const journeyBtn = nav.querySelector<HTMLButtonElement>('[data-dest="journey"]')!;
    await import("./components/Journey");
    await act(async () => journeyBtn.click());
    await flush();
    expect(host.querySelector(".journey-title")?.textContent?.trim()).toBe("Camino");

    const accountBtn = nav.querySelector<HTMLButtonElement>('[data-dest="account"]')!;
    await import("./components/Account");
    await act(async () => accountBtn.click());
    await flush();
    expect(host.querySelector(".account-page-title")?.textContent?.trim()).toBe("Tú");
  });

  it("Cuaderno se preserva con Activity al alternar a Biblioteca y de vuelta", async () => {
    renderRoot();
    await flush();

    const nav = host.querySelector("nav.app-nav");
    const vocabBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="vocabulary"]');
    const shelfBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="shelf"]');

    // Inicialmente Cuaderno no está montado
    expect(host.querySelector(".notebook--page")).toBeNull();

    // Navegar a Cuaderno
    await act(async () => vocabBtn!.click());
    await act(async () => {
      await import("./components/Vocabulary");
    });
    await flush();
    expect(host.querySelector(".notebook--page")).toBeTruthy();

    // Alternar a Biblioteca: Cuaderno se conserva en el DOM (en Activity hidden)
    await act(async () => shelfBtn!.click());
    await flush();
    expect(shelfBtn?.getAttribute("aria-current")).toBe("page");
    expect(host.querySelector(".shelf-stub")).toBeTruthy();
    expect(host.querySelector(".notebook--page")).toBeTruthy();

    // Volver a Cuaderno: sigue ahí sin perder estado
    await act(async () => vocabBtn!.click());
    await flush();
    expect(vocabBtn?.getAttribute("aria-current")).toBe("page");
    expect(host.querySelector(".notebook--page")).toBeTruthy();
  });

  it("muestra la MiniReaderBar al cambiar de pestaña si hay un libro activo", async () => {
    vi.mocked(syncPositions).mockResolvedValue({ conflicts: [] } as never);
    renderRoot();
    await flush();

    // Abrir el libro desde la estantería
    const openBtn = host.querySelector<HTMLButtonElement>(".shelf-book-cover");
    expect(openBtn).toBeTruthy();
    await act(async () => openBtn!.click());
    await flush();
    await flush();
    expect(host.querySelector(".reader-stub")).toBeTruthy();

    // Volver / cerrar lector para regresar a la vista general
    popBack();
    await flush();
    expect(host.querySelector(".reader-stub")).toBeNull();

    // En Biblioteca no se muestra MiniReaderBar porque ya está el héroe
    expect(host.querySelector(".mini-reader-bar")).toBeNull();

    // Al cambiar a Cuaderno (o Perfil), la MiniReaderBar aparece
    const nav = host.querySelector("nav.app-nav");
    const vocabBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="vocabulary"]');
    await act(async () => vocabBtn!.click());
    await flush();

    const bar = host.querySelector(".mini-reader-bar");
    expect(bar).toBeTruthy();
    // Pastilla compacta: el título es solo para lector de pantalla y
    // el botón se acorta a «Continuar» con aria-label completo.
    expect(bar?.textContent).toContain("b.epub");
    expect(bar?.textContent).toContain("Continuar");
    const labeledBtn = bar?.querySelector<HTMLButtonElement>('[aria-label*="Continuar leyendo"]');
    expect(labeledBtn).toBeTruthy();

    // Al pulsar «Continuar», reabre el lector
    const resumeBtn = bar?.querySelector<HTMLButtonElement>(".mini-reader-resume");
    expect(resumeBtn).toBeTruthy();
    await act(async () => resumeBtn!.click());
    await flush();

    expect(host.querySelector(".reader-stub")).toBeTruthy();
  });

  it("preserva el idioma de los libros locales en la estantería", async () => {
    vi.mocked(listStoredBooks).mockResolvedValue([
      {
        hash: "h-en",
        name: "red-queen.epub",
        title: "Red Queen",
        author: "Victoria Aveyard",
        addedAt: 1,
        language: "en",
        data: new Blob(),
      },
    ] as never);

    renderRoot();
    await flush();

    const langSpan = host.querySelector(".shelf-item-lang");
    expect(langSpan).toBeTruthy();
    expect(langSpan?.textContent).toBe("en");
  });

  it("muestra panel de error honesto cuando falla IndexedDB, sin mostrar estantería vacía", async () => {
    vi.mocked(listStoredBooks).mockRejectedValue(
      new Error("La base local sigue abierta en otra pestaña"),
    );

    renderRoot();
    await flush();

    // No debe mostrar la estantería vacía
    expect(host.querySelector(".shelf-stub")).toBeNull();

    // Debe mostrar el panel de error honesto
    const errorPanel = host.querySelector(".db-error-panel");
    expect(errorPanel).toBeTruthy();
    expect(errorPanel?.textContent).toContain("Problema con el almacenamiento local");
    expect(errorPanel?.textContent).toContain("otra pestaña");

    // Debe mostrar los botones de acción requeridos
    const buttons = errorPanel?.querySelectorAll("button");
    const buttonTexts = Array.from(buttons ?? []).map((b) => b.textContent);
    expect(buttonTexts).toContain("Reintentar conexión");
    expect(buttonTexts).toContain("Exportar respaldo de emergencia");
    expect(buttonTexts).toContain("Restaurar respaldo");
  });

  it("tras fallo inicial de IndexedDB, pulsar 'Reintentar conexión' exitoso apaga checkingLibrary y muestra la estantería", async () => {
    vi.mocked(listStoredBooks).mockRejectedValue(
      new Error("La base local sigue abierta en otra pestaña"),
    );

    renderRoot();
    await flush();

    const errorPanel = host.querySelector(".db-error-panel");
    expect(errorPanel).toBeTruthy();
    expect(host.querySelector(".shelf-stub")).toBeNull();

    // Al reintentar, la base se abre exitosamente con un libro
    vi.mocked(listStoredBooks).mockResolvedValue([
      {
        hash: "b-recuperado",
        name: "libro-recuperado.epub",
        addedAt: 1,
        data: new Blob(),
      },
    ] as never);

    const retryBtn = Array.from(errorPanel!.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Reintentar conexión"),
    );
    expect(retryBtn).toBeDefined();

    await act(async () => {
      retryBtn!.click();
    });
    await flush();

    // Ya no debe estar en estado de error
    expect(host.querySelector(".db-error-panel")).toBeNull();
    // Ya no debe mostrar "Preparando tu estantería…"
    expect(host.textContent).not.toContain("Preparando tu estantería…");
    // Debe mostrar la estantería con el libro recuperado
    const shelf = host.querySelector(".shelf-stub");
    expect(shelf).toBeTruthy();
    expect(shelf?.textContent).toContain("libro-recuperado.epub");
  });

  it("conserva el marcador de borrado si deleteAccountDb queda bloqueado", async () => {
    // Tras el borrado no hay sesión: la app muestra la bienvenida con el aviso.
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?cuenta=eliminada");
    localStorage.setItem(PENDING_DELETE_KEY, "user-A");
    vi.mocked(deleteAccountDb).mockResolvedValue(false);

    renderRoot();
    await flush();
    await flush();

    expect(localStorage.getItem(PENDING_DELETE_KEY)).toBe("user-A");
    expect(host.textContent).toContain("Se reintentará al abrir de nuevo");
  });

  it("consume el marcador de borrado solo cuando deleteAccountDb confirma", async () => {
    // Tras el borrado no hay sesión: la app muestra la bienvenida con el aviso.
    vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
    window.history.replaceState({}, "", "/?cuenta=eliminada");
    localStorage.setItem(PENDING_DELETE_KEY, "user-A");
    vi.mocked(deleteAccountDb).mockResolvedValue(true);

    renderRoot();
    await flush();
    await flush();

    expect(localStorage.getItem(PENDING_DELETE_KEY)).toBeNull();
  });

  it("al cambiar de cuenta desmonta el lector y no deja la mini-barra de la cuenta anterior", async () => {
    vi.mocked(syncPositions).mockResolvedValue({ conflicts: [] } as never);
    vi.mocked(authClient.useSession).mockReturnValue({
      data: { user: { id: "user-A" } },
      isPending: false,
    } as never);

    renderRoot();
    await flush();

    const openBtn = host.querySelector<HTMLButtonElement>(".shelf-book-cover");
    expect(openBtn).toBeTruthy();
    await act(async () => openBtn!.click());
    await flush();
    await flush();
    expect(host.querySelector(".reader-stub")).toBeTruthy();

    // La sesión cambia en otra pestaña (broadcast de Better Auth).
    vi.mocked(authClient.useSession).mockReturnValue({
      data: { user: { id: "user-B" } },
      isPending: false,
    } as never);
    await act(async () => root.render(h(App)));
    await flush();

    // El EPUB privado de A ya no está montado y su última lectura se borró.
    expect(host.querySelector(".reader-stub")).toBeNull();
    const nav = host.querySelector("nav.app-nav");
    const vocabBtn = nav?.querySelector<HTMLButtonElement>('[data-dest="vocabulary"]');
    await act(async () => vocabBtn!.click());
    await flush();
    expect(host.querySelector(".mini-reader-bar")).toBeNull();
  });
});

