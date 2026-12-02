// @vitest-environment jsdom
import { act, createElement as h, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageEndCard, ReaderContent, type ReaderContentProps } from "./ReaderContent";
import { DEFAULT_SETTINGS } from "../../lib/settings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// En páginas la tarjeta de cierre va superpuesta al pie del visor y tapa las
// últimas líneas: se pliega a una franja para leerlas (sin cambiar el alto
// del visor) y el capítulo siguiente la abre desplegada.
describe("PageEndCard", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const render = (key: number) =>
    act(() => {
      root.render(h(PageEndCard, { key, children: h("section", { className: "chapter-summary" }, "Resumen") }));
    });

  it("se pliega a una franja y se despliega con un botón accesible", () => {
    render(0);
    const toggle = host.querySelector<HTMLButtonElement>(".page-end-card-toggle")!;
    const body = host.querySelector<HTMLElement>(".page-end-card-body")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-controls")).toBe(body.id);
    expect(body.hidden).toBe(false);

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(body.hidden).toBe(true);
    expect(host.querySelector(".page-end-card")?.getAttribute("data-collapsed")).toBe("true");
    // El contenido sigue montado: desplegar no lo reinicia.
    expect(host.querySelector(".chapter-summary")).not.toBeNull();
    expect(toggle.textContent).toContain("Mostrar cierre del capítulo");

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(body.hidden).toBe(false);
  });

  it("el plegado no pasa al capítulo siguiente", () => {
    render(0);
    act(() => host.querySelector<HTMLButtonElement>(".page-end-card-toggle")!.click());
    render(1);
    expect(host.querySelector(".page-end-card-toggle")?.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("ReaderContent sin tarjetas de examen entre capítulos", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("no monta MidChapterRecallCard ni cobra repasos al abrir un capítulo", () => {
    const props: ReaderContentProps = {
      containerRef: createRef<HTMLDivElement>(),
      viewportRef: createRef<HTMLDivElement>(),
      settings: { ...DEFAULT_SETTINGS, layout: "scroll" },
      state: "ready",
      sectionIndex: 1,
      sectionTotal: 5,
      sectionWords: 320,
      title: "Novela",
      sectionTitle: "Capítulo 2",
      sectionHasImages: false,
      showChapterTitle: true,
      strategyPaused: false,
      page: 0,
      pageCount: 1,
      pageAdvance: () => 0,
      pageMetrics: null,
      ttsSnap: { status: "idle" },
      selection: null,
      onCloseSelection: vi.fn(),
      setBarsVisible: vi.fn(),
      setShowLongPressHint: vi.fn(),
      showLongPressHint: false,
      recapBubbleVisible: false,
      recapBubbleLoading: false,
      recapBubbleBullets: [],
      setRecapBubbleVisible: vi.fn(),
      sceneRecap: null,
      chapterEndCard: null,
      nextRow: null,
      prevRow: null,
      language: "es",
      noteActivity: vi.fn(),
      navigate: vi.fn(),
      goPage: vi.fn(),
      navNextSection: vi.fn(),
      navPrevSection: vi.fn(),
      openSelection: vi.fn(),
      extractWordAtPoint: vi.fn(() => null),
      handleContainerDoubleClick: vi.fn(),
      handleTriggerReturnRecap: vi.fn(),
      toggleParagraphTranslation: vi.fn(),
      lastPointRef: createRef(),
      lastTapRef: createRef() as ReaderContentProps["lastTapRef"],
      lastPointerTypeRef: createRef() as ReaderContentProps["lastPointerTypeRef"],
      pacerIndexRef: createRef() as ReaderContentProps["pacerIndexRef"],
      onBack: vi.fn(),
    };
    act(() => {
      root.render(h(ReaderContent, props));
    });
    expect(host.querySelector(".mid-chapter-recall")).toBeNull();
    expect(host.textContent).not.toContain("Repaso antes de leer");
  });
});
