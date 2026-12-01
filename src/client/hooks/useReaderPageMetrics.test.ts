// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { samePlaceAfterRepaginate, useReaderPageMetrics } from "./useReaderPageMetrics";
import type { PageLayout } from "../lib/pagination";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("samePlaceAfterRepaginate", () => {
  it("conserva la fracción leída cuando cambia el total de páginas", () => {
    // Última página de 218 → el visor se achica a 573 páginas → sigue al final.
    expect(samePlaceAfterRepaginate(217, 218, 573)).toBe(572);
    // Y de vuelta.
    expect(samePlaceAfterRepaginate(572, 573, 218)).toBe(217);
    expect(samePlaceAfterRepaginate(106, 213, 573)).toBe(286);
  });

  it("sin recuento previo útil o con el mismo total, deja la página", () => {
    expect(samePlaceAfterRepaginate(0, 1, 300)).toBe(0);
    expect(samePlaceAfterRepaginate(5, 40, 40)).toBe(5);
    expect(samePlaceAfterRepaginate(3, 10, 1)).toBe(3);
  });

  it("una página fuera de rango cuenta como la última", () => {
    expect(samePlaceAfterRepaginate(572, 218, 218)).toBe(572);
    expect(samePlaceAfterRepaginate(572, 218, 400)).toBe(399);
  });
});

describe("useReaderPageMetrics: salto por fragmento", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tras un remedido que mueve el destino, la página sigue al destino", () => {
    if (!globalThis.CSS?.escape) vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    const container = document.createElement("div");
    const prev = document.createElement("p");
    prev.textContent = "Último párrafo de la página anterior";
    const h2 = document.createElement("h2");
    h2.textContent = "XX";
    h2.setAttribute("data-frag-id", "xx");
    container.append(prev, h2);
    // El destino empieza en la columna 31 y luego, con las imágenes ya
    // colocadas, pasa a la 32.
    let col = 31;
    Object.defineProperty(prev, "offsetLeft", { get: () => (col - 1) * 100 });
    Object.defineProperty(h2, "offsetLeft", { get: () => col * 100 });
    Object.defineProperty(container, "scrollWidth", { get: () => 10000 });

    const metrics = (): PageLayout => ({ numCols: 1, colW: 100, gap: 0, boxW: 100 });
    const pendingPageRef = { current: { fragment: "xx" } as { fragment: string } | null };
    const pageAnchorRef = { current: null as string | null };
    const pageAnchorOffsetRef = { current: null as { text: string; offset: number } | null };
    const pageRef = { current: 0 };
    const setPageIdx = vi.fn((n: number) => {
      pageRef.current = n;
      // Como Reader: rastrea el bloque que ABRE la página.
      pageAnchorRef.current = "Último párrafo de la página anterior";
    });
    const deps = (m: PageLayout) => ({
      pageMetrics: m,
      layoutRef: { current: "pages" },
      containerRef: { current: container },
      pageCountRef: { current: 1 },
      pendingPageRef: pendingPageRef as never,
      pageAnchorRef,
      pageAnchorOffsetRef,
      pageRef,
      setPageCount: vi.fn(),
      setPageIdx,
      capturePosition: () => null,
      captureDbScope: () => ({}) as never,
    });
    function Probe({ m }: { m: PageLayout }) {
      useReaderPageMetrics(deps(m));
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(h(Probe, { m: metrics() })));
    expect(setPageIdx).toHaveBeenLastCalledWith(31, true);
    // setPageIdx dejó rastreado el bloque anterior; el hook lo corrige al destino.
    expect(pageAnchorRef.current).toBe("XX");
    col = 32;
    act(() => root.render(h(Probe, { m: metrics() })));
    expect(setPageIdx).toHaveBeenLastCalledWith(32, false);
    expect(h2.classList.contains("search-flash")).toBe(true); // solo el destello del salto
    act(() => root.unmount());
  });

  it("al llegar «al final» olvida el ancla de la página anterior", () => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    const container = document.createElement("div");
    Object.defineProperty(container, "scrollWidth", { get: () => 500 });
    const pageAnchorRef = { current: null as string | null };
    const pageRef = { current: 0 };
    const setPageIdx = vi.fn((n: number) => {
      pageRef.current = n;
      pageAnchorRef.current = "ancla de la página 2";
    });
    const m: PageLayout = { numCols: 1, colW: 100, gap: 0, boxW: 100 };
    function Probe() {
      useReaderPageMetrics({
        pageMetrics: m,
        layoutRef: { current: "pages" },
        containerRef: { current: container },
        pageCountRef: { current: 1 },
        pendingPageRef: { current: { at: "end" } } as never,
        pageAnchorRef,
        pageAnchorOffsetRef: { current: null },
        pageRef,
        setPageCount: vi.fn(),
        setPageIdx,
        capturePosition: () => null,
        captureDbScope: () => ({}) as never,
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(h(Probe)));
    expect(setPageIdx).toHaveBeenCalledTimes(1);
    expect(pageAnchorRef.current).toBeNull();
    act(() => root.unmount());
  });
});
