// SPIKE Android: capa nativa cargada con import() dinámico.
// Atajo solo del spike: envuelve window.fetch para reescribir rutas /api/… a
// la base remota y añadir el bearer guardado en el Keystore. En la v1 se
// sustituye por apiUrl() explícito con regla de lint.
import { registerPlugin, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { hasOpenOverlay } from "../lib/history";
import { installApiImages } from "./assets";
import { installPolyfills } from "./polyfills";
import { installFiles } from "./files";

export interface SecureSessionPlugin {
  get(): Promise<{ token: string | null }>;
  set(options: { token: string }): Promise<void>;
  clear(): Promise<void>;
}

export const SecureSession = registerPlugin<SecureSessionPlugin>("SecureSession");

// Spike: VITE_NATIVE_API_BASE apunta a un worker local (adb reverse) para probar sin deploy.
const API_BASE =
  (import.meta.env.VITE_NATIVE_API_BASE as string | undefined) ?? "https://lectal.app";
// Spike de audio: VITE_NATIVE_BUNDLED_MODEL=1 deja /models y /tts en los assets del APK
// (el worker no tiene CORS para ellos todavía).
const BUNDLED_MODEL = import.meta.env.VITE_NATIVE_BUNDLED_MODEL === "1";
const REMOTE_PREFIXES = BUNDLED_MODEL
  ? ["/api/", "/dict/"]
  : ["/api/", "/models/", "/dict/", "/tts/"];

let token: string | null = null;

function rewrite(input: RequestInfo | URL): { url: string; remote: boolean } | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let path = raw;
  if (raw.startsWith(location.origin)) path = raw.slice(location.origin.length);
  if (!path.startsWith("/")) return null;
  if (!REMOTE_PREFIXES.some((p) => path.startsWith(p))) return null;
  return { url: API_BASE + path, remote: true };
}

// SPIKE: Android WebView NO trae speechSynthesis (verificado en el Z Flip5, WebView 158).
// Este stub inerte solo deja pasar los chequeos de soporte para probar la voz neural;
// la voz del sistema necesita un plugin nativo de TextToSpeech (fase 2).
function stubSpeechSynthesis(): void {
  if ("speechSynthesis" in window) return;
  const noop = () => undefined;
  Object.defineProperty(window, "speechSynthesis", {
    value: {
      speak: noop,
      cancel: noop,
      pause: noop,
      resume: noop,
      getVoices: () => [],
      speaking: false,
      pending: false,
      paused: false,
      addEventListener: noop,
      removeEventListener: noop,
    },
  });
}

// Barras del sistema: el estilo sigue al tema de la app (no al uiMode del sistema) y la
// «pantalla completa» web (Fullscreen API, que el WebView cancela solo) oculta las barras.
function syncSystemBars(): void {
  const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g);
  if (!rgb) return;
  const [r, g, b] = rgb.map(Number);
  const dark = (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
  void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
}

function bridgeFullscreen(): void {
  let on = false;
  const emit = () => document.dispatchEvent(new Event("fullscreenchange"));
  const set = async (next: boolean) => {
    if (next) await SystemBars.hide();
    else await SystemBars.show();
    on = next;
    emit();
  };
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => (on ? document.documentElement : null),
  });
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
  Element.prototype.requestFullscreen = () => set(true);
  Document.prototype.exitFullscreen = () => set(false);
}

