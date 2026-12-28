// Bloque de hoy del Herbario: cuántas palabras tocan, el botón principal
// (repasar o aprender) y el hueco para los modos libres.
import {
  BACKLOG_SPREAD_THRESHOLD,
  REVIEW_SESSION_SIZE,
} from "../../lib/learn";
import { futureRelativeDay } from "../../lib/relative-time";
import Icon from "../Icon";

import type { ReactNode } from "react";

export type NotebookTab = "words" | "quotes" | "activity";

type NotebookHeroProps = {
  wordCount: number;
  /** Palabras por aprender (abre la ficha) y para repasar (abre la sesión). */
  learnableCount: number;
  reviewWordCount: number;
  /** Texto del botón «Aprender N de M nuevas». */
  learnLabel: string;
  /** Próximo vencimiento (ms) cuando no hay nada para repasar hoy. */
  nextDueTs: number | null;
  startLearn: () => void;
  startAdaptiveFlow: () => void;
  onStartAudioReview?: () => void;
  onSpreadBacklog?: () => void;
  spreadingBacklog?: boolean;
  onClose: () => void;
  /** Modos libres (plegable), debajo del botón principal. */
  children?: ReactNode;
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function NotebookHero({
  wordCount,
  learnableCount,
  reviewWordCount,
  learnLabel,
  nextDueTs,
  startLearn,
  startAdaptiveFlow,
  onStartAudioReview,
  onSpreadBacklog,
  spreadingBacklog = false,
  onClose,
  children,
}: NotebookHeroProps) {
  const dose = Math.min(REVIEW_SESSION_SIZE, reviewWordCount);
  const title =
    dose > 0
      ? `${count(dose, "palabra", "palabras")} para hoy`
      : learnableCount > 0
        ? `${count(learnableCount, "palabra nueva", "palabras nuevas")} por aprender`
        : wordCount === 0
          ? "Tu Herbario está esperando tus lecturas"
          : "Estás al día";
  const note =
    dose > 0
      ? dose === 1
        ? "Menos de un minuto"
        : "Unos 2 minutos"
      : learnableCount === 0 && wordCount > 0
        ? nextDueTs !== null
          ? `El próximo repaso: ${futureRelativeDay(nextDueTs)}`
          : "No hay repasos pendientes."
        : "";

  return (
    <section className="nb-hero" aria-label="Para hoy">
      <h2 className="nb-hero-title">{title}</h2>
      {note ? <p className="meta nb-hero-note">{note}</p> : null}
      {reviewWordCount > REVIEW_SESSION_SIZE ? (
        <p className="meta nb-hero-backlog">
          {reviewWordCount} acumuladas en tu Herbario.
          {reviewWordCount > BACKLOG_SPREAD_THRESHOLD && onSpreadBacklog ? (
            <>
              {" "}
              <button
                type="button"
                className="btn--quiet nb-spread-backlog-btn"
                disabled={spreadingBacklog}
                onClick={onSpreadBacklog}
              >
                {spreadingBacklog ? "Repartiendo…" : "Repartir en la semana"}
              </button>
            </>
          ) : null}
        </p>
      ) : null}

      {/* Un solo botón sólido. Repasar primero: lo vencido se atrasa si el
          principal siempre manda a aprender. */}
      <div className="nb-hero-cta">
        {dose > 0 ? (
          <button
            type="button"
            className="btn btn--primary nb-hero-btn-flow"
            aria-label={`Repasar ${count(dose, "palabra", "palabras")}`}
            onClick={() => startAdaptiveFlow()}
          >
            Repasar
          </button>
        ) : learnableCount === 0 ? (
          <button type="button" className="btn btn--primary nb-hero-btn-flow" onClick={onClose}>
            {wordCount === 0 ? "Abrir un libro para guardar palabras" : "Seguir leyendo"}
          </button>
        ) : null}
        {learnableCount > 0 ? (
          <button
            type="button"
            className={dose > 0 ? "nb-hero-link" : "btn btn--primary nb-hero-btn-flow"}
            onClick={() => startLearn()}
          >
            {learnLabel}
          </button>
        ) : null}
        {wordCount > 0 && onStartAudioReview ? (
          <button type="button" className="nb-hero-link" onClick={onStartAudioReview}>
            <Icon name="headphones" size={16} />
            Escuchar repasos
          </button>
        ) : null}
      </div>

      {children}
    </section>
  );
}
