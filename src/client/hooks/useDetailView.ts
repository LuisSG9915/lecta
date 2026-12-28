// Página corta con filas que abren un detalle (Camino y Tú): recuerda dónde
// estaba la portada, pone el foco donde toca y deja que «atrás» cierre el
// detalle antes que la página.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useCloseOnBack } from "./useCloseOnBack";

/** Id de la fila que abre `view`: a ella vuelve el foco al cerrar el detalle. */
export const detailRowId = (page: string, view: string) => `${page}-row-${view}`;

export function useDetailView<V extends string>(
  page: string,
  {
    initial = null,
    scroller,
  }: {
    /** Detalle abierto desde el principio (enlaces directos). */
    initial?: V | null;
    /** Contenedor que se desplaza; sin él, la ventana. */
    scroller?: RefObject<HTMLElement | null>;
  } = {},
) {
  const [view, setView] = useState<V | null>(initial);
  const homeScroll = useRef(0);
  const lastView = useRef<V | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  const open = (next: V) => {
    homeScroll.current = scroller?.current ? scroller.current.scrollTop : window.scrollY;
    setView(next);
  };
  const back = () => setView(null);
  useCloseOnBack(view !== null, back);

  useLayoutEffect(() => {
    if (view === null && lastView.current === null) return;
    const top = view === null ? homeScroll.current : 0;
    if (scroller?.current) scroller.current.scrollTo?.(0, top);
    else window.scrollTo(0, top);
    if (view === null) {
      document
        .getElementById(detailRowId(page, lastView.current!))
        ?.focus({ preventScroll: true });
    } else {
      backRef.current?.focus({ preventScroll: true });
    }
    lastView.current = view;
  }, [view, page, scroller]);

  return { view, open, back, backRef };
}
