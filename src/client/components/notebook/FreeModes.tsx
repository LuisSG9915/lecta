// Plegable «Más formas de practicar» (Prioridad 5A): tres gestos literarios
// claros (Escena real, Puente de precisión, Escribir con tu voz) y la
// Micro-lectura / Taller con el gato, cerrada por defecto.
import {
  type PracticeMode,
  LITERARY_MODES,
  isPlusOnlyMode,
} from "../../lib/notebook-model";


import Icon from "../Icon";
import PlanNote from "../PlanNote";


type FreeModesProps = {
  /** Cuántas palabras de la cola puede cumplir cada modo. */
  eligibleCount: Record<PracticeMode, number>;
  /** Palabras ya presentadas y vencidas: sin ellas todos los modos están apagados. */
  reviewWordCount: number;
  /** Palabras por aprender: cambia el motivo del aviso cuando no hay nada que practicar. */
  learnableCount: number;
  /** Aviso suave cuando un modo no pudo armar su cola. */
  practiceNote: string;
  onStartPractice: (mode: PracticeMode) => void | Promise<void>;
  onToggleWorkshop: () => void;
  /** Cuenta free: la Micro-lectura y el Taller son de Lecta+; los 3 gestos literarios son libres. */
  locked?: boolean;
};

export function FreeModes({
  eligibleCount,
  reviewWordCount,
  learnableCount,
  practiceNote,
  onStartPractice,
  onToggleWorkshop,
  locked = false,
}: FreeModesProps) {
  return (
    <details className="nb-free-modes">
      <summary className="nb-free-modes-label">Más formas de practicar</summary>
      <div className="nb-free-modes-grid" role="group" aria-label="Gestos literarios de práctica">
        {LITERARY_MODES.map(({ id, name, hint, icon }) => (
          <button
            key={id}
            type="button"
            className="nb-free-mode-card"
            onClick={() => void onStartPractice(id)}
            disabled={(locked && isPlusOnlyMode(id)) || eligibleCount[id] === 0}
            title={`${name} · ${hint}`}
          >
            <span className="nb-free-mode-icon" aria-hidden="true">
              <Icon name={icon} size={16} />
            </span>
            <div className="nb-free-mode-info">
              <strong className="nb-free-mode-name">{name}</strong>
              <span className="nb-free-mode-time">{hint}</span>
            </div>
          </button>
        ))}

        <button
          type="button"
          className="nb-free-mode-card"
          onClick={onToggleWorkshop}
          disabled={locked || reviewWordCount === 0}
          title="Micro-lectura de 60 s · Escena y taller con el gato"
        >
          <span className="nb-free-mode-icon" aria-hidden="true">
            <Icon name="sparkles" size={16} />
          </span>
          <div className="nb-free-mode-info">
            <strong className="nb-free-mode-name">Micro-lectura de 60 s</strong>
            <span className="nb-free-mode-time">Escena y taller con el gato</span>
          </div>
        </button>
      </div>
      {locked ? (
        <PlanNote
          feature="notebook-modes"
          title="La Micro-lectura de 60 s y el Taller son de Lecta+."
          detail="Los tres gestos literarios, tu repaso diario y tu Herbario siguen aquí, sin límite."
        />
      ) : reviewWordCount === 0 ? (
        // Todos los botones quedan deshabilitados: se explica por qué.
        <p className="meta nb-practice-note" role="status">
          {learnableCount > 0
            ? "Los modos libres usan palabras que ya viste. Aprende primero las nuevas."
            : "No hay palabras para practicar todavía."}
        </p>
      ) : practiceNote ? (
        <p className="meta nb-practice-note" role="status">{practiceNote}</p>
      ) : null}
    </details>
  );
}
