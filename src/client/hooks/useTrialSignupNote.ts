// Aviso de cuenta al guardar la primera palabra en «Probar con un clásico»
// (plan v2, V3). Decide cuándo toca; la pinta `TrialSignupNote`.
import { useCallback, useState } from "react";
import { trackPlanEvent } from "../lib/plan-events";
import type { SavedWord } from "../lib/idb";

const DISMISSED_KEY = "lecta:trial-signup-note";
// Respaldo si sessionStorage no está disponible.
let dismissedInTab = false;

function isDismissed(): boolean {
  if (dismissedInTab) return true;
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function resetTrialSignupNoteForTests(): void {
  dismissedInTab = false;
}

/** `trial`: lectura de prueba, sin sesión. Fuera de ella no hace nada. */
export function useTrialSignupNote(trial: boolean) {
  const [word, setWord] = useState<{ key: string; form: string } | null>(null);

  /** `before`: las palabras que ya estaban guardadas; un repaso no cuenta como guardado. */
  const noteSaved = useCallback(
    (saved: SavedWord, before: SavedWord[]) => {
      if (!trial || before.some((w) => w.key === saved.key)) return;
      trackPlanEvent("app:trial-word-saved");
      if (isDismissed()) return;
      setWord((prev) => prev ?? { key: saved.key, form: saved.form });
    },
    [trial],
  );

  /** Deshacer el guardado retira el aviso de esa palabra. */
  const noteRemoved = useCallback((key: string) => {
    setWord((prev) => (prev?.key === key ? null : prev));
  }, []);

  const dismiss = useCallback(() => {
    dismissedInTab = true;
    try {
      sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      /* queda el respaldo en memoria */
    }
    setWord(null);
  }, []);

  return { form: trial ? (word?.form ?? null) : null, noteSaved, noteRemoved, dismiss };
}
