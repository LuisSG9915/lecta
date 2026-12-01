// «Traducción al español por párrafo» (menú Aa): con el interruptor activo, en
// un libro en inglés y con sesión + «Usar IA», cada párrafo lleva un control
// discreto que pide su traducción bajo demanda (nunca en lote: la cortesía free
// es de 3 al día y Lecta+ tiene tope por hora). El doble toque/clic usa el
// mismo camino (`toggle`), con o sin el interruptor.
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
  fillPlanNote,
  fillTranslationSlot,
  hideTranslation,
  paragraphSourceText,
  removeParagraphTranslationUi,
  showTranslationSlot,
  translateParagraphCached,
} from "../lib/paragraph-translation";
import { scrollToAnchor, viewTopAnchor } from "../lib/reading-location";

type Ref<T> = { current: T };

type Deps = {
  state: string;
  sectionIndex: number;
  language: string;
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
    enabled,
    signedIn,
    containerRef,
    layoutRef,
    ttsRef,
    remeasure,
    captureDbScope,
    setToastMessage,
  } = deps;

  // Las funciones cambian de identidad por render; el efecto solo depende de
  // lo que cambia el DOM.
  const latest = useRef({ remeasure, setToastMessage, captureDbScope, layoutRef, ttsRef, containerRef });
  useEffect(() => {
    latest.current = { remeasure, setToastMessage, captureDbScope, layoutRef, ttsRef, containerRef };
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
    let live = true;
    const wanted = enabled && language === "en" && signedIn;
    if (!wanted) {
      mutate(() => removeParagraphTranslationUi(container), true);
      return;
    }
    void loadUseAi(latest.current.captureDbScope())
      .catch(() => true)
      .then((aiOn) => {
        if (!live) return;
        if (aiOn) mutate(() => addTranslateControls(container) > 0);
        else mutate(() => removeParagraphTranslationUi(container), true);
      });
    return () => {
      live = false;
    };
  }, [state, sectionIndex, language, enabled, signedIn, containerRef, mutate]);

  return useCallback(
    async (paragraph: HTMLElement) => {
      if (language !== "en") return;
      if (hideTranslation(paragraph)) {
        mutate(() => true, true);
        return;
      }
      if (paragraph.dataset.translating === "true") return;
      const text = paragraphSourceText(paragraph);
      if (!text) return;
      paragraph.dataset.translating = "true";
      let slot: HTMLElement | null = null;
      mutate(() => {
        slot = showTranslationSlot(paragraph);
        fillTranslationSlot(slot, "Traduciendo…", true);
        return true;
      }, true);
      try {
        const result = await translateParagraphCached(text, "en", "es", latest.current.captureDbScope());
        const current = slot as HTMLElement | null;
        if (!current || !current.isConnected) return;
        if (result.ok) {
          fillTranslationSlot(current, result.translation);
        } else if (result.reason === "plan") {
          fillPlanNote(current);
        } else {
          mutate(() => hideTranslation(paragraph), true);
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
    [language, mutate],
  );
}
