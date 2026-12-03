import { useState } from "react";
import {
  CHAPTER_FOLLOW_OPTIONS,
  saveChapterFollowAnswer,
  type ChapterFollowLevel,
} from "../../lib/chapter-follow";
import Icon from "../Icon";

interface ChapterEndCardProps {
  label: string;
  summaryParts: string;
  /** Palabras en la cola congelada del capítulo; 0 oculta el chip. */
  wordCount: number;
  /**
   * Palabras del Herbario que reaparecieron en el capítulo sin detenerse
   * a consultarlas. Aquí se muestran en 1 línea serena y, si el lector
   * quiere, puede marcarlas con 1 toque («La tengo clara»).
   */
  reencounters?: string[];
  /**
   * Palabras del Herbario escuchadas en voz alta sin pausar ni consultar
   * durante el capítulo (solo memoria de sesión, sin alterar repasos ni IA).
   */
  heardReencounters?: string[];
  bookId?: string;
  chapterId?: string;
  onConfirmReencounter?: (form: string) => void | Promise<unknown>;
  onFixWords: () => void;
  onOpenNotebook: () => void;
  onArchiveArticle?: () => void;
  /** Último capítulo del libro: abre el colofón. */
  onOpenColophon?: () => void;
}

/** Tarjeta de cierre natural de capítulo: resumen sereno, pulso inline y chip opcional. */
export function ChapterEndCard({
  label,
  summaryParts,
  wordCount,
  reencounters = [],
  heardReencounters = [],
  bookId,
  chapterId,
  onConfirmReencounter,
  onFixWords,
  onOpenNotebook,
  onArchiveArticle,
  onOpenColophon,
}: ChapterEndCardProps) {
  const heardLower = new Set(heardReencounters.map((form) => form.toLowerCase()));
  const readOnlyReencounters = heardReencounters.length
    ? reencounters.filter((form) => !heardLower.has(form.toLowerCase()))
    : reencounters;
  const shown = readOnlyReencounters.slice(0, 3);
  const more = readOnlyReencounters.length - shown.length;
  const shownHeard = heardReencounters.slice(0, 3);
  const moreHeard = heardReencounters.length - shownHeard.length;
  const confirmableShown = reencounters.slice(0, 3);
  const [confirmedState, setConfirmedState] = useState<{
    chapterKey: string;
    forms: string[];
  }>({ chapterKey: "", forms: [] });
  const [followState, setFollowState] = useState<{
    chapterKey: string;
    level: ChapterFollowLevel | null;
  }>({ chapterKey: "", level: null });

  const chapterKey = `${bookId ?? ""}:${chapterId ?? label}`;
  const confirmedForms = confirmedState.chapterKey === chapterKey ? confirmedState.forms : [];
  const followLevel = followState.chapterKey === chapterKey ? followState.level : null;

  const handleConfirm = (form: string) => {
    if (!onConfirmReencounter || confirmedForms.includes(form)) return;
    setConfirmedState({
      chapterKey,
      forms: [...confirmedForms, form],
    });
    void Promise.resolve(onConfirmReencounter(form)).catch(() => {});
  };

  const handleFollow = (level: ChapterFollowLevel) => {
    setFollowState({ chapterKey, level });
    if (bookId && chapterId) {
      void saveChapterFollowAnswer(bookId, chapterId, level).catch(() => {});
    }
  };

  return (
    <div className="chapter-summary" role="status">
      <p className="chapter-summary-text">
        Cerraste «{label}»{summaryParts ? ` — ${summaryParts}` : ""}
      </p>
      {shown.length > 0 || shownHeard.length > 0 ? (
        <div className="chapter-summary-reencounters-block">
          {shown.length > 0 ? (
            <p className="chapter-summary-reencounters">
              Leíste sin detenerte {readOnlyReencounters.length}{" "}
              {readOnlyReencounters.length === 1 ? "palabra" : "palabras"} de tu Herbario:{" "}
              {shown.map((form, index) => (
                <span key={form}>
                  {index > 0 ? ", " : ""}
                  <em>{form}</em>
                </span>
              ))}
              {more > 0 ? ` y ${more} más` : ""}.
            </p>
          ) : null}
          {shownHeard.length > 0 ? (
            <p className="chapter-summary-reencounters chapter-summary-heard">
              Escuchaste sin detenerte {heardReencounters.length}{" "}
              {heardReencounters.length === 1 ? "palabra" : "palabras"} de tu Herbario:{" "}
              {shownHeard.map((form, index) => (
                <span key={form}>
                  {index > 0 ? ", " : ""}
                  <em>{form}</em>
                </span>
              ))}
              {moreHeard > 0 ? ` y ${moreHeard} más` : ""}.
            </p>
          ) : null}
          {onConfirmReencounter && confirmableShown.length > 0 ? (
            <div className="chapter-summary-reencounter-actions">
              {confirmableShown.map((form) => {
                const confirmed = confirmedForms.includes(form);
                return (
                  <button
                    key={form}
                    type="button"
                    className="btn--quiet chapter-summary-clear-btn"
                    disabled={confirmed}
                    onClick={() => handleConfirm(form)}
                  >
                    {confirmed ? (
                      <>
                        <Icon name="check" size={12} />{" "}
                        {confirmableShown.length === 1 ? "Anotada" : `${form} · Anotada`}
                      </>
                    ) : confirmableShown.length === 1 ? (
                      "La tengo clara"
                    ) : (
                      `${form} · La tengo clara`
                    )}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      {bookId && chapterId ? (
        <div className="chapter-summary-follow" aria-label="¿Cómo llevaste el capítulo?">
          {followLevel ? (
            <p className="chapter-summary-follow-done">
              <Icon name="check" size={12} /> Anotado. Tu recorrido lo muestra como tu propia valoración.
            </p>
          ) : (
            <>
              <span className="chapter-summary-follow-prompt">¿Cómo llevaste el capítulo?</span>
              <div className="chapter-summary-follow-options">
                {CHAPTER_FOLLOW_OPTIONS.map((option) => (
                  <button
                    key={option.level}
                    type="button"
                    className="btn--quiet"
                    onClick={() => handleFollow(option.level)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}
      <div className="chapter-summary-actions">
        {onOpenColophon ? (
          <button type="button" className="btn--quiet chapter-summary-colophon" onClick={onOpenColophon}>
            Cerrar el libro · Ver colofón
          </button>
        ) : null}
        {wordCount > 0 ? (
          <button type="button" className="btn--quiet" onClick={onFixWords}>
            Fijar {wordCount} {wordCount === 1 ? "palabra" : "palabras"} (≈25 s)
          </button>
        ) : null}
        {onArchiveArticle ? (
          <button type="button" className="btn--quiet" onClick={onArchiveArticle}>
            Archivar artículo
          </button>
        ) : null}
        <button type="button" className="btn--quiet" onClick={onOpenNotebook}>
          Ver Herbario
        </button>
      </div>
    </div>
  );
}
