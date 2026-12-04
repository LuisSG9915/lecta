// Cierre de sesión de repaso (Fase 5, V2): cuántas palabras se
// repasaron, cuándo vuelve la siguiente y la racha del compañero.
import {
  findEpisodicHighlightRange,
  renderHighlightedContext,
} from "../../lib/word-highlight";


// consumen por esta vía histórica.
export { findEpisodicHighlightRange, renderHighlightedContext };
export { getStabilitySegments, safeStability } from "../../lib/notebook-model";
import { formatInterval } from "../../lib/relative-time";
import { PracticeCompanionHeader } from "../PracticeCompanionHeader";

import type { UseReviewSessionResult } from "../../hooks/useReviewSession";
import type { UsePracticeCompanionResult } from "../../hooks/usePracticeCompanion";

type ReviewDoneProps = {
  review: UseReviewSessionResult;
  practiceCompanion: UsePracticeCompanionResult;
  /** Racha de días de lectura, solo si el compañero está activo. */
  streakDays?: number;
  /** Palabras que ya tocan repasar al cerrar (el resto de la cola o las
   *  que no entraron en la tanda). */
  pendingCount: number;
  onClose: () => void;
};

// Qué sigue tras el repaso. «Vuelve en ahora» salía cuando quedaban
// vencidas o una fallada volvía en segundos: se dice lo que pasa.
const HOUR_MS = 60 * 60_000;

export function nextReviewNote(
  pendingCount: number,
  nextDue: number,
  finishedAt: number | null,
  failedCount = 0,
): string {
  if (pendingCount > 0)
    return pendingCount === 1
      ? " Te queda 1 palabra para repasar."
      : ` Te quedan ${pendingCount} palabras para repasar.`;
  if (!Number.isFinite(nextDue) || finishedAt === null) return " Nada pendiente por ahora.";
  const wait = nextDue - finishedAt;
  if (failedCount > 0 && wait < 60_000) return " Una palabra fallada vuelve en un momento.";
  if (failedCount > 0 && wait < HOUR_MS) return ` Una palabra fallada vuelve en ${formatInterval(wait)}.`;
  if (wait < 60_000) return " La próxima vuelve en un momento para afianzarla.";
  if (wait < HOUR_MS) return ` La próxima vuelve en ${formatInterval(wait)} para afianzarla.`;
  return ` La próxima vuelve en ${formatInterval(wait)}.`;
}

// «Terminado por hoy.» cuando no quedan pendientes ni nada por afianzar en
// menos de una hora (o lo siguiente vence mañana si hubo fallos). Si no hubo
// fallos pero una palabra vuelve en < 1 h (p. ej. acertada con pista → Hard),
// «Buen repaso.» evita contradecir el intervalo corto.
export function reviewDoneTitle(
  pendingCount: number,
  nextDue: number,
  finishedAt: number | null,
  failedCount = 0,
): string {
  if (pendingCount > 0) return "Repaso terminado.";
  if (!Number.isFinite(nextDue) || finishedAt === null) return "Terminado por hoy.";
  if (failedCount === 0) {
    return nextDue - finishedAt < HOUR_MS ? "Buen repaso." : "Terminado por hoy.";
  }
  const endOfDay = new Date(finishedAt);
  endOfDay.setHours(24, 0, 0, 0);
  return nextDue >= endOfDay.getTime() ? "Terminado por hoy." : "Repaso terminado.";
}

export function ReviewDone({
  review,
  practiceCompanion,
  streakDays,
  pendingCount,
  onClose,
}: ReviewDoneProps) {
  const { finishedAt, nextDue, queueTotal, sessionFailedCount, setQueue } = review;
  const { combo, companionMode, updateCompanionMode } = practiceCompanion;

  return (
    <div className="nb-done">
      <PracticeCompanionHeader
        pose="celebrate"
        speech={`¡Repaso terminado! Afianzaste ${queueTotal} ${queueTotal === 1 ? "palabra" : "palabras"} para tu próximo capítulo.`}
        combo={combo}
        mode={companionMode}
        onModeChange={updateCompanionMode}
      />
      <p className="nb-done-title">
        {reviewDoneTitle(pendingCount, nextDue, finishedAt, sessionFailedCount)}
      </p>
      <p className="meta">
        {queueTotal} {queueTotal === 1 ? "palabra repasada" : "palabras repasadas"}.
        {nextReviewNote(pendingCount, nextDue, finishedAt, sessionFailedCount)}
        {streakDays && streakDays > 1 ? ` Racha de ${streakDays} días.` : ""}
      </p>

      <div className="nb-done-actions">
        <button
          type="button"
          className="btn btn--primary game-return-reading-btn"
          onClick={onClose}
        >
          Volver a mi lectura
        </button>
        <button type="button" className="btn--quiet" onClick={() => setQueue(null)}>
          Ver el Herbario
        </button>
      </div>
    </div>
  );
}
