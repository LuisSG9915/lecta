// Hook extraído de Reader.tsx (R1b): estado de "chrome" del lector
// (barras, scroll, zen, stall, pacer) y los refs asociados. La lógica
// de efectos (zen fade, stall detector, pacer) sigue en Reader.tsx y
// opera sobre los setters/refs expuestos.
import { useCallback, useRef, useState } from "react";
import type { DenseStallDetector } from "../lib/focus-telemetry";
import { newDenseStallDetector } from "../lib/focus-telemetry";
import { DEFAULT_WPM } from "../lib/progress";

export type UseReaderChromeResult = {
  barsVisible: boolean;
  setBarsVisible: (v: boolean | ((prev: boolean) => boolean)) => void;
  scrollRatio: number;
  setScrollRatio: (v: number) => void;
  wpm: number;
  setWpm: (v: number | ((prev: number) => number)) => void;
  strategyPaused: boolean;
  setStrategyPaused: (v: boolean | ((prev: boolean) => boolean)) => void;
  pacerPaused: boolean;
  setPacerPaused: (v: boolean | ((prev: boolean) => boolean)) => void;
  isZenFaded: boolean;
  setIsZenFaded: (v: boolean | ((prev: boolean) => boolean)) => void;
  stallBubble: string | null;
  setStallBubble: (v: string | null | ((prev: string | null) => string | null)) => void;
  toastMessage: string;
  setToastMessage: (v: string) => void;
  zenFadeTimerRef: { current: ReturnType<typeof setTimeout> | null };
  denseStallDetectorRef: { current: DenseStallDetector };
  stallBubbleTimerRef: { current: ReturnType<typeof setTimeout> | null };
  lastActivityAtRef: { current: number };
  lastPointerCheckRef: { current: number };
};

export function useReaderChrome(): UseReaderChromeResult {
  // `pinned`: el lector pidió las barras; la superior no se desvanece hasta
  // que se oculten. Una barra desvanecida cuenta como oculta: pedirla la
  // devuelve entera en vez de quitarla.
  const [bars, setBars] = useState({ visible: true, pinned: false, faded: false });
  const isZenFaded = bars.faded && !bars.pinned;
  const setBarsVisible = useCallback((v: boolean | ((prev: boolean) => boolean)) => {
    setBars((prev) => {
      const seen = prev.visible && (prev.pinned || !prev.faded);
      const next = typeof v === "function" ? v(seen) : v;
      if (next === seen && next === prev.visible) return prev;
      return { ...prev, visible: next, pinned: next };
    });
  }, []);
  const setIsZenFaded = useCallback((v: boolean | ((prev: boolean) => boolean)) => {
    setBars((prev) => {
      const faded = typeof v === "function" ? v(prev.faded) : v;
      return faded === prev.faded ? prev : { ...prev, faded };
    });
  }, []);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [wpm, setWpm] = useState(DEFAULT_WPM);
  const [strategyPaused, setStrategyPaused] = useState(false);
  const [pacerPaused, setPacerPaused] = useState(false);
  const [stallBubble, setStallBubble] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState("");

  const zenFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const denseStallDetectorRef = useRef<DenseStallDetector>(newDenseStallDetector(0));
  const stallBubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityAtRef = useRef<number>(0);
  const lastPointerCheckRef = useRef<number>(0);

  return {
    barsVisible: bars.visible,
    setBarsVisible,
    scrollRatio,
    setScrollRatio,
    wpm,
    setWpm,
    strategyPaused,
    setStrategyPaused,
    pacerPaused,
    setPacerPaused,
    isZenFaded,
    setIsZenFaded,
    stallBubble,
    setStallBubble,
    toastMessage,
    setToastMessage,
    zenFadeTimerRef,
    denseStallDetectorRef,
    stallBubbleTimerRef,
    lastActivityAtRef,
    lastPointerCheckRef,
  };
}