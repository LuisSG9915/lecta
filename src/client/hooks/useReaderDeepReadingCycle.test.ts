// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const sound = vi.hoisted(() => ({ playCompanionSound: vi.fn() }));
vi.mock("../lib/companion-audio", () => sound);
vi.mock("../lib/fullscreen", () => ({ toggleFullscreen: vi.fn(async () => undefined) }));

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
});
