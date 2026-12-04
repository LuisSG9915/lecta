import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  detectForeignIdioms,
  recordParagraphScaffoldingOutcome,
  type BilingualScaffoldingTier,
} from "../lib/phrases";
import { isL2LanguagePair, normalizeLangCode } from "../lib/paragraph-translation";
import { loadNativeLanguage } from "../lib/settings";

export interface InlineGlossItem {
  surface: string;
  gloss: string;
}

export interface BilingueParagraphProps {
  /** Retrocompatibilidad con props anteriores */
  bookLanguage?: "es" | "en" | string;
  /** Idioma nativo del lector (opcional; por defecto loadNativeLanguage()) */
  nativeLanguage?: string;
  fetchParagraphTranslation?: (text: string) => Promise<string>;

  /** Nuevas props Track 11 - Fase 2 */
  bookId?: string;
  originalText: string;
  translatedText?: string;
  difficultClauseOriginal?: string;
  difficultClauseTranslation?: string;
  inlineGlosses?: InlineGlossItem[];
  initialTier?: BilingualScaffoldingTier;
  onTierEscalated?: () => void;
  onMuteForBook?: (bookId: string) => void;
  onDisableBilingual?: () => void;
}

export const BilingueParagraph: React.FC<BilingueParagraphProps> = ({
  bookLanguage,
  nativeLanguage,
  fetchParagraphTranslation,
  bookId,
  originalText,
  translatedText,
  difficultClauseOriginal,
  difficultClauseTranslation,
  inlineGlosses = [],
  initialTier = 1,
  onTierEscalated,
  onMuteForBook,
  onDisableBilingual,
}) => {
  const [activeTier, setActiveTier] = useState<BilingualScaffoldingTier>(initialTier);
  const [showOptions, setShowOptions] = useState(false);
  const [localTranslatedText, setLocalTranslatedText] = useState<string | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);

  const resolvedNative = normalizeLangCode(nativeLanguage ?? loadNativeLanguage(), "es");
  const isL2 = !bookLanguage || isL2LanguagePair(bookLanguage, resolvedNative);

  const effectiveGlosses = useMemo<InlineGlossItem[]>(() => {
    if (inlineGlosses.length > 0) return inlineGlosses;
    if (!bookLanguage || !isL2) return [];
    return detectForeignIdioms(originalText, bookLanguage, resolvedNative)
      .slice(0, 4)
      .map((item) => ({ surface: item.phrase, gloss: item.gloss }));
  }, [inlineGlosses, bookLanguage, isL2, originalText, resolvedNative]);

  const currentTranslatedText = translatedText || localTranslatedText;
  const outcomeByParagraphRef = useRef<Map<string, "step1" | "step2">>(new Map());
  const paragraphOutcomeKey = bookLanguage ? `${bookLanguage}:${originalText}` : null;

  useEffect(() => {
    if (
      !paragraphOutcomeKey ||
      !bookLanguage ||
      !isL2 ||
      activeTier === "off" ||
      activeTier === 3 ||
      effectiveGlosses.length === 0
    ) {
      return;
    }
    if (outcomeByParagraphRef.current.has(paragraphOutcomeKey)) return;
    outcomeByParagraphRef.current.set(paragraphOutcomeKey, "step1");
    recordParagraphScaffoldingOutcome(bookLanguage, "step1");
  }, [paragraphOutcomeKey, bookLanguage, isL2, activeTier, effectiveGlosses.length]);

  const handleEscalateToTier = (nextTier: 2 | 3) => {
    setActiveTier(nextTier);
    if (nextTier === 3 && bookLanguage && isL2 && paragraphOutcomeKey) {
      const prev = outcomeByParagraphRef.current.get(paragraphOutcomeKey);
      if (prev !== "step2") {
        outcomeByParagraphRef.current.set(paragraphOutcomeKey, "step2");
        recordParagraphScaffoldingOutcome(bookLanguage, "step2", {
          fromStep1: prev === "step1",
        });
      }
    }
    onTierEscalated?.();
  };

  const requestFullTranslation = async () => {
    if (!isL2 || !fetchParagraphTranslation || isTranslating) return;
    setIsTranslating(true);
    try {
      const translation = await fetchParagraphTranslation(originalText);
      setLocalTranslatedText(translation);
      handleEscalateToTier(3);
    } finally {
      setIsTranslating(false);
    }
  };

  const handleDoubleTap = async () => {
    if (!isL2) return;
    if (activeTier === 3) {
      setActiveTier(1);
      return;
    }
    if (currentTranslatedText) {
      handleEscalateToTier(3);
      return;
    }
    if (fetchParagraphTranslation) {
      await requestFullTranslation();
    }
  };

  if (activeTier === "off") {
    return (
      <p
        className="reader-text-paragraph lecta-bilingue__original"
        onDoubleClick={handleDoubleTap}
      >
        {originalText}
      </p>
    );
  }

  return (
    <div className="lecta-bilingue" data-tier={activeTier}>
      <p
        className="reader-text-paragraph lecta-bilingue__original"
        onDoubleClick={handleDoubleTap}
      >
        {originalText}
        {isTranslating && (
          <span className="paragraph-translating-indicator"> Traduciendo…</span>
        )}
      </p>

      {/* Nivel 1: Micro-glosas locales de locuciones y palabras clave (0 IA) */}
      {effectiveGlosses.length > 0 && (
        <div className="lecta-bilingue__gloss-strip" aria-label="Glosas clave del párrafo">
          {effectiveGlosses.map((g) => (
            <span key={g.surface} className="lecta-bilingue__gloss-chip">
              <strong>{g.surface}</strong>: {g.gloss}
            </span>
          ))}
        </div>
      )}

      {/* Nivel 2: Traducción acotada únicamente a la cláusula difícil */}
      {activeTier === 2 && difficultClauseTranslation && (
        <div className="lecta-bilingue__clause-box">
          {difficultClauseOriginal && (
            <span className="lecta-bilingue__clause-src">«{difficultClauseOriginal}» → </span>
          )}
          <span className="lecta-bilingue__clause-dst">{difficultClauseTranslation}</span>
        </div>
      )}

      {/* Nivel 3: Párrafo Espejo Completo */}
      {activeTier === 3 && currentTranslatedText && (
        <p
          className="lecta-bilingue__translation paragraph-inline-translation"
          aria-label="Traducción completa del párrafo"
        >
          <em>{currentTranslatedText}</em>
        </p>
      )}

      {/* Controles de escalado gradual y desactivación Cero Fricción */}
      <div className="lecta-bilingue__toolbar">
        {activeTier === 1 && difficultClauseTranslation && (
          <button
            type="button"
            className="lecta-bilingue__step-btn"
            onClick={() => handleEscalateToTier(2)}
          >
            Destrabar frase clave
          </button>
        )}

        {activeTier !== 3 && currentTranslatedText && (
          <button
            type="button"
            className="lecta-bilingue__step-btn"
            onClick={() => handleEscalateToTier(3)}
          >
            Ver párrafo traducido
          </button>
        )}

        {activeTier !== 3 && !currentTranslatedText && fetchParagraphTranslation && isL2 && (
          <button
            type="button"
            className="lecta-bilingue__step-btn"
            disabled={isTranslating}
            onClick={() => {
              void requestFullTranslation();
            }}
          >
            Traducir párrafo completo
          </button>
        )}

        {activeTier === 3 && (
          <button
            type="button"
            className="lecta-bilingue__step-btn"
            onClick={() => setActiveTier(1)}
          >
            Ocultar traducción
          </button>
        )}

        <div className="lecta-bilingue__prefs">
          <button
            type="button"
            className="lecta-bilingue__prefs-trigger"
            onClick={() => setShowOptions((v) => !v)}
            title="Opciones de ayuda bilingüe"
          >
            ⋯
          </button>
          {showOptions && (
            <div className="lecta-bilingue__prefs-menu" role="menu">
              {bookId && onMuteForBook && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActiveTier("off");
                    onMuteForBook(bookId);
                  }}
                >
                  Desactivar ayuda bilingüe en este libro
                </button>
              )}
              {onDisableBilingual && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActiveTier("off");
                    onDisableBilingual();
                  }}
                >
                  Desactivar modo bilingüe siempre
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default BilingueParagraph;
