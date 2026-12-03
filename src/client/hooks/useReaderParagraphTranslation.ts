// Andamiaje bilingüe por párrafo en 2 pasos (menú Aa y doble toque en libros
// L2, `language !== nativeLanguage`):
// - Paso 1 (0 IA, 100 % offline): muestra 1–4 glosas locales breves debajo del
//   párrafo con botón discreto «Traducir párrafo completo» y botón cerrar.
// - Paso 2 (bajo demanda, o directo si no hay glosas locales): pide la
//   traducción IA (`from: bookLang, to: nativeLang`) y la pinta en la misma
//   cápsula sin reflujo brusco.
//
// Cada cambio de alto se cierra igual que las líneas sintácticas: en páginas
// un único `remeasure()` (el ancla rastreada es el bloque que abre la página,
// anterior al párrafo tocado, así que la página no se mueve); en scroll se
// vuelve al mismo punto con el ancla capturada antes de tocar el DOM.
import { useCallback, useEffect, useRef } from "react";
import { loadUseAi } from "../lib/ai-pref";
import type { DbScope } from "../lib/idb";
import {
  addTranslateControls,
  extractParagraphLocalGlosses,
  fillGlossSlot,
  fillPlanNote,
  fillTranslationSlot,
  hideTranslation,
  isL2LanguagePair,
  normalizeLangCode,
  paragraphSourceText,
  recordParagraphScaffoldingOutcome,
  removeParagraphTranslationUi,
  showTranslationSlot,
  translateParagraphCached,
  translationOf,
  type ParagraphLocalGloss,
} from "../lib/paragraph-translation";
import { scrollToAnchor, viewTopAnchor } from "../lib/reading-location";
import { loadNativeLanguage } from "../lib/settings";

type Ref<T> = { current: T };

type Deps = {
  state: string;
  sectionIndex: number;
  language: string;
  /** Idioma nativo del lector (opcional; si se omite se lee de loadNativeLanguage()). */
  nativeLanguage?: string;
  enabled: boolean;
  signedIn: boolean;
  containerRef: Ref<HTMLElement | null>;
  layoutRef: Ref<string>;
  ttsRef: Ref<{ onDomMutated: () => void } | null>;
  remeasure: () => void;
  captureDbScope: () => DbScope;
  setToastMessage: (msg: string) => void;
};

