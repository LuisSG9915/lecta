// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  emptyLearnExposure,
  isLearnPending,
  isWordKnownBy,
  knownKeysFor,
  learnQueue,
  parseLearnExposure,
  REVIEW_SESSION_SIZE,
  reviewQueue,
  withExposure,
} from "./learn";
import type { Card } from "./fsrs";
import type { KnownWord, SavedWord } from "./idb";

const word = (over: Partial<SavedWord> = {}): SavedWord => ({
  key: "es:casa",
  language: "es",
  form: "casa",
  lemma: "casa",
  savedAt: 1,
  updatedAt: 1,
  ...over,
});

const known = (lemma: string, over: Partial<KnownWord> = {}): KnownWord => ({
  key: `es:${lemma}`,
  language: "es",
  lemma,
  known: true,
  source: "declared",
  updatedAt: 1,
  ...over,
});

const reviewedCard = { reps: 1, stability: 3 } as Card;
const freshCard = { reps: 0, stability: 0 } as Card;

describe("parseLearnExposure", () => {
  it("acepta vacío, basura y entradas malformadas", () => {
    expect(parseLearnExposure(null)).toEqual(emptyLearnExposure());
    expect(parseLearnExposure("no json")).toEqual(emptyLearnExposure());
    const parsed = parseLearnExposure(
      JSON.stringify({
        version: 1,
        updatedAt: 5,
        seen: {
          "es:casa": { at: 1, verdict: "learn" },
          "es:mal": { at: 2, verdict: "??" },
          "es:peor": "nada",
        },
      }),
    );
    expect(parsed.seen["es:casa"]).toEqual({ at: 1, verdict: "learn" });
    expect(parsed.seen["es:mal"]).toBeUndefined();
    expect(parsed.seen["es:peor"]).toBeUndefined();
    expect(parsed.updatedAt).toBe(5);
  });

  it("una versión desconocida no se interpreta como v1", () => {
    const parsed = parseLearnExposure(
      JSON.stringify({ version: 2, seen: { "es:casa": { at: 1, verdict: "learn" } } }),
    );
    expect(parsed).toEqual(emptyLearnExposure());
  });
});

describe("withExposure", () => {
  it("registra el veredicto con sello nuevo", () => {
    const next = withExposure(emptyLearnExposure(), "es:casa", "learn", 42);
    expect(next.seen["es:casa"]).toEqual({ at: 42, verdict: "learn" });
    expect(next.updatedAt).toBe(42);
    expect(next.seen["es:casa"].verdict).toBe("learn");
  });
});

describe("learnQueue", () => {
  const exposure = withExposure(emptyLearnExposure(), "es:mesa", "learn", 10);

  it("excluye expuestas, conocidas, borradas y ya repasadas", () => {
    const words = [
      word(), // elegible
      word({ key: "es:mesa", form: "mesa", lemma: "mesa" }), // ya expuesta
      word({ key: "es:silla", form: "silla", lemma: "silla" }), // conocida por lema
      word({ key: "es:gato", form: "gato", lemma: "gato", deleted: true }),
      word({ key: "es:perro", form: "perro", lemma: "perro", card: reviewedCard }),
      word({ key: "es:flor", form: "flor", lemma: "flor", card: freshCard }), // card nueva sin reps: elegible
    ];
    const queue = learnQueue(words, [known("silla")], exposure);
    expect(queue.map((w) => w.key)).toEqual(["es:casa", "es:flor"]);
  });

  it("conoce por forma aunque el lema difiera (fila sin lematizar)", () => {
    const words = [word({ key: "es:casas", form: "casas", lemma: "casa" })];
    expect(learnQueue(words, [known("casas")], emptyLearnExposure())).toHaveLength(0);
    expect(learnQueue(words, [known("casa")], emptyLearnExposure())).toHaveLength(0);
  });

  it("una lápida o un desconocido no excluye", () => {
    const words = [word()];
    expect(
      learnQueue(words, [known("casa", { deleted: true })], emptyLearnExposure()),
    ).toHaveLength(1);
    expect(
      learnQueue(words, [known("casa", { known: false })], emptyLearnExposure()),
    ).toHaveLength(1);
  });

  it("isLearnPending coincide con la cola por palabra", () => {
    const w = word();
    expect(isLearnPending(w, knownKeysFor([]), exposure)).toBe(true);
  });
});

import {
  evaluateSentenceLocally,
  evaluateSentenceWithAi,
  generateMicroStoryLocally,
  generateMicroStoryWithAi,
} from "./learn";

describe("evaluateSentenceLocally", () => {
  it("da resultado positivo cuando la oración contiene la palabra y tiene al menos 5 palabras", () => {
    const res = evaluateSentenceLocally({
      word: "perenne",
      targetSense: "Que dura siempre",
      userSentence: "El bosque tiene una vegetación perenne y frondosa.",
    });
    expect(res.ok).toBe(true);
    expect(res.isCorrect).toBe(true);
    expect(res.score).toBe(95);
    expect(res.catReaction).toBe("purring");
    expect(res.feedback).toContain("perenne");
    expect(res.offlineFallback).toBe(true);
  });

  it("reconoce el lema si la forma flexionada no coincide exactamente", () => {
    const res = evaluateSentenceLocally({
      word: "cantó",
      lemma: "cantar",
      targetSense: "Emitir sonidos melodiosos",
      userSentence: "A todos nos gusta cantar bajo la lluvia.",
    });
    expect(res.ok).toBe(true);
    expect(res.isCorrect).toBe(true);
    expect(res.score).toBe(95);
  });

  it("rechaza si la palabra u oración no la contiene", () => {
    const res = evaluateSentenceLocally({
      word: "efímero",
      targetSense: "Pasajero",
      userSentence: "El cielo azul reflejaba la luz del sol.",
    });
    expect(res.ok).toBe(true);
    expect(res.isCorrect).toBe(false);
    expect(res.score).toBe(40);
    expect(res.catReaction).toBe("curious");
    expect(res.feedback).toContain("no veo la palabra «efímero»");
  });

  it("rechaza si la oración tiene menos de 5 palabras", () => {
    const res = evaluateSentenceLocally({
      word: "efímero",
      targetSense: "Pasajero",
      userSentence: "Es muy efímero.",
    });
    expect(res.ok).toBe(true);
    expect(res.isCorrect).toBe(false);
    expect(res.score).toBe(50);
    expect(res.catReaction).toBe("curious");
    expect(res.feedback).toContain("es un poco breve");
  });
});

