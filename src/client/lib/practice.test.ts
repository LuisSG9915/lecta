// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Rating } from "./fsrs";
import {
  blankWordInContext,
  buildAdaptivePracticeQueue,
  conciseMeaning,
  EXERCISE_RATING,
  modeForWord,
  pickClozeForReview,
  pickContextEntryForReview,
  pickContextForReview,
  pickDistractors,
  pickLevelDistractors,
  ratingToCorrect,
  rescueChallenge,
  scrambleWord,
  shuffleOptions,
  shuffleStable,
  smartContextSnippet,
  buildPostChapterConsolidationQueue,
  recordModalityAttempt,
  loadPostChapterConsolidationPrefs,
  savePostChapterConsolidationPrefs,
  DEFAULT_CONSOLIDATION_PREFS,
  type EpisodicWordItem,
  type PostChapterConsolidationPrefs,
  generateMorphologicalDistractors,
  generateClozeOptions,
  muteConsolidationForBook,
  unmuteConsolidationForBook,
  disableConsolidationGlobally,
  enableConsolidationGlobally,
  isConsolidationActive,
} from "./practice";
import type { SavedWord } from "./idb";

const word = (over: Partial<SavedWord> & Pick<SavedWord, "key" | "form">): SavedWord => ({
  language: "es",
  savedAt: 0,
  ...over,
});

describe("blankWordInContext", () => {
  it("replaces the saved form with a blank", () => {
    expect(blankWordInContext("Luis leyó despacio una palabra difícil: perenne.", "perenne")).toBe(
      "Luis leyó despacio una palabra difícil: _____.",
    );
  });

  it("matches regardless of case", () => {
    expect(blankWordInContext("Perenne fue la palabra.", "perenne")).toBe(
      "_____ fue la palabra.",
    );
  });

  it("blanks every occurrence of the form", () => {
    expect(blankWordInContext("Perenne y perenne.", "perenne")).toBe("_____ y _____.");
  });

  it("does not blank a different word that contains the form", () => {
    expect(blankWordInContext("La casita era chica.", "casa")).toBeNull();
  });

  it("handles diacritics in the form", () => {
    expect(blankWordInContext("El corazón latía.", "corazón")).toBe("El _____ latía.");
  });

  it("returns null when the form is absent or input is empty", () => {
    expect(blankWordInContext("Otra oración.", "perenne")).toBeNull();
    expect(blankWordInContext("", "perenne")).toBeNull();
    expect(blankWordInContext("Texto.", "  ")).toBeNull();
  });
});

describe("smartContextSnippet", () => {
  it("keeps short context intact without trimming", () => {
    const short = "El hidalgo leyó despacio una palabra nueva.";
    const res = smartContextSnippet(short, "palabra");
    expect(res.isTrimmed).toBe(false);
    expect(res.snippet).toBe(short);
  });

  it("handles empty or null text safely", () => {
    expect(smartContextSnippet("")).toEqual({ snippet: "", isTrimmed: false });
    expect(smartContextSnippet(null)).toEqual({ snippet: "", isTrimmed: false });
    expect(smartContextSnippet("   ")).toEqual({ snippet: "", isTrimmed: false });
  });

  it("trims long context and centers around the target word", () => {
    const long =
      "En un lugar de la Mancha de cuyo nombre no quiero acordarme vivía un hidalgo que coleccionaba palabras raras como inmarcesible en sus viejos cuadernos de estudio bajo la luz tenue.";
    const res = smartContextSnippet(long, "inmarcesible", {
      maxWordsBefore: 3,
      maxWordsAfter: 3,
    });
    expect(res.isTrimmed).toBe(true);
    expect(res.snippet).toContain("inmarcesible");
    expect(res.snippet.startsWith("… ")).toBe(true);
    expect(res.snippet.endsWith(" …")).toBe(true);
  });

  it("centers around blank _____ when practicing cloze", () => {
    const long =
      "En un lugar de la Mancha de cuyo nombre no quiero acordarme vivía un hidalgo que coleccionaba palabras raras como _____ en sus viejos cuadernos de estudio bajo la luz tenue.";
    const res = smartContextSnippet(long, "_____", {
      maxWordsBefore: 2,
      maxWordsAfter: 2,
    });
    expect(res.isTrimmed).toBe(true);
    expect(res.snippet).toBe("… raras como _____ en sus …");
  });

  it("preserves trailing punctuation if next segment is a punctuation mark", () => {
    const long =
      "Muchos años después frente al pelotón de fusilamiento el coronel Aureliano Buendía había de recordar aquella tarde remota en que su padre lo llevó a conocer el hielo.";
    const res = smartContextSnippet(long, "fusilamiento", {
      maxWordsBefore: 3,
      maxWordsAfter: 2,
    });
    expect(res.isTrimmed).toBe(true);
    expect(res.snippet).toContain("fusilamiento");
  });
});

describe("pickDistractors", () => {
  const target = word({ key: "es:perenne", form: "perenne", pos: "adj" });
  const pool = [
    word({ key: "es:etéreo", form: "etéreo", pos: "adj" }),
    word({ key: "es:casa", form: "casa", pos: "noun" }),
    word({ key: "es:breve", form: "breve", pos: "adj" }),
    word({ key: "es:correr", form: "correr", pos: "verb" }),
    target,
  ];

  it("excludes the target and duplicate forms", () => {
    const dup = word({ key: "en:perenne", form: "Perenne", pos: "noun" });
    const picked = pickDistractors(target, [...pool, dup], 3);
    expect(picked.some((item) => item.key === target.key)).toBe(false);
    expect(picked.some((item) => item.form.toLowerCase() === "perenne")).toBe(false);
  });

  it("prefers same-pos words before falling back", () => {
    const picked = pickDistractors(target, pool, 3);
    // Las dos de la misma categoría (adj) van primero; la tercera es de relleno.
    expect(new Set(picked.slice(0, 2).map((item) => item.key))).toEqual(
      new Set(["es:breve", "es:etéreo"]),
    );
    expect(picked).toHaveLength(3);
  });

  it("fills with any pos when same-pos is not enough", () => {
    const picked = pickDistractors(target, pool, 4);
    expect(new Set(picked.slice(0, 2).map((item) => item.key))).toEqual(
      new Set(["es:breve", "es:etéreo"]),
    );
    expect(new Set(picked.slice(2).map((item) => item.key))).toEqual(
      new Set(["es:casa", "es:correr"]),
    );
  });

  it("gives different words different distractors instead of the same first ones", () => {
    const big = Array.from({ length: 30 }, (_, i) =>
      word({ key: `es:w${String(i).padStart(2, "0")}`, form: `w${i}`, pos: "adj" }),
    );
    const triples = new Set(
      big.slice(0, 12).map((t) =>
        pickDistractors(t, big, 3)
          .map((item) => item.key)
          .join(","),
      ),
    );
    // Con orden por key todas las tarjetas (salvo las primeras) repetían w00,w01,w02.
    expect(triples.size).toBeGreaterThan(6);
  });

  it("returns fewer than count when the pool is small", () => {
    expect(pickDistractors(target, pool, 10)).toHaveLength(4);
  });

  it("is deterministic regardless of pool order", () => {
    const reversed = [...pool].reverse();
    expect(pickDistractors(target, pool, 3).map((item) => item.key)).toEqual(
      pickDistractors(target, reversed, 3).map((item) => item.key),
    );
  });

  it("rotates distractors with the salt (reps) and keeps them for the same salt", () => {
    const big = Array.from({ length: 30 }, (_, i) =>
      word({ key: `es:w${String(i).padStart(2, "0")}`, form: `w${i}`, pos: "adj" }),
    );
    const t = big[0];
    const at = (salt: string) => pickDistractors(t, big, 3, salt).map((item) => item.key).join(",");
    expect(at("1")).toBe(at("1"));
    const variants = new Set(["0", "1", "2", "3", "4", "5"].map(at));
    expect(variants.size).toBeGreaterThan(3);
  });

  it("skips tombstones", () => {
    const dead = word({ key: "es:muestra", form: "muestra", pos: "adj", deleted: true });
    const picked = pickDistractors(target, [...pool, dead], 10);
    expect(picked.some((item) => item.key === dead.key)).toBe(false);
  });
});

