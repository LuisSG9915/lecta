import type { Card } from "ts-fsrs";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Pasos cortos de FSRS, comunes al cliente y al Kindle: un «Bien» gradúa a días. */
export const FSRS_STEPS = {
  learning_steps: ["1m"],
  relearning_steps: ["10m"],
} as const satisfies { learning_steps: readonly `${number}m`[]; relearning_steps: readonly `${number}m`[] };

/** Tarjeta sin calificar de una palabra recién vista: su primer repaso es mañana. */
export function cardDueTomorrow(nowMs: number): Card {
  return {
    due: new Date(nowMs + DAY_MS),
    stability: 0,
    difficulty: 0,
    elapsed_days: 0,
    scheduled_days: 0,
    learning_steps: 0,
    reps: 0,
    lapses: 0,
    state: 0,
  };
}
