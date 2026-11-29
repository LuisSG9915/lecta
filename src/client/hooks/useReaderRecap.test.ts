// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReaderRecap } from "./useReaderRecap";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const intervals = vi.hoisted(() => ({ value: [] as { bookHash: string; startedAt: number; endedAt: number }[] }));
const recapFlag = vi.hoisted(() => ({ show: true }));
const recapCalls = vi.hoisted(() => [] as number[]);

vi.mock("../lib/idb", () => ({
  captureDbScope: () => ({}),
  listIntervals: async () => intervals.value,
}));
vi.mock("../lib/page-recap", () => ({
  generateZeroSpoilerSceneRecap: (_t: string, lastMs: number) => {
    recapCalls.push(lastMs);
    return {
      lastReadSnippet: "x",
      activeCharactersInScene: [],
      hoursSinceLastRead: 0,
      shouldShowAutomatically: recapFlag.show,
    };
  },
}));

const H = 3_600_000;
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  recapFlag.show = true;
  recapCalls.length = 0;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function run(): Promise<ReturnType<typeof vi.fn>> {
  const setVisible = vi.fn();
  function Probe() {
    useReaderRecap({
      bookHash: "libro",
      language: "es",
      containerRef: { current: null },
      sectionTextRef: { current: "Texto leído." },
      intervalsRef: { current: [] },
      setJourneySelectorCache: () => {},
      setSceneRecap: () => {},
      setRecapBubbleVisible: setVisible,
    });
    return null;
  }
  await act(async () => {
    root.render(h(Probe));
    await Promise.resolve();
    await Promise.resolve();
  });
  return setVisible;
}

const at = (book: string, agoMs: number) => ({
  bookHash: book,
  startedAt: Date.now() - agoMs - 60_000,
  endedAt: Date.now() - agoMs,
});

describe("useReaderRecap (burbuja al volver)", () => {
  it("entre 6 y 48 h abre la burbuja con la última lectura de ESTE libro", async () => {
    intervals.value = [at("libro", 20 * H), at("otro", 1 * H)];
    expect(await run()).toHaveBeenCalledWith(true);
    expect(Date.now() - recapCalls[0]).toBeGreaterThan(19 * H);
  });

  it("desde 48 h no abre: le toca al overlay o a la tarjeta", async () => {
    intervals.value = [at("libro", 60 * H)];
    expect(await run()).not.toHaveBeenCalled();
  });

  it("respeta la preferencia de mostrar automáticamente", async () => {
    intervals.value = [at("libro", 20 * H)];
    recapFlag.show = false;
    expect(await run()).not.toHaveBeenCalled();
  });
});
