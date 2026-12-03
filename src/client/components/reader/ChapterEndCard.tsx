import { useState } from "react";
import type { ChapterQuestion } from "../../lib/chapter-question";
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
  /**
   * «Una pregunta sobre este capítulo»: se pide solo al abrir el bloque (plegado
   * por defecto). Sin esta función el bloque no aparece.
   */
  onRequestChapterQuestion?: () => Promise<ChapterQuestion | null>;
}

type QuestionState = {
  chapterKey: string;
  status: "closed" | "loading" | "ready" | "empty";
  question: ChapterQuestion | null;
  picked: number | null;
};

const CLOSED_QUESTION = (chapterKey: string): QuestionState => ({
  chapterKey,
  status: "closed",
  question: null,
  picked: null,
});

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
  onRequestChapterQuestion,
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
  const [questionRaw, setQuestionState] = useState<QuestionState>(CLOSED_QUESTION(""));
  const questionState =
    questionRaw.chapterKey === chapterKey ? questionRaw : CLOSED_QUESTION(chapterKey);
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

  const toggleQuestion = () => {
    if (!onRequestChapterQuestion) return;
    if (questionState.status !== "closed") {
      setQuestionState(CLOSED_QUESTION(chapterKey));
      return;
    }
    setQuestionState({ chapterKey, status: "loading", question: null, picked: null });
    void onRequestChapterQuestion()
      .catch(() => null)
      .then((question) =>
        setQuestionState((prev) =>
          prev.chapterKey === chapterKey && prev.status === "loading"
            ? { chapterKey, status: question ? "ready" : "empty", question, picked: null }
            : prev,
        ),
      );
  };

  const pickedOption =
    questionState.question && questionState.picked !== null
      ? questionState.question.options[questionState.picked]
      : null;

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
      {onRequestChapterQuestion ? (
        <div className="chapter-summary-follow" aria-label="Una pregunta sobre este capítulo">
          <button
            type="button"
            className="btn--quiet chapter-summary-question-toggle"
            aria-expanded={questionState.status !== "closed"}
            onClick={toggleQuestion}
          >
            <Icon name="quote" size={12} /> Una pregunta sobre este capítulo
          </button>
          {questionState.status === "loading" ? (
            <p className="chapter-summary-follow-prompt" aria-live="polite">
              Pensando una pregunta…
            </p>
          ) : null}
          {questionState.status === "empty" ? (
            <p className="chapter-summary-follow-prompt" aria-live="polite">
              Este capítulo es muy corto para una pregunta.
            </p>
          ) : null}
          {questionState.status === "ready" && questionState.question ? (
            <>
              <span className="chapter-summary-follow-prompt">{questionState.question.question}</span>
              <div className="chapter-summary-follow-options">
                {questionState.question.options.map((option, index) => (
                  <button
                    key={option.label}
                    type="button"
                    className="btn--quiet"
                    aria-pressed={questionState.picked === index}
                    onClick={() => setQuestionState({ ...questionState, picked: index })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div aria-live="polite" className="chapter-summary-reencounters">
                {pickedOption ? (
                  <>
                    <p className="chapter-summary-follow-done">{pickedOption.reflection}</p>
                    {pickedOption.anchorQuote ? (
                      <em className="chapter-summary-question-quote">«{pickedOption.anchorQuote}»</em>
                    ) : null}
                  </>
                ) : null}
              </div>
            </>
          ) : null}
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
