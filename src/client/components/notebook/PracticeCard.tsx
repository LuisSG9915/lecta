// Tarjeta de un ejercicio del repaso (Fase 5, V2): pinta el modo actual —
// parejas, descifrar, categoría, ordenar frase, escribir, elegir/acepción o
// autovaloración — con las acciones del hook useReviewSession.
import {
  Rating,
} from "../../lib/fsrs";
import {
  type SavedWord,
} from "../../lib/idb";
import {
  conciseMeaning,
  EXERCISE_RATING,
  smartContextSnippet,
} from "../../lib/practice";
import {
  type QueueItem,
  EXERCISE_MODES,
  VERIFY_PLAN_REQUIRED,
} from "../../lib/notebook-model";
import { PracticeContext } from "../PracticeContext";
import PlanNote from "../PlanNote";
import { WordScrambleGame } from "../WordScrambleGame";
import { SentenceBuilderGame } from "../SentenceBuilderGame";
import { speakWord } from "../../lib/speech";
import Icon from "../Icon";

import type { UseReviewSessionResult } from "../../hooks/useReviewSession";
import type { UsePracticeCompanionResult } from "../../hooks/usePracticeCompanion";

// Qué se pide en los modos de «Mostrar respuesta».
const SELF_PROMPT: Partial<Record<QueueItem["mode"], string>> = {
  meaning: "¿Recuerdas qué significa?",
  form: "¿Qué palabra es?",
  cloze: "¿Qué palabra falta?",
  clozeNew: "¿Qué palabra falta?",
};

type PracticeCardProps = {
  /** Ejercicio en curso (la cola no está vacía). */
  current: QueueItem;
  review: UseReviewSessionResult;
  practiceCompanion: UsePracticeCompanionResult;
  hasSession: boolean;
  canHint: boolean;
  useAi: boolean;
  /** Título visible del libro de una palabra, si se conoce. */
  wordBookTitle: (word: SavedWord) => string | undefined;
};

