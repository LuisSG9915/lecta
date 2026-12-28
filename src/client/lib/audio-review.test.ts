// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  AUDIO_REVIEW_DAILY_DOSE,
  createAudioReviewRunner,
  filterAudioReviewWords,
  pickPrimaryBook,
  resetBestVoiceState,
  speakSceneWithSingleEngine,
  splitSceneSentences,
  type AudioReviewWord,
} from "./audio-review";
import { kittenTtsEngine } from "./kittenTtsEngine";

const WORDS: AudioReviewWord[] = [
  {
    key: "en:lantern",
    form: "lantern",
    lemma: "lantern",
    meaning: "farol o linterna",
    language: "en",
    context: "She raised the lantern against the mist.",
  },
  {
    key: "en:harbor",
    form: "harbor",
    lemma: "harbor",
    meaning: "puerto",
    language: "en",
    context: "",
  },
];

describe("M3 — createAudioReviewRunner (repaso manos libres)", () => {
  it("reproduce secuencia completa prompt (palabra + contexto) -> pause -> reveal (significado es) -> done", async () => {
    const events: string[] = [];
    const speaks: Array<{ text: string; lang?: string; rate?: number }> = [];

    const runner = createAudioReviewRunner(WORDS, {
      pauseMs: 2500,
      revealPauseMs: 900,
      speak: async (text, lang, rate) => {
        speaks.push({ text, lang, rate });
      },
      stop: vi.fn(),
      wait: async (ms) => {
        events.push(`wait:${ms}`);
      },
      onChange: (snap) => {
        events.push(`${snap.status}:${snap.index}:${snap.phase}`);
      },
    });

    await runner.start();

    expect(speaks).toEqual([
      { text: "lantern", lang: "en", rate: 0.9 },
      { text: "She raised the lantern against the mist.", lang: "en", rate: 0.95 },
      { text: "farol o linterna", lang: "es", rate: 0.95 },
      { text: "harbor", lang: "en", rate: 0.9 },
      { text: "puerto", lang: "es", rate: 0.95 },
    ]);
    expect(events).toContain("playing:0:prompt");
    expect(events).toContain("playing:0:pause");
    expect(events).toContain("playing:0:reveal");
    expect(events).toContain("wait:2500");
    expect(events).toContain("wait:900");
    expect(events.at(-1)).toBe("done:2:prompt");
  });

  it("pause detiene el audio y resume retoma desde la palabra actual; next/prev y stop cancelan pasos pendientes", async () => {
    const stopMock = vi.fn();
    const pending: Array<() => void> = [];
    const speakMock = vi.fn(
      () =>
        new Promise<void>((res) => {
          pending.push(res);
        }),
    );
    const flushAll = () => {
      while (pending.length > 0) pending.shift()!();
    };

    const runner = createAudioReviewRunner(WORDS, {
      pauseMs: 0,
      revealPauseMs: 0,
      speak: speakMock,
      stop: stopMock,
      wait: async () => undefined,
    });

    const pStart = runner.start();
    expect(runner.getSnapshot()).toMatchObject({ status: "playing", index: 0 });

    runner.pause();
    expect(stopMock).toHaveBeenCalledTimes(2); // 1 en start + 1 en pause
    expect(runner.getSnapshot()).toMatchObject({ status: "paused", index: 0 });
    flushAll();
    await pStart;
    // La promesa vieja quedó cancelada y NO avanzó al índice 1
    expect(runner.getSnapshot()).toMatchObject({ status: "paused", index: 0 });

    const pResume = runner.resume();
    expect(runner.getSnapshot()).toMatchObject({ status: "playing", index: 0 });

    const pNext = runner.next();
    expect(runner.getSnapshot()).toMatchObject({ status: "playing", index: 1 });

    const pPrev = runner.prev();
    expect(runner.getSnapshot()).toMatchObject({ status: "playing", index: 0 });

    runner.stop();
    expect(runner.getSnapshot()).toMatchObject({ status: "idle", index: 0, phase: "prompt" });
    flushAll();
    await Promise.all([pResume, pNext, pPrev]);
    expect(runner.getSnapshot()).toMatchObject({ status: "idle", index: 0 });
  });
});

describe("repaso en audio activo", () => {
  it("dice el significado en la lengua materna y espera la calificación antes de seguir", async () => {
    const spoken: Array<{ text: string; lang?: string }> = [];
    let release: (() => void) | null = null;
    const runner = createAudioReviewRunner(WORDS, {
      pauseMs: 0,
      revealPauseMs: 0,
      glossLanguage: "pt",
      speak: async (text, lang) => {
        spoken.push({ text, lang });
      },
      stop: () => undefined,
      wait: async () => undefined,
      awaitGrade: (word) =>
        word.key === "en:lantern"
          ? new Promise<void>((resolve) => {
              release = resolve;
            })
          : null,
    });
    const done = runner.start(0);
    await vi.waitFor(() => expect(release).not.toBeNull());
    expect(spoken.at(-1)).toEqual({ text: "farol o linterna", lang: "pt" });
    expect(spoken.some((s) => s.text === "harbor")).toBe(false);
    release!();
    await done;
    expect(spoken.some((s) => s.text === "harbor")).toBe(true);
    expect(runner.getSnapshot().status).toBe("done");
  });
});

