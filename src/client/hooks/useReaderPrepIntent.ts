// «Preparar el capítulo» desde la Biblioteca: el libro se abre por el
// flujo normal (posición restaurada) y, cuando el lector queda listo con
// su catálogo de capítulos, se abre la hoja «Antes de leer» una sola vez
// por petición (`key`).
import { useEffect, useRef } from "react";

type Deps = {
  /** Clave de la petición; null/undefined = sin intención de preparar. */
  requestKey: number | null | undefined;
  /** Lector en «ready» y catálogo de capítulos cargado. */
  ready: boolean;
  /** La hoja ya está abierta (p. ej. la apertura automática de Lecta+). */
  prepOpen: boolean;
  openPrepManual: () => void;
};

export function useReaderPrepIntent({ requestKey, ready, prepOpen, openPrepManual }: Deps): void {
  const appliedKeyRef = useRef<number | null>(null);

  useEffect(() => {
    if (requestKey == null || requestKey === appliedKeyRef.current || !ready) return;
    appliedKeyRef.current = requestKey;
    if (!prepOpen) openPrepManual();
  }, [requestKey, ready, prepOpen, openPrepManual]);
}
