// Hook extraído de Reader.tsx (R3g): ciclo del modo Retiro de lectura
// (deep reading). Compone useReaderDeepReading y expone finish/start
// + timer effect. Recibe sectionIndexRef y setBarsVisible.
import { useCallback, useEffect, useRef } from "react";
import { useReaderDeepReading, type UseReaderDeepReadingResult } from "./useReaderDeepReading";
import type { DeepReadingConfig, DeepReadingSummary } from "../lib/deep-reading";
import {
  requestScreenWakeLock,
  releaseScreenWakeLock,
  formatRemainingTime,
  formatElapsedMinutes,
} from "../lib/deep-reading";
import { toggleFullscreen } from "../lib/fullscreen";
import { triggerHaptic } from "../lib/deep-reading";

export type UseReaderDeepReadingCycleResult = UseReaderDeepReadingResult & {
  finishDeepReading: (natural?: boolean) => Promise<void>;
  startDeepReading: (config: DeepReadingConfig) => Promise<void>;
  deepIndicatorRef: { current: HTMLElement | null };
};

export function useReaderDeepReadingCycle({
  sectionIndexRef,
  setBarsVisible,
}: {
  sectionIndexRef: { current: number };
  setBarsVisible: (v: boolean) => void;
}): UseReaderDeepReadingCycleResult {
  const base = useReaderDeepReading();
  const {
    deepReading,
    setDeepReading,
    setDeepSummary,
    setDeepModal,
    deepReadingRef,
  } = base;

  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const deepIndicatorRef = useRef<HTMLElement | null>(null);
  // Pantalla completa solo se suelta si el Retiro la pidió.
  const fullscreenRef = useRef(false);
  // Tiempo cumplido: el Retiro sigue hasta el siguiente gesto del lector.
  const timeUpRef = useRef(false);
  // Un Retiro se cierra una vez (Escape y el gesto de fin pueden coincidir).
  const finishedRef = useRef(true);

  const finishDeepReading = useCallback(
    async (requestedNatural = false) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      // Salir después de cumplir el tiempo también es completarlo.
      const natural = requestedNatural || timeUpRef.current;
      timeUpRef.current = false;
      if (wakeLockRef.current) {
        await releaseScreenWakeLock(wakeLockRef.current);
        wakeLockRef.current = null;
      }
      if (fullscreenRef.current) {
        fullscreenRef.current = false;
        await toggleFullscreen(false);
      }

      // Sin ronroneo: el sonido del gato es solo al abrir su hoja o acariciarlo
      // (lo que promete «Sonido del gato» en Cuenta).
      if (natural) {
        triggerHaptic("success");
      } else {
        triggerHaptic("light");
      }

      const current = deepReadingRef.current;
      if (current) {
        const elapsed = Date.now() - current.startedAt;
        const durationMinutes = Math.max(1, Math.round(elapsed / 60_000));
        const sectionsRead = Math.max(
          1,
          Math.abs(sectionIndexRef.current - current.initialSectionIndex) + 1,
        );

        if (elapsed >= 45_000) {
          // Sin cifras inventadas: el resumen del retiro no mide palabras
          // ni cobertura, así que no las trae.
          const summary: DeepReadingSummary = {
            durationMinutes,
            targetMinutes: current.targetMinutes,
            sectionsRead,
            completedNaturally: natural,
            source: "retreat",
          };
          setDeepSummary(summary);
        }
      }

      setDeepReading(null);
    },
    [sectionIndexRef, setDeepReading, setDeepSummary, deepReadingRef],
  );

  const startDeepReading = useCallback(
    async (config: DeepReadingConfig) => {
      setDeepModal(false);
      triggerHaptic("success");
      timeUpRef.current = false;
      finishedRef.current = false;
      fullscreenRef.current = Boolean(config.fullscreen);
      if (config.fullscreen) {
        await toggleFullscreen(true);
      }
      if (config.keepScreenAwake) {
        wakeLockRef.current = await requestScreenWakeLock();
      }
      setBarsVisible(false);
      const now = Date.now();
      const targetEndedAt =
        config.durationMinutes > 0
          ? now + config.durationMinutes * 60_000
          : null;

      setDeepReading({
        active: true,
        targetMinutes: config.durationMinutes,
        startedAt: now,
        targetEndedAt,
        elapsedMs: 0,
        initialSectionIndex: sectionIndexRef.current,
        sectionsRead: 1,
        wordsRead: 0,
      });
    },
    [setBarsVisible, sectionIndexRef, setDeepReading, setDeepModal],
  );

  useEffect(() => {
    if (!deepReading?.active) return;
    const startedAt = deepReading.startedAt;
    const targetEndedAt = deepReading.targetEndedAt;
    const targetMinutes = deepReading.targetMinutes;
    let minuteMark = -1;
    let detachGesture: (() => void) | null = null;
    const paint = (elapsed: number) => {
      const node = deepIndicatorRef.current;
      if (!node) return;
      node.textContent =
        targetEndedAt != null
          ? formatRemainingTime(Math.max(0, targetMinutes * 60_000 - elapsed))
          : formatElapsedMinutes(elapsed);
    };
    const interval = window.setInterval(() => {
      const now = Date.now();
      const elapsed = now - startedAt;
      if (targetEndedAt != null && now >= targetEndedAt) {
        // Final suave: no cortar a media frase. El indicador avisa y el
        // resumen sale con el siguiente gesto (pasar página, tocar, tecla).
        window.clearInterval(interval);
        if (!timeUpRef.current) triggerHaptic("light");
        timeUpRef.current = true;
        if (deepIndicatorRef.current) deepIndicatorRef.current.textContent = "Tiempo cumplido";
        const onGesture = () => {
          detachGesture?.();
          void finishDeepReading(true);
        };
        const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
        for (const type of events) document.addEventListener(type, onGesture, { passive: true });
        detachGesture = () => {
          for (const type of events) document.removeEventListener(type, onGesture);
          detachGesture = null;
        };
        return;
      }
      paint(elapsed);
      const minute = Math.floor(elapsed / 60_000);
      if (minute === minuteMark) return;
      minuteMark = minute;
      setDeepReading((prev) => (prev ? { ...prev, elapsedMs: elapsed } : null));
    }, 1000);
    return () => {
      window.clearInterval(interval);
      detachGesture?.();
    };
  }, [
    deepReading?.active,
    deepReading?.startedAt,
    deepReading?.targetEndedAt,
    deepReading?.targetMinutes,
    finishDeepReading,
    setDeepReading,
  ]);

  useEffect(
    () => () => {
      if (wakeLockRef.current) {
        void releaseScreenWakeLock(wakeLockRef.current);
        wakeLockRef.current = null;
      }
      if (fullscreenRef.current) {
        fullscreenRef.current = false;
        void toggleFullscreen(false);
      }
    },
    [],
  );

  return {
    ...base,
    finishDeepReading,
    startDeepReading,
    deepIndicatorRef,
  };
}