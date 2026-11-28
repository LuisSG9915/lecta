// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useAmbientSoundscape } from "./useAmbientSoundscape";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function run(ttsStatus: string) {
  const startSoundscape = vi.fn();
  function T() {
    useAmbientSoundscape({
      soundscape: "rain",
      ambientPurr: false,
      strategyPaused: false,
      state: "ready",
      readingPaused: false,
      ttsStatus,
      startAmbientPurr: vi.fn(),
      startSoundscape,
      stopAmbientPurr: vi.fn(),
      stopSoundscape: vi.fn(),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(h(T)));
  act(() => root.unmount());
  return startSoundscape;
}

describe("useAmbientSoundscape", () => {
  it("calla el ambiente mientras la voz prepara, suena o se detiene", () => {
    for (const status of ["preparing", "speaking", "playing", "stopping"]) {
      expect(run(status), status).not.toHaveBeenCalled();
    }
  });

  it("suena sin voz y con la voz en pausa", () => {
    for (const status of ["idle", "paused"]) {
      expect(run(status), status).toHaveBeenCalledWith("rain");
    }
  });
});
