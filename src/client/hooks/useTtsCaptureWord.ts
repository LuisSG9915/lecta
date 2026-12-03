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
  getCachedLexicon,
  removeSavedWord,
  saveWordWithKnowledge,
  type DbScope,
  type SavedWord,
} from "../lib/idb";
import { lookupWordInMemory, type LexiconEntry } from "../lib/lexicon";
import { rankKeyWordsFromSentence, type KeyWordCandidate } from "../lib/section-words";
import { triggerHaptic } from "../lib/haptics";
import { award, localDayKey } from "../lib/game";
import { backfillWordMeanings } from "../lib/word-meanings";
import { pushWordsToServer } from "../lib/vocab";

type TtsController = {
  getCurrentSentence: () => string | null;
  whisperGloss?: (
    gloss: string | null,
    opts?: { word?: string; glossLanguage?: string },
  ) => void;
  noteSavedWord?: () => void;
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
  /** Entradas ya analizadas del capítulo (offline, 0 IA). */
  resolveLocalEntries?: (form: string, lemma?: string) => LexiconEntry[] | undefined;
  /** Idioma para susurrar la glosa (por defecto el del libro). */
  glossLanguage?: string;
};

export type TtsCaptureAlternatives = {
  forms: string[];
  /** Cambia la captura por otra palabra de la misma oración. */
  choose: (form: string) => void;
};

const TOAST_MS = 2500;
const TOAST_WITH_ALTERNATIVES_MS = 6000;
const MAX_ALTERNATIVES = 2;
const SHORT_GLOSS_MAX_CHARS = 64;

/** Recorta una definición de diccionario a una glosa breve apta para toast y oído. */
export function formatShortGloss(definition: string, maxChars = SHORT_GLOSS_MAX_CHARS): string {
  const clean = definition.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  // Primera cláusula clara antes de punto o punto y coma.
  const firstClause = clean.split(/(?:;\s*|\.\s+|\n)/)[0]?.trim() ?? clean;
  const trimmed = firstClause.replace(/[.,;:]+$/, "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxChars * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[.,;:]+$/, "").trim()}…`;
}

function pickLocalDefinition(
  entries: readonly LexiconEntry[] | undefined | null,
  lemma?: string,
): string | null {
  if (!entries?.length) return null;
  const target = lemma?.toLowerCase();
  const preferred = target
    ? entries.find(
        (entry) =>
          entry.lemma.toLowerCase() === target &&
          entry.senses.some((sense) => sense.definition?.trim()),
      )
    : undefined;
  const ordered = preferred ? [preferred, ...entries.filter((e) => e !== preferred)] : entries;
  for (const entry of ordered) {
    for (const sense of entry.senses) {
      const def = sense.definition?.trim();
      if (def) return def;
    }
  }
  return null;
}

async function resolveOfflineGloss(
  keyWord: KeyWordCandidate,
  language: string,
  scope: DbScope,
  resolveLocalEntries?: (form: string, lemma?: string) => LexiconEntry[] | undefined,
): Promise<{ fullMeaning: string; shortGloss: string } | null> {
  const fromAnalysis = pickLocalDefinition(
    resolveLocalEntries?.(keyWord.form, keyWord.lemma),
    keyWord.lemma ?? keyWord.form,
  );
  if (fromAnalysis) {
    const shortGloss = formatShortGloss(fromAnalysis);
    return shortGloss ? { fullMeaning: fromAnalysis, shortGloss } : null;
  }

  const fromMemory = lookupWordInMemory(keyWord.form, language);
  if (fromMemory?.ok && fromMemory.found) {
    const def = pickLocalDefinition(fromMemory.entries, keyWord.lemma ?? keyWord.form);
    if (def) {
      const shortGloss = formatShortGloss(def);
      return shortGloss ? { fullMeaning: def, shortGloss } : null;
    }
  }

  if (typeof getCachedLexicon === "function") {
    const cached = await getCachedLexicon(language, keyWord.form, scope).catch(() => null);
    const def = pickLocalDefinition(cached, keyWord.lemma ?? keyWord.form);
    if (def) {
      const shortGloss = formatShortGloss(def);
      return shortGloss ? { fullMeaning: def, shortGloss } : null;
    }
  }

  return null;
}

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
    resolveLocalEntries,
    glossLanguage,
  } = deps;
  const [pending, setPending] = useState<{
    saved: SavedWord;
    sentence: string;
    forms: KeyWordCandidate[];
  } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback(
    (label: string | null, ms: number) => {
      clearTimeout(toastTimer.current);
      setTtsCapturedToast(label);
      if (label) {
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
      const localGloss = await resolveOfflineGloss(
        keyWord,
        language,
        scope,
        resolveLocalEntries,
      );
      const { word: savedWord } = await saveWordWithKnowledge(
        {
          word: {
            form: keyWord.form,
            lemma,
            pos: keyWord.pos,
            meaning: localGloss?.fullMeaning,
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
      ttsRef.current?.noteSavedWord?.();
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
      // Significado por detrás (catálogo, sin IA) solo si no se resolvió localmente.
      if (!savedWord.meaning?.trim()) {
        void backfillWordMeanings([savedWord], {}, scope)
          .then(([filled]) => {
            if (filled && filled !== savedWord) onWordSaved(filled);
          })
          .catch(() => undefined);
      }
      return { savedWord, shortGloss: localGloss?.shortGloss ?? null };
    },
    [language, bookHash, onWordSaved, onWordCaptured, zipfFor, resolveLocalEntries, ttsRef],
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
      const { savedWord, shortGloss } = await saveCandidate(keyWord, sentence);
      const forms = ranked.slice(1, 1 + MAX_ALTERNATIVES);
      setPending(forms.length ? { saved: savedWord, sentence, forms } : null);
      const toastLabel = shortGloss ? `${keyWord.form} — ${shortGloss}` : keyWord.form;
      showToast(toastLabel, forms.length ? TOAST_WITH_ALTERNATIVES_MS : TOAST_MS);
      ctl.whisperGloss?.(shortGloss, { word: keyWord.form, glossLanguage });
    } catch {
      // fallback silencioso
    }
  }, [ttsRef, language, zipfFor, exclude, saveCandidate, showToast, glossLanguage]);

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
          const { shortGloss } = await saveCandidate(next, pending.sentence);
          const toastLabel = shortGloss ? `${next.form} — ${shortGloss}` : next.form;
          showToast(toastLabel, TOAST_MS);
          ttsRef.current?.whisperGloss?.(shortGloss, { word: next.form, glossLanguage });
        } catch {
          // fallback silencioso
        }
      })();
    },
    [pending, onWordRemoved, onCaptureUndone, saveCandidate, showToast, ttsRef, glossLanguage],
  );

  return {
    capture,
    alternatives: pending
      ? { forms: pending.forms.map((item) => item.form), choose }
      : null,
  };
}
