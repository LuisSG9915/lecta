// Captura la palabra clave de la frase actual del TTS y la guarda en el
// Cuaderno (junto con su conocimiento). Extraído de Reader.tsx (B7).
//
// La «Joya» sale de la frecuencia real del capítulo (`zipfFor`), sin nombres
// propios ni palabras ya guardadas o conocidas (`exclude`). El toast ofrece
// hasta dos alternativas de la misma oración: tocar una reemplaza la captura
// sin detener el audio. El significado se completa por detrás desde el
// catálogo, sin IA.
import { useCallback, useRef, useState, type RefObject } from "react";
import {
  captureDbScope,
  removeSavedWord,
  saveWordWithKnowledge,
  type SavedWord,
} from "../lib/idb";
import { rankKeyWordsFromSentence, type KeyWordCandidate } from "../lib/section-words";
import { triggerHaptic } from "../lib/haptics";
import { award, localDayKey } from "../lib/game";
import { backfillWordMeanings } from "../lib/word-meanings";
import { pushWordsToServer } from "../lib/vocab";

type TtsController = {
  getCurrentSentence: () => string | null;
};

type Deps = {
  language: string;
  bookHash: string;
  ttsRef: RefObject<TtsController | null>;
  onWordSaved: (word: SavedWord) => void;
  onWordRemoved?: (word: SavedWord) => void;
  setTtsCapturedToast: (value: string | null) => void;
  onWordCaptured?: (form: string) => void;
  /** La captura se cambió por una alternativa: deja de contar en la sesión. */
  onCaptureUndone?: (form: string) => void;
  /** Frecuencia medida del capítulo (zipf) o null. */
  zipfFor?: (form: string) => number | null;
  /** Descarta nombres propios y palabras ya guardadas o conocidas. */
  exclude?: (form: string, sentence: string) => boolean;
};

export type TtsCaptureAlternatives = {
  forms: string[];
  /** Cambia la captura por otra palabra de la misma oración. */
  choose: (form: string) => void;
};

const TOAST_MS = 2500;
const TOAST_WITH_ALTERNATIVES_MS = 6000;
const MAX_ALTERNATIVES = 2;

export function useTtsCaptureWord(deps: Deps): {
  capture: () => Promise<void>;
  alternatives: TtsCaptureAlternatives | null;
} {
  const {
    language,
    bookHash,
    ttsRef,
    onWordSaved,
    onWordRemoved,
    setTtsCapturedToast,
    onWordCaptured,
    onCaptureUndone,
    zipfFor,
    exclude,
  } = deps;
  const [pending, setPending] = useState<{
    saved: SavedWord;
    sentence: string;
    forms: KeyWordCandidate[];
  } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback(
    (form: string | null, ms: number) => {
      clearTimeout(toastTimer.current);
      setTtsCapturedToast(form);
      if (form) {
        toastTimer.current = setTimeout(() => {
          setTtsCapturedToast(null);
          setPending(null);
        }, ms);
      }
    },
    [setTtsCapturedToast],
  );

  const saveCandidate = useCallback(
    async (keyWord: KeyWordCandidate, sentence: string) => {
      const scope = captureDbScope();
      const lemma = (keyWord.lemma || keyWord.form).toLowerCase();
      const { word: savedWord } = await saveWordWithKnowledge(
        {
          word: {
            form: keyWord.form,
            lemma,
            pos: keyWord.pos,
            language,
            context: sentence,
            bookHash,
          },
          knowledge: {
            language,
            lemma,
            known: false,
            source: "saved",
            status: "unknown",
          },
        },
        scope,
      );
      onWordSaved(savedWord);
      // Crédito del juego: la Joya cuenta como palabra guardada (y rara si toca).
      const awardedAt = Date.now();
      void award(
        { kind: "saved", zipf: zipfFor?.(keyWord.form) ?? null },
        scope,
        {
          id: `saved:${savedWord.key}:${savedWord.updatedAt ?? savedWord.savedAt}`,
          at: awardedAt,
          dayKey: localDayKey(awardedAt),
        },
      ).catch(() => undefined);
      onWordCaptured?.(keyWord.form);
      // Significado por detrás (catálogo, sin IA): la tarjeta no queda vacía.
      void backfillWordMeanings([savedWord], {}, scope)
        .then(([filled]) => {
          if (filled && filled !== savedWord) onWordSaved(filled);
        })
        .catch(() => undefined);
      return savedWord;
    },
    [language, bookHash, onWordSaved, onWordCaptured, zipfFor],
  );

  const capture = useCallback(async () => {
    const ctl = ttsRef.current;
    if (!ctl) return;
    const sentence = ctl.getCurrentSentence();
    if (!sentence) return;

    const ranked = rankKeyWordsFromSentence(sentence, language, {
      zipfFor,
      exclude: exclude ? (form) => exclude(form, sentence) : undefined,
    });
    const keyWord = ranked[0];
    if (!keyWord?.form) return;

    triggerHaptic("selection");
    try {
      const saved = await saveCandidate(keyWord, sentence);
      const forms = ranked.slice(1, 1 + MAX_ALTERNATIVES);
      setPending(forms.length ? { saved, sentence, forms } : null);
      showToast(keyWord.form, forms.length ? TOAST_WITH_ALTERNATIVES_MS : TOAST_MS);
    } catch {
      // fallback silencioso
    }
  }, [ttsRef, language, zipfFor, exclude, saveCandidate, showToast]);

  const choose = useCallback(
    (form: string) => {
      if (!pending) return;
      const next = pending.forms.find((item) => item.form === form);
      if (!next) return;
      setPending(null);
      triggerHaptic("selection");
      void (async () => {
        const scope = captureDbScope();
        try {
          const tombstone = await removeSavedWord(pending.saved.key, scope);
          onCaptureUndone?.(pending.saved.form);
          if (tombstone) {
            onWordRemoved?.(tombstone);
            void pushWordsToServer([tombstone], scope).catch(() => undefined);
          }
          await saveCandidate(next, pending.sentence);
          showToast(next.form, TOAST_MS);
        } catch {
          // fallback silencioso
        }
      })();
    },
    [pending, onWordRemoved, onCaptureUndone, saveCandidate, showToast],
  );

  return {
    capture,
    alternatives: pending
      ? { forms: pending.forms.map((item) => item.form), choose }
      : null,
  };
}
