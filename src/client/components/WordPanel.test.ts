// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WordPanel, { type ContextualMeaningResult } from "./WordPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lib/lexicon", () => ({
  lookupWord: vi.fn(async () => ({
    ok: true,
    found: true,
    entries: [
      {
        lemma: "efimero",
        pos: "adjetivo",
        zipf: 2.5,
        ipa: "eˈfimero",
        senses: [{ definition: "De corta duración.", example: null, senseOrder: 1 }],
      },
    ],
  })),
  enrichWord: vi.fn(async () => ({
    ok: true,
    found: true,
    entries: [{ lemma: "stilt", senses: [{ definition: "Fugaz, de corta duración.", example: null, senseOrder: 1 }] }],
  })),
  explainInContext: vi.fn(),
  explainInPassage: vi.fn(async () => ({
    ok: true,
    directMeaning: "Fugaz, de corta duración.",
    contextualMeaning: "Aquí «efímero» alude a la fugacidad del instante poético.",
    toneAndNuance: "Lírico y melancólico",
    catTip: "El autor emplea esta palabra para enfatizar el paso del tiempo.",
  })),
  reportSense: vi.fn(),
  reportShownSense: vi.fn(),
  lookupWordInMemory: vi.fn(() => null),
  primeLexiconMemoryCache: vi.fn(),
}));

vi.mock("../lib/idb", () => ({
  captureDbScope: vi.fn(() => ({})),
  loadSavedWord: vi.fn(async () => null),
  removeSavedWord: vi.fn(async () => null),
  loadSessionValue: vi.fn(async () => null),
  saveSessionValue: vi.fn(async () => undefined),
  saveKnowledge: vi.fn(async (input: { language: string; lemma: string; known: boolean }) => ({
    key: `${input.language}:${input.lemma}`,
    language: input.language,
    lemma: input.lemma,
    known: input.known,
    source: "declared",
    updatedAt: Date.now(),
  })),
  saveWordWithKnowledge: vi.fn(async (input: { word: Record<string, unknown>; knowledge: Record<string, unknown> }) => ({
    word: { ...input.word, key: `es:${input.word.form}`, savedAt: Date.now() },
    knowledge: { ...input.knowledge, key: `es:${input.knowledge.lemma}`, updatedAt: Date.now() },
  })),
  updateSavedWord: vi.fn(),
  fillSavedWordMeaning: vi.fn(async () => null),
  wordKey: (lang: string, form: string) => `${lang}:${form}`,
}));

vi.mock("../lib/vocab", () => ({
  pushWordsToServer: vi.fn(async () => true),
}));

vi.mock("../lib/reading-sync", () => ({
  pushKnowledgeToServer: vi.fn(async () => true),
  scheduleReadingSyncPush: vi.fn(),
  flushPendingReadingSync: vi.fn(async () => {}),
}));

vi.mock("../lib/reviews", () => ({
  recordReview: vi.fn(async () => ({})),
  recordLookupLapse: vi.fn(async () => null),
}));

vi.mock("../lib/ai-pref", () => ({
  loadAiConsent: vi.fn(async () => "yes"),
}));

vi.mock("../lib/game", () => ({
  award: vi.fn(async () => {}),
  localDayKey: vi.fn(() => "2026-10-13"),
}));

vi.mock("../lib/haptics", () => ({
  triggerHaptic: vi.fn(),
}));

vi.mock("../lib/speech", () => ({
  speakWord: vi.fn(),
}));