describe("generateMicroStoryLocally", () => {
  it("arma un mosaico honesto 100 % offline con las citas reales del libro y [[palabra]]", () => {
    const res = generateMicroStoryLocally({
      language: "en",
      bookTitle: "Treasure Island",
      words: [
        {
          word: "lantern",
          meaning: "farol",
          context: "He held up the lantern against the mist.",
        },
        {
          word: "harbor",
          meaning: "puerto",
          contexts: [{ text: "The ship slipped silently out of the harbor at dawn." }],
        },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.title).toBe("Mosaico de Treasure Island");
    expect(res.language).toBe("en");
    expect(res.isMosaic).toBe(true);
    expect(res.offlineFallback).toBe(true);
    expect(res.story).toContain("He held up the [[lantern]] against the mist.");
    expect(res.story).toContain("The ship slipped silently out of the [[harbor]] at dawn.");
    expect(res.story).not.toContain("con paso");
    expect(res.wordsUsed).toEqual(["lantern", "harbor"]);
  });

  it("sin citas guardadas evita plantillas rotas de español y respeta el idioma", () => {
    const res = generateMicroStoryLocally({
      language: "en",
      words: [{ word: "linger" }, { word: "whisper" }],
    });
    expect(res.ok).toBe(true);
    expect(res.story).toContain("[[linger]]");
    expect(res.story).toContain("[[whisper]]");
    expect(res.story).not.toContain("con paso");
    expect(res.story).toContain("From your notebook");
    expect(res.wordsUsed).toEqual(["linger", "whisper"]);
  });

  it("maneja lista vacía de palabras con elegancia", () => {
    const res = generateMicroStoryLocally({ words: [] });
    expect(res.ok).toBe(true);
    expect(res.title).toBe("Página en Blanco");
    expect(res.wordsUsed).toEqual([]);
  });

  it("maneja hasta 5 palabras correctamente", () => {
    const res = generateMicroStoryLocally({
      words: [
        { word: "viento", context: "El viento cruzaba el patio." },
        { word: "lejano", context: "Un eco lejano llamó su atención." },
        { word: "libro" },
        { word: "dorado" },
        { word: "bruma" },
        { word: "sobra" },
      ],
    });
    expect(res.wordsUsed).toHaveLength(5);
    expect(res.story).toContain("[[viento]]");
    expect(res.story).toContain("[[lejano]]");
    expect(res.story).toContain("[[libro]]");
    expect(res.story).toContain("[[dorado]]");
    expect(res.story).toContain("[[bruma]]");
    expect(res.story).not.toContain("[[sobra]]");
  });
});

describe("evaluateSentenceWithAi", () => {
  it("llama a la API con language y nativeLanguage y mapea naturalVersion", async () => {
    const mockPayload = {
      isCorrect: true,
      score: 98,
      catReaction: "purring",
      feedback: "¡Sublime uso de la palabra!",
      naturalVersion: "We lingered by the harbor until dusk.",
      improvedVersion: "We lingered by the harbor until dusk.",
    };
    let capturedBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url: unknown, init?: { body?: string }) => {
        capturedBody = JSON.parse(init?.body ?? "{}");
        return new Response(JSON.stringify(mockPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const res = await evaluateSentenceWithAi({
      word: "linger",
      targetSense: "quedarse más tiempo",
      userSentence: "We linger by the harbor until dusk.",
      language: "en",
      nativeLanguage: "es",
    });

    expect(res.ok).toBe(true);
    expect(res.isCorrect).toBe(true);
    expect(res.score).toBe(98);
    expect(res.catReaction).toBe("purring");
    expect(res.feedback).toBe("¡Sublime uso de la palabra!");
    expect(res.naturalVersion).toBe("We lingered by the harbor until dusk.");
    expect(res.offlineFallback).toBeUndefined();
    expect(capturedBody).toMatchObject({
      word: "linger",
      language: "en",
      nativeLanguage: "es",
    });
    vi.unstubAllGlobals();
  });

  it("degrada limpiamente al fallback local si la API devuelve error HTTP", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Saturado" }), {
          status: 502,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    const res = await evaluateSentenceWithAi({
      word: "efímero",
      targetSense: "Pasajero",
      userSentence: "El destello fue efímero en la noche oscura.",
    });

    expect(res.ok).toBe(true);
    expect(res.offlineFallback).toBe(true);
    expect(res.isCorrect).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("generateMicroStoryWithAi", () => {
  it("llama a la API enviando language, nativeLanguage y bookTitle", async () => {
    const mockStory = {
      title: "Lantern at Dusk",
      story: "Under the [[lantern]] by the quiet pier, the mist began to rise.",
      wordsUsed: ["lantern"],
      language: "en",
    };
    let capturedBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url: unknown, init?: { body?: string }) => {
        capturedBody = JSON.parse(init?.body ?? "{}");
        return new Response(JSON.stringify(mockStory), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const res = await generateMicroStoryWithAi({
      words: [{ word: "lantern", meaning: "farol", context: "She raised the lantern." }],
      language: "en",
      nativeLanguage: "es",
      bookTitle: "Treasure Island",
    });

    expect(res.ok).toBe(true);
    expect(res.title).toBe("Lantern at Dusk");
    expect(res.language).toBe("en");
    expect(res.story).toContain("[[lantern]]");
    expect(res.offlineFallback).toBeUndefined();
    expect(capturedBody).toMatchObject({
      language: "en",
      nativeLanguage: "es",
      bookTitle: "Treasure Island",
    });
    // Privacidad: el contexto del libro no viaja al endpoint de micro-story
    expect(JSON.stringify(capturedBody)).not.toContain("She raised the lantern");
    vi.unstubAllGlobals();
  });

  it("degrada al cuento local si la red falla", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("Network down")),
    );

    const res = await generateMicroStoryWithAi({
      words: [{ word: "perenne" }, { word: "brisa" }],
    });

    expect(res.ok).toBe(true);
    expect(res.offlineFallback).toBe(true);
    expect(res.story).toContain("[[perenne]]");
    expect(res.story).toContain("[[brisa]]");
    vi.unstubAllGlobals();
  });
});



describe("locked por 402 LECTA_PLUS_REQUIRED", () => {
  const reply = (status: number, body: unknown) =>
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
      ),
    );
  const evalInput = { word: "efímero", targetSense: "Pasajero", userSentence: "El destello fue efímero en la noche oscura." };
  const storyInput = { words: [{ word: "perenne" }, { word: "brisa" }] };

  it("evaluate: 402 -> locked true, 500 -> false, mismo resultado local", async () => {
    reply(402, { code: "LECTA_PLUS_REQUIRED" });
    const a = await evaluateSentenceWithAi(evalInput);
    reply(500, { error: "x" });
    const b = await evaluateSentenceWithAi(evalInput);
    expect(a.locked).toBe(true);
    expect(b.locked).toBe(false);
    expect(a.source).toBe("local");
    expect({ ...a, locked: undefined, source: undefined }).toEqual({
      ...evaluateSentenceLocally(evalInput),
      locked: undefined,
      source: undefined,
    });
    vi.unstubAllGlobals();
  });

  it("story: 402 -> locked true, 500 -> false, mismo resultado local", async () => {
    reply(402, { code: "LECTA_PLUS_REQUIRED" });
    const a = await generateMicroStoryWithAi(storyInput);
    reply(500, { error: "x" });
    const b = await generateMicroStoryWithAi(storyInput);
    expect(a.locked).toBe(true);
    expect(b.locked).toBe(false);
    expect(a.story).toBe(generateMicroStoryLocally(storyInput).story);
    vi.unstubAllGlobals();
  });

  it("respuesta de IA: source ai, locked false", async () => {
    reply(200, { title: "T", story: "S [[perenne]]", wordsUsed: ["perenne"] });
    const r = await generateMicroStoryWithAi(storyInput);
    expect(r.source).toBe("ai");
    expect(r.locked).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("isWordKnownBy", () => {
  it("reconoce la evidencia por lema y por forma", () => {
    const keys = knownKeysFor([known("correr")]);
    expect(isWordKnownBy(word({ form: "corrí", lemma: "correr" }), keys)).toBe(true);
    expect(isWordKnownBy(word({ form: "correr" }), keys)).toBe(true);
    expect(isWordKnownBy(word({ form: "cantar", lemma: "cantar" }), keys)).toBe(false);
  });

  it("una fila tombada no cuenta como conocida", () => {
    const keys = knownKeysFor([{ ...known("casa"), deleted: true }]);
    expect(isWordKnownBy(word({ form: "casa" }), keys)).toBe(false);
  });
});

describe("reviewQueue", () => {
  const now = new Date("2026-10-27T12:00:00Z");
  const past = new Date("2026-10-26T12:00:00Z").toISOString();
  const future = new Date("2026-10-29T12:00:00Z").toISOString();
  const reviewed = (over: Partial<SavedWord> = {}) =>
    word({ card: { reps: 2, stability: 5, due: past } as never, ...over });

  it("excluye las lápidas", () => {
    const keys = new Set<string>();
    expect(reviewQueue([reviewed({ deleted: true })], keys, emptyLearnExposure(), now)).toEqual([]);
  });

  it("excluye lo que el usuario declaró conocido por lema o por forma", () => {
    const keys = knownKeysFor([known("correr")]);
    const words = [
      reviewed({ key: "es:corrí", form: "corrí", lemma: "correr" }),
      reviewed({ key: "es:correr", form: "correr", lemma: "correr" }),
    ];
    expect(reviewQueue(words, keys, emptyLearnExposure(), now)).toEqual([]);
  });

  it("excluye la exposición con veredicto «known» aunque no haya fila de conocimiento", () => {
    const item = reviewed({ key: "es:casa", form: "casa" });
    const exposure = withExposure(emptyLearnExposure(), "es:casa", "known", 1);
    expect(reviewQueue([item], new Set(), exposure, now)).toEqual([]);
  });

  it("excluye reps 0 sin exposición: no se examina lo que no se presentó", () => {
    const item = word({ card: { reps: 0, stability: 0, due: past } as never });
    expect(reviewQueue([item], new Set(), emptyLearnExposure(), now)).toEqual([]);
  });

  it("incluye reps 0 con exposición «learn» y vencida", () => {
    const item = word({ card: { reps: 0, stability: 0, due: past } as never });
    const exposure = withExposure(emptyLearnExposure(), "es:casa", "learn", 1);
    expect(reviewQueue([item], new Set(), exposure, now).map((w) => w.key)).toEqual(["es:casa"]);
  });

  it("excluye lo que aún no vence y no inventa respaldo", () => {
    const item = reviewed({ card: { reps: 2, stability: 5, due: future } as never });
    expect(reviewQueue([item], new Set(), emptyLearnExposure(), now)).toEqual([]);
  });

  it("ordena por priority, libro activo y mayor recuperabilidad antes que las más atrasadas", () => {
    const words = [
      reviewed({ key: "es:b", form: "b", bookHash: "book-other", card: { reps: 2, stability: 5, due: past } as never }),
      reviewed({ key: "es:a", form: "a", bookHash: "book-other", card: { reps: 2, stability: 5, due: past } as never }),
      reviewed({
        key: "es:vieja",
        form: "vieja",
        bookHash: "book-other",
        card: { reps: 2, stability: 5, due: new Date("2026-10-20T12:00:00Z").toISOString() } as never,
      }),
      reviewed({
        key: "es:activo",
        form: "activo",
        bookHash: "book-active",
        card: { reps: 2, stability: 5, due: new Date("2026-10-15T12:00:00Z").toISOString() } as never,
      }),
      reviewed({ key: "es:prio", form: "prio", priority: true, bookHash: "book-other" }),
    ];
    expect(
      reviewQueue(words, new Set(), emptyLearnExposure(), now, {
        preferredBookHash: "book-active",
      }).map((w) => w.key),
    ).toEqual([
      "es:prio",
      "es:activo",
      "es:a",
      "es:b",
      "es:vieja",
    ]);
  });

  it("contrato Prioridad 2: palabra guardada con presentedAt y due mañana no entra a Aprender ni a Repasar hoy, sí mañana", () => {
    const tomorrow = new Date(now.getTime() + 86_400_000);
    const savedFromReader = word({
      key: "es:albor",
      form: "albor",
      meaning: "luz del alba",
      presentedAt: now.getTime(),
      card: { reps: 0, stability: 0, due: tomorrow } as never,
    });
    expect(isLearnPending(savedFromReader, new Set(), emptyLearnExposure())).toBe(false);
    expect(reviewQueue([savedFromReader], new Set(), emptyLearnExposure(), now)).toEqual([]);
    expect(
      reviewQueue([savedFromReader], new Set(), emptyLearnExposure(), new Date(tomorrow.getTime() + 1000)).map(
        (w) => w.key,
      ),
    ).toEqual(["es:albor"]);
  });

  it("spreadBacklogAcrossWeek mantiene la dosis de hoy y reparte el resto en 7 días sin tocar estabilidad ni reps", async () => {
    const { spreadBacklogAcrossWeek } = await import("./learn");
    const dueWords = Array.from({ length: 26 }, (_, i) =>
      reviewed({
        key: `es:w${String(i).padStart(2, "0")}`,
        form: `w${i}`,
        card: {
          reps: 3,
          stability: 8.5,
          difficulty: 4.2,
          lapses: 1,
          state: 2,
          due: new Date(past),
        } as never,
      }),
    );
    const moved = spreadBacklogAcrossWeek(dueWords, now);
    expect(moved).toHaveLength(21);
    const dayOffsets = new Set(
      moved.map((w) => Math.round((new Date(w.card!.due).getTime() - now.getTime()) / 86_400_000)),
    );
    expect(Math.min(...dayOffsets)).toBe(1);
    expect(Math.max(...dayOffsets)).toBe(7);
    expect(dayOffsets.size).toBe(7);
    for (const w of moved) {
      expect(w.card?.stability).toBe(8.5);
      expect(w.card?.difficulty).toBe(4.2);
      expect(w.card?.reps).toBe(3);
      expect(w.card?.lapses).toBe(1);
    }
  });

  it("la sesión sirve como máximo REVIEW_SESSION_SIZE palabras", () => {
    expect(REVIEW_SESSION_SIZE).toBeGreaterThan(0);
    expect(REVIEW_SESSION_SIZE).toBeLessThanOrEqual(10);
  });
});

describe("presentedAt: la ficha no se repite en otro dispositivo", () => {
  it("una palabra con sello ya no está por aprender, aunque no tenga exposición local", () => {
    const item = word({ presentedAt: 1 });
    expect(isLearnPending(item, new Set(), emptyLearnExposure())).toBe(false);
  });

  it("una palabra con sello y reps 0 entra al repaso cuando vence", () => {
    const now = new Date("2026-10-27T12:00:00Z");
    const item = word({
      presentedAt: 1,
      card: { reps: 0, stability: 0, due: "2026-10-26T12:00:00.000Z" } as never,
    });
    expect(
      reviewQueue([item], new Set(), emptyLearnExposure(), now).map((w) => w.key),
    ).toEqual(["es:casa"]);
  });

  it("un sello ausente o en cero no cambia nada", () => {
    expect(isLearnPending(word(), new Set(), emptyLearnExposure())).toBe(true);
    expect(isLearnPending(word({ presentedAt: 0 }), new Set(), emptyLearnExposure())).toBe(true);
  });
});
