// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const sound = vi.hoisted(() => ({ playCompanionSound: vi.fn() }));
vi.mock("../lib/companion-audio", () => sound);
const fs = vi.hoisted(() => ({ toggleFullscreen: vi.fn(async () => undefined) }));
vi.mock("../lib/fullscreen", () => fs);

import { useReaderDeepReadingCycle, type UseReaderDeepReadingCycleResult } from "./useReaderDeepReadingCycle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useReaderDeepReadingCycle", () => {
  it("al cumplirse el Retiro no suena el gato (el sonido es solo al acariciarlo)", async () => {
    let api!: UseReaderDeepReadingCycleResult;
    function T() {
      api = useReaderDeepReadingCycle({ sectionIndexRef: { current: 0 }, setBarsVisible: vi.fn() });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(h(T)));
    await act(async () => {
      await api.startDeepReading({ durationMinutes: 10, fullscreen: false, keepScreenAwake: false } as never);
    });
    await act(async () => {
      await api.finishDeepReading(true);
    });
    expect(sound.playCompanionSound).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("a 00:00 no corta: avisa «Tiempo cumplido» y cierra con el siguiente gesto", async () => {
    vi.useFakeTimers();
    let api!: UseReaderDeepReadingCycleResult;
    const indicator = document.createElement("span");
    const sectionIndexRef = { current: 0 };
    const setBarsVisible = vi.fn();
    function T() {
      api = useReaderDeepReadingCycle({ sectionIndexRef, setBarsVisible });
      api.deepIndicatorRef.current = indicator;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(h(T)));
    await act(async () => {
      await api.startDeepReading({ durationMinutes: 15, fullscreen: false, keepScreenAwake: false } as never);
    });
    await act(async () => {
      vi.advanceTimersByTime(15 * 60_000 + 2_000);
    });
    expect(indicator.textContent).toBe("Tiempo cumplido");
    expect(api.deepReading?.active).toBe(true);
    expect(api.deepSummary).toBeNull();
    await act(async () => {
      document.dispatchEvent(new Event("pointerdown"));
      await Promise.resolve();
    });
    expect(api.deepReading).toBeNull();
    expect(api.deepSummary?.completedNaturally).toBe(true);
    expect(fs.toggleFullscreen).not.toHaveBeenCalled();
    act(() => root.unmount());
    vi.useRealTimers();
  });
});