vi.mock("../lib/translate", () => ({
  translateParagraphResult: vi.fn(async (text: string) => ({ ok: true, translation: `[ES] ${text}` })),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const render = (node: ReactNode) => act(() => root.render(node));
// Diccionario y cadena de promesas internas necesitan varios ticks.
const flush = async (ticks = 8) => {
  await act(async () => {
    for (let i = 0; i < ticks; i++) await Promise.resolve();
  });
};
const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });

describe("WordPanel - Acciones Rápidas (Fase 4.3)", () => {
  it("renderiza botones unificados '★ Guardar en mi cuaderno' y '✓ Ya la sé'", async () => {
    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    // Esperar a que se resuelva la consulta
    await act(async () => {
      await Promise.resolve();
    });

    const knownBtn = host.querySelector<HTMLButtonElement>(".btn--quick-known");
    expect(knownBtn).not.toBeNull();
    expect(knownBtn?.textContent).toContain("Ya la sé");
    expect(knownBtn?.querySelector(".icon--check")).toBeTruthy();

    const pinBtn = host.querySelector<HTMLButtonElement>(".btn--pin-notebook");
    expect(pinBtn).not.toBeNull();
    expect(pinBtn?.textContent).toContain("Guardar en mi Herbario");
    expect(pinBtn?.querySelector(".icon--star")).toBeTruthy();
  });

  it("muestra la locución del pasaje cuando la palabra forma parte de una", async () => {
    render(
      h(WordPanel, {
        word: "anzuelo",
        context: "Al final picó el anzuelo.",
        language: "es",
        bookHash: "book123",
        phrase: { lemma: "picar el anzuelo", pos: "locución verbal", definitions: ["Caer en un engaño."] },
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    const block = host.querySelector(".phrase-hit");
    expect(block?.textContent).toContain("picar el anzuelo");
    expect(block?.textContent).toContain("Caer en un engaño.");
  });

  it("cuando la palabra ya está guardada muestra badge, Quitar y Ver en cuaderno", async () => {
    const { loadSavedWord } = await import("../lib/idb");
    vi.mocked(loadSavedWord).mockResolvedValueOnce({
      key: "es:efimero",
      form: "efimero",
      language: "es",
      savedAt: Date.now(),
      card: { state: 1, due: Date.now(), stability: 1, difficulty: 1, elapsed_days: 0, scheduled_days: 1, reps: 1, lapses: 0, last_review: Date.now() },
    });

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    const badge = host.querySelector(".word-panel-saved-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain("Guardada en tu Herbario");
    expect(badge?.querySelector(".icon--star")).toBeTruthy();

    const removeBtn = host.querySelector<HTMLButtonElement>(".btn--remove-word");
    expect(removeBtn).not.toBeNull();
    expect(removeBtn?.textContent).toContain("Quitar");

    // El atajo muerto «Ver en cuaderno» ya no se pinta: el Cuaderno se
    // abre desde el dock, no desde la ficha de una palabra.
    expect(host.querySelector(".btn--view-notebook")).toBeNull();
  });

  it("al reencontrar una palabra practicada muestra su etapa de aprendizaje", async () => {
    const { loadSavedWord } = await import("../lib/idb");
    vi.mocked(loadSavedWord).mockResolvedValueOnce({
      key: "es:efimero",
      form: "efimero",
      language: "es",
      savedAt: Date.now(),
      card: {
        state: 2,
        due: Date.now() + 86_400_000,
        stability: 30,
        difficulty: 5,
        elapsed_days: 3,
        scheduled_days: 10,
        reps: 3,
        lapses: 0,
        last_review: Date.now() - 3 * 86_400_000,
      },
    });

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    const badge = host.querySelector(".word-panel-saved-badge");
    expect(badge?.textContent?.trim()).toBe("Guardada en tu Herbario · Asentada");
    expect(badge?.querySelector(".icon--star")).toBeTruthy();
  });

  it("al tocar '✓ Ya la sé' muestra aviso de recalibración de perfil y llama a onClose", async () => {
    const onClose = vi.fn();
    const onNotice = vi.fn();

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose,
        onNotice,
        onSaved: vi.fn(),
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    const knownBtn = host.querySelector<HTMLButtonElement>(".btn--quick-known")!;
    await act(async () => {
      click(knownBtn);
    });

    expect(onNotice).toHaveBeenCalledWith("Marcada como conocida. Ajustamos tu perfil.");
    expect(host.querySelector(".word-panel-notice-toast")?.textContent).toContain(
      "Marcada como conocida. Ajustamos tu perfil.",
    );

    // Avanza el temporizador para verificar el cierre
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("«Ya la sé» ajusta theta una sola vez y en la llave viva", async () => {
    window.localStorage.clear();
    const onRecordSilentCalibration = vi.fn();

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
        onRecordSilentCalibration,
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    // La consulta de ficha sí deja su señal; el acto de declarar no la repite.
    onRecordSilentCalibration.mockClear();
    const knownBtn = host.querySelector<HTMLButtonElement>(".btn--quick-known")!;
    await act(async () => {
      click(knownBtn);
    });

    expect(onRecordSilentCalibration).not.toHaveBeenCalled();

    const { loadUserLanguageProfile } = await import("../lib/profile-models");
    expect(loadUserLanguageProfile().thetaByLang.es).toBeGreaterThan(0);
    // La llave heredada (escala 7 − zipf) ya no se escribe.
    expect(window.localStorage.getItem("lecta:user_theta:es:v1")).toBeNull();
  });

  it("al tocar '★ Fijar en mi cuaderno' guarda la palabra con prioridad y contexto", async () => {
    const onSaved = vi.fn();
    const onNotice = vi.fn();

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero en el libro.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onNotice,
        onSaved,
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    const pinBtn = host.querySelector<HTMLButtonElement>(".btn--pin-notebook")!;
    await act(async () => {
      click(pinBtn);
    });

    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        form: "efimero",
        context: "Un momento efimero en el libro.",
        priority: true,
      }),
    );
    expect(onNotice).toHaveBeenCalledWith("Guardada en tu Herbario.");
    expect(host.querySelector(".word-panel-notice-toast")?.textContent).toContain(
      "Guardada en tu Herbario.",
    );

    const { scheduleReadingSyncPush } = await import("../lib/reading-sync");
    expect(scheduleReadingSyncPush).toHaveBeenCalledWith("words");
    const { getSyncState } = await import("../lib/sync-state");
    expect(getSyncState().pendingChangesCount).toBeGreaterThan(0);
  });

  it("abre con la definición de diccionario sin llamar a la IA y ofrece '¿Qué significa aquí?'", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockClear();

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero en el libro.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await flush();

    const meaningBlock = host.querySelector(".word-panel-meaning-block");
    expect(meaningBlock).not.toBeNull();
    expect(host.querySelector(".word-panel-primary-def")?.textContent).toContain(
      "De corta duración.",
    );

    // Con diccionario disponible no hay consulta IA automática ni se
    // muestra la explicación sin pedirla.
    expect(explainInPassage).not.toHaveBeenCalled();
    expect(host.querySelector(".passage-meaning-text")).toBeNull();

    const explainPassageBtn = host.querySelector<HTMLButtonElement>(".btn--explain-passage");
    expect(explainPassageBtn).not.toBeNull();
    expect(explainPassageBtn?.textContent).toContain("¿Qué significa aquí?");

    // La palabra queda resaltada dentro de la cita.
    expect(host.querySelector(".word-card-context-quote mark")?.textContent).toBe("efimero");
  });

  it("cuenta free sin cortesía restante: muestra la nota de Lecta+ sin llamar a la IA", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockClear();

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero en el libro.",
        language: "es",
        bookHash: "book123",
        planLocked: true,
        freeAiRemaining: 0,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();

    // Sin cortesía restante no hay botón: la nota sale de inmediato.
    expect(host.querySelector(".btn--explain-passage")).toBeNull();
    expect(explainInPassage).not.toHaveBeenCalled();
    expect(host.querySelector(".plan-note")?.textContent).toContain(
      "Ya usaste tus 3 de hoy. Mañana hay más.",
    );
    // El significado del diccionario sigue a la vista.
    expect(host.textContent).toContain("De corta duración.");
  });

  it("cuenta free con cortesía: avisa cuántos usos quedan y consulta la IA", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockClear();
    render(
      h(WordPanel, {
        word: "efimero",
        context: "Cortesía: un instante efimero de gracia.",
        language: "es",
        bookHash: "bookFreeAi",
        planLocked: true,
        freeAiRemaining: 3,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();
    expect(host.textContent).toContain("Te quedan 3 usos de IA de cortesía hoy.");
    await act(async () => {
      click(host.querySelector<HTMLButtonElement>(".btn--explain-passage")!);
    });
    await flush();
    expect(explainInPassage).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".plan-note")).toBeNull();
  });

  it("un 402 del servidor también pinta la nota de Lecta+", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockResolvedValueOnce({
      ok: false,
      error: "Esta función es de Lecta+.",
      code: "LECTA_PLUS_REQUIRED",
    });

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero en el libro.",
        language: "es",
        bookHash: "book402",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();
    await act(async () => {
      click(host.querySelector<HTMLButtonElement>(".btn--explain-passage")!);
    });
    await flush();

    expect(host.querySelector(".plan-note")).not.toBeNull();
  });

  it("al tocar '¿Qué significa aquí?' muestra el matiz y el tono, sin apunte del gato", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockClear();

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero en el libro.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await flush();

    const explainPassageBtn = host.querySelector<HTMLButtonElement>(".btn--explain-passage");
    expect(explainPassageBtn).not.toBeNull();

    await act(async () => {
      click(explainPassageBtn!);
    });
    await flush();

    // La consulta envía la definición visible para pedir sólo el matiz.
    expect(explainInPassage).toHaveBeenCalledTimes(1);
    expect(explainInPassage).toHaveBeenCalledWith(
      expect.objectContaining({
        word: "efimero",
        localDefinition: "De corta duración.",
      }),
      expect.anything(),
    );

    expect(host.querySelector(".passage-meaning-text")?.textContent).toContain(
      "Aquí «efímero» alude a la fugacidad del instante poético.",
    );
    expect(host.querySelector(".word-card-tone")?.textContent).toContain(
      "Lírico y melancólico",
    );
    // El apunte del gato ya no vive en el panel.
    expect(host.querySelector(".cat-tip-text")).toBeNull();
  });

  it("sin definición de diccionario pide el significado a /api/ai/enrich, sin contexto, y la frase aparte", async () => {
    const { lookupWord, enrichWord, explainInPassage } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce({ ok: true, found: false, entries: [] });
    vi.mocked(enrichWord).mockClear();
    vi.mocked(explainInPassage).mockClear();

    render(
      h(WordPanel, {
        word: "stilt",
        context: "The high, stilt buildings rise above the muddy ground.",
        language: "en",
        bookHash: "bookEng",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await flush();

    // enrichWord, nunca con el pasaje (riesgo de envenenar el catálogo).
    expect(enrichWord).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enrichWord).mock.calls[0]![0]).toBe("stilt");
    expect(vi.mocked(enrichWord).mock.calls[0]![2]).toBeUndefined();
    expect(explainInPassage).not.toHaveBeenCalled();
    expect(host.querySelector(".word-panel-primary-def")?.textContent).toContain(
      "Fugaz, de corta duración.",
    );
    expect(host.querySelector(".word-card-ai-source")?.textContent).toContain(
      "Significado sugerido por IA",
    );

    // El matiz en la frase sigue siendo una consulta aparte, al tocar.
    await act(async () => {
      click(host.querySelector<HTMLButtonElement>(".btn--explain-passage")!);
    });
    await flush();
    expect(explainInPassage).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".passage-meaning-text")?.textContent).toContain(
      "Aquí «efímero» alude a la fugacidad del instante poético.",
    );
  });

  it("si la frase repite el significado no se pinta dos veces", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockClear();
    vi.mocked(explainInPassage).mockResolvedValueOnce({
      ok: true,
      contextualMeaning: "De corta duración.",
      toneAndNuance: "Irónico",
      catTip: "El nombre del pueblo es un guiño.",
    });

    render(
      h(WordPanel, {
        word: "efimero",
        context: "Repite: lo efimero se repite en la frase.",
        language: "es",
        bookHash: "bookRepeat",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();
    await act(async () => {
      click(host.querySelector<HTMLButtonElement>(".btn--explain-passage")!);
    });
    await flush();

    expect(host.querySelector(".passage-meaning-text")).toBeNull();
    expect(host.querySelector(".word-card-tone")?.textContent).toContain("Irónico");
  });

  it("sin sesión y sin diccionario no llama a la IA y muestra el aviso de iniciar sesión", async () => {
    const { lookupWord, explainInPassage } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce({ ok: true, found: false, entries: [] });
    vi.mocked(explainInPassage).mockClear();

    render(
      h(WordPanel, {
        word: "stilt",
        context: "The high, stilt buildings rise above the muddy ground.",
        language: "en",
        bookHash: "bookEng",
        canExplain: false,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await flush();

    expect(explainInPassage).not.toHaveBeenCalled();
    const fallbacks = [...host.querySelectorAll(".word-card-context-fallback")].map(
      (el) => el.textContent,
    );
    expect(
      fallbacks.some((t) => t?.includes("Inicia sesión para que la IA la explique")),
    ).toBe(true);
    expect(
      fallbacks.some((t) => t?.includes("Inicia sesión para explicar frases con IA")),
    ).toBe(true);
    expect(host.querySelector(".btn--explain-passage")).toBeNull();
  });

  it("un error de la IA muestra aviso y 'Reintentar' vuelve a consultar", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    vi.mocked(explainInPassage).mockClear();
    vi.mocked(explainInPassage).mockResolvedValueOnce({
      ok: false,
      error: "Llegaste al límite de explicaciones por hora. Intenta más tarde.",
    });

    render(
      h(WordPanel, {
        word: "efimero",
        context: "La gloria efimera pasa y no regresa.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await flush();

    const explainPassageBtn = host.querySelector<HTMLButtonElement>(".btn--explain-passage")!;
    await act(async () => {
      click(explainPassageBtn);
    });
    await flush();

    expect(host.querySelector(".word-card-context-fallback")?.textContent).toContain(
      "Llegaste al límite de explicaciones por hora",
    );
    const retryBtn = host.querySelector<HTMLButtonElement>(".btn--explain-passage")!;
    expect(retryBtn.textContent).toContain("Reintentar");

    await act(async () => {
      click(retryBtn);
    });
    await flush();

    expect(explainInPassage).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".passage-meaning-text")?.textContent).toContain(
      "Aquí «efímero» alude a la fugacidad del instante poético.",
    );
  });

  it("al guardar sin diccionario el cuaderno recibe el significado, no el matiz", async () => {
    const { lookupWord } = await import("../lib/lexicon");
    const { saveWordWithKnowledge } = await import("../lib/idb");
    vi.mocked(lookupWord).mockResolvedValueOnce({ ok: true, found: false, entries: [] });
    vi.mocked(saveWordWithKnowledge).mockClear();

    render(
      h(WordPanel, {
        word: "stilt",
        context: "The high, stilt buildings rise above the muddy ground.",
        language: "en",
        bookHash: "bookEng",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await flush();

    const saveBtn = host.querySelector<HTMLButtonElement>(".btn--pin-notebook")!;
    await act(async () => {
      click(saveBtn);
    });
    await flush();

    expect(saveWordWithKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        word: expect.objectContaining({
          meaning: "Fugaz, de corta duración.",
        }),
      }),
      expect.anything(),
    );
  });

  it("guardar desde la ficha suma el evento «saved» con el zipf de la palabra", async () => {
    const { award } = await import("../lib/game");
    vi.mocked(award).mockClear();

    render(
      h(WordPanel, {
        word: "perenne",
        context: "Un verde perenne.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
        zipfFor: () => 2.4,
      }),
    );
    await flush();

    await act(async () => {
      click(host.querySelector<HTMLButtonElement>(".btn--pin-notebook")!);
    });
    await flush();

    expect(award).toHaveBeenCalledWith(
      { kind: "saved", zipf: 2.4 },
      expect.anything(),
      expect.objectContaining({ id: expect.stringMatching(/^saved:es:perenne:/) }),
    );
  });

  it("renderiza la cabecera responsiva de 2 filas con botón × fijo en la fila superior", async () => {
    const onClose = vi.fn();
    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose,
        onSaved: vi.fn(),
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    const header = host.querySelector(".word-panel__header");
    expect(header).not.toBeNull();

    const topRow = header?.querySelector(".word-panel__top-row");
    expect(topRow).not.toBeNull();
    expect(topRow?.querySelector(".word-panel__word")?.textContent).toBe("efimero");
    expect(topRow?.querySelector(".word-panel__audio-btn")).not.toBeNull();

    const closeBtn = topRow?.querySelector<HTMLButtonElement>(".word-panel__close-btn");
    expect(closeBtn).not.toBeNull();
    await act(async () => {
      click(closeBtn!);
    });
    expect(onClose).toHaveBeenCalled();

    const statusRow = header?.querySelector(".word-panel__status-row");
    expect(statusRow).not.toBeNull();
    expect(statusRow?.querySelector(".word-panel__save-cta")).not.toBeNull();
  });

  it("para palabras en inglés, envía nativeLanguage a explainInPassage y pronuncia con voz en inglés", async () => {
    const { explainInPassage } = await import("../lib/lexicon");
    const { speakWord } = await import("../lib/speech");

    render(
      h(WordPanel, {
        word: "wander",
        language: "en",
        context: "He began to wander across the fields.",
        bookHash: "bookEng",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Probar pronunciación
    const audioBtn = host.querySelector<HTMLButtonElement>(".btn--pronounce");
    expect(audioBtn).not.toBeNull();
    await act(async () => {
      click(audioBtn!);
    });
    expect(speakWord).toHaveBeenCalledWith("wander", "en");

    // El botón de explicación en frase está accesible directamente sin submenús
    const explainBtn = host.querySelector<HTMLButtonElement>(".btn--explain-passage");
    expect(explainBtn).not.toBeNull();
    await act(async () => {
      click(explainBtn!);
    });
    await flush();

    expect(explainInPassage).toHaveBeenCalledWith(
      expect.objectContaining({
        word: "wander",
        language: "en",
        nativeLanguage: "es",
      }),
      expect.anything(),
    );
  });

  it("responde a atajos de teclado rápidos 'p' (pronunciar), 'g' (guardar/fijar) y 's' (ya la sé)", async () => {
    const { speakWord } = await import("../lib/speech");
    const { saveKnowledge } = await import("../lib/idb");
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      h(WordPanel, {
        word: "efimero",
        language: "es",
        context: "El destello fue efímero pero intenso.",
        bookHash: "book123",
        onClose,
        onSaved,
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    // 1. Probar atajo 'p'
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
    });
    expect(speakWord).toHaveBeenCalledWith("efimero", "es");

    // 2. Con modificador no es atajo: Cmd+S no declara nada
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true }));
    });
    expect(saveKnowledge).not.toHaveBeenCalled();

    // 3. Probar atajo 's' (marcar como conocida)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
    });
    expect(saveKnowledge).toHaveBeenCalled();
    // Una declaración queda en el historial pero no paga XP.
    const { recordReview } = await import("../lib/reviews");
    expect(recordReview).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "declared", rating: "known" }),
      expect.anything(),
      { award: false },
    );
  });

  it("atajo 'g' guarda y después 's' ya no declara conocida la palabra guardada", async () => {
    const { saveWordWithKnowledge, saveKnowledge } = await import("../lib/idb");
    const onSaved = vi.fn();
    render(
      h(WordPanel, {
        word: "efimero",
        language: "es",
        context: "El destello fue efímero pero intenso.",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "g", bubbles: true }));
    });
    expect(saveWordWithKnowledge).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalled();
    vi.mocked(saveKnowledge).mockClear();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
    });
    expect(saveKnowledge).not.toHaveBeenCalled();
  });

  it("dispara automáticamente la consulta de IA cuando la palabra no está en catálogo (OBJ-03)", async () => {
    const { lookupWord, explainInPassage } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce({
      ok: true,
      found: false,
      entries: [],
    });


    render(
      h(WordPanel, {
        word: "desconocida",
        language: "es",
        context: "Una palabra desconocida en la lectura.",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Consulta automática del significado por /api/ai/enrich, sin el pasaje.
    const { enrichWord } = await import("../lib/lexicon");
    expect(enrichWord).toHaveBeenCalledWith(
      "desconocida",
      "es",
      undefined,
      expect.anything(),
      expect.anything(),
    );
    expect(explainInPassage).not.toHaveBeenCalled();

    // El significado de la IA queda en el bloque de Significado; la
    // explicación de la frase sigue esperando al toque del lector.
    expect(host.querySelector(".word-panel-primary-def")?.textContent).toContain(
      "Fugaz, de corta duración.",
    );
    expect(host.querySelector(".passage-meaning-text")).toBeNull();
  });

  describe("WordPanel - Tarjeta Única Track 4", () => {
    it("muestra inmediatamente significado local y sinónimos a 0 ms", async () => {
      const lookupLocalLexicon = vi.fn(async (w: string) => ({
        lemma: w,
        partOfSpeech: "sustantivo",
        shortDefinition: "Definición instantánea local.",
        synonyms: ["sin1", "sin2"],
      }));
      const onRecordSilentCalibration = vi.fn();

      render(
        h(WordPanel, {
          word: "alborada",
          sentenceContext: "Despertaron con la suave alborada.",
          bookLanguage: "es",
          lookupLocalLexicon,
          fetchContextualMeaning: vi.fn(),
          onSpeakWord: vi.fn(),
          onSaveToNotebook: vi.fn(),
          onRecordSilentCalibration,
          onClose: vi.fn(),
        }),
      );

      // Calibración silenciosa registrada en 'lookup'
      expect(onRecordSilentCalibration).toHaveBeenCalledWith("alborada", "lookup", "es", undefined);

      await act(async () => {
        await Promise.resolve();
      });

      expect(host.querySelector(".word-card-short-def")?.textContent).toContain(
        "Definición instantánea local.",
      );
      expect(host.querySelector(".word-card-pos")?.textContent).toContain("sustantivo");
      const synonyms = [...host.querySelectorAll(".word-synonym-pill")].map((el) => el.textContent);
      expect(synonyms).toEqual(["sin1", "sin2"]);
    });

    it("no pinta familia léxica sin validar cuando el pack no la confirma", async () => {
      const lexicon = await import("../lib/lexicon");
      vi.mocked(lexicon.lookupWordInMemory).mockReturnValueOnce({
        ok: true,
        found: true,
        entries: [
          {
            lemma: "hermoso",
            pos: "adjetivo",
            zipf: 3,
            ipa: null,
            senses: [{ definition: "Bello.", example: null, senseOrder: 1 }],
          },
        ],
      } as never);

      render(
        h(WordPanel, {
          word: "hermoso",
          sentenceContext: "Un paisaje hermoso.",
          bookLanguage: "es",
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      await flush(20);

      expect(host.querySelector(".word-card-short-def")).not.toBeNull();
      expect(host.querySelector(".word-synonym-pill")).toBeNull();
    });

    it("si se guarda antes de que llegue la IA, completa el significado con fillSavedWordMeaning", async () => {
      const { fillSavedWordMeaning } = await import("../lib/idb");
      const { scheduleReadingSyncPush } = await import("../lib/reading-sync");
      vi.mocked(fillSavedWordMeaning).mockClear();
      vi.mocked(fillSavedWordMeaning).mockResolvedValueOnce({
        key: "es:zozobra",
        form: "zozobra",
        language: "es",
        meaning: "Ilusión imposible.",
        savedAt: 1,
      });
      const { enrichWord } = await import("../lib/lexicon");
      let resolveContextual: (res: ContextualMeaningResult) => void = () => {};
      vi.mocked(enrichWord).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveContextual = (res) =>
              resolve({
                ok: true,
                found: true,
                entries: [{ lemma: "zozobra", senses: [{ definition: res.inPassageMeaning }] }],
              } as never);
          }),
      );

      render(
        h(WordPanel, {
          word: "zozobra",
          sentenceContext: "La zozobra del barco inquietó a todos.",
          bookLanguage: "es",
          lookupLocalLexicon: vi.fn(async () => null),
          onSpeakWord: vi.fn(),
          onSaveToNotebook: vi.fn(),
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      await flush();

      await act(async () => {
        click(host.querySelector<HTMLButtonElement>(".word-card-save-btn")!);
      });
      await flush();
      expect(fillSavedWordMeaning).not.toHaveBeenCalled();

      await act(async () => {
        resolveContextual({ inPassageMeaning: "Ilusión imposible." });
      });
      await flush(16);

      expect(fillSavedWordMeaning).toHaveBeenCalledTimes(1);
      expect(fillSavedWordMeaning).toHaveBeenCalledWith(
        "es:zozobra",
        undefined,
        expect.objectContaining({ meaning: "Ilusión imposible." }),
        expect.anything(),
      );
      expect(scheduleReadingSyncPush).toHaveBeenCalledWith("words");
    });

    it("«Ver más» no aparece con sólo acciones de pasaje y sinónimos, y la familia se pinta una vez", async () => {
      render(
        h(WordPanel, {
          word: "alborada",
          sentenceContext: "Despertaron con la suave alborada.",
          bookLanguage: "es",
          passageActions: { onQuoteCard: vi.fn(), onAsk: vi.fn(), onDeepRead: vi.fn() },
          lookupLocalLexicon: vi.fn(async (w: string) => ({
            lemma: w,
            shortDefinition: "Amanecer.",
            synonyms: ["sin1", "sin2"],
          })),
          fetchContextualMeaning: vi.fn(async () => ({ inPassageMeaning: "Amanecer.", toneOrNuance: "Lírico" })),
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      await flush();
      await act(async () => {
        click(host.querySelector<HTMLButtonElement>(".btn--explain-passage")!);
      });
      await flush();

      expect(host.querySelector(".btn--expand-all")).toBeNull();
      expect(host.querySelectorAll(".word-synonym-pill").length).toBe(2);
      expect(host.querySelector(".lexical-chip")).toBeNull();
      expect(host.querySelector(".word-panel__known-btn")).not.toBeNull();
    });

    it("muestra «forma de lema» clicable cuando la forma consultada no es el lema", async () => {
      const onSelectWord = vi.fn();
      render(
        h(WordPanel, {
          word: "caminaba",
          sentenceContext: "Caminaba despacio por la orilla.",
          bookLanguage: "es",
          onSelectWord,
          lookupLocalLexicon: vi.fn(async () => ({
            lemma: "caminar",
            shortDefinition: "Andar.",
            synonyms: [],
          })),
          fetchContextualMeaning: vi.fn(),
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      await flush();

      const note = host.querySelector(".word-panel__lemma-note");
      expect(note?.textContent).toContain("forma de");
      const link = host.querySelector<HTMLButtonElement>(".word-panel__lemma-link")!;
      expect(link.textContent).toBe("«caminar»");
      await act(async () => {
        click(link);
      });
      expect(onSelectWord).toHaveBeenCalledWith("caminar");
    });

    it("pinta las acepciones extra en «Otras acepciones (n)»", async () => {
      render(
        h(WordPanel, {
          word: "banco",
          sentenceContext: "Se sentó en el banco del parque.",
          bookLanguage: "es",
          lookupLocalLexicon: vi.fn(async (w: string) => ({
            lemma: w,
            shortDefinition: "Asiento alargado.",
            synonyms: [],
            senses: ["Asiento alargado.", "Entidad financiera.", "Conjunto de peces."],
          })),
          fetchContextualMeaning: vi.fn(),
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      await flush();

      const details = host.querySelector(".word-card-more-senses");
      expect(details?.tagName).toBe("DETAILS");
      expect(details?.querySelector("summary")?.textContent).toBe("Otras acepciones (2)");
      expect([...details!.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
        "Entidad financiera.",
        "Conjunto de peces.",
      ]);
    });

    it("la pulsación larga del altavoz llama onSpeakWord con rate 0.6", async () => {
      const onSpeakWord = vi.fn();
      render(
        h(WordPanel, {
          word: "alborada",
          sentenceContext: "Despertaron con la suave alborada.",
          bookLanguage: "es",
          lookupLocalLexicon: vi.fn(async () => null),
          fetchContextualMeaning: vi.fn(),
          onSpeakWord,
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      await flush();

      const btn = host.querySelector<HTMLButtonElement>(".btn--pronounce")!;
      act(() => {
        btn.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(onSpeakWord).toHaveBeenCalledWith("alborada", "es", 0.6);
    });

    it("resuelve el significado con /api/ai/enrich y el matiz se pide aparte al tocar", async () => {
      const { enrichWord, explainInPassage } = await import("../lib/lexicon");
      vi.mocked(explainInPassage).mockClear();
      let resolveContextual: (res: ContextualMeaningResult) => void = () => {};
      vi.mocked(enrichWord).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveContextual = (res) =>
              resolve({
                ok: true,
                found: true,
                entries: [{ lemma: "quimera", senses: [{ definition: res.inPassageMeaning }] }],
              } as never);
          }),
      );

      render(
        h(WordPanel, {
          word: "quimera",
          sentenceContext: "Su sueño de volar era una quimera inalcanzable.",
          bookLanguage: "es",
          lookupLocalLexicon: vi.fn(async () => null),
          onSpeakWord: vi.fn(),
          onSaveToNotebook: vi.fn(),
          onRecordSilentCalibration: vi.fn(),
          onClose: vi.fn(),
        }),
      );

      await act(async () => {
        await Promise.resolve();
      });

      // Mientras carga muestra skeleton
      expect(host.querySelector(".word-card-context-skeleton")).not.toBeNull();

      // Se resuelve la IA contextual: sin definición de diccionario el
      // texto cubre el bloque de Significado.
      await act(async () => {
        resolveContextual({
          inPassageMeaning: "Aquí significa una ilusión irrealizable.",
          toneOrNuance: "Melancólico",
        });
        for (let i = 0; i < 4; i++) await Promise.resolve();
      });

      expect(host.querySelector(".word-panel-primary-def")?.textContent).toContain(
        "Aquí significa una ilusión irrealizable.",
      );

      // El matiz no se consultó solo: el botón lo pide aparte.
      expect(explainInPassage).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLButtonElement>(".btn--explain-passage")).not.toBeNull();
    });

    it("al guardar en 1 toque notifica a onSaveToNotebook y a onRecordSilentCalibration con 'save'", async () => {
      const onSaveToNotebook = vi.fn(async () => {});
      const onRecordSilentCalibration = vi.fn();
      const lookupLocalLexicon = vi.fn(async (w: string) => ({
        lemma: w,
        shortDefinition: "Definición corta",
        synonyms: [],
      }));

      render(
        h(WordPanel, {
          word: "quimera",
          sentenceContext: "Su sueño de volar era una quimera inalcanzable.",
          bookLanguage: "es",
          lookupLocalLexicon,
          fetchContextualMeaning: vi.fn(async () => ({
            inPassageMeaning: "Ilusión imposible.",
          })),
          onSpeakWord: vi.fn(),
          onSaveToNotebook,
          onRecordSilentCalibration,
          onClose: vi.fn(),
        }),
      );

      await act(async () => {
        await Promise.resolve();
      });

      const saveBtn = host.querySelector<HTMLButtonElement>(".word-card-save-btn")!;
      await act(async () => {
        click(saveBtn);
      });

      expect(onRecordSilentCalibration).toHaveBeenCalledWith("quimera", "save", "es", undefined);
      expect(onSaveToNotebook).toHaveBeenCalledWith(
        expect.objectContaining({
          word: "quimera",
          sentenceContext: "Su sueño de volar era una quimera inalcanzable.",
        }),
      );
    });
  });

  describe("WordPanel - Memoria de Personajes y Cero Spoilers (Track 8 · Fase 2)", () => {
    it("conmuta automáticamente a la tarjeta de personaje si es nombre propio y muestra anclas sin spoilers", async () => {
      const onSelectWord = vi.fn();
      const sections = [
        {
          createDocument: async () =>
            new DOMParser().parseFromString(
              "<body><p>Edmond Dantès llegó al puerto de Marsella con Mercédès.</p></body>",
              "text/html",
            ),
        },
        {
          createDocument: async () =>
            new DOMParser().parseFromString(
              "<body><p>Dantès fue arrestado durante el banquete.</p></body>",
              "text/html",
            ),
        },
        {
          createDocument: async () =>
            new DOMParser().parseFromString(
              "<body><p>SPOILER FATAL: Dantès escapa del Castillo de If.</p></body>",
              "text/html",
            ),
        },
      ];

      const toc = [
        { index: 0, label: "Capítulo I: Marsella" },
        { index: 1, label: "Capítulo II: El Banquete" },
        { index: 2, label: "Capítulo III: El Castillo de If (Futuro)" },
      ];

      render(
        h(WordPanel, {
          word: "Dantès",
          sentenceContext: "Entonces Dantès miró a su alrededor con asombro.",
          language: "es",
          sections,
          toc,
          currentSectionIndex: 1,
          currentChapterTitle: "Capítulo II: El Banquete",
          onSelectWord,
          initialViewMode: "character",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );

      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        await Promise.resolve();
      });

      // 1. Debe haber conmutado automáticamente al modo personaje
      const memoryCard = host.querySelector(".character-memory-card");
      expect(memoryCard).not.toBeNull();
      expect(memoryCard?.textContent).toContain("Memoria del libro · Sin spoilers hasta tu página");

      // 2. Insignia de seguridad estricta Cero Spoilers
      const securityBadge = host.querySelector(".character-security-badge");
      expect(securityBadge).not.toBeNull();
      expect(securityBadge?.textContent).toContain("Hasta el Capítulo II: El Banquete (Cero Spoilers)");

      // 3. Primera aparición (Capítulo I)
      const firstMention = host.querySelector(".character-first-mention");
      expect(firstMention).not.toBeNull();
      expect(firstMention?.textContent).toContain("Primera vez que apareció (Capítulo I: Marsella)");
      expect(firstMention?.textContent).toContain("Edmond Dantès llegó al puerto de Marsella");

      // 4. Última vez visto antes de aquí (Capítulo II)
      const recentMention = host.querySelector(".character-recent-mention");
      expect(recentMention).not.toBeNull();
      expect(recentMention?.textContent).toContain("Última vez visto antes de aquí (Capítulo II: El Banquete)");
      expect(recentMention?.textContent).toContain("Dantès fue arrestado durante el banquete");

      // 5. Garantía matemática Cero Spoilers: el capítulo 3 no existe en la ficha
      expect(host.textContent).not.toContain("Castillo de If");

      // 6. Relación en escena: píldoras de personajes que co-ocurren (Mercédès)
      const companionPills = [...host.querySelectorAll<HTMLButtonElement>(".character-companion-pill")];
      const mercedesPill = companionPills.find((p) => p.textContent === "Mercédès");
      expect(mercedesPill).toBeDefined();

      // Al pulsar en el personaje relacionado, invoca onSelectWord
      await act(async () => {
        click(mercedesPill!);
      });
      expect(onSelectWord).toHaveBeenCalledWith("Mercédès");
    });

    it("permite conmutar manualmente entre vista de Personaje y Diccionario con 1 toque", async () => {
      render(
        h(WordPanel, {
          word: "Dantès",
          sentenceContext: "Entonces Dantès miró al mar.",
          language: "es",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );

      await act(async () => {
        await Promise.resolve();
      });

      // Localizar botones del conmutador de modo
      const modeButtons = host.querySelectorAll<HTMLButtonElement>(".btn--mode-toggle");
      expect(modeButtons.length).toBe(2);

      const dictBtn = [...modeButtons].find((b) => b.textContent?.includes("Diccionario"))!;
      const charBtn = [...modeButtons].find((b) => b.textContent?.includes("Personaje"))!;

      // Conmutar a Diccionario
      await act(async () => {
        click(dictBtn);
      });
      expect(host.querySelector(".word-panel-meaning-block")).not.toBeNull();
      expect(host.querySelector(".character-memory-card")).toBeNull();

      // Conmutar de vuelta a Personaje
      await act(async () => {
        click(charBtn);
      });
      expect(host.querySelector(".character-memory-card")).not.toBeNull();
      expect(host.querySelector(".word-panel-meaning-block")).toBeNull();
    });

    it("en libros L2 ofrece botón de traducción de citas al idioma materno", async () => {
      const { translateParagraphResult } = await import("../lib/translate");

      const sections = [
        {
          createDocument: async () =>
            new DOMParser().parseFromString(
              "<body><p>Dr. Watson met Sherlock Holmes in the laboratory.</p></body>",
              "text/html",
            ),
        },
      ];

      render(
        h(WordPanel, {
          word: "Watson",
          sentenceContext: "Dr. Watson stepped forward quietly.",
          language: "en",
          bookLanguage: "en",
          sections,
          currentSectionIndex: 0,
          currentChapterTitle: "Chapter 1",
          initialViewMode: "character",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );

      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        await Promise.resolve();
      });

      const translateBtn = host.querySelector<HTMLButtonElement>(".btn--translate-character-quotes");
      expect(translateBtn).not.toBeNull();
      expect(translateBtn?.textContent).toContain("Traducir citas al español");

      // Pulsar traducir citas
      await act(async () => {
        click(translateBtn!);
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(translateParagraphResult).toHaveBeenCalledWith(
        expect.stringContaining("Watson"),
        "en",
        "es",
        expect.anything(),
      );
      expect(host.querySelector(".character-first-mention")?.textContent).toContain(
        "[ES] Dr. Watson met Sherlock Holmes",
      );
    });

    it("traducir citas con 402 muestra PlanNote y no pinta la cita como traducción", async () => {
      const { translateParagraphResult } = await import("../lib/translate");
      vi.mocked(translateParagraphResult)
        .mockResolvedValueOnce({ ok: false, reason: "plan" })
        .mockResolvedValueOnce({ ok: false, reason: "plan" });
      const sections = [
        {
          createDocument: async () =>
            new DOMParser().parseFromString(
              "<body><p>Dr. Watson met Sherlock Holmes in the laboratory.</p></body>",
              "text/html",
            ),
        },
      ];
      render(
        h(WordPanel, {
          word: "Watson",
          sentenceContext: "Dr. Watson stepped forward quietly.",
          language: "en",
          bookLanguage: "en",
          sections,
          currentSectionIndex: 0,
          currentChapterTitle: "Chapter 1",
          initialViewMode: "character",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      await flush();

      await act(async () => {
        click(host.querySelector<HTMLButtonElement>(".btn--translate-character-quotes")!);
      });
      await flush();

      expect(host.querySelector(".plan-note")).not.toBeNull();
      expect(host.querySelector(".character-quote-translation")).toBeNull();
      expect(host.querySelector(".btn--translate-character-quotes")).toBeNull();
      expect(host.querySelector(".character-first-mention")?.textContent).toContain("Dr. Watson met");
    });

    it("con planLocked muestra el botón de traducir citas (también free)", async () => {
      const sections = [
        {
          createDocument: async () =>
            new DOMParser().parseFromString(
              "<body><p>Dr. Watson met Sherlock Holmes in the laboratory.</p></body>",
              "text/html",
            ),
        },
      ];
      render(
        h(WordPanel, {
          word: "Watson",
          sentenceContext: "Dr. Watson stepped forward quietly.",
          language: "en",
          bookLanguage: "en",
          planLocked: true,
          sections,
          currentSectionIndex: 0,
          currentChapterTitle: "Chapter 1",
          initialViewMode: "character",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      await flush();
      expect(host.querySelector(".character-memory-card")).not.toBeNull();
      expect(host.querySelector(".btn--translate-character-quotes")).not.toBeNull();
    });

    it("no escanea capítulos del EPUB ni muestra pestaña Personaje al consultar una palabra común en minúscula", async () => {
      const createDocSpy = vi.fn(async () =>
        new DOMParser().parseFromString(
          "<body><p>Un momento efimero de lectura.</p></body>",
          "text/html",
        ),
      );
      const sections = [{ createDocument: createDocSpy }];

      render(
        h(WordPanel, {
          word: "efimero",
          sentenceContext: "Un momento efimero de lectura.",
          language: "es",
          sections,
          currentSectionIndex: 0,
          currentChapterTitle: "Capítulo 1",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );

      await flush();

      expect(createDocSpy).not.toHaveBeenCalled();
      expect(host.querySelector(".word-panel-mode-switcher")).toBeNull();
      expect(host.querySelector(".character-memory-card")).toBeNull();
    });
  });
  describe("WordPanel - IPA y pronunciación lenta (remediación)", () => {
    it("pinta el IPA bajo el término cuando el entry lo trae", async () => {
      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un momento efimero.",
          language: "es",
          bookHash: "book123",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      await flush();
      const ipa = host.querySelector(".word-panel__ipa");
      expect(ipa).not.toBeNull();
      expect(ipa?.textContent).toContain("eˈfimero");
    });

    it("no pinta IPA cuando el entry no lo trae", async () => {
      const { lookupWord } = await import("../lib/lexicon");
      vi.mocked(lookupWord).mockResolvedValueOnce({
        ok: true,
        found: true,
        entries: [
          {
            entryId: null,
            lemma: "efimero",
            pos: "adjetivo",
            freqRank: null,
            zipf: 2.5,
            senses: [{ definition: "De corta duración.", example: null, senseOrder: 1 }],
          },
        ],
      });

      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un momento efimero.",
          language: "es",
          bookHash: "book123",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      await flush();
      expect(host.querySelector(".word-panel__ipa")).toBeNull();
    });

    it("long-press del altavoz dispara speakWord con rate 0.6", async () => {
      const { speakWord } = await import("../lib/speech");
      vi.mocked(speakWord).mockClear();

      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un momento efimero.",
          language: "es",
          bookHash: "book123",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      await flush();

      const audioBtn = host.querySelector<HTMLButtonElement>(".btn--pronounce")!;
      await act(async () => {
        audioBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      await flush();

      expect(speakWord).toHaveBeenCalledWith("efimero", "es", 0.6);
    });

    it("click normal del altavoz dispara speakWord con rate por defecto", async () => {
      const { speakWord } = await import("../lib/speech");
      vi.mocked(speakWord).mockClear();

      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un momento efimero.",
          language: "es",
          bookHash: "book123",
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      await flush();

      const audioBtn = host.querySelector<HTMLButtonElement>(".btn--pronounce")!;
      await act(async () => {
        click(audioBtn);
      });
      await flush();

      expect(speakWord).toHaveBeenCalledWith("efimero", "es");
    });
  });

});

describe("WordPanel - ejemplo y reporte de acepción", () => {
  const entry = (example: string | null) => ({
    ok: true as const,
    found: true,
    entries: [
      {
        entryId: "123",
        lemma: "efimero",
        pos: "adjetivo",
        zipf: 2.5,
        freqRank: null,
        senses: [
          { definition: "De corta duración.", example, senseOrder: 1 },
          { definition: "Que dura un día.", example: "Una flor efímera.", senseOrder: 2 },
        ],
      },
    ],
  });
  const open = async (props: Record<string, unknown> = {}) => {
    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "bookrep",
        onClose: vi.fn(),
        onSaved: vi.fn(),
        ...props,
      }),
    );
    await flush();
  };
  const reveal = async () => {
    await act(async () => {
      click(host.querySelector<HTMLButtonElement>(".btn--explain-passage")!);
    });
    await flush();
  };

  it("pinta el ejemplo de la acepción mostrada y de las extra", async () => {
    const { lookupWord } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce(entry("Fue un placer efímero.") as never);
    await open();
    const ex = [...host.querySelectorAll(".word-card-sense-example")].map((e) => e.textContent);
    expect(ex).toEqual(["Fue un placer efímero.", "Una flor efímera."]);
  });

  it("no repite el ejemplo si coincide con la frase del libro", async () => {
    const { lookupWord } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce(entry("un  momento Efimero.") as never);
    await open();
    const ex = [...host.querySelectorAll(".word-card-sense-example")].map((e) => e.textContent);
    expect(ex).toEqual(["Una flor efímera."]);
  });

  it("el botón reporta con los ids reales y se deshabilita con aviso amable", async () => {
    const { lookupWord, reportShownSense } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce(entry(null) as never);
    vi.mocked(reportShownSense).mockResolvedValueOnce({ ok: true });
    await open();
    await reveal();
    const btn = host.querySelector<HTMLButtonElement>(".word-card-report-btn")!;
    expect(btn.textContent).toBe("Esta acepción no corresponde");
    await act(async () => {
      click(btn);
    });
    await flush();
    expect(vi.mocked(reportShownSense).mock.calls.at(-1)?.[0]).toMatchObject({
      entryId: "123",
      senseOrder: 1,
    });
    expect(host.querySelector(".word-card-report-note")?.textContent).toBe("Gracias, la revisaremos.");
    expect(btn.disabled).toBe(true);
  });

  it("si no se puede reportar muestra aviso amable y deja reintentar", async () => {
    const { lookupWord, reportShownSense } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce(entry(null) as never);
    vi.mocked(reportShownSense).mockResolvedValueOnce({ ok: false, error: "No pudimos reportarla ahora." });
    await open();
    await reveal();
    const btn = host.querySelector<HTMLButtonElement>(".word-card-report-btn")!;
    await act(async () => {
      click(btn);
    });
    await flush();
    expect(host.querySelector(".word-card-report-note")?.textContent).toBe("No pudimos reportarla ahora.");
    expect(btn.disabled).toBe(false);
  });

  it("sin sesión no aparece el botón", async () => {
    const { lookupWord } = await import("../lib/lexicon");
    vi.mocked(lookupWord).mockResolvedValueOnce(entry(null) as never);
    await open({ canExplain: false });
    expect(host.querySelector(".word-card-report-btn")).toBeNull();
  });
});



describe("WordPanel - foco", () => {
  it("toma el foco al abrir y lo devuelve al cerrar", async () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un momento efimero.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();
    const card = host.querySelector(".word-unified-card");
    expect(document.activeElement).toBe(card);
    render(h("div"));
    expect(document.activeElement).toBe(opener);
  });
});

describe("WordPanel - pronunciación lenta", () => {
  const panel = (onSpeakWord: (w: string, l: "es" | "en", r?: number) => void) =>
    h(WordPanel, {
      word: "efimero",
      context: "Un momento efimero.",
      language: "es",
      bookHash: "book123",
      onClose: vi.fn(),
      onSaved: vi.fn(),
      onSpeakWord,
    });

  it("el botón «Lento» pronuncia a 0.6× sin presión larga", async () => {
    const onSpeakWord = vi.fn();
    render(panel(onSpeakWord));
    await flush();
    const slow = host.querySelector<HTMLButtonElement>('button[aria-label="Pronunciar despacio"]');
    expect(slow?.textContent).toBe("Lento");
    click(slow!);
    expect(onSpeakWord).toHaveBeenCalledWith("efimero", "es", 0.6);
  });

  it("Shift+P pronuncia despacio y P a velocidad normal", async () => {
    const onSpeakWord = vi.fn();
    render(panel(onSpeakWord));
    await flush();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", shiftKey: true }));
    });
    expect(onSpeakWord).toHaveBeenLastCalledWith("efimero", "es", 0.6);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p" }));
    });
    expect(onSpeakWord).toHaveBeenLastCalledWith("efimero", "es");
  });
});

describe("WordPanel - Quick Win A1 (matiz, acepción elegida y locución)", () => {
  it("tras revelar «¿Qué significa aquí?», Guardar persiste inPassageMeaning como meaning", async () => {
    const { saveWordWithKnowledge } = await import("../lib/idb");
    vi.mocked(saveWordWithKnowledge).mockClear();

    render(
      h(WordPanel, {
        word: "banco",
        sentenceContext: "Se sentó en el banco del parque.",
        bookLanguage: "es",
        bookHash: "book123",
        lookupLocalLexicon: vi.fn(async (w: string) => ({
          lemma: w,
          shortDefinition: "Asiento alargado.",
          synonyms: [],
          senses: ["Asiento alargado."],
        })),
        fetchContextualMeaning: vi.fn(async (): Promise<ContextualMeaningResult> => ({
          inPassageMeaning: "Asiento público en un jardín.",
          toneOrNuance: "Descriptivo",
        })),
        onRecordSilentCalibration: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    await flush();

    click(host.querySelector(".btn--explain-passage")!);
    await flush();

    click(host.querySelector(".btn--pin-notebook")!);
    await flush();

    expect(saveWordWithKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        word: expect.objectContaining({
          form: "banco",
          meaning: "Asiento público en un jardín.",
        }),
      }),
      expect.anything(),
    );
  });

  it("si ya estaba guardada, «Usar este matiz en mi Herbario» actualiza la palabra guardada", async () => {
    const { loadSavedWord, updateSavedWord } = await import("../lib/idb");
    vi.mocked(updateSavedWord).mockClear();
    vi.mocked(loadSavedWord).mockResolvedValueOnce({
      key: "es:banco",
      form: "banco",
      lemma: "banco",
      meaning: "Asiento alargado.",
      language: "es",
      savedAt: 100,
    });

    render(
      h(WordPanel, {
        word: "banco",
        sentenceContext: "Abrió una cuenta en el banco.",
        bookLanguage: "es",
        bookHash: "book123",
        fetchContextualMeaning: vi.fn(async (): Promise<ContextualMeaningResult> => ({
          inPassageMeaning: "Institución financiera en este pasaje.",
        })),
        onRecordSilentCalibration: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    await flush();

    click(host.querySelector(".btn--explain-passage")!);
    await flush();

    const applyBtn = host.querySelector<HTMLButtonElement>(".word-card-use-nuance");
    expect(applyBtn?.textContent).toBe("Usar este matiz en mi Herbario");
    click(applyBtn!);
    await flush();

    expect(updateSavedWord).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "es:banco",
        meaning: "Institución financiera en este pasaje.",
      }),
      expect.anything(),
    );
  });

  it("permite elegir una acepción de «Otras acepciones» y guardarla (con senseEntryId/senseOrder)", async () => {
    const { saveWordWithKnowledge } = await import("../lib/idb");
    vi.mocked(saveWordWithKnowledge).mockClear();

    render(
      h(WordPanel, {
        word: "banco",
        sentenceContext: "Se acercó al banco.",
        bookLanguage: "es",
        bookHash: "book123",
        lookupLocalLexicon: vi.fn(async (w: string) => ({
          lemma: w,
          shortDefinition: "Asiento alargado.",
          synonyms: [],
          senses: ["Asiento alargado.", "Entidad financiera.", "Conjunto de peces."],
          senseDetails: [
            { definition: "Asiento alargado.", example: null, entryId: "9001", senseOrder: 1 },
            { definition: "Entidad financiera.", example: null, entryId: "9001", senseOrder: 2 },
            { definition: "Conjunto de peces.", example: null, entryId: "9001", senseOrder: 3 },
          ],
        })),
        fetchContextualMeaning: vi.fn(),
        onRecordSilentCalibration: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    await flush();

    const choice = host.querySelectorAll<HTMLButtonElement>(".word-card-sense-choice")[0];
    expect(choice?.textContent).toBe("Entidad financiera.");
    click(choice!);
    await flush();
    expect(choice.getAttribute("aria-pressed")).toBe("true");

    click(host.querySelector(".btn--pin-notebook")!);
    await flush();

    expect(saveWordWithKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        word: expect.objectContaining({
          form: "banco",
          meaning: "Entidad financiera.",
          senseEntryId: "9001",
          senseOrder: 2,
        }),
      }),
      expect.anything(),
    );
  });

  it("con locución detectada, «Guardar locución» guarda phrase.lemma y su definición", async () => {
    const { saveWordWithKnowledge } = await import("../lib/idb");
    vi.mocked(saveWordWithKnowledge).mockClear();

    render(
      h(WordPanel, {
        word: "anzuelo",
        context: "Al final picó el anzuelo sin dudarlo.",
        language: "es",
        bookHash: "book123",
        phrase: {
          lemma: "picar el anzuelo",
          pos: "locución verbal",
          definitions: ["Caer en un engaño."],
        },
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();

    const savePhraseBtn = host.querySelector<HTMLButtonElement>(".phrase-hit-save-btn");
    expect(savePhraseBtn?.textContent).toBe("Guardar locución");
    click(savePhraseBtn!);
    await flush();

    expect(saveWordWithKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        word: expect.objectContaining({
          form: "picar el anzuelo",
          lemma: "picar el anzuelo",
          meaning: "Caer en un engaño.",
          pos: "locución verbal",
        }),
      }),
      expect.anything(),
    );
    expect(savePhraseBtn?.textContent).toBe("Locución guardada");
    expect(savePhraseBtn?.disabled).toBe(true);
    const { award } = await import("../lib/game");
    expect(award).toHaveBeenCalledWith(
      { kind: "saved", zipf: null },
      expect.anything(),
      expect.objectContaining({ id: expect.stringMatching(/^saved:/) }),
    );
  });

  it("recordLookupLapse justo: no castiga al montar ni al cerrar rápido ni al usar solo audio; sí tras ≥1.5 s leyendo significado o al pedir contexto", async () => {
    const { loadSavedWord } = await import("../lib/idb");
    const { recordLookupLapse } = await import("../lib/reviews");
    const savedWithReps = {
      key: "es:efimero",
      language: "es",
      form: "efimero",
      lemma: "efimero",
      meaning: "De corta duración.",
      savedAt: Date.now() - 86_400_000,
      card: {
        state: 2,
        due: new Date(Date.now() + 86_400_000),
        stability: 5,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 2,
        learning_steps: 0,
        reps: 2,
        lapses: 0,
      },
    };
    vi.mocked(loadSavedWord).mockResolvedValue(savedWithReps as never);
    vi.mocked(recordLookupLapse).mockClear();

    try {
      // 1. Al montar NO se dispara lapse inmediato; cerrar en <1.5 s tampoco.
      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un destello efimero cruzó el cielo.",
          language: "es",
          bookHash: "book123",
          isSavedInitial: true,
          onClose: vi.fn(),
        }),
      );
      await flush();
      expect(recordLookupLapse).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(recordLookupLapse).not.toHaveBeenCalled();

      // Desmontar antes de 1.5 s cancela el temporizador.
      act(() => root.unmount());
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(recordLookupLapse).not.toHaveBeenCalled();

      // 2. Si el usuario solo pulsa pronunciar, tampoco castiga tras 1.5 s.
      root = createRoot(host);
      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un destello efimero cruzó el cielo.",
          language: "es",
          bookHash: "book123",
          isSavedInitial: true,
          onClose: vi.fn(),
        }),
      );
      await flush();
      const audioBtn = host.querySelector<HTMLButtonElement>(".word-card-audio-btn")!;
      expect(audioBtn).toBeTruthy();
      click(audioBtn);
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(recordLookupLapse).not.toHaveBeenCalled();

      // 3. Si permanece ≥1.5 s en diccionario con definición lista, sí registra 1 lapse.
      act(() => root.unmount());
      root = createRoot(host);
      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un destello efimero cruzó el cielo.",
          language: "es",
          bookHash: "book123",
          isSavedInitial: true,
          onClose: vi.fn(),
        }),
      );
      await flush();
      act(() => {
        vi.advanceTimersByTime(1600);
      });
      expect(recordLookupLapse).toHaveBeenCalledTimes(1);

      // 4. Pedir «¿Qué significa aquí?» registra lapse de inmediato (y no se duplica al vencer 1.5 s).
      vi.mocked(recordLookupLapse).mockClear();
      act(() => root.unmount());
      root = createRoot(host);
      render(
        h(WordPanel, {
          word: "efimero",
          context: "Un destello efimero cruzó el cielo.",
          language: "es",
          bookHash: "book123",
          canExplain: true,
          isSavedInitial: true,
          onClose: vi.fn(),
        }),
      );
      await flush();
      const revealBtn = host.querySelector<HTMLButtonElement>(".btn--explain-passage")!;
      expect(revealBtn).toBeTruthy();
      click(revealBtn);
      await flush();
      expect(recordLookupLapse).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(recordLookupLapse).toHaveBeenCalledTimes(1);
    } finally {
      vi.mocked(loadSavedWord).mockResolvedValue(null);
    }
  });

  it("guardar con significado visible asigna presentedAt y card.due para mañana; sin significado mantiene el flujo actual", async () => {
    const { saveWordWithKnowledge } = await import("../lib/idb");
    const { lookupWord } = await import("../lib/lexicon");
    vi.mocked(saveWordWithKnowledge).mockClear();
    const baseNow = new Date("2026-12-02T12:00:00Z").getTime();
    vi.setSystemTime(baseNow);

    // Con significado visible del diccionario
    render(
      h(WordPanel, {
        word: "efimero",
        context: "Un destello efimero cruzó el cielo.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();

    const saveBtn = host.querySelector<HTMLButtonElement>(".word-card-save-btn")!;
    click(saveBtn);
    await flush();

    const withMeaningCall = vi.mocked(saveWordWithKnowledge).mock.calls[0]?.[0] as {
      word: { presentedAt?: number; card?: { due: Date } };
    };
    expect(withMeaningCall.word.presentedAt).toBe(baseNow);
    expect(withMeaningCall.word.card?.due).toBeInstanceOf(Date);
    expect(withMeaningCall.word.card?.due.getTime()).toBe(baseNow + 86_400_000);

    // Sin significado disponible: no asigna presentedAt ni card
    const { enrichWord } = await import("../lib/lexicon");
    vi.mocked(saveWordWithKnowledge).mockClear();
    vi.mocked(lookupWord).mockResolvedValueOnce({
      ok: true,
      found: false,
      entries: [],
    } as never);
    vi.mocked(enrichWord).mockResolvedValueOnce({
      ok: true,
      found: false,
      entries: [],
    } as never);
    act(() => root.unmount());
    root = createRoot(host);
    render(
      h(WordPanel, {
        word: "inexistente",
        context: "Una palabra inexistente aquí.",
        language: "es",
        bookHash: "book123",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    await flush();

    const saveEmptyBtn = host.querySelector<HTMLButtonElement>(".word-card-save-btn")!;
    click(saveEmptyBtn);
    await flush();

    const withoutMeaningCall = vi.mocked(saveWordWithKnowledge).mock.calls[0]?.[0] as {
      word: { presentedAt?: number; card?: unknown };
    };
    expect(withoutMeaningCall.word.presentedAt).toBeUndefined();
    expect(withoutMeaningCall.word.card).toBeUndefined();
  });
});
