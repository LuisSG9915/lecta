// SPIKE Android: capa nativa cargada con import() dinámico.
// Atajo solo del spike: envuelve window.fetch para reescribir rutas /api/… a
// la base remota y añadir el bearer guardado en el Keystore. En la v1 se
// sustituye por apiUrl() explícito con regla de lint.
import { registerPlugin } from "@capacitor/core";

export interface SecureSessionPlugin {
  get(): Promise<{ token: string | null }>;
  set(options: { token: string }): Promise<void>;
  clear(): Promise<void>;
}

export const SecureSession = registerPlugin<SecureSessionPlugin>("SecureSession");

// Spike: VITE_NATIVE_API_BASE apunta a un worker local (adb reverse) para probar sin deploy.
const API_BASE = (import.meta.env.VITE_NATIVE_API_BASE as string | undefined) ?? "https://lectal.app";
const REMOTE_PREFIXES = ["/api/", "/models/", "/dict/", "/tts/"];

let token: string | null = null;

function rewrite(input: RequestInfo | URL): { url: string; remote: boolean } | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let path = raw;
  if (raw.startsWith(location.origin)) path = raw.slice(location.origin.length);
  if (!path.startsWith("/")) return null;
  if (!REMOTE_PREFIXES.some((p) => path.startsWith(p))) return null;
  return { url: API_BASE + path, remote: true };
}

export async function install(): Promise<void> {
  token = (await SecureSession.get().catch(() => ({ token: null }))).token;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const target = rewrite(input);
    if (!target) return nativeFetch(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-lecta-client", "android/spike");
    const res = await nativeFetch(target.url, {
      ...(input instanceof Request ? {} : {}),
      method: init?.method ?? (input instanceof Request ? input.method : "GET"),
      body: init?.body ?? undefined,
      signal: init?.signal ?? undefined,
      headers,
      credentials: "omit",
    });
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
