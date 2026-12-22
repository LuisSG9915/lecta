// Recuento de páginas y resolución del destino pendiente cuando cambian las
// métricas de paginación. Extraído de Reader.tsx (B7).
import { useEffect, useRef } from "react";
import { totalPages, pageForText, pageForRange, pageForFragment, pageForAnchor, fragmentAnchor } from "../lib/pagination";
import { markSearchHit } from "../lib/passage-marks";
import type { PageLayout } from "../lib/pagination";
import type { SavedBookPosition } from "../lib/idb";
import type { PageAnchorOffset } from "./useReaderAnchoring";
import type { DbScope } from "../lib/idb";
import { saveBookPosition } from "../lib/idb";

type Ref<T> = { current: T };

type PendingPage = {
  snippet?: string;
  match?: string;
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

// Sin ancla que localizar, una repaginación conserva la fracción leída y no
// el índice: la página 212 de 213 no es la 212 de 573 (con eso se guardó un
// 37 % encima de la última página).
export function samePlaceAfterRepaginate(page: number, prevTotal: number, total: number): number {
  if (!(prevTotal > 1) || !(total > 1) || prevTotal === total) return page;
  return Math.round((Math.min(page, prevTotal - 1) / (prevTotal - 1)) * (total - 1));
}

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

  // Destino de un salto por fragmento (índice, enlace interno): el ancla es
  // el bloque DESTINO, no el que abre la página donde cayó; si el ancla
  // rastreada sigue siendo la suya, el remedido (imágenes que se colocan)
  // vuelve a resolver el fragmento en vez de buscar ese texto.
  const fragmentTargetRef = useRef<{ fragment: string; text: string } | null>(null);

  useEffect(() => {
    const metrics = pageMetrics;
    if (!metrics || layoutRef.current !== "pages") return;
    let live = true;
    const run = () => {
      if (!live || layoutRef.current !== "pages") return;
      const container = containerRef.current;
      if (!container) return;
      const total = totalPages(container.scrollWidth, metrics);
      const prevTotal = pageCountRef.current;
      pageCountRef.current = total;
      setPageCount(total);
      const pending = pendingPageRef.current;
      pendingPageRef.current = null;
      let next: number;
      let intent = false;
      let restoredAnchor: { text: string; offset: number } | null = null;
      let landedAtEnd = false;
      const target = fragmentTargetRef.current;
      fragmentTargetRef.current = null;
      if (pending) {
        intent = true;
        const flash = pending.flash ?? true;
        if (pending.snippet) {
          // La página de la coincidencia, no la del inicio de su párrafo.
          const hit = pending.match ? markSearchHit(container, pending.snippet, pending.match) : null;
          next =
            (hit && pageForRange(container, hit, metrics)) ??
            pageForText(container, pending.snippet, metrics, "snippet", flash) ??
            0;
        }
        else if (pending.fragment) {
          const found = pageForFragment(container, pending.fragment, metrics, { flash });
          if (found != null) restoredAnchor = fragmentAnchor(container, pending.fragment);
          if (restoredAnchor) fragmentTargetRef.current = { fragment: pending.fragment, text: restoredAnchor.text };
          next = found ?? 0;
        }
        else if (pending.anchor) {
          const found = pageForAnchor(container, pending.anchor, metrics, pending.anchorOffset, flash);
          if (found != null) restoredAnchor = { text: pending.anchor, offset: pending.anchorOffset ?? 0 };
          next = found ?? (pending.ratio != null ? Math.round(pending.ratio * (total - 1)) : 0);
        } else if (pending.at === "end") {
          next = total - 1;
          landedAtEnd = true;
        }
        else if (pending.ratio != null) next = Math.round(pending.ratio * (total - 1));
        else next = 0;
      } else if (target && pageAnchorRef.current === target.text) {
        const found = pageForFragment(container, target.fragment, metrics, { flash: false });
        if (found != null) {
          fragmentTargetRef.current = target;
          next = found;
        } else next = samePlaceAfterRepaginate(pageRef.current, prevTotal, total);
      } else if (pageAnchorRef.current) {
        // Con la fracción: un remedido (fuentes, ventana, avisos que cambian
        // el alto) no devuelve el lector a la página donde EMPIEZA el bloque.
        const tracked = pageAnchorOffsetRef?.current;
        const offset = tracked && tracked.text === pageAnchorRef.current ? tracked.offset : undefined;
        next =
          pageForAnchor(container, pageAnchorRef.current, metrics, offset) ??
          samePlaceAfterRepaginate(pageRef.current, prevTotal, total);
      } else {
        next = samePlaceAfterRepaginate(pageRef.current, prevTotal, total);
      }
      setPageIdx(Math.min(next, total - 1), intent);
      // Al llegar «al final» (← desde la 1.ª página de la sección siguiente)
      // el ancla rastreada era la de la página anterior: un remedido caía en
      // la penúltima. Sin ancla se usa la posición proporcional.
      if (landedAtEnd) pageAnchorRef.current = null;
      // Restaurar por ancla deja rastreada el ancla guardada, no la que
      // empieza la página donde se aterrizó: el primer recuento llega a
      // veces con el visor aún sin asentar (609 px y luego 603) y la página
      // de ese momento no es la buena. Con el ancla guardada, el remedido
      // siguiente vuelve al punto leído (antes reabría una página antes).
      if (restoredAnchor) {
        pageAnchorRef.current = restoredAnchor.text;
        if (pageAnchorOffsetRef) pageAnchorOffsetRef.current = restoredAnchor;
      }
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