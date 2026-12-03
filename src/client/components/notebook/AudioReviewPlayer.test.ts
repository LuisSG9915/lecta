// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as audioReview from "../../lib/audio-review";
import AudioReviewPlayer from "./AudioReviewPlayer";

vi.mock("../../lib/ttsMediaSession", () => ({
  startSilentKeepAlive: vi.fn(),
  syncMediaSession: vi.fn(),
  mediaSessionReset: vi.fn(),
}));

vi.mock("../../lib/sw-register", () => ({
  holdServiceWorkerReload: vi.fn(() => () => undefined),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const duePast = new Date(Date.now() - 86_400_000);

function makeWords(count: number): audioReview.AudioReviewWord[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `en:word${i}`,
    form: `word${i}`,
    lemma: `word${i}`,
    meaning: `significado ${i}`,
    language: "en",
    context: `Sentence containing word${i}.`,
    bookHash: i < 3 ? "book-current" : "book-other",
    bookTitle: i < 3 ? "Treasure Island" : "Other Book",
    presentedAt: 1,
    card: {
      due: duePast,
      stability: 2,
      difficulty: 5,
      elapsed_days: 1,
      scheduled_days: 1,
      learning_steps: 0,
      reps: 1,
      lapses: 0,
      state: 2,
    },
  }));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const flush = async () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });

const findButton = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label));

describe("AudioReviewPlayer", () => {
  it("arranca en Dosis de hoy (5) cuando llegan 15 palabras, ofrece Libro actual y muestra controles de auricular en modo activo", async () => {
    const runnerCalls: Array<{ count: number; singleLanguageFlow?: boolean }> = [];
    vi.spyOn(audioReview, "createAudioReviewRunner").mockImplementation((words, opts) => {
      runnerCalls.push({ count: words.length, singleLanguageFlow: opts?.singleLanguageFlow });
      return {
        getSnapshot: () => ({
          status: "playing",
          index: 0,
          total: words.length,
          phase: "prompt",
          currentWord: words[0] ?? null,
        }),
        start: vi.fn(async () => {
          opts?.onChange?.({
            status: "playing",
            index: 0,
            total: words.length,
            phase: "prompt",
            currentWord: words[0] ?? null,
          });
        }),
        pause: vi.fn(),
        resume: vi.fn(async () => undefined),
        next: vi.fn(async () => undefined),
        prev: vi.fn(async () => undefined),
        stop: vi.fn(),
      };
    });

    const words = makeWords(15);
    act(() =>
      root.render(
        h(AudioReviewPlayer, {
          words,
          onClose: vi.fn(),
          onGrade: vi.fn(async () => undefined),
          currentBookHash: "book-current",
          currentBookTitle: "Treasure Island",
        }),
      ),
    );
    await flush();

    // Arranca con Dosis de hoy (5), no 15
    expect(runnerCalls[0]).toEqual({ count: 5, singleLanguageFlow: false });
    expect(host.textContent).toContain("Dosis de hoy (5)");
    expect(host.textContent).toContain("Libro actual (3)");
    expect(host.textContent).toContain("Auriculares: Siguiente = «La recordé» · Anterior = «Otra vez»");

    // Filtrar por Libro actual reduce la cola a 3 palabras
    click(findButton("Libro actual (3)")!);
    await flush();
    expect(runnerCalls.at(-1)).toEqual({ count: 3, singleLanguageFlow: false });

    // Cambiar a Escucha fluida activa singleLanguageFlow (un solo motor continuo)
    click(findButton("Escucha fluida")!);
    await flush();
    expect(runnerCalls.at(-1)).toEqual({ count: 3, singleLanguageFlow: true });
    expect(host.textContent).toContain("Un solo idioma y voz continua");
  });
});
