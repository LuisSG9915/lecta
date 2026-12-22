// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initCssGuard, triggerSafeAssetRecovery } from "./css-guard";

describe("css-guard", () => {
  let mockReload: () => void;
  let mockCachesDelete: ReturnType<typeof vi.fn>;
  let mockCachesKeys: ReturnType<typeof vi.fn>;
  let mockUnregister: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    mockReload = vi.fn();
    // El servidor responde: la recuperación solo purga con red.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));

    // Mock caches API
    mockCachesDelete = vi.fn().mockResolvedValue(true);
    mockCachesKeys = vi.fn().mockResolvedValue(["lecta-v2-12345", "lecta-shell"]);
    Object.defineProperty(window, "caches", {
      value: {
        keys: mockCachesKeys,
        delete: mockCachesDelete,
      },
      configurable: true,
      writable: true,
    });

    // Mock service worker getRegistrations
    mockUnregister = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        getRegistrations: vi.fn().mockResolvedValue([{ unregister: mockUnregister }]),
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  describe("triggerSafeAssetRecovery", () => {
    it("limpia cachés, desregistra service workers y ejecuta recarga", async () => {
      const recovered = await triggerSafeAssetRecovery({
        onReload: mockReload,
        storage: sessionStorage,
      });

      expect(recovered).toBe(true);
      expect(mockCachesKeys).toHaveBeenCalled();
      expect(mockCachesDelete).toHaveBeenCalledWith("lecta-v2-12345");
      expect(mockCachesDelete).toHaveBeenCalledWith("lecta-shell");
      expect(mockUnregister).toHaveBeenCalled();
      expect(mockReload).toHaveBeenCalledTimes(1);
    });

    it("sin servidor no borra cachés ni service worker ni recarga", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
      const recovered = await triggerSafeAssetRecovery({ onReload: mockReload, storage: sessionStorage });

      expect(recovered).toBe(false);
      expect(mockCachesDelete).not.toHaveBeenCalled();
      expect(mockUnregister).not.toHaveBeenCalled();
      expect(mockReload).not.toHaveBeenCalled();
      // El fallo sin red no gasta la ventana anti-bucle.
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
      expect(await triggerSafeAssetRecovery({ onReload: mockReload, storage: sessionStorage })).toBe(true);
    });

    it("conserva las cachés DLC (modelos de voz y diccionario)", async () => {
      mockCachesKeys.mockResolvedValue([
        "lecta-v2-12345",
        "lecta-kitten-tts-v2",
        "lecta-tts-models-v1",
        "lecta-offline-dict-v1",
      ]);
      await triggerSafeAssetRecovery({ onReload: mockReload, storage: sessionStorage });

      expect(mockCachesDelete).toHaveBeenCalledWith("lecta-v2-12345");
      expect(mockCachesDelete).not.toHaveBeenCalledWith("lecta-kitten-tts-v2");
      expect(mockCachesDelete).not.toHaveBeenCalledWith("lecta-tts-models-v1");
      expect(mockCachesDelete).not.toHaveBeenCalledWith("lecta-offline-dict-v1");
    });

    it("rechaza ejecuciones repetidas dentro de la ventana de 15 segundos (anti-bucle)", async () => {
      const first = await triggerSafeAssetRecovery({
        onReload: mockReload,
        storage: sessionStorage,
      });
      expect(first).toBe(true);
      expect(mockReload).toHaveBeenCalledTimes(1);

      // Segundo intento inmediato dentro del umbral de 15s
      const second = await triggerSafeAssetRecovery({
        onReload: mockReload,
        storage: sessionStorage,
      });
      expect(second).toBe(false);
      expect(mockReload).toHaveBeenCalledTimes(1);
    });

    it("permite una nueva recuperación si transcurrieron más de 15 segundos", async () => {
      sessionStorage.setItem("lecta_css_recovery_ts", String(Date.now() - 16_000));

      const recovered = await triggerSafeAssetRecovery({
        onReload: mockReload,
        storage: sessionStorage,
      });
      expect(recovered).toBe(true);
      expect(mockReload).toHaveBeenCalledTimes(1);
    });
  });

  describe("initCssGuard", () => {
    const preloadError = (payload: unknown) =>
      Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });

    it.each([
      "Failed to fetch dynamically imported module: https://lectal.app/assets/Reader-x.js",
      "error loading dynamically imported module: https://lectal.app/assets/Reader-x.js",
      "Importing a module script failed.",
      "Unable to preload CSS for /assets/Reader-x.css",
      "'text/html' is not a valid JavaScript MIME type.",
    ])("recupera cuando un chunk no carga: %s", async (message) => {
      const cleanup = initCssGuard({ onReload: mockReload, storage: sessionStorage });
      window.dispatchEvent(preloadError(new TypeError(message)));
      await vi.waitFor(() => expect(mockReload).toHaveBeenCalled());
      cleanup();
    });

    it("un error de la app dentro del import() no borra nada ni recarga", async () => {
      const cleanup = initCssGuard({ onReload: mockReload, storage: sessionStorage });
      const event = preloadError(new TypeError("(t[n] ?? []).map is not a function"));
      window.dispatchEvent(event);
      await new Promise((r) => setTimeout(r, 20));

      // Sin preventDefault, Vite relanza y el .catch del llamador lo atiende.
      expect(event.defaultPrevented).toBe(false);
      expect(mockReload).not.toHaveBeenCalled();
      expect(mockCachesDelete).not.toHaveBeenCalled();
      cleanup();
    });

    it("dispara recuperación cuando un <link rel='stylesheet'> emite error", async () => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/assets/index-missing.css";
      document.head.appendChild(link);

      const cleanup = initCssGuard({ onReload: mockReload, storage: sessionStorage });

      link.dispatchEvent(new Event("error"));

      await vi.waitFor(() => {
        expect(mockReload).toHaveBeenCalled();
      });

      cleanup();
    });

    it("el cleanup retira los event listeners correctamente", async () => {
      const cleanup = initCssGuard({ onReload: mockReload, storage: sessionStorage });
      cleanup();

      window.dispatchEvent(preloadError(new TypeError("Importing a module script failed.")));

      // Dar tiempo para posibles ejecuciones asíncronas
      await new Promise((r) => setTimeout(r, 20));
      expect(mockReload).not.toHaveBeenCalled();
    });
  });
});
