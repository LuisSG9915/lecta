import { accountFetch } from "./account-fetch";
import { loadAiConsent, saveUseAi } from "./ai-pref";
import type { DbScope } from "./idb";

// Única puerta hacia la IA: ninguna petición sale sin un «sí» guardado.
// Las que nacen de un toque (`ask`) preguntan la primera vez; las
// automáticas se callan hasta que la persona haya aceptado.

export type AiAnswer = "yes" | "no" | "later";
type Asker = () => Promise<AiAnswer>;

let asker: Asker | null = null;
let pending: Promise<boolean> | null = null;

/** La app registra aquí el diálogo que pregunta. Devuelve la baja. */
export function registerAiConsentAsker(next: Asker): () => void {
  asker = next;
  return () => {
    if (asker === next) asker = null;
  };
}

export async function ensureAiConsent(ask: boolean, scope?: DbScope): Promise<boolean> {
  const consent = await loadAiConsent(scope);
  if (consent !== "unset") return consent === "yes";
  if (!ask || !asker) return false;
  // Dos toques seguidos (o dos frases a la vez) comparten la pregunta.
  const currentAsker = asker;
  pending ??= (async () => {
    const answer = await currentAsker();
    if (answer === "later") return false;
    // Sin poder guardarla, la respuesta vale solo para este toque.
    await saveUseAi(answer === "yes", scope).catch(() => undefined);
    return answer === "yes";
  })().finally(() => {
    pending = null;
  });
  return pending;
}

export async function aiFetch(
  path: string,
  init: RequestInit | undefined,
  scope: DbScope | undefined,
  { ask = true }: { ask?: boolean } = {},
): Promise<Response> {
  // Sin cuenta el servidor responde 401 antes de llegar a la IA.
  if (scope?.userId && !(await ensureAiConsent(ask, scope))) {
    return new Response(
      JSON.stringify({
        error: "La IA está apagada. Puedes activarla en Tú.",
        code: "AI_OFF",
      }),
      { status: 403, headers: { "content-type": "application/json" } },
    );
  }
  return accountFetch(path, init, scope);
}
