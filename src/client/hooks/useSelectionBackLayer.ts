// Capa de historial del menú de selección y de la barra de un subrayado:
// «atrás» los cierra en vez de sacar al lector del libro.
import { useCallback, useEffect, useRef } from "react";
import { pushOverlay, type OverlayHandle } from "../lib/history";

/**
 * Devuelve `take`: quien abre otra capa desde el menú se queda con la entrada
 * (o la suelta) antes de abrirla. Si no, la capa nueva quedaría encima y la
 * del menú, huérfana en el historial: un «atrás» que no hace nada.
 */
export function useSelectionBackLayer(open: boolean, clear: () => void): () => OverlayHandle | null {
  const clearRef = useRef(clear);
  useEffect(() => {
    clearRef.current = clear;
  });
  const layerRef = useRef<OverlayHandle | null>(null);

  useEffect(() => {
    if (!open) return;
    const handle = pushOverlay(() => {
      layerRef.current = null;
      clearRef.current();
    });
    layerRef.current = handle;
    return () => {
      if (layerRef.current !== handle) return;
      layerRef.current = null;
      handle.release();
    };
  }, [open]);

  return useCallback(() => {
    const handle = layerRef.current;
    layerRef.current = null;
    return handle;
  }, []);
}
