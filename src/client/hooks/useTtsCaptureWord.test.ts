// @vitest-environment jsdom
import { act, createElement as h, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const award = vi.fn(async () => {});
const getCachedLexicon = vi.fn(async () => null);
const saveWordWithKnowledge = vi.fn(async (input: { word: { form: string; language: string; meaning?: string } }) => ({
  word: {
    key: `${input.word.language}:${input.word.form}`,
    form: input.word.form,
    language: input.word.language,
    meaning: input.word.meaning,
    savedAt: 5,
  },
}));
const backfillWordMeanings = vi.fn(async (w: unknown[]) => w);
const lookupWordInMemory = vi.fn(() => null);

vi.mock("../lib/game", () => ({
  award: (...args: unknown[]) => (award as (...a: unknown[]) => unknown)(...args),
  localDayKey: () => "2026-12-01",
}));
vi.mock("../lib/idb", () => ({
  captureDbScope: () => ({ userId: "u" }),
  getCachedLexicon: (...args: unknown[]) =>
    (getCachedLexicon as (...a: unknown[]) => unknown)(...args),
  removeSavedWord: vi.fn(),
  saveWordWithKnowledge: (...args: unknown[]) =>
    (saveWordWithKnowledge as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("../lib/lexicon", () => ({
  lookupWordInMemory: (...args: unknown[]) =>
    (lookupWordInMemory as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("../lib/haptics", () => ({ triggerHaptic: vi.fn() }));
vi.mock("../lib/word-meanings", () => ({
  backfillWordMeanings: (...args: unknown[]) =>
    (backfillWordMeanings as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("../lib/vocab", () => ({ pushWordsToServer: vi.fn() }));
vi.mock("../lib/section-words", () => ({
  rankKeyWordsFromSentence: () => [{ form: "perenne", lemma: "perenne" }],
}));

import { formatShortGloss, useTtsCaptureWord } from "./useTtsCaptureWord";

describe("useTtsCaptureWord", () => {
  it("formatShortGloss recorta la definición a una glosa breve apta para oído y toast", () => {
    expect(formatShortGloss("Que dura mucho tiempo; incesante, continuo.")).toBe(
      "Que dura mucho tiempo",
    );
    expect(formatShortGloss("  Breve, pasajero.  ")).toBe("Breve, pasajero");
    expect(formatShortGloss("")).toBe("");
  });

  it("la Joya emite el evento «saved» con su zipf", async () => {
    award.mockClear();
    saveWordWithKnowledge.mockClear();
    backfillWordMeanings.mockClear();
    lookupWordInMemory.mockReturnValue(null);
    getCachedLexicon.mockResolvedValue(null);

    let capture: () => Promise<void> = async () => {};
    const setTtsCapturedToast = vi.fn();
    const whisperGloss = vi.fn();
    function Probe() {
      const r = useTtsCaptureWord({
        language: "es",
        bookHash: "b",
        ttsRef: {
          current: {
            getCurrentSentence: () => "Un verde perenne.",
            whisperGloss,
          },
        },
        onWordSaved: vi.fn(),
        setTtsCapturedToast,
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
    expect(setTtsCapturedToast).toHaveBeenCalledWith("perenne");
    expect(whisperGloss).toHaveBeenCalledWith(null, { word: "perenne", glossLanguage: undefined });
    await act(async () => root.unmount());
  });

  it("resuelve el significado breve offline desde analysis.entries, lo muestra en el toast y lo susurra (0 IA)", async () => {
    saveWordWithKnowledge.mockClear();
    backfillWordMeanings.mockClear();
    const setTtsCapturedToast = vi.fn();
    const whisperGloss = vi.fn();
    let capture: () => Promise<void> = async () => {};

    function Probe() {
      const r = useTtsCaptureWord({
        language: "es",
        glossLanguage: "es",
        bookHash: "b",
        ttsRef: {
          current: {
            getCurrentSentence: () => "Un verde perenne.",
            whisperGloss,
          },
        },
        onWordSaved: vi.fn(),
        setTtsCapturedToast,
        resolveLocalEntries: (form) =>
          form === "perenne"
            ? [
                {
                  entryId: "1",
                  lemma: "perenne",
                  pos: "adjetivo",
                  freqRank: 9000,
                  zipf: 2.1,
                  senses: [
                    {
                      definition: "Que dura mucho tiempo; incesante, continuo.",
                      example: null,
                      senseOrder: 1,
                    },
                  ],
                },
              ]
            : undefined,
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

    expect(saveWordWithKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        word: expect.objectContaining({
          form: "perenne",
          meaning: "Que dura mucho tiempo; incesante, continuo.",
        }),
      }),
      expect.anything(),
    );
    expect(setTtsCapturedToast).toHaveBeenCalledWith("perenne — Que dura mucho tiempo");
    expect(whisperGloss).toHaveBeenCalledWith("Que dura mucho tiempo", {
      word: "perenne",
      glossLanguage: "es",
    });
    expect(backfillWordMeanings).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