export function PracticeCard({
  current,
  review,
  practiceCompanion,
  hasSession,
  canHint,
  useAi,
  wordBookTitle,
}: PracticeCardProps) {
  const {
    answerOption,
    answered,
    askCatHint,
    bridgeInputRef,
    bridgeResult,
    bridgeText,
    checkWriteSentence,
    choiceOptions,
    cloze,
    clozeNewText,
    continueRef,
    firstGradeRef,
    grade,
    grading,
    hintBusy,
    hintText,
    hintUsed,
    matchDone,
    matchFlash,
    matchLeft,
    matchRight,
    matchSel,
    markCurrentKnown,
    missed,
    parkCurrentWord,
    pickMeaning,
    reveal,
    revealButtonRef,
    revealed,
    reviewContext,
    reviewContextEntry,
    saveUserSentence,
    senseLikeAnswer,
    senseLikeOptions,
    setBridgeText,
    setMatchSel,
    setUserSentenceSaved,
    setVerifyError,
    setVerifyResult,
    setWritePick,
    setWriteText,
    submitBridge,
    tanda,
    tryRescue,
    userSentenceSaved,
    verifyError,
    verifyResult,
    verifying,
    writeAreaRef,
    writePick,
    writeText,
  } = review;
  const { catSpeech, combo, setCatSpeech, setCombo } = practiceCompanion;

  // Minijuegos: la racha suma al resolver (grade no la repite).
  const solveReaction = () => setCombo(combo + 1);
  const wrongReaction = (speech: string) => {
    setCatSpeech(speech);
    setCombo(0);
  };
  const isLeech = current.mode !== "match" && (current.word.card?.lapses ?? 0) >= 4;
  const activeContext = reviewContext ?? current.word.context;
  const activeBookTitle =
    reviewContextEntry?.bookTitle ||
    (reviewContextEntry?.bookHash
      ? wordBookTitle({ ...current.word, bookHash: reviewContextEntry.bookHash })
      : undefined) ||
    wordBookTitle(current.word);
  const bridgeGloss = current.word.meaning ? conciseMeaning(current.word.meaning, 68) : "";
  const bridgeParts = (() => {
    if (current.mode !== "bridge" || !cloze) return null;
    const { snippet } = smartContextSnippet(cloze, "_____", {
      language: current.word.language,
      maxWordsBefore: 7,
      maxWordsAfter: 7,
      maxTotalWords: 18,
    });
    const idx = snippet.indexOf("_____");
    if (idx < 0) return null;
    return { before: snippet.slice(0, idx), after: snippet.slice(idx + 5) };
  })();
  const hintBox =
    hintText && current.mode !== "write" ? (
      <p className="scramble-hint-box" role="status">
        <Icon name="bulb" size={14} /> {hintText}
      </p>
    ) : null;

  // De qué libro sale la frase. Las oraciones del catálogo no son de ninguno.
  const source =
    activeBookTitle && current.mode !== "context" && current.mode !== "clozeNew" ? (
      <p className="nb-source">{activeBookTitle}</p>
    ) : null;
  const resolved = Boolean(answered || bridgeResult || revealed);

  return (
    <div className="nb-practice" data-mode={current.mode}>
      {missed && catSpeech && !resolved ? (
        <p className="nb-practice-note" role="status">{catSpeech}</p>
      ) : null}
      {isLeech ? (
        <div className="nb-leech-banner" role="note">
          <p className="meta">
            Esta palabra te ha costado varias veces. No tienes que forzarla ahora.
          </p>
          <div className="nb-leech-actions">
            <button
              type="button"
              className="btn--quiet"
              disabled={grading}
              onClick={() => void parkCurrentWord()}
            >
              Aparcar palabra
            </button>
            <button
              type="button"
              className="btn--quiet"
              disabled={grading}
              onClick={() => void markCurrentKnown()}
            >
              Ya la sé
            </button>
          </div>
        </div>
      ) : null}

      {current.mode === "match" ? (
        <>
          <div className="match-header-tracker">
            <span>Parejas: {matchDone.size} de {tanda.length}</span>
            <div className="match-dots" aria-hidden="true">
              {tanda.map((item, idx) => (
                <span
                  key={item.word.key}
                  className={`match-dot${matchDone.size > idx ? " is-done" : ""}`}
                />
              ))}
            </div>
          </div>
          <div className="match-board">
            <div className="match-col" role="group" aria-label="Palabras">
              {matchLeft.map((item) => (
                <button
                  key={item.word.key}
                  type="button"
                  className={`btn match-option${
                    matchDone.has(item.word.key) ? " is-done" : ""
                  }`}
                  aria-pressed={matchSel === item.word.key}
                  disabled={matchDone.has(item.word.key) || grading}
                  onClick={() =>
                    setMatchSel(matchSel === item.word.key ? null : item.word.key)
                  }
                >
                  {item.word.form}
                </button>
              ))}
            </div>
            <div className="match-col" role="group" aria-label="Significados">
              {matchRight.map((item) => (
                <button
                  key={item.word.key}
                  type="button"
                  className={`btn match-option${
                    matchDone.has(item.word.key) ? " is-done" : ""
                  }${matchFlash === item.word.key ? " is-wrong" : ""}`}
                  disabled={matchDone.has(item.word.key) || grading}
                  onClick={() => pickMeaning(item.word.key)}
                  title={item.word.meaning ?? undefined}
                >
                  {conciseMeaning(item.word.meaning ?? "", 68)}
                </button>
              ))}
            </div>
          </div>
          <p className="meta nb-keys-hint">Toca una palabra y luego su significado.</p>
        </>
      ) : current.mode === "bridge" ? (
        <>
          <div className="nb-card">
            {bridgeParts ? (
              <p className="card-context nb-bridge-quote">
                “{bridgeParts.before}
                <span className="nb-bridge-slot">
                  {bridgeResult ? (
                    <strong>{current.word.form}</strong>
                  ) : (
                    <>
                      <span className="nb-bridge-blank" aria-hidden="true">_____</span>
                      {bridgeGloss ? (
                        <span className="nb-bridge-gloss"> ({bridgeGloss})</span>
                      ) : null}
                    </>
                  )}
                </span>
                {bridgeParts.after}”
              </p>
            ) : (
              <p className="nb-card-front">{bridgeGloss || current.word.meaning}</p>
            )}
            {source}
            <p className="meta">
              Escribe la palabra precisa que corresponde a esta glosa.
            </p>
            {hintBox}
          </div>

          {!bridgeResult ? (
            <form
              className="nb-bridge-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitBridge();
              }}
            >
              <label className="visually-hidden" htmlFor="nb-bridge-input">
                Palabra precisa del Herbario
              </label>
              <input
                id="nb-bridge-input"
                ref={bridgeInputRef}
                type="text"
                className="nb-bridge-input"
                value={bridgeText}
                disabled={grading}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Escribe la palabra precisa…"
                onChange={(event) => setBridgeText(event.target.value)}
              />
              <button
                type="submit"
                className="btn btn--primary"
                disabled={!bridgeText.trim() || grading}
              >
                Comprobar
              </button>
            </form>
          ) : (
            <>
              <div className="nb-answer-foot" role="status">
                <p className="nb-answer-verdict">
                  {bridgeResult.correct
                    ? "Correcto"
                    : `La palabra era «${bridgeResult.expected}».`}
                </p>
                <p className="nb-card-back">
                  <strong>{current.word.form}</strong>
                  <button
                    type="button"
                    className="btn--pronounce"
                    aria-label={`Pronunciar ${current.word.form}`}
                    title="Escuchar pronunciación"
                    onClick={() => void speakWord(current.word.form, current.word.language)}
                  >
                    <Icon name="speaker" size={16} />
                  </button>
                  {current.word.meaning ? ` — ${current.word.meaning}` : ""}
                </p>
              </div>
              <button
                type="button"
                className="btn btn--primary nb-continue"
                ref={continueRef}
                disabled={grading}
                onClick={() =>
                  void grade(
                    current,
                    bridgeResult.correct
                      ? hintUsed
                        ? EXERCISE_RATING.withHint
                        : EXERCISE_RATING.correct
                      : EXERCISE_RATING.wrong,
                  )
                }
              >
                Continuar
              </button>
            </>
          )}
        </>
      ) : current.mode === "scramble" ? (
        <WordScrambleGame
          key={current.word.key}
          targetWord={current.word.form}
          meaning={current.word.meaning}
          pos={current.word.pos}
          context={activeContext}
          language={current.word.language}
          disabled={grading}
          hintText={hintText}
          hintBusy={hintBusy}
          onAskHint={canHint ? askCatHint : undefined}
          onSolve={(metrics) => {
            solveReaction();
            void grade(
              current,
              metrics?.usedHint || hintUsed ? EXERCISE_RATING.withHint : EXERCISE_RATING.correct,
            );
          }}
          onWrong={() => {
            if (tryRescue(current, "No pasa nada: inténtalo en contexto.")) return;
            wrongReaction("Casi. Revisa el orden de las letras.");
          }}
        />
      ) : current.mode === "syntax" ? (
        <SentenceBuilderGame
          key={current.word.key}
          targetWord={current.word.form}
          meaning={current.word.meaning}
          sentence={activeContext ?? ""}
          language={current.word.language}
          disabled={grading}
          hintText={hintText}
          hintBusy={hintBusy}
          onAskHint={canHint ? askCatHint : undefined}
          onSolve={(metrics) => {
            solveReaction();
            void grade(
              current,
              metrics?.usedHint || hintUsed ? EXERCISE_RATING.withHint : EXERCISE_RATING.correct,
            );
          }}
          onWrong={() => {
            if (tryRescue(current, "No pasa nada: primero reconoce la palabra.")) return;
            wrongReaction("Revisa el orden de las palabras.");
          }}
        />
      ) : current.mode === "write" ? (
        <>
          <div className="nb-card">
            <p className="nb-card-front">
              Escribe una oración con «<strong>{current.word.form}</strong>»
            </p>
            {current.word.meaning ? (
              <p className="meta">Significado: {current.word.meaning}</p>
            ) : null}
            {activeContext ? (
              <PracticeContext
                key={`${current.word.key}:write`}
                text={activeContext}
                target={current.word.form}
                language={current.word.language}
                highlightTarget
                lemma={current.word.lemma ?? undefined}
              />
            ) : null}
            {activeContext ? source : null}
          </div>

          <div className="write-box">
            <label className="visually-hidden" htmlFor="nb-write-input">
              Tu oración con «{current.word.form}»
            </label>
            <textarea
              id="nb-write-input"
              ref={writeAreaRef}
              value={writeText}
              rows={3}
              disabled={grading}
              autoComplete="off"
              placeholder="Escribe aquí tu oración…"
              onChange={(event) => {
                setWriteText(event.target.value);
                // La revisión y la calificación hablaban del texto
                // anterior; si la oración cambia se descartan.
                setVerifyResult(null);
                setVerifyError("");
                setWritePick(null);
                setUserSentenceSaved(false);
              }}
            />
          </div>

          <div className="nb-write-actions">
            {hasSession && useAi ? (
              <button
                type="button"
                className="btn"
                disabled={!writeText.trim() || verifying || grading}
                onClick={() => void checkWriteSentence()}
              >
                {verifying ? "Revisando…" : "Comprobar con IA"}
              </button>
            ) : null}
            {writeText.trim() ? (
              <button
                type="button"
                className="btn btn--quiet nb-save-user-sentence"
                disabled={userSentenceSaved || grading}
                onClick={() => void saveUserSentence()}
              >
                {userSentenceSaved
                  ? "Frase guardada en el Herbario"
                  : "Guardar mi frase en el Herbario"}
              </button>
            ) : null}
          </div>

          {verifyResult?.feedback ? (
            <p className="verify-feedback" role="status">
              {verifyResult.feedback}
            </p>
          ) : null}
          {verifyResult?.naturalVersion ? (
            <div className="nb-natural-rewrite" role="status">
              <div className="nb-natural-rewrite-head">
                <span className="nb-natural-rewrite-label">Versión natural</span>
                <button
                  type="button"
                  className="btn btn--quiet nb-natural-listen"
                  onClick={() =>
                    void speakWord(verifyResult.naturalVersion!, current.word.language)
                  }
                >
                  <Icon name="speaker" size={14} />
                  <span>Escuchar</span>
                </button>
              </div>
              <p className="nb-natural-rewrite-text">“{verifyResult.naturalVersion}”</p>
            </div>
          ) : null}
          {verifyError === VERIFY_PLAN_REQUIRED ? (
            <PlanNote
              feature="ai-check"
              title="Comprobar con IA es de Lecta+."
              detail="Califica tu oración tú mismo, justo debajo."
            />
          ) : verifyError ? (
            <p className="status" role="alert">
              {verifyError}
            </p>
          ) : null}

          {/* Con sesión y la IA encendida la autocalificación
              aparece tras revisar (o tras el error de la IA);
              sin una de las dos va directa. El texto vacío no
              califica. */}
          {!hasSession || !useAi || verifyResult || verifyError ? (
            <div
              className="practice-grades write-grades"
              role="group"
              aria-label="Calificar tu oración"
            >
              <div className="grade-col">
                <button
                  type="button"
                  className="btn"
                  aria-pressed={writePick === "again"}
                  disabled={!writeText.trim() || grading}
                  onClick={() => setWritePick("again")}
                >
                  Otra vez
                </button>
              </div>
              <div className="grade-col">
                <button
                  type="button"
                  className="btn"
                  aria-pressed={writePick === "good"}
                  disabled={!writeText.trim() || grading}
                  onClick={() => setWritePick("good")}
                >
                  Bien
                </button>
              </div>
            </div>
          ) : null}

          {writePick ? (
            <button
              type="button"
              className="btn btn--primary nb-continue"
              ref={continueRef}
              disabled={grading}
              onClick={() =>
                void grade(
                  current,
                  writePick === "good" ? Rating.Good : Rating.Again,
                )
              }
            >
              Continuar
            </button>
          ) : null}
        </>
      ) : EXERCISE_MODES.has(current.mode) ? (
        <>
          <div className="nb-card">
            {current.mode === "choose" ? (
              <>
                {cloze ? (
                  <PracticeContext
                    key={`${current.word.key}:choose`}
                    text={cloze}
                    target="_____"
                    language={current.word.language}
                    filledWith={answered ? current.word.form : undefined}
                  />
                ) : null}
                {source}
                {hintBox}
              </>
            ) : current.mode === "context" ? (
              <>
                {/* La palabra NO se oculta: se mide reconocer el
                    sentido en una oración nueva del catálogo. */}
                {current.item?.sentence ? (
                  <PracticeContext
                    key={`${current.word.key}:context`}
                    text={current.item.sentence}
                    target={current.word.form}
                    language={current.word.language}
                    highlightTarget
                    lemma={current.word.lemma ?? undefined}
                  />
                ) : null}
                <p className="meta">
                  ¿Qué significa «{current.word.form}» en esta oración?
                </p>
                {hintBox}
              </>
            ) : (
              <>
                <p className="nb-card-front">
                  <strong>{current.word.form}</strong>
                  <button
                    type="button"
                    className="btn--pronounce"
                    aria-label={`Pronunciar ${current.word.form}`}
                    title="Escuchar pronunciación"
                    onClick={() => void speakWord(current.word.form, current.word.language)}
                  >
                    <Icon name="speaker" size={16} />
                  </button>
                  {current.word.pos ? (
                    <span className="card-pos"> · {current.word.pos}</span>
                  ) : null}
                </p>
                {activeContext ? (
                  <PracticeContext
                    key={`${current.word.key}:sense`}
                    text={activeContext}
                    target={current.word.form}
                    language={current.word.language}
                    highlightTarget
                    lemma={current.word.lemma ?? undefined}
                  />
                ) : null}
                {activeContext ? source : null}
                <p className="meta">¿Qué acepción corresponde aquí?</p>
                {hintBox}
              </>
            )}
          </div>

          {current.mode === "choose" && !answered ? (
            <p className="meta nb-choice-prompt">Toca la palabra que falta.</p>
          ) : null}
          <div
            className="choice-list"
            role="group"
            aria-label={current.mode === "choose" ? "Opciones de palabra" : "Acepciones"}
          >
            {current.mode === "choose"
              ? choiceOptions.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className={`btn choice-option${
                      answered
                        ? option.key === current.word.key
                          ? " is-correct"
                          : answered.picked === option.key
                            ? " is-wrong"
                            : ""
                        : ""
                    }`}
                    disabled={Boolean(answered) || grading}
                    onClick={() =>
                      answerOption(option.key, option.key === current.word.key)
                    }
                  >
                    {option.form}
                  </button>
                ))
              : senseLikeOptions.map((label, index) => (
                  <button
                    key={index}
                    type="button"
                    className={`btn choice-option${
                      answered
                        ? index === senseLikeAnswer
                          ? " is-correct"
                          : answered.picked === String(index)
                            ? " is-wrong"
                            : ""
                        : ""
                    }`}
                    disabled={Boolean(answered) || grading}
                    onClick={() =>
                      answerOption(String(index), index === senseLikeAnswer)
                    }
                  >
                    {label}
                  </button>
                ))}
          </div>

          <p className="meta nb-keys-hint nb-keys-hint--kbd">
            Teclas 1–{Math.min(9, current.mode === "choose" ? choiceOptions.length : senseLikeOptions.length)} eligen
          </p>

          {/* El resultado va debajo de las opciones: no las empuja. Es la única
              región que lo anuncia (el globo del gato no repite). */}
          {answered ? (
            <div className="nb-answer-foot" role="status">
              <p
                className={`nb-answer-verdict${
                  current.mode === "choose" ? "" : " visually-hidden"
                }`}
              >
                {answered.correct
                  ? "Correcto"
                  : `La respuesta era «${
                      current.mode === "choose"
                        ? current.word.form
                        : senseLikeAnswer != null
                          ? (senseLikeOptions[senseLikeAnswer] ?? "")
                          : ""
                    }».`}
              </p>
              {/* Corrección con significado: sin esto, fallar el hueco
                  no enseña lo que la palabra quiere decir. */}
              {current.mode === "choose" && current.word.meaning ? (
                <p className="nb-answer-meaning">{current.word.meaning}</p>
              ) : null}
            </div>
          ) : null}

          {answered ? (
            <button
              type="button"
              className="btn btn--primary nb-continue"
              ref={continueRef}
              disabled={grading}
              onClick={() =>
                void grade(
                  current,
                  answered.correct
                    ? hintUsed
                      ? EXERCISE_RATING.withHint
                      : EXERCISE_RATING.correct
                    : EXERCISE_RATING.wrong,
                )
              }
            >
              Continuar
            </button>
          ) : null}
        </>
      ) : (
        <>
          <div className="nb-card">
            {current.mode === "form" ? (
              <p className="nb-card-front">{current.word.meaning}</p>
            ) : current.mode === "cloze" || current.mode === "clozeNew" ? (
              (current.mode === "clozeNew" ? clozeNewText : cloze) ? (
                <PracticeContext
                  key={`${current.word.key}:${current.mode}`}
                  text={(current.mode === "clozeNew" ? clozeNewText : cloze) ?? ""}
                  target="_____"
                  language={current.word.language}
                  filledWith={revealed ? current.word.form : undefined}
                />
              ) : null
            ) : (
              <>
                <p className="nb-card-front">
                  <strong>{current.word.form}</strong>
                  <button
                    type="button"
                    className="btn--pronounce"
                    aria-label={`Pronunciar ${current.word.form}`}
                    title="Escuchar pronunciación"
                    onClick={() => void speakWord(current.word.form, current.word.language)}
                  >
                    <Icon name="speaker" size={16} />
                  </button>
                  {current.word.pos ? (
                    <span className="card-pos"> · {current.word.pos}</span>
                  ) : null}
                </p>
                {activeContext ? (
                  <PracticeContext
                    key={`${current.word.key}:meaning`}
                    text={activeContext}
                    target={current.word.form}
                    language={current.word.language}
                    highlightTarget
                    lemma={current.word.lemma ?? undefined}
                  />
                ) : null}
              </>
            )}
            {current.mode === "form" || (current.mode === "meaning" && !activeContext) ? null : source}
            {revealed ? null : <p className="meta">{SELF_PROMPT[current.mode] }</p>}
            {hintBox}

            {revealed ? (
              <p className="nb-card-back">
                {current.mode === "meaning" ? (
                  (current.word.meaning ?? "Sin significado guardado.")
                ) : (
                  <>
                    <strong>{current.word.form}</strong>
                    <button
                      type="button"
                      className="btn--pronounce"
                      aria-label={`Pronunciar ${current.word.form}`}
                      title="Escuchar pronunciación"
                      onClick={() => void speakWord(current.word.form, current.word.language)}
                    >
                      <Icon name="speaker" size={16} />
                    </button>
                    {(current.mode === "cloze" || current.mode === "clozeNew") &&
                    current.word.meaning
                      ? ` — ${current.word.meaning}`
                      : ""}
                  </>
                )}
              </p>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                onClick={reveal}
                ref={revealButtonRef}
              >
                Mostrar respuesta
              </button>
            )}
          </div>

          {revealed ? (
            missed ? (
              <div
                className="practice-grades practice-grades--rescue"
                role="group"
                aria-label="Confirmar repaso"
              >
                <button
                  type="button"
                  className="btn btn--primary nb-continue"
                  ref={firstGradeRef}
                  disabled={grading}
                  onClick={() => void grade(current, Rating.Again)}
                >
                  Entendido, volverá pronto
                </button>
              </div>
            ) : (
              <>
                <div className="practice-grades" role="group" aria-label="Calificar recuerdo">
                  <div className="grade-col">
                    <button
                      type="button"
                      className="btn"
                      ref={firstGradeRef}
                      disabled={grading}
                      onClick={() => void grade(current, Rating.Again)}
                    >
                      Aún me cuesta
                    </button>
                  </div>
                  <div className="grade-col">
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={grading}
                      onClick={() => void grade(current, Rating.Good)}
                    >
                      La recordé
                    </button>
                  </div>
                </div>
                <p className="meta nb-keys-hint nb-keys-hint--kbd">
                  Teclas 1–2 califican · Espacio muestra la respuesta
                </p>
              </>
            )
          ) : null}
        </>
      )}

      {current.mode !== "match" && !isLeech && !resolved ? (
        <div className="nb-card-retire">
          <button
            type="button"
            className="btn--quiet"
            disabled={grading}
            onClick={() => void markCurrentKnown()}
          >
            Ya la sé
          </button>
        </div>
      ) : null}
    </div>
  );
}