export async function install(): Promise<void> {
  installPolyfills();
  document.documentElement.classList.add("native-shell");
  bridgeFullscreen();
  installFiles();
  installApiImages();
  syncSystemBars();
  // Tema «auto»: el sistema cambia de esquema sin tocar el DOM; esperar a que acabe la transición.
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () =>
    setTimeout(syncSystemBars, 400),
  );
  new MutationObserver(syncSystemBars).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "class"],
  });
  stubSpeechSynthesis();
  void installBackButton();
  void installLifecycle();
  token = (await SecureSession.get().catch(() => ({ token: null }))).token;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const target = rewrite(input);
    if (!target) return nativeFetch(input, init);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    // Cabeceras propias solo hacia la API: en /dict, /tts y /models forzarían un preflight
    // que los assets estáticos no atienden (y el bearer no debe viajar a donde no hace falta).
    if (target.url.startsWith(API_BASE + "/api/")) {
      if (token) headers.set("authorization", `Bearer ${token}`);
      headers.set("x-lecta-client", "android/spike");
    }
    const base = input instanceof Request ? input : undefined;
    const res = await nativeFetch(new Request(target.url, base), {
      ...init,
      headers,
      credentials: "omit",
    });
    // Sesión terminada: fuera del Keystore y de la memoria.
    const path = target.url.slice(API_BASE.length);
    if (
      (res.ok && /^\/api\/auth\/(sign-out|delete-user)/.test(path)) ||
      (res.status === 401 && path.startsWith("/api/auth/get-session"))
    ) {
      token = null;
      void SecureSession.clear();
    }
    const fresh = res.headers.get("set-auth-token");
    if (fresh && fresh !== token) {
      token = fresh;
      void SecureSession.set({ token: fresh });
    }
    return res;
  };
}

// Contrato común de «No molestar» durante el Retiro (Android: AutomaticZenRule;
// iOS lo implementará más adelante con otra técnica, el contrato no cambia).
export interface FocusPlugin {
  start(options: { durationMs?: number }): Promise<{
    state: "started" | "no-permission" | "failed";
    deadlineMs?: number;
  }>;
  stop(): Promise<void>;
  cleanup(options: { retreatRunning: boolean }): Promise<{ cleaned: boolean }>;
  hasPermission(): Promise<{ granted: boolean }>;
  openPermissionSettings(): Promise<void>;
}

export const Focus = registerPlugin<FocusPlugin>("Focus");

// Servicio en primer plano mediaPlayback: voz neural viva con la app oculta.
export interface AudioServicePlugin {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export const AudioService = registerPlugin<AudioServicePlugin>("AudioService");

// Botón/gesto «atrás» de Android. Sin este listener Capacitor cierra la actividad aunque la
// web tenga capas abiertas en su historial (lector, hojas, diálogos). Reglas: una capa abierta
// (`history.state.lecta`, ver lib/history.ts) retrocede el historial y su popstate la cierra;
// en la raíz la app pasa a segundo plano, como cualquier app de Android.
export async function installBackButton(): Promise<void> {
  const { App } = await import("@capacitor/app");
  await App.addListener("backButton", () => {
    if (hasOpenOverlay()) history.back();
    else void App.minimizeApp();
  });
}

// Ciclo de vida. El WebView no emite `pagehide` ni `visibilitychange` en segundo plano: se simula
// `pagehide` en `pause` (guarda posición y sincroniza lo pendiente). En `resume` se simula `online`:
// App.tsx responde con runFullSync, que consulta /api/account/state y publica el plan (tras pagar en
// el navegador con Stripe la app sigue abierta). Esa consulta se amortigua a una por minuto
// (RESET_CHECK_MIN_MS), así que si el webhook tarda se repite una vez pasado ese minuto.
// Sin importar idb ni account-plan desde aquí: cualquier import nuevo mueve módulos al arranque.
export async function installLifecycle(): Promise<void> {
  const { App } = await import("@capacitor/app");
  let retry: ReturnType<typeof setTimeout> | undefined;
  // El WebView nunca pasa a «hidden»: sin esto las guardas por document.hidden (temporizadores del
  // lector, latidos de la voz, wake lock) siguen trabajando con la app en segundo plano, que es
  // calor y batería. Se simula la visibilidad real de la actividad.
  let hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  const setHidden = (next: boolean) => {
    hidden = next;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  await App.addListener("pause", () => {
    setHidden(true);
    window.dispatchEvent(new Event("pagehide"));
  });
  await App.addListener("resume", () => {
    setHidden(false);
    window.dispatchEvent(new Event("online"));
    clearTimeout(retry);
    retry = setTimeout(() => window.dispatchEvent(new Event("online")), 65_000);
  });
}