describe("shuffleStable", () => {
  it("same seed gives the same order", () => {
    const items = [1, 2, 3, 4, 5, 6];
    expect(shuffleStable(items, 42)).toEqual(shuffleStable(items, 42));
  });

  it("keeps the same elements and does not mutate the input", () => {
    const items = [1, 2, 3, 4, 5, 6];
    const mixed = shuffleStable(items, 7);
    expect([...mixed].sort((a, b) => a - b)).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("varies with the seed", () => {
    const items = Array.from({ length: 10 }, (_, index) => index);
    const orders = new Set(
      Array.from({ length: 8 }, (_, seed) => shuffleStable(items, seed + 1).join(",")),
    );
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("ratingToCorrect", () => {
  it("counts only Again as a miss for the item stats", () => {
    expect(ratingToCorrect(Rating.Again)).toBe(false);
    expect(ratingToCorrect(Rating.Hard)).toBe(true);
    expect(ratingToCorrect(Rating.Good)).toBe(true);
    expect(ratingToCorrect(Rating.Easy)).toBe(true);
  });

  it("EXERCISE_RATING otorga Good a un acierto limpio, Hard con pista y Again al fallo", () => {
    expect(EXERCISE_RATING.correct).toBe(Rating.Good);
    expect(EXERCISE_RATING.withHint).toBe(Rating.Hard);
    expect(EXERCISE_RATING.wrong).toBe(Rating.Again);
  });
});

describe("modeForWord", () => {
  it("alternates cloze/choose for words with context", () => {
    const withContext = word({ key: "es:x", form: "x", context: "una x aquí" });
    expect(modeForWord(withContext, 0)).toBe("cloze");
    expect(modeForWord(withContext, 1)).toBe("choose");
    expect(modeForWord(withContext, 2)).toBe("cloze");
    expect(modeForWord(withContext, 3)).toBe("choose");
  });

  it("alternates meaning/word for words without context", () => {
    const plain = word({ key: "es:y", form: "y" });
    expect(modeForWord(plain, 0)).toBe("meaning");
    expect(modeForWord(plain, 1)).toBe("word");
    expect(modeForWord(plain, 2)).toBe("meaning");
  });

  it("never returns sense", () => {
    const withContext = word({ key: "es:x", form: "x", context: "x", senseEntryId: "3" });
    for (let index = 0; index < 8; index++) {
      expect(modeForWord(withContext, index)).not.toBe("sense");
    }
  });
});

describe("conciseMeaning", () => {
  it("keeps short definitions intact", () => {
    expect(conciseMeaning("Dicho breve y agudo.")).toBe("Dicho breve y agudo.");
  });

  it("removes parenthesis category markers and boilerplate", () => {
    expect(conciseMeaning("(Bot.) Planta herbácea vivaz de flores amarillas.")).toBe(
      "Planta herbácea vivaz de flores amarillas.",
    );
    expect(
      conciseMeaning("Dicho de una persona: Que habla con excesiva pedantería."),
    ).toBe("Que habla con excesiva pedantería.");
  });

  it("trims long text at word boundaries with ellipsis", () => {
    const long =
      "Persona que tiene por oficio recoger, seleccionar y preparar noticias para publicarlas en un periódico o difundirlas en la radio.";
    const trimmed = conciseMeaning(long, 50);
    expect(trimmed.endsWith("…")).toBe(true);
    expect(trimmed.length).toBeLessThanOrEqual(51);
  });

  it("returns empty string for empty input", () => {
    expect(conciseMeaning("")).toBe("");
  });
});

describe("scrambleWord", () => {
  it("scrambles letters and ensures result is different from original for multi-letter words", () => {
    const res = scrambleWord("palabra", 42);
    expect(res.original).toBe("palabra");
    expect(res.letters.join("")).not.toBe("PALABRA");
    expect(res.letters.sort().join("")).toBe([..."PALABRA"].sort().join(""));
  });

  it("handles single-letter word and empty string", () => {
    expect(scrambleWord("").letters).toEqual([]);
    expect(scrambleWord("a").letters).toEqual(["A"]);
  });

  it("handles words with repeated letters like aaa", () => {
    const res = scrambleWord("aaa");
    expect(res.letters).toEqual(["A", "A", "A"]);
  });

  it("works with random shuffle without seed", () => {
    const res = scrambleWord("gato");
    expect(res.letters.join("")).not.toBe("GATO");
    expect(res.letters).toHaveLength(4);
  });
});

describe("pickLevelDistractors", () => {
  it("prioritizes distractors of the same FSRS level and same POS", () => {
    const target = word({
      key: "es:perenne",
      form: "perenne",
      pos: "adjetivo",
      card: { reps: 4, stability: 12 } as never,
    });
    const sameLevelAndPos = word({
      key: "es:efimero",
      form: "efímero",
      pos: "adjetivo",
      card: { reps: 3, stability: 10 } as never,
    });
    const diffPos = word({
      key: "es:montana",
      form: "montaña",
      pos: "sustantivo",
      card: { reps: 3, stability: 11 } as never,
    });
    const diffLevel = word({
      key: "es:canto",
      form: "canto",
      pos: "sustantivo",
      card: { reps: 1, stability: 1 } as never,
    });

    const pool = [target, diffLevel, diffPos, sameLevelAndPos];
    const picked = pickLevelDistractors(target, pool, 2);
    expect(picked).toHaveLength(2);
    expect(picked[0]).toBe("efímero");
  });
});

describe("buildAdaptivePracticeQueue", () => {
  it("enruta palabras nuevas o con S < 2.5 a Nivel 1 (contextual_cloze)", () => {
    const newWord = word({
      key: "es:alondra",
      form: "alondra",
      context: "El canto de la alondra en el alba.",
    });
    const lowSWord = word({
      key: "es:susurro",
      form: "susurro",
      context: "Un suave susurro nocturno.",
      card: { reps: 1, stability: 1.8 } as never,
    });
    const pool = [
      newWord,
      lowSWord,
      word({ key: "es:brisa", form: "brisa" }),
      word({ key: "es:canto", form: "canto" }),
    ];

    const queue = buildAdaptivePracticeQueue([newWord, lowSWord], { pool });
    expect(queue).toHaveLength(2);
    expect(queue[0].level).toBe(1);
    expect(queue[0].mechanic).toBe("contextual_cloze");
    expect(queue[0].clozeSentence).toBe("El canto de la _____ en el alba.");
    expect(queue[0].distractors.length).toBeGreaterThanOrEqual(1);

    expect(queue[1].level).toBe(1);
    expect(queue[1].mechanic).toBe("contextual_cloze");
    expect(queue[1].clozeSentence).toBe("Un suave _____ nocturno.");
  });

  it("enruta palabras con 2.5 <= S < 10 a Nivel 2 usando precision_bridge (sin anagramas ni ordenación rígida)", () => {
    const w1 = word({
      key: "es:inmarcesible",
      form: "inmarcesible",
      card: { reps: 3, stability: 4.5 } as never,
      context: "Una gloria inmarcesible en la historia.",
    });
    const w2 = word({
      key: "es:efimero",
      form: "efímero",
      card: { reps: 4, stability: 7.2 } as never,
      context: "Un instante efímero pero eterno.",
    });
    const w3 = word({
      key: "es:quimera",
      form: "quimera",
      card: { reps: 3, stability: 5.0 } as never,
      context: "Persiguiendo una quimera lejana.",
    });

    const queue = buildAdaptivePracticeQueue([w1, w2, w3]);
    expect(queue[0].level).toBe(2);
    expect(queue[0].mechanic).toBe("precision_bridge");

    expect(queue[1].level).toBe(2);
    expect(queue[1].mechanic).toBe("precision_bridge");

    expect(queue[2].level).toBe(2);
    expect(queue[2].mechanic).toBe("precision_bridge");
  });

  it("enruta palabras con S >= 10 a Nivel 3 (precision_bridge offline o ai_sentence_craft con IA)", () => {
    const highS = word({
      key: "es:melancolia",
      form: "melancolía",
      card: { reps: 6, stability: 18 } as never,
      pos: "sustantivo",
      context: "La melancolía del otoño.",
    });

    // Sin IA activa → Puente de precisión offline (retira GrammarGame)
    const queueNoAi = buildAdaptivePracticeQueue([highS], { useAi: false });
    expect(queueNoAi[0].level).toBe(3);
    expect(queueNoAi[0].mechanic).toBe("precision_bridge");

    // Con IA pero sin conexión → Puente de precisión offline
    const queueOffline = buildAdaptivePracticeQueue([highS], { useAi: true, hasConnection: false });
    expect(queueOffline[0].level).toBe(3);
    expect(queueOffline[0].mechanic).toBe("precision_bridge");

    // Con IA activa y conexión → Escribir con tu voz
    const queueWithAi = buildAdaptivePracticeQueue([highS], { useAi: true, hasConnection: true });
    expect(queueWithAi[0].level).toBe(3);
    expect(queueWithAi[0].mechanic).toBe("ai_sentence_craft");
  });
});

describe("pickContextForReview y pickClozeForReview (rotación determinista por reps)", () => {
  const multi = (reps: number) =>
    word({
      key: "es:brisa",
      form: "brisa",
      context: "Sopló la brisa en el jardín.",
      bookHash: "b1",
      bookTitle: "Libro 1",
      contexts: [
        { text: "Una brisa fresca cruzaba el puerto.", bookHash: "b2", bookTitle: "Libro 2", seenAt: 2 },
        { text: "La brisa movía los álamos.", bookHash: "b3", bookTitle: "Libro 3", seenAt: 3 },
      ],
      card: { reps, stability: 5 } as never,
    });

  it("rota determinísticamente entre [word.context, ...word.contexts] según word.card.reps", () => {
    expect(pickContextForReview(multi(0))).toBe("Sopló la brisa en el jardín.");
    expect(pickContextForReview(multi(1))).toBe("Una brisa fresca cruzaba el puerto.");
    expect(pickContextForReview(multi(2))).toBe("La brisa movía los álamos.");
    expect(pickContextForReview(multi(3))).toBe("Sopló la brisa en el jardín.");
    expect(pickContextEntryForReview(multi(1))?.bookTitle).toBe("Libro 2");
  });

  it("pickClozeForReview usa la cita rotada y cae a otra si una cita no contiene la forma exacta", () => {
    expect(pickClozeForReview(multi(1))).toBe("Una _____ fresca cruzaba el puerto.");
    const inflected = word({
      key: "es:brisa",
      form: "brisa",
      context: "Sopló la brisa en el jardín.",
      contexts: [{ text: "Las brisas movían las velas.", bookHash: "b2", seenAt: 2 }],
      card: { reps: 1, stability: 3 } as never,
    });
    expect(pickClozeForReview(inflected)).toBe("Sopló la _____ en el jardín.");
  });
});

describe("rescueChallenge (Regla de Rescate Pedagógico)", () => {
  it("degrada reto de Nivel 2 a Nivel 1 contextual_cloze con pista visual", () => {
    const challenge = {
      id: "ch-1",
      word: word({
        key: "es:crepusculo",
        form: "crepúsculo",
        context: "La luz suave del crepúsculo caía.",
      }),
      level: 2 as const,
      mechanic: "syllable_scramble" as const,
      distractors: ["amanecer", "mediodía", "noche"],
      clozeSentence: null,
      targetWord: "crepúsculo",
    };

    const rescued = rescueChallenge(challenge);
    expect(rescued.level).toBe(1);
    expect(rescued.mechanic).toBe("contextual_cloze");
    expect(rescued.originalMechanic).toBe("syllable_scramble");
    expect(rescued.rescued).toBe(true);
    expect(rescued.clozeSentence).toBe("La luz suave del _____ caía.");
    expect(rescued.hint).toContain("CR");
  });

  it("degrada reto de Nivel 3 a Nivel 1 contextual_cloze conservando originalMechanic", () => {
    const challenge = {
      id: "ch-2",
      word: word({
        key: "es:vasto",
        form: "vasto",
        context: "Miraron el vasto océano.",
      }),
      level: 3 as const,
      mechanic: "grammar_nuance" as const,
      distractors: [],
      clozeSentence: null,
      targetWord: "vasto",
    };

    const rescued = rescueChallenge(challenge, [
      word({ key: "es:hondo", form: "hondo" }),
      word({ key: "es:claro", form: "claro" }),
    ]);
    expect(rescued.level).toBe(1);
    expect(rescued.mechanic).toBe("contextual_cloze");
    expect(rescued.originalMechanic).toBe("grammar_nuance");
    expect(rescued.rescued).toBe(true);
    expect(rescued.hint).toContain("VA");
    expect(rescued.distractors.length).toBeGreaterThan(0);
  });
});

describe("Track 10 — Consolidación Episódica Post-Capítulo", () => {
  describe("buildPostChapterConsolidationQueue", () => {
    const candidates: EpisodicWordItem[] = [
      {
        lemma: "ubícuo",
        surfaceForm: "ubícuo",
        lang: "es",
        shortGloss: "Presente en todas partes",
        chapterSentence: "El eco era ubícuo y misterioso en el salón.",
        chapterTitle: "Capítulo 3",
        source: "pre-chapter-primed",
      },
      {
        lemma: "quimera",
        surfaceForm: "quimera",
        lang: "es",
        shortGloss: "Ilusión o sueño",
        chapterSentence: "Persiguió una quimera durante años.",
        chapterTitle: "Capítulo 3",
        source: "in-chapter-lookup",
      },
      {
        lemma: "efímero",
        surfaceForm: "efímero",
        lang: "es",
        shortGloss: "De corta duración",
        chapterSentence: "Fue un instante efímero en la tarde.",
        chapterTitle: "Capítulo 3",
        source: "in-chapter-lookup",
      },
      {
        lemma: "lóbrego",
        surfaceForm: "lóbrego",
        lang: "es",
        shortGloss: "Oscuro o tenebroso",
        chapterSentence: "El camino lóbrego cruzaba el bosque.",
        chapterTitle: "Capítulo 3",
        source: "pre-chapter-primed",
      },
    ];

    it("retorna cola vacía si la función está deshabilitada o no hay candidatos", () => {
      expect(
        buildPostChapterConsolidationQueue(
          candidates,
          { ...DEFAULT_CONSOLIDATION_PREFS, enabled: false },
          false,
        ),
      ).toEqual([]);
      expect(
        buildPostChapterConsolidationQueue([], DEFAULT_CONSOLIDATION_PREFS, false),
      ).toEqual([]);
    });

    it("retorna cola vacía si el libro está silenciado", () => {
      const prefs = {
        ...DEFAULT_CONSOLIDATION_PREFS,
        mutedBookIds: ["book-123"],
      };
      expect(
        buildPostChapterConsolidationQueue(candidates, prefs, false, {
          bookId: "book-123",
        }),
      ).toEqual([]);
    });

    it("prioriza in-chapter-lookup sobre pre-chapter-primed y limita al máximo configurado", () => {
      const queue = buildPostChapterConsolidationQueue(
        candidates,
        DEFAULT_CONSOLIDATION_PREFS,
        false,
      );
      expect(queue.length).toBe(3); // default maxExercisesPerChapter = 3
      // Los primeros dos deben ser in-chapter-lookup
      expect(queue[0].item.source).toBe("in-chapter-lookup");
      expect(queue[1].item.source).toBe("in-chapter-lookup");
      expect(queue[2].item.source).toBe("pre-chapter-primed");
    });

    it("ordena los reencuentros del Cuaderno entre la consulta y la preparación, sin duplicar lemas", () => {
      const withReencounter = [
        ...candidates,
        {
          lemma: "lóbrego",
          surfaceForm: "lóbrego",
          lang: "es",
          shortGloss: "Oscuro o tenebroso",
          chapterSentence: "El camino lóbrego cruzaba el bosque.",
          chapterTitle: "Capítulo 3",
          source: "notebook-reencounter" as const,
        },
      ];
      const queue = buildPostChapterConsolidationQueue(
        withReencounter,
        { ...DEFAULT_CONSOLIDATION_PREFS, maxExercisesPerChapter: 3 },
        false,
      );
      // Dos consultas, luego el reencuentro (el duplicado pre-visto de
      // «lóbrego» se colapsa a la fuente de mayor prioridad).
      expect(queue.map((q) => q.item.source)).toEqual([
        "in-chapter-lookup",
        "in-chapter-lookup",
        "notebook-reencounter",
      ]);
      expect(queue.filter((q) => q.item.lemma === "lóbrego")).toHaveLength(1);
    });

    it("en L2 alterna el segundo ejercicio a word-scramble si surfaceForm <= 10 caracteres", () => {
      const queue = buildPostChapterConsolidationQueue(
        candidates,
        DEFAULT_CONSOLIDATION_PREFS,
        true,
      );
      expect(queue.length).toBe(3);
      expect(queue[0].modality).toBe("sentence-cloze");
      expect(queue[1].modality).toBe("word-scramble");
      expect(queue[2].modality).toBe("sentence-cloze");
    });

    it("respeta los pesos aprendidos del usuario por idioma", () => {
      const customPrefs: PostChapterConsolidationPrefs = {
        enabled: true,
        mutedBookIds: [],
        maxExercisesPerChapter: 2,
        modalityWeightsByLang: {
          es: {
            "sentence-cloze": 0.4,
            "word-scramble": 0.9,
            "grammar-nuance": 0.2,
          },
        },
      };
      const queue = buildPostChapterConsolidationQueue(
        candidates,
        customPrefs,
        false,
      );
      expect(queue.length).toBe(2);
      // Al ser word-scramble el más alto en es, se asigna como modalidad prioritaria
      expect(queue[0].modality).toBe("word-scramble");
      expect(queue[1].modality).toBe("word-scramble");
    });
  });

  describe("recordModalityAttempt", () => {
    it("incrementa el peso de word-scramble ante errores ortográficos en L2", () => {
      const basePrefs: PostChapterConsolidationPrefs = {
        ...DEFAULT_CONSOLIDATION_PREFS,
        modalityWeightsByLang: {
          en: {
            "sentence-cloze": 1.0,
            "word-scramble": 0.9,
            "grammar-nuance": 0.5,
          },
        },
      };

      const updated = recordModalityAttempt(
        basePrefs,
        "en",
        {
          lemma: "serendipity",
          modality: "word-scramble",
          responseTimeMs: 4000,
          errorCount: 1,
          usedHint: false,
        },
        true,
      );

      expect(updated.modalityWeightsByLang.en["word-scramble"]).toBeGreaterThan(
        0.9,
      );
    });

    it("incrementa el peso de sentence-cloze ante dificultades sintácticas en la frase", () => {
      const basePrefs: PostChapterConsolidationPrefs = {
        ...DEFAULT_CONSOLIDATION_PREFS,
        modalityWeightsByLang: {
          es: {
            "sentence-cloze": 1.0,
            "word-scramble": 0.6,
            "grammar-nuance": 0.5,
          },
        },
      };

      const updated = recordModalityAttempt(
        basePrefs,
        "es",
        {
          lemma: "quimera",
          modality: "sentence-cloze",
          responseTimeMs: 3000,
          errorCount: 1,
          usedHint: false,
        },
        false,
      );

      expect(updated.modalityWeightsByLang.es["sentence-cloze"]).toBeGreaterThan(
        1.0,
      );
    });
  });

  describe("preferencias persistentes de consolidación", () => {
    it("guarda y recupera preferencias desde localStorage", () => {
      const testPrefs = {
        enabled: true,
        mutedBookIds: ["book-abc"],
        maxExercisesPerChapter: 2 as const,
        modalityWeightsByLang: {
          fr: {
            "sentence-cloze": 0.8 as const,
            "word-scramble": 1.1 as const,
            "grammar-nuance": 0.3 as const,
          },
        },
      };
      savePostChapterConsolidationPrefs(testPrefs);
      const loaded = loadPostChapterConsolidationPrefs();
      expect(loaded.mutedBookIds).toEqual(["book-abc"]);
      expect(loaded.maxExercisesPerChapter).toBe(2);
      expect(loaded.modalityWeightsByLang.fr["word-scramble"]).toBe(1.1);
    });

    it("silencia y reactiva la consolidación para libros específicos en 1 clic", () => {
      savePostChapterConsolidationPrefs({ ...DEFAULT_CONSOLIDATION_PREFS, mutedBookIds: [] });
      expect(isConsolidationActive("book-quijote")).toBe(true);

      muteConsolidationForBook("book-quijote");
      expect(isConsolidationActive("book-quijote")).toBe(false);
      // Otro libro no queda silenciado
      expect(isConsolidationActive("book-ficciones")).toBe(true);

      // Silenciar de nuevo no duplica la id
      muteConsolidationForBook("book-quijote");
      const prefs = loadPostChapterConsolidationPrefs();
      expect(prefs.mutedBookIds.filter((id) => id === "book-quijote")).toHaveLength(1);

      unmuteConsolidationForBook("book-quijote");
      expect(isConsolidationActive("book-quijote")).toBe(true);
    });

    it("desactiva y reactiva la consolidación globalmente", () => {
      savePostChapterConsolidationPrefs({ ...DEFAULT_CONSOLIDATION_PREFS, enabled: true });
      expect(isConsolidationActive()).toBe(true);

      disableConsolidationGlobally();
      expect(isConsolidationActive()).toBe(false);
      expect(isConsolidationActive("any-book")).toBe(false);

      enableConsolidationGlobally();
      expect(isConsolidationActive()).toBe(true);
    });
  });

  describe("generateMorphologicalDistractors y generateClozeOptions (Fase 2)", () => {
    it("sin candidatos no inventa variantes de la misma palabra", () => {
      // Antes: «inteligibless», «inteligibleses» (sufijos de contingencia).
      expect(generateMorphologicalDistractors("inteligibles", { lang: "es", count: 2 })).toEqual([]);
      expect(generateMorphologicalDistractors("wandering", { lang: "en", count: 2 })).toEqual([]);
    });

    it("respeta la mayúscula inicial del término original en los candidatos", () => {
      const distractors = generateMorphologicalDistractors("Susurró", {
        lang: "es",
        count: 2,
        candidates: ["camino", "montaña"],
      });
      expect(distractors).toEqual(["Camino", "Montaña"]);
    });

    it("prioriza palabras candidatas del capítulo de longitud similar", () => {
      const candidates = ["quimérico", "camino", "montaña", "lento"];
      const distractors = generateMorphologicalDistractors("quimera", {
        lang: "es",
        count: 2,
        candidates,
      });
      expect(distractors).toHaveLength(2);
      expect(distractors).not.toContain("quimera");
      expect(distractors).toContain("camino");
    });

    it("generateClozeOptions devuelve opciones barajadas y el correctIndex exacto", () => {
      const res = generateClozeOptions("perenne", {
        lang: "es",
        count: 3,
        seed: 42,
        candidates: ["camino", "montaña"],
      });
      expect(res.options).toHaveLength(3);
      expect(res.options[res.correctIndex]).toBe("perenne");
      expect(new Set(res.options.map((o) => o.toLowerCase())).size).toBe(3);
    });

    it("generateClozeOptions sin candidatos devuelve solo el objetivo", () => {
      const res = generateClozeOptions("inteligibles", { lang: "es", count: 3 });
      expect(res.options).toEqual(["inteligibles"]);
      expect(res.correctIndex).toBe(0);
    });
  });
});




describe("shuffleOptions (modo acepción)", () => {
  const senses = ["primera", "segunda", "tercera", "cuarta"];

  it("conserva las opciones y apunta a la correcta tras mezclar", () => {
    for (let seed = 1; seed < 40; seed++) {
      const mixed = shuffleOptions(senses, 0, seed);
      expect([...mixed.options].sort()).toEqual([...senses].sort());
      expect(mixed.options[mixed.correctIndex]).toBe("primera");
    }
  });

  it("la correcta no queda siempre en la misma posición", () => {
    const positions = new Set(
      Array.from({ length: 40 }, (_, seed) => shuffleOptions(senses, 0, seed + 1).correctIndex),
    );
    expect(positions.size).toBeGreaterThan(1);
  });
});
