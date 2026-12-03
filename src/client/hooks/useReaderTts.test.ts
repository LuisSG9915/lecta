// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReaderTts } from "./useReaderTts";
import { consentTts, loadTtsSettings } from "../lib/ttsSettings";
import type { HerbarioWordState } from "../lib/ttsController";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type FakeUtterance = {
  text: string;
  lang: string;
  rate: number;
  volume: number;
  pitch: number;
  onstart?: (() => void) | null;
  onend?: (() => void) | null;
  onerror?: ((e: { error: string }) => void) | null;
};

describe("useReaderTts — glosa susurrada, re-escucha tras WordPanel y oídas al cierre", () => {
  let host: HTMLDivElement;
  let content: HTMLDivElement;
  let root: Root;
  let utterances: FakeUtterance[];

  beforeEach(() => {
    localStorage.clear();
    utterances = [];
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speaking: false,
        pending: false,
        paused: false,
        getVoices: () => [{ lang: "es-MX", voiceURI: "es-mx", name: "ES", default: true }],
        speak: (utt: FakeUtterance) => {
          utterances.push(utt);
        },
        cancel: () => undefined,
        pause: () => undefined,
        resume: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      configurable: true,
    });
    class MockUtt {
      text: string;
      lang = "es-MX";
      rate = 1;
      volume = 1;
      pitch = 1;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    vi.stubGlobal("SpeechSynthesisUtterance", MockUtt);
    Element.prototype.scrollIntoView = () => undefined;

    host = document.createElement("div");
    content = document.createElement("div");
    content.innerHTML = "<p>Un atisbo leve. Un brillo efímero.</p>";
    document.body.appendChild(host);
    document.body.appendChild(content);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    content.remove();
    // @ts-expect-error limpieza del stub
    delete Element.prototype.scrollIntoView;
    vi.unstubAllGlobals();
    // @ts-expect-error limpieza del stub
    delete window.speechSynthesis;
  });

  it("persiste whisperGloss, ofrece «Volver a oír la frase» al cerrar WordPanel y registra oídas sin mutar FSRS", async () => {
    consentTts(undefined, { engine: "browser" });
    const containerRef = { current: content };
    const sectionIndexRef = { current: 0 };
    const stateRef = { current: "ready" };
    const catalogRef = {
      current: {
        targets: [],
        ranges: [
          {
            target: {
              id: "ch-1",
              label: "Capítulo 1",
              href: "ch1.xhtml",
              sectionIndex: 0,
              depth: 0,
              kind: "chapter" as const,
            },
            startSection: 0,
            endSection: 1,
          },
        ],
      },
    };
    const savedWords: HerbarioWordState[] = [
      { form: "atisbo", lemma: "atisbo", card: { state: 1, stability: 2 } },
      { form: "efímero", lemma: "efímero", card: { state: 1, stability: 2 } },
    ];
    const savedWordsRef = { current: savedWords };

    let hook!: ReturnType<typeof useReaderTts>;
    function Probe({ selection }: { selection: { word: string } | null }) {
      hook = useReaderTts({
        bookHash: "book-audio",
        state: "ready",
        language: "es",
        sectionIndex: 0,
        sectionIndexRef,
        stateRef,
        containerRef,
        catalogRef,
        selection,
        savedWordsRef,
      });
      return null;
    }

    await act(async () => {
      root.render(h(Probe, { selection: null }));
    });

    // Preferencia opt-in whisperGloss
    expect(hook.whisperGloss).toBe(false);
    act(() => hook.setWhisperGloss(true));
    expect(hook.whisperGloss).toBe(true);
    expect(loadTtsSettings().whisperGloss).toBe(true);

    // Iniciar audio y completar la primera oración de corrido ("Un atisbo leve.")
    await act(async () => {
      hook.startTts();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.ttsSnap.status).toBe("speaking");
    expect(utterances[0]?.text).toBe("Un atisbo leve.");

    act(() => {
      utterances[0].onend?.();
    });
    expect(hook.getHeardHerbarioWords("ch-1")).toEqual(["atisbo"]);
    // No muta FSRS ni los objetos de savedWordsRef.
    expect(savedWords[0].card?.stability).toBe(2);

    // Abrir WordPanel pausa por word_lookup en la segunda oración ("Un brillo efímero.")
    await act(async () => {
      root.render(h(Probe, { selection: { word: "efímero" } }));
    });
    expect(hook.ttsSnap.status).toBe("paused");
    expect(hook.ttsSnap.pauseReason).toBe("word_lookup");
    expect(hook.wordLookupResumePrompt).toBe(false);

    // Cerrar WordPanel ofrece gesto ligero sin forzar reproducción automática
    await act(async () => {
      root.render(h(Probe, { selection: null }));
    });
    expect(hook.ttsSnap.status).toBe("paused");
    expect(hook.wordLookupResumePrompt).toBe(true);

    // Tocar «Volver a oír la frase» descarta el aviso y re-habla la oración actual
    act(() => {
      hook.replayCurrentSentence();
    });
    expect(hook.wordLookupResumePrompt).toBe(false);
    expect(hook.ttsSnap.status).toBe("speaking");
    expect(utterances.at(-1)?.text).toBe("Un brillo efímero.");

    // Excluir consultadas filtra del resumen auditivo
    expect(hook.getHeardHerbarioWords("ch-1", new Set(["atisbo"]))).toEqual([]);
  });
});
