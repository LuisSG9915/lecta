/**
 * Helper seguro para la View Transitions API.
 * Si el navegador la soporta y el usuario no tiene activo prefers-reduced-motion,
 * ejecuta la actualización dentro de document.startViewTransition().
 * En entornos de prueba (jsdom) o navegadores sin soporte, corre la callback
 * de forma síncrona inmediata sin demoras ni microtareas pendientes.
 */
export function startSafeViewTransition(updateCb: () => void): void {
  if (
    typeof document !== "undefined" &&
    "startViewTransition" in document &&
    typeof document.startViewTransition === "function" &&
    (typeof window === "undefined" ||
      !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  ) {
    try {
      const transition = document.startViewTransition(updateCb);
      // Saltarse o abortar la transición (viewport cambiado, otra transición) rechaza
      // estas promesas; sin captura quedan como rechazos sin manejar. El error de
      // updateCb sigue llegando a quien lo observe por su propia vía.
      transition?.ready?.catch?.(() => {});
      transition?.finished?.catch?.(() => {});
      transition?.updateCallbackDone?.catch?.(() => {});
      return;
    } catch {
      // Degradación elegante si falla startViewTransition
    }
  }
  updateCb();
}
