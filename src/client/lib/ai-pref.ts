import { loadSessionValue, saveSessionValue } from "./idb";
import type { DbScope } from "./idb";

// Preferencia «Usar IA» (session store de idb, por cuenta y dispositivo).
// Sin valor = nadie ha preguntado todavía: no sale nada hacia la IA hasta
// que la persona acepta (ai-consent.ts hace la pregunta en el primer uso).
export const USE_AI_KEY = "useAi";

export type AiConsent = "yes" | "no" | "unset";

// Un almacén que falla cuenta como «sin preguntar»: nunca como un sí.
export async function loadAiConsent(scope?: DbScope): Promise<AiConsent> {
  try {
    const raw = await loadSessionValue(USE_AI_KEY, scope);
    return raw === "1" ? "yes" : raw === "0" ? "no" : "unset";
  } catch {
    return "unset";
  }
}

// ¿Se ofrecen los botones de IA? Sí mientras no la hayan rechazado: el
// primer toque pregunta. No autoriza a enviar nada; eso lo decide aiFetch.
export async function loadUseAi(scope?: DbScope): Promise<boolean> {
  return (await loadAiConsent(scope)) !== "no";
}

export async function saveUseAi(on: boolean, scope?: DbScope) {
  await saveSessionValue(USE_AI_KEY, on ? "1" : "0", scope);
}
