// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useReaderShortcutsAndGestures,
  type UseReaderShortcutsAndGesturesOptions,
} from "./useReaderShortcutsAndGestures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toggleFullscreenMock = vi.fn().mockResolvedValue(true);
vi.mock("../lib/fullscreen", () => ({
  isFullscreen: vi.fn(() => false),
  isFullscreenSupported: vi.fn(() => true),
  subscribeFullscreenChange: vi.fn(() => () => {}),
  toggleFullscreen: () => toggleFullscreenMock(),
}));

vi.mock("../lib/haptics", () => ({
  triggerHaptic: vi.fn(),
}));

describe("useReaderShortcutsAndGestures", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function renderHook(overrides?: Partial<UseReaderShortcutsAndGesturesOptions>) {
    let hookResult!: ReturnType<typeof useReaderShortcutsAndGestures>;

    const defaultOptions: UseReaderShortcutsAndGesturesOptions = {
      viewportRef: { current: container },
      containerRef: { current: container },
      layout: "pages",
      page: 1,
      pageCount: 5,
      pageAdvancePx: 400,
      sectionIndex: 0,
      sectionTotal: 10,
      onTurnPage: vi.fn(),
      onCenterTap: vi.fn(),
      noteActivity: vi.fn(),
      onOpenSheet: vi.fn(),
      onFinishDeepReading: vi.fn(),
      ...overrides,
    };

    function TestComp() {
      hookResult = useReaderShortcutsAndGestures(defaultOptions);
      return null;
    }

    act(() => {
      root.render(h(TestComp));
    });

    return {
      get current() {
        return hookResult;
      },
      options: defaultOptions,
    };
  }

  it("avanza de página con ArrowRight y retrocede con ArrowLeft", () => {
    const onTurnPage = vi.fn();
    const noteActivity = vi.fn();
    renderHook({ onTurnPage, noteActivity });

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(onTurnPage).toHaveBeenCalledWith(1);
    expect(noteActivity).toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    });
    expect(onTurnPage).toHaveBeenCalledWith(-1);
  });

  it("en desplazamiento las flechas saltan las secciones auxiliares (láminas)", () => {
    const onNavNextSection = vi.fn();
    const onNavPrevSection = vi.fn();
    // Spine: 0 portada, 1 y 2 texto, 3 y 4 láminas, 5 colofón.
    renderHook({
      layout: "scroll",
      sectionIndex: 2,
      sectionTotal: 6,
      auxSections: new Set([3, 4]),
      onNavNextSection,
      onNavPrevSection,
    });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(onNavNextSection).toHaveBeenCalledWith(5);
    expect(onNavPrevSection).not.toHaveBeenCalled();
  });

  it("Espacio sobre un botón con foco lo activa en vez de pasar página", () => {
    const onTurnPage = vi.fn();
    renderHook({ onTurnPage });
    const button = document.createElement("button");
    document.body.appendChild(button);
    const ev = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    act(() => {
      button.dispatchEvent(ev);
    });
    expect(onTurnPage).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
    button.remove();
  });

  it("flechas con Alt, Shift, Ctrl o Meta no pasan página (atrás del navegador, selección)", () => {
    const onTurnPage = vi.fn();
    renderHook({ onTurnPage });
    for (const mod of ["altKey", "shiftKey", "ctrlKey", "metaKey"] as const) {
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", [mod]: true }));
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", [mod]: true }));
      });
    }
    expect(onTurnPage).not.toHaveBeenCalled();
  });

  it("C alterna los controles y Tab no", () => {
    const onCenterTap = vi.fn();
    renderHook({ onCenterTap });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    });
    expect(onCenterTap).not.toHaveBeenCalled();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
    });
    expect(onCenterTap).toHaveBeenCalledTimes(1);
  });

  it("un toque en el centro de la página no alterna los controles desde el gesto", () => {
    // El click del lector (ReaderContent) ya los alterna: si el gesto también
    // lo hacía, el doble cambio los dejaba como estaban.
    const onCenterTap = vi.fn();
    renderHook({ onCenterTap });
    const tap = (type: string) =>
      new PointerEvent(type, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 10, clientY: 10, bubbles: true });
    act(() => {
      container.dispatchEvent(tap("pointerdown"));
      container.dispatchEvent(tap("pointerup"));
    });
    expect(onCenterTap).not.toHaveBeenCalled();
  });

  it("C dentro de un input no alterna los controles", () => {
    const onCenterTap = vi.fn();
    renderHook({ onCenterTap });
    const input = document.createElement("input");
    document.body.appendChild(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    });
    expect(onCenterTap).not.toHaveBeenCalled();
    input.remove();
  });

  it("finaliza lectura profunda con Escape", () => {
    const onFinishDeepReading = vi.fn();
    renderHook({ deepReadingActive: true, onFinishDeepReading });

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onFinishDeepReading).toHaveBeenCalledWith(false);
  });

  it("alterna pantalla completa con la tecla 'f'", async () => {
    const handle = renderHook();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }));
    });

    expect(toggleFullscreenMock).toHaveBeenCalled();
    expect(handle.current.isFullscreenActive).toBe(true);
  });

  it("abre el índice con 't' y los marcadores con 'm'", () => {
    const onOpenSheet = vi.fn();
    renderHook({ onOpenSheet });

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "t" }));
    });
    expect(onOpenSheet).toHaveBeenCalledWith("toc");

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "m" }));
    });
    expect(onOpenSheet).toHaveBeenCalledWith("marks");
  });

  it("D consulta la palabra del cursor de texto (teclado, F7)", () => {
    const onOpenSelection = vi.fn();
    renderHook({ onOpenSelection, language: "es" });
    container.innerHTML = "<p>La casa era blanca.</p>";
    const node = container.querySelector("p")!.firstChild!;
    const caret = document.createRange();
    caret.setStart(node, 5);
    caret.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(caret);
    const ev = new KeyboardEvent("keydown", { key: "d", cancelable: true });
    act(() => {
      document.dispatchEvent(ev);
    });
    expect(onOpenSelection).toHaveBeenCalledWith(expect.objectContaining({ word: "casa" }));
    expect(ev.defaultPrevented).toBe(true);
    window.getSelection()!.removeAllRanges();
  });

  it("D sin selección ni ratón no hace nada", () => {
    const onOpenSelection = vi.fn();
    renderHook({ onOpenSelection });
    window.getSelection()!.removeAllRanges();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "d" }));
    });
    expect(onOpenSelection).not.toHaveBeenCalled();
  });
});
