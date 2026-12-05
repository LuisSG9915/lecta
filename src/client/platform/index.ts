// Detección del envoltorio nativo (Capacitor) sin importar @capacitor/core:
// el puente inyecta `window.Capacitor` antes de cargar la página, así que la
// web no paga ni un byte por esta comprobación.
export function isNativeShell(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() === true;
}

/** Instala la capa nativa (red, sesión). Solo se llama si `isNativeShell()`. */
export async function installNative(): Promise<void> {
  const m = await import("./native");
  await m.install();
}
