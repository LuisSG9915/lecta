// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/journey", () => ({ isLongestSessionThisMonth: () => true }));
import { useReaderLongestToast } from "./useReaderLongestToast";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useReaderLongestToast", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function run(isDeepReading: boolean) {
    const setRecordToast = vi.fn();
    const signalCompanion = vi.fn();
    const sessionStartRef = { current: Date.now() - 11 * 60_000 };
    function T() {
      useReaderLongestToast({
        state: "ready",
        isDeepReading,
        signalCompanion,
        setRecordToast,
        sessionStartRef,
        intervalsRef: { current: [] },
        longestToastFiredRef: { current: false },
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(h(T)));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    act(() => root.unmount());
    return { setRecordToast, signalCompanion };
  }

  it("avisa el récord pasados 10 minutos", () => {
    const { setRecordToast, signalCompanion } = run(false);
    expect(setRecordToast).toHaveBeenCalledWith("Nuevo récord: tu lectura más larga este mes");
    expect(signalCompanion).toHaveBeenCalledWith({ kind: "goal_completed" });
  });

  it("en Retiro no avisa ni hace ronronear al gato", () => {
    const { setRecordToast, signalCompanion } = run(true);
    expect(setRecordToast).not.toHaveBeenCalled();
    expect(signalCompanion).not.toHaveBeenCalled();
  });
});