describe("Escucha fluida (un solo motor/idioma) y filtros de sesión", () => {
  it("singleLanguageFlow mantiene un único idioma sin alternar a la glosa en otro idioma", async () => {
    const spoken: Array<{ text: string; lang?: string }> = [];
    const phases: string[] = [];
    const runner = createAudioReviewRunner(WORDS, {
      pauseMs: 0,
      revealPauseMs: 0,
      glossLanguage: "es",
      singleLanguageFlow: true,
      speak: async (text, lang) => {
        spoken.push({ text, lang });
      },
      stop: () => undefined,
      wait: async () => undefined,
      awaitGrade: () => new Promise<void>(() => undefined),
      onChange: (snap) => phases.push(`${snap.index}:${snap.phase}`),
    });

    await runner.start(0);

    // Solo habló inglés (cero alternancia a español/Piper) y no se bloqueó en awaitGrade
    expect(spoken.every((s) => s.lang === "en")).toBe(true);
    expect(spoken.map((s) => s.text)).toEqual([
      "lantern",
      "She raised the lantern against the mist.",
      "harbor",
    ]);
    // Pero sí emitió la fase reveal para mostrar el significado en pantalla
    expect(phases).toContain("0:reveal");
    expect(runner.getSnapshot().status).toBe("done");
  });

  it("singleLanguageFlow sí dice la glosa cuando el idioma del libro coincide con la lengua materna", async () => {
    const spoken: Array<{ text: string; lang?: string }> = [];
    const esWords: AudioReviewWord[] = [
      {
        key: "es:albor",
        form: "albor",
        lemma: "albor",
        meaning: "luz del amanecer",
        language: "es",
        context: "El albor iluminó los tejados.",
      },
    ];
    const runner = createAudioReviewRunner(esWords, {
      pauseMs: 0,
      revealPauseMs: 0,
      glossLanguage: "es",
      singleLanguageFlow: true,
      speak: async (text, lang) => {
        spoken.push({ text, lang });
      },
      stop: () => undefined,
      wait: async () => undefined,
    });

    await runner.start(0);
    expect(spoken.map((s) => s.text)).toEqual([
      "albor",
      "El albor iluminó los tejados.",
      "luz del amanecer",
    ]);
  });

  it("filterAudioReviewWords aplica dosis de hoy (5) y filtro por libro actual", () => {
    const mixed: AudioReviewWord[] = Array.from({ length: 8 }, (_, i) => ({
      key: `en:w${i}`,
      form: `w${i}`,
      meaning: `m${i}`,
      language: "en",
      bookHash: i < 3 ? "book-a" : "book-b",
      bookTitle: i < 3 ? "Book A" : "Book B",
    }));

    expect(filterAudioReviewWords(mixed, "dose")).toHaveLength(AUDIO_REVIEW_DAILY_DOSE);
    expect(filterAudioReviewWords(mixed, "book", { bookHash: "book-a" })).toHaveLength(3);
    expect(pickPrimaryBook(mixed)).toEqual({ bookHash: "book-b", bookTitle: "Book B" });
    expect(filterAudioReviewWords(mixed, "all")).toHaveLength(8);
  });

  it("splitSceneSentences limpia marcadores [[...]] y separa oraciones para narrar de corrido", () => {
    expect(
      splitSceneSentences("The [[lantern]] flickered. Soon the [[harbor]] fell silent!\nA soft bell rang."),
    ).toEqual([
      "The lantern flickered.",
      "Soon the harbor fell silent!",
      "A soft bell rang.",
    ]);
  });

  it("speakSceneWithSingleEngine narra todas las oraciones con un único motor neural (sin alternar Kitten↔Piper)", async () => {
    resetBestVoiceState();
    const isDownloadedSpy = vi
      .spyOn(kittenTtsEngine, "isEngineModelDownloaded")
      .mockResolvedValue(true);
    const enginesUsed: string[] = [];
    const indices: number[] = [];
    const speakLookaheadSpy = vi
      .spyOn(kittenTtsEngine, "speakSentenceWithLookahead")
      .mockImplementation(async (opts) => {
        enginesUsed.push(opts.engine ?? "kitten");
        indices.push(opts.currentIndex);
        opts.onSentenceAudioStart?.();
      });

    await speakSceneWithSingleEngine(
      "The [[lantern]] glowed. The [[harbor]] stayed calm.",
      "en",
      0.92,
    );

    expect(isDownloadedSpy).toHaveBeenCalledWith("kitten");
    expect(speakLookaheadSpy).toHaveBeenCalledTimes(2);
    expect(enginesUsed).toEqual(["kitten", "kitten"]);
    expect(indices).toEqual([0, 1]);

    isDownloadedSpy.mockRestore();
    speakLookaheadSpy.mockRestore();
  });
});
