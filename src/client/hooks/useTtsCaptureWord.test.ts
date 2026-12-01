// @vitest-environment jsdom
import { act, createElement as h, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const award = vi.fn(async () => {});
vi.mock("../lib/game", () => ({
  award: (...args: unknown[]) => (award as (...a: unknown[]) => unknown)(...args),
  localDayKey: () => "2026-12-01",
}));
vi.mock("../lib/idb", () => ({
  captureDbScope: () => ({ userId: "u" }),
  removeSavedWord: vi.fn(),
  saveWordWithKnowledge: vi.fn(async () => ({
    word: { key: "es:perenne", form: "perenne", language: "es", savedAt: 5 },
  })),
}));
vi.mock("../lib/haptics", () => ({ triggerHaptic: vi.fn() }));
vi.mock("../lib/word-meanings", () => ({ backfillWordMeanings: vi.fn(async (w: unknown[]) => w) }));
vi.mock("../lib/vocab", () => ({ pushWordsToServer: vi.fn() }));
vi.mock("../lib/section-words", () => ({
  rankKeyWordsFromSentence: () => [{ form: "perenne" }],
}));

import { useTtsCaptureWord } from "./useTtsCaptureWord";

describe("useTtsCaptureWord", () => {
  it("la Joya emite el evento «saved» con su zipf", async () => {
    let capture: () => Promise<void> = async () => {};
    function Probe() {
      const r = useTtsCaptureWord({
        language: "es",
        bookHash: "b",
        ttsRef: { current: { getCurrentSentence: () => "Un verde perenne." } },
        onWordSaved: vi.fn(),
        setTtsCapturedToast: vi.fn(),
        zipfFor: () => 2.1,
      });
      useEffect(() => {
        capture = r.capture;
      });
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => {
      root.render(h(Probe));
    });
    await act(async () => {
      await capture();
    });
    expect(award).toHaveBeenCalledWith(
      { kind: "saved", zipf: 2.1 },
      expect.anything(),
      expect.objectContaining({ id: "saved:es:perenne:5" }),
    );
    await act(async () => root.unmount());
  });
});