export function useReaderParagraphTranslation(deps: Deps): (paragraph: HTMLElement) => Promise<void> {
  const {
    state,
    sectionIndex,
    language,
    nativeLanguage,
    enabled,
    signedIn,
    containerRef,
    layoutRef,
    ttsRef,
    remeasure,
    captureDbScope,
    setToastMessage,
  } = deps;

  const bookLang = normalizeLangCode(language, "");
  const resolvedNative = normalizeLangCode(nativeLanguage ?? loadNativeLanguage(), "es");
  const isL2 = isL2LanguagePair(bookLang, resolvedNative);

  // Las funciones cambian de identidad por render; el efecto solo depende de
  // lo que cambia el DOM.
  const latest = useRef({
    remeasure,
    setToastMessage,
    captureDbScope,
    layoutRef,
    ttsRef,
    containerRef,
    signedIn,
  });
  useEffect(() => {
    latest.current = {
      remeasure,
      setToastMessage,
      captureDbScope,
      layoutRef,
      ttsRef,
      containerRef,
      signedIn,
    };
  });

  // Muta el DOM del capítulo sin mover la lectura. `shiftsText`: el cambio
  // mete o saca un hermano del párrafo (mueve las rutas de nodos de la voz);
  // poner controles sin texto o rellenar el hueco no las mueve, y avisar a la
  // voz mientras suena la pausaría y re-anclaría sin motivo.
  const mutate = useCallback((change: () => boolean, shiftsText = false) => {
    const { containerRef: cRef, layoutRef: lRef, ttsRef: tRef, remeasure: measure } = latest.current;
    const container = cRef.current;
    if (!container) return;
    const paged = lRef.current === "pages";
    const anchor = paged ? null : viewTopAnchor(container);
    if (!change()) return;
    if (shiftsText) tRef.current?.onDomMutated();
    if (paged) measure();
    else if (anchor) scrollToAnchor(container, anchor.text, { offset: anchor.offset });
  }, []);

  useEffect(() => {
    if (state !== "ready") return;
    const container = containerRef.current;
    if (!container) return;
    if (!enabled || !isL2) {
      mutate(() => removeParagraphTranslationUi(container), true);
      return;
    }
    // El Paso 1 (glosas locales) funciona 100 % offline y con 0 cuota IA.
    mutate(() => addTranslateControls(container, resolvedNative) > 0);
  }, [state, sectionIndex, isL2, resolvedNative, enabled, containerRef, mutate]);

  const runFullTranslation = useCallback(
    async (
      paragraph: HTMLElement,
      text: string,
      fromStep1: boolean,
      step1Glosses?: readonly ParagraphLocalGloss[],
    ) => {
      if (paragraph.dataset.translating === "true") return;
      const scope = latest.current.captureDbScope();
      if (!latest.current.signedIn) {
        latest.current.setToastMessage("Inicia sesión para traducir el párrafo completo.");
        return;
      }
      const aiOn = await loadUseAi(scope).catch(() => true);
      if (!aiOn) {
        latest.current.setToastMessage("Activa «Usar IA» para traducir el párrafo completo.");
        return;
      }
      if (!paragraph.isConnected) return;

      paragraph.dataset.translating = "true";
      const hadSlot = Boolean(translationOf(paragraph));
      let slot: HTMLElement | null = null;
      mutate(() => {
        slot = showTranslationSlot(paragraph, resolvedNative);
        fillTranslationSlot(slot, "Traduciendo…", true);
        return true;
      }, !hadSlot);

      try {
        const result = await translateParagraphCached(text, bookLang, resolvedNative, scope);
        const current = slot as HTMLElement | null;
        if (!current || !current.isConnected) return;
        if (result.ok) {
          fillTranslationSlot(current, result.translation);
          recordParagraphScaffoldingOutcome(bookLang, "step2", { fromStep1 });
        } else if (result.reason === "plan") {
          fillPlanNote(current);
        } else {
          if (fromStep1 && step1Glosses && step1Glosses.length > 0) {
            fillGlossSlot(current, step1Glosses, {
              onEscalate: () => {
                void runFullTranslation(paragraph, text, true, step1Glosses);
              },
              onClose: () => {
                if (hideTranslation(paragraph)) mutate(() => true, true);
              },
            });
            mutate(() => true);
          } else {
            mutate(() => hideTranslation(paragraph), true);
          }
          latest.current.setToastMessage(
            result.reason === "auth" ? "Inicia sesión para traducir párrafos." : "No se pudo traducir ahora.",
          );
          return;
        }
        // El texto final mide distinto que «Traduciendo…».
        mutate(() => true);
      } finally {
        delete paragraph.dataset.translating;
      }
    },
    [bookLang, resolvedNative, mutate],
  );

  return useCallback(
    async (paragraph: HTMLElement) => {
      if (!isL2) return;
      if (hideTranslation(paragraph)) {
        mutate(() => true, true);
        return;
      }
      if (paragraph.dataset.translating === "true" || paragraph.dataset.glossing === "true") return;
      const text = paragraphSourceText(paragraph);
      if (!text) return;

      paragraph.dataset.glossing = "true";
      let glosses: ParagraphLocalGloss[] = [];
      try {
        glosses = await extractParagraphLocalGlosses(
          text,
          bookLang,
          resolvedNative,
          latest.current.captureDbScope(),
        );
      } finally {
        delete paragraph.dataset.glossing;
      }
      if (!paragraph.isConnected || translationOf(paragraph)) return;

      if (glosses.length > 0) {
        mutate(() => {
          const slot = showTranslationSlot(paragraph, resolvedNative);
          fillGlossSlot(slot, glosses, {
            onEscalate: () => {
              void runFullTranslation(paragraph, text, true, glosses);
            },
            onClose: () => {
              if (hideTranslation(paragraph)) mutate(() => true, true);
            },
          });
          return true;
        }, true);
        recordParagraphScaffoldingOutcome(bookLang, "step1");
        return;
      }

      // Sin glosas locales disponibles: pasar directo al Paso 2 para no dejar paso vacío.
      await runFullTranslation(paragraph, text, false);
    },
    [isL2, bookLang, resolvedNative, mutate, runFullTranslation],
  );
}
