// Recuento de páginas y resolución del destino pendiente cuando cambian las
// métricas de paginación. Extraído de Reader.tsx (B7).
import { useEffect } from "react";
import { totalPages, pageForText, pageForFragment, pageForAnchor } from "../lib/pagination";
import type { PageLayout } from "../lib/pagination";
import type { SavedBookPosition } from "../lib/idb";
import type { PageAnchorOffset } from "./useReaderAnchoring";
import type { DbScope } from "../lib/idb";
import { saveBookPosition } from "../lib/idb";

type Ref<T> = { current: T };

type PendingPage = {
  snippet?: string;
  fragment?: string;
  anchor?: string;
  anchorOffset?: number;
  at?: "end";
  ratio?: number;
  flash?: boolean;
} | null;

type Deps = {
  pageMetrics: PageLayout | null;
  layoutRef: Ref<string>;
  containerRef: Ref<HTMLElement | null>;
  pageCountRef: Ref<number>;
  pendingPageRef: Ref<PendingPage>;
  pageAnchorRef: Ref<string | null>;
  // Fracción del bloque del ancla rastreada (emparejada por texto).
  pageAnchorOffsetRef?: Ref<PageAnchorOffset>;
  pageRef: Ref<number>;
  setPageCount: (n: number) => void;
  setPageIdx: (next: number, intent?: boolean) => void;
  capturePosition: () => SavedBookPosition | null;
  captureDbScope: () => DbScope;
};

export function useReaderPageMetrics(deps: Deps): void {
  const {
    pageMetrics,
    layoutRef,
    containerRef,
    pageCountRef,
    pendingPageRef,
    pageAnchorRef,
    pageAnchorOffsetRef,
    pageRef,
    setPageCount,
    setPageIdx,
    capturePosition,
    captureDbScope,
  } = deps;

  useEffect(() => {
    const metrics = pageMetrics;
    if (!metrics || layoutRef.current !== "pages") return;
    let live = true;
    const run = () => {
      if (!live || layoutRef.current !== "pages") return;
      const container = containerRef.current;
      if (!container) return;
      const total = totalPages(container.scrollWidth, metrics);
      pageCountRef.current = total;
      setPageCount(total);
      const pending = pendingPageRef.current;
      pendingPageRef.current = null;
      let next = pageRef.current;
      let intent = false;
      if (pending) {
        intent = true;
        const flash = pending.flash ?? true;
        if (pending.snippet) next = pageForText(container, pending.snippet, metrics, "snippet", flash) ?? 0;
        else if (pending.fragment) next = pageForFragment(container, pending.fragment, metrics) ?? 0;
        else if (pending.anchor) {
          next =
            pageForAnchor(container, pending.anchor, metrics, pending.anchorOffset, flash) ??
            (pending.ratio != null ? Math.round(pending.ratio * (total - 1)) : 0);
        } else if (pending.at === "end") next = total - 1;
        else if (pending.ratio != null) next = Math.round(pending.ratio * (total - 1));
        else next = 0;
      } else if (pageAnchorRef.current) {
        // Con la fracción: un remedido (fuentes, ventana, avisos que cambian
        // el alto) no devuelve el lector a la página donde EMPIEZA el bloque.
        const tracked = pageAnchorOffsetRef?.current;
        const offset = tracked && tracked.text === pageAnchorRef.current ? tracked.offset : undefined;
        next = pageForAnchor(container, pageAnchorRef.current, metrics, offset) ?? pageRef.current;
      }
      setPageIdx(Math.min(next, total - 1), intent);
      if (pending) {
        const pos = capturePosition();
        if (pos) void saveBookPosition(pos, captureDbScope());
      }
    };
    const handle =
      document.hidden ? window.setTimeout(run, 60) : requestAnimationFrame(() => requestAnimationFrame(run));
    return () => {
      live = false;
      if (document.hidden) window.clearTimeout(handle);
      else cancelAnimationFrame(handle);
    };
  }, [pageMetrics, setPageIdx, capturePosition, layoutRef, containerRef, pageCountRef, pendingPageRef, pageAnchorRef, pageAnchorOffsetRef, pageRef, setPageCount, captureDbScope]);
}