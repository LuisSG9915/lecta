import { useCallback, useEffect, useRef } from "react";
import { pushOverlay, type OverlayHandle } from "../lib/history";

// Capa de historial para Dialog y Sheet: «atrás» llama a `close` (la
// misma salida animada que la X o Escape). Devuelve `release`, que el
// componente llama al EMPEZAR a cerrarse por otra vía: así el back()
// sale antes de que el `onClose` del llamador abra otra capa (si
// esperara al desmontaje, la capa nueva ya sería la vigente y la
// entrada quedaría huérfana en el historial).
//
// Empuja desde un efecto, cosa que history.ts evita en general por el
// doble montaje de StrictMode. Aquí es seguro porque la limpieza libera
// en el acto: push → release (back() debido) → push, y el segundo push
// espera en la cola de history.ts a que aterrice ese back(). No diferir
// el release: si un padre cambia un diálogo por otro en el mismo commit,
// el push nuevo correría antes y el back() se perdería.
export function useCloseOnBack(enabled: boolean, close: () => void): () => void {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  const handleRef = useRef<OverlayHandle | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const handle = pushOverlay(() => {
      handleRef.current = null;
      closeRef.current();
    });
    handleRef.current = handle;
    return () => {
      if (handleRef.current === handle) handleRef.current = null;
      handle.release();
    };
  }, [enabled]);

  return useCallback(() => {
    const handle = handleRef.current;
    handleRef.current = null;
    handle?.release();
  }, []);
}
