// Detección de inactividad > 6h para «¿En qué me quedé?» (Track 8, cero
// spoilers). Extraído de Reader.tsx (B7).
import { useEffect, useRef } from "react";
import { captureDbScope, listIntervals } from "../lib/idb";
import type { DbScope } from "../lib/idb";
import { returnLayerFor } from "../lib/reading-activity";
import type { TimeInterval } from "../lib/reading-activity";
import { generateZeroSpoilerSceneRecap } from "../lib/page-recap";
import type { SceneReturnRecap } from "../lib/page-recap";
import type { JourneySelectorCache } from "../lib/journey";
import { charOffsetAtViewTop } from "../lib/reading-location";

type Ref<T> = { current: T };

type Deps = {
  bookHash: string;
  language: string | null | undefined;
  containerRef: Ref<HTMLElement | null>;
  sectionTextRef: Ref<string>;
  intervalsRef: Ref<TimeInterval[]>;
  setJourneySelectorCache: (v: Partial<JourneySelectorCache>) => void;
  setSceneRecap: (v: SceneReturnRecap | null) => void;
  setRecapBubbleVisible: (v: boolean) => void;
};

export function useReaderRecap(deps: Deps): void {
  const {
    bookHash,
    language,
    containerRef,
    sectionTextRef,
    intervalsRef,
    setJourneySelectorCache,
    setSceneRecap,
    setRecapBubbleVisible,
  } = deps;
  const recapCheckedRef = useRef(false);

  useEffect(() => {
    if (recapCheckedRef.current || !bookHash) return;
    recapCheckedRef.current = true;
    const scope: DbScope = captureDbScope();
    void listIntervals(scope)
      .then((intervals) => {
        intervalsRef.current = intervals;
        setJourneySelectorCache({ intervals });
        // Última lectura de ESTE libro (antes tomaba el último intervalo de
        // cualquiera). Solo el tramo de la burbuja: desde 48 h sale el overlay
        // o la tarjeta del lector, nunca las dos capas a la vez.
        const ends = intervals.filter((i) => i.bookHash === bookHash).map((i) => i.endedAt);
        if (ends.length === 0) return;
        const lastMs = Math.max(...ends);
        if (returnLayerFor(lastMs) !== "bubble") return;
        const offset = containerRef.current
          ? charOffsetAtViewTop(containerRef.current, sectionTextRef.current)
          : sectionTextRef.current.length;
        const textBefore = sectionTextRef.current.slice(0, offset);
        const recap = generateZeroSpoilerSceneRecap(textBefore, lastMs, Date.now(), language || "es");
        setSceneRecap(recap);
        // Respeta «Recordar personajes» y no abre con el fragmento vacío.
        if (recap.shouldShowAutomatically) setRecapBubbleVisible(true);
      })
      .catch(() => undefined);
  }, [bookHash, language, containerRef, sectionTextRef, intervalsRef, setJourneySelectorCache, setSceneRecap, setRecapBubbleVisible]);
}