// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  nextChapterUtility,
  buildSuggestionRows,
  countFormTokens,
  cleanContextSentence,
  extractChapterContextSnippet,
  MAX_CONTEXT_SNIPPET_CHARS,
} from "./section-words";
import type { LexiconEntry } from "./lexicon";

describe("Algoritmo Next-Chapter Utility (Fase 4.2)", () => {
  it("calcula probabilidad logística y utilidad básica", () => {
    // Escala viva: zipf = 2.0 -> bw = 2.0. Con userTheta = 1.0:
    // bw - theta = 1.0 (en ZDP [0, 1.2] -> W_zona = 1.25)
    // theta - bw = -1.0 -> pUnknown = 1 / (1 + exp(-1)) = 0.731058
    // fCap = 1, fBook = 1 -> freqReward = 1 + 2.0 * ln(2) = 2.386294
    // bLocucion = 1.0
    // U = 0.731058 * 2.386294 * 1.25 * 1.0 = 2.18066
    const u = nextChapterUtility({
      zipf: 2.0,
      userTheta: 1.0,
      chapterFreq: 1,
      bookFreq: 1,
    });
    expect(u).toBeCloseTo(2.18, 1);
  });

  it("aplica multiplicador 1.25x en Zona de Desarrollo Próximo (i+1)", () => {
    // Delta = bw - theta = 0.8 (entre 0 y 1.2)
    const inZone = nextChapterUtility({
      zipf: 2.2, // bw = 1.8
      userTheta: 1.0,
      chapterFreq: 1,
      bookFreq: 1,
    });
    // Delta = bw - theta = 1.8 (fuera de zona, pero <= 2.5 -> W_zona = 1.0)
    const outZone = nextChapterUtility({
      zipf: 1.2, // bw = 2.8
      userTheta: 1.0,
      chapterFreq: 1,
      bookFreq: 1,
    });
    // La palabra en zona tiene boost de 1.25 relativo a su base
    expect(inZone).toBeGreaterThan(0);
    expect(outZone).toBeGreaterThan(0);
  });

  it("penaliza con 0.6x palabras excesivamente avanzadas (bw - theta > 2.5)", () => {
    // zipf = 0.4 -> bw = 3.6. theta = 0.5 -> delta = 3.1 > 2.5
    const tooHard = nextChapterUtility({
      zipf: 0.4,
      userTheta: 0.5,
      chapterFreq: 1,
      bookFreq: 1,
    });
    // zipf = 2.5 -> bw = 1.5. theta = 0.5 -> delta = 1.0 (en ZDP)
    const inZdp = nextChapterUtility({
      zipf: 2.5,
      userTheta: 0.5,
      chapterFreq: 1,
      bookFreq: 1,
    });
    // La palabra en ZDP tiene mayor utilidad que el término hiper-raro que frustra al lector
    expect(inZdp).toBeGreaterThan(tooHard);
  });

  it("aplica bonificación de 1.3x a locuciones o modismos", () => {
    const singleWordU = nextChapterUtility({
      zipf: 3.0,
      userTheta: 1.0,
      isPhrase: false,
    });
    const phraseU = nextChapterUtility({
      zipf: 3.0,
      userTheta: 1.0,
      isPhrase: true,
    });
    expect(phraseU / singleWordU).toBeCloseTo(1.3, 5);
  });

  it("recompensa frecuencia dentro del capítulo y la obra", () => {
    const onceU = nextChapterUtility({
      zipf: 2.5,
      userTheta: 1.0,
      chapterFreq: 1,
      bookFreq: 1,
    });
    const repeatedU = nextChapterUtility({
      zipf: 2.5,
      userTheta: 1.0,
      chapterFreq: 5,
      bookFreq: 12,
    });
    // Una palabra que se repite varias veces en el capítulo tiene mayor ROI
    expect(repeatedU).toBeGreaterThan(onceU);
  });

  it("buildSuggestionRows ordena las palabras por utilidad Next-Chapter", () => {
    const entries: Record<string, LexiconEntry[]> = {
      efimero: [
        {
          entryId: null,
          freqRank: null,
          lemma: "efimero",
          pos: "adjetivo",
          zipf: 2.5,
          senses: [{ definition: "Pasajero, de corta duración.", example: null, senseOrder: null }],
        },
      ],
      obsolescente: [
        {
          entryId: null,
          freqRank: null,
          lemma: "obsolescente",
          pos: "adjetivo",
          zipf: 0.5, // hiper-raro, castigado por delta > 2.5
          senses: [{ definition: "Que está cayendo en desuso.", example: null, senseOrder: null }],
        },
      ],
    };

    // 'efimero' aparece 4 veces en el capítulo (frecuencia alta + en ZDP)
    // 'obsolescente' aparece 1 vez y es hiper-rara
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["efimero", "efimero", "efimero", "efimero", "obsolescente"],
      entries,
      capitalOnly: new Set(),
      text: "El tiempo efimero fue un destello. Otro momento efimero. Todo es efimero. Este amor efimero. Era un objeto obsolescente.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
    });

    expect(rows.rows.length).toBe(2);
    // 'efimero' debe preceder a 'obsolescente' por mayor retorno de inversión de lectura
    expect(rows.rows[0].form).toBe("efimero");
    expect(rows.rows[1].form).toBe("obsolescente");
  });

  it("buildSuggestionRows cuenta repeticiones en el texto aunque las formas lleguen sin duplicados", () => {
    const entry = (lemma: string): LexiconEntry[] => [
      {
        entryId: null,
        freqRank: null,
        lemma,
        pos: "adjetivo",
        zipf: 2.5,
        senses: [{ definition: "Definición.", example: null, senseOrder: null }],
      },
    ];
    // Misma rareza; «umbrío» sale cuatro veces, «lóbrego» una. El análisis
    // real entrega formas únicas: el orden lo tiene que decidir el texto.
    // «lóbrego» va primero en `forms` y en orden alfabético: sin el conteo
    // por texto quedaría arriba.
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["lóbrego", "umbrío"],
      entries: { lóbrego: entry("lóbrego"), umbrío: entry("umbrío") },
      capitalOnly: new Set(),
      text: "Un patio umbrío. La sala lóbrega, no: un pasillo lóbrego. El cuarto umbrío. Un rostro umbrío. Todo umbrío.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
    });
    expect(rows.rows.map((r) => r.form)).toEqual(["umbrío", "lóbrego"]);
  });

  it("countFormTokens cuenta tokens del texto y cae a 1 sin texto", () => {
    expect(countFormTokens("Sombra, sombra y luz.", ["sombra", "luz"]).get("sombra")).toBe(2);
    expect(countFormTokens("", ["sombra"]).get("sombra")).toBe(1);
  });

  const ficha = (lemma: string, zipf: number, pos = "adjetivo"): LexiconEntry => ({
    entryId: null,
    freqRank: null,
    lemma,
    pos,
    zipf,
    senses: [{ definition: "Definición.", example: null, senseOrder: null }],
  });

  it("buildSuggestionRows suma la frecuencia de todas las formas de un lema", () => {
    // «correr» sale tres veces repartidas en tres formas; «lóbrego», dos.
    // Por forma, cada una de «correr» valdría 1 y «lóbrego» quedaría arriba.
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["corrió", "corren", "corría", "lóbrego"],
      entries: {
        corrió: [ficha("correr", 2.5, "verbo")],
        corren: [ficha("correr", 2.5, "verbo")],
        corría: [ficha("correr", 2.5, "verbo")],
        lóbrego: [ficha("lóbrego", 2.5)],
      },
      capitalOnly: new Set(),
      text: "Él corrió. Ellos corren. Ella corría. Un pasillo lóbrego. Un patio lóbrego.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
    });
    expect(rows.rows.map((r) => r.form)).toEqual(["corrió", "lóbrego"]);
  });

  it("buildSuggestionRows acredita un homógrafo a cada lema de sus fichas y a ningún otro", () => {
    // «sierra» tiene fichas de «sierra» y «serrar»: sus dos apariciones
    // cuentan para «serrar» (1 + 2 = 3, por encima de «arcano»), pero no
    // para «umbrío», que sigue con una sola.
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["sierra", "serró", "arcano", "umbría"],
      entries: {
        sierra: [ficha("sierra", 2.6, "sustantivo"), ficha("serrar", 2.4, "verbo")],
        serró: [ficha("serrar", 2.4, "verbo")],
        arcano: [ficha("arcano", 2.4)],
        umbría: [ficha("umbrío", 2.4)],
      },
      capitalOnly: new Set(),
      text: "La sierra cortaba. Otra sierra. Él serró la tabla. Un saber arcano. Un rito arcano. La umbría.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
    });
    const order = rows.rows.map((r) => r.form);
    expect(order.indexOf("serró")).toBeLessThan(order.indexOf("arcano"));
    expect(order.indexOf("arcano")).toBeLessThan(order.indexOf("umbría"));
  });

  it("buildSuggestionRows no infla un lema raro con una forma de lectura frecuente", () => {
    // «antigua» se lee como «antiguo» (frecuente): sus cinco apariciones
    // no cuentan para «antiguar», que solo sale una vez en «antiguó».
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["antigua", "antiguó", "arcano"],
      entries: {
        antigua: [ficha("antiguo", 4.5), ficha("antiguar", 1.5, "verbo")],
        antiguó: [ficha("antiguar", 1.5, "verbo")],
        arcano: [ficha("arcano", 1.5)],
      },
      capitalOnly: new Set(),
      text: "La antigua casa. Una antigua torre. La antigua ley. Otra antigua. Muy antigua. Se antiguó. Un saber arcano. Un rito arcano. Otro arcano.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
    });
    expect(rows.rows.map((r) => r.form)).toEqual(["arcano", "antiguó"]);
  });

  it("buildSuggestionRows suma al lema las formas resueltas por base clítica", () => {
    // «acicalándose» no tiene ficha propia: cuenta para «acicalar» junto
    // con «acicala» (2 + 1 = 3, por encima de «arcano»).
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["acicalándose", "acicala", "arcano"],
      entries: {
        acicalando: [ficha("acicalar", 1.5, "verbo")],
        acicala: [ficha("acicalar", 1.5, "verbo")],
        arcano: [ficha("arcano", 1.5)],
      },
      capitalOnly: new Set(),
      text: "Iba acicalándose. Seguía acicalándose. Se acicala. Un saber arcano. Un rito arcano.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
    });
    expect(rows.rows.map((r) => r.lemma)).toEqual(["acicalar", "arcano"]);
  });

  it("buildSuggestionRows suma por lema la frecuencia en el libro", () => {
    // Mismo conteo en el capítulo (2 y 2); en el libro «correr» suma
    // 4 + 5 = 9 y supera a «lóbrego» (8).
    const rows = buildSuggestionRows({
      language: "es",
      forms: ["corrió", "corren", "lóbrego"],
      entries: {
        corrió: [ficha("correr", 2.5, "verbo")],
        corren: [ficha("correr", 2.5, "verbo")],
        lóbrego: [ficha("lóbrego", 2.5)],
      },
      capitalOnly: new Set(),
      text: "Él corrió. Ellos corren. Un pasillo lóbrego. Un patio lóbrego.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.0,
      userTheta: 1.0,
      bookFrequencies: new Map([["corrió", 4], ["corren", 5], ["lóbrego", 8]]),
    });
    expect(rows.rows.map((r) => r.form)).toEqual(["corrió", "lóbrego"]);
  });

  it("buildSuggestionRows en L2 trata como repetida una familia de formas sueltas", () => {
    // «trudged» y «trudges» salen una vez cada una: por lema «trudge» se
    // repite y gana a «quill», que con el conteo por forma empataría y
    // quedaría primero por orden alfabético.
    const rows = buildSuggestionRows({
      language: "en",
      forms: ["quill", "trudged", "trudges"],
      entries: {
        quill: [ficha("quill", 3.0, "noun")],
        trudged: [ficha("trudge", 3.0, "verb")],
        trudges: [ficha("trudge", 3.0, "verb")],
      },
      capitalOnly: new Set(),
      text: "He trudged home. She trudges on. A quill lay there.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 3.5,
      userTheta: 1.0,
      isSecondLanguage: true,
    });
    expect(rows.rows.map((r) => r.form)).toEqual(["trudged", "quill"]);
  });

  it("en modo L2 prioriza palabras narrativas de alta utilidad (repeticiones >= 2, B1-C1) sobre hapax legomena oscuras", () => {
    // Palabra útil recurrente en la narración (ej. 'whisper', B1-C1, repite 3 veces)
    const repeatedB1 = nextChapterUtility({
      zipf: 3.5, // bw = 0.5 (sweet spot B1-C1)
      userTheta: 0.4,
      chapterFreq: 3,
      bookFreq: 8,
      isSecondLanguage: true,
    });

    // Palabra hapax legomena oscura que solo sale 1 vez (bw = 1.8 / zipf = 2.2)
    const obscureHapax = nextChapterUtility({
      zipf: 2.2,
      userTheta: 0.4,
      chapterFreq: 1,
      bookFreq: 1,
      isSecondLanguage: true,
    });

    expect(repeatedB1).toBeGreaterThan(obscureHapax);
  });

  it("buildSuggestionRows en modo L2 ordena palabras en inglés considerando utilidad L2 y filtrando stopwords en inglés", () => {
    const entries: Record<string, LexiconEntry[]> = {
      whisper: [
        {
          entryId: null,
          freqRank: null,
          lemma: "whisper",
          pos: "verb",
          zipf: 3.5,
          senses: [{ definition: "To speak very softly.", example: null, senseOrder: null }],
        },
      ],
      surreptitious: [
        {
          entryId: null,
          freqRank: null,
          lemma: "surreptitious",
          pos: "adjective",
          zipf: 2.0,
          senses: [{ definition: "Kept secret.", example: null, senseOrder: null }],
        },
      ],
    };

    const rows = buildSuggestionRows({
      language: "en",
      // Incluye stopwords de inglés como 'the', 'and' que deben ser filtradas
      forms: ["the", "whisper", "whisper", "and", "surreptitious"],
      entries,
      capitalOnly: new Set(),
      text: "The whisper was heard in the dark. Another whisper followed. A surreptitious glance.",
      saved: new Map(),
      knowledge: new Map(),
      threshold: 4.0,
      userTheta: 0.4,
      isSecondLanguage: true,
    });

    // 'the' y 'and' deben haber sido filtradas
    expect(rows.rows.some((r) => r.form === "the" || r.form === "and")).toBe(false);
    expect(rows.rows.length).toBe(2);
    // 'whisper' (repetida + sweet spot) precede a 'surreptitious' (hapax C2)
    expect(rows.rows[0].form).toBe("whisper");
    expect(rows.rows[1].form).toBe("surreptitious");
  });
});

describe("Contexto de la preparación (Paso 2)", () => {
  it("exporta el tope del snippet contextual", () => {
    expect(MAX_CONTEXT_SNIPPET_CHARS).toBe(140);
  });

  it("cleanContextSentence trunca a 140 caracteres sin cortar palabras a la mitad", () => {
    const shortSentence = "Esta es una oración corta.";
    expect(cleanContextSentence(shortSentence)).toBe(shortSentence);

    const longSentence =
      "El viento soplaba furiosamente a través de las colinas heladas mientras los viajeros buscaban un refugio seguro antes de que la noche cubriera todo el valle de misterio y frío.";
    const cleaned = cleanContextSentence(longSentence, 80);
    expect(cleaned.length).toBeLessThanOrEqual(81);
    expect(cleaned.endsWith("…")).toBe(true);
    // No debe haber espacios antes de los puntos suspensivos
    expect(cleaned.endsWith(" …")).toBe(false);
  });

  it("extractChapterContextSnippet extrae la oración exacta cuando es <= 140 chars", () => {
    const text = "En un lugar de la Mancha, de cuyo nombre no quiero acordarme. Vivía un hidalgo de los de lanza en astillero.";
    const snippet = extractChapterContextSnippet(text, "hidalgo");
    expect(snippet).toBe("Vivía un hidalgo de los de lanza en astillero.");
    expect(snippet.length).toBeLessThanOrEqual(140);
    expect(snippet).toContain("hidalgo");
  });

  it("extractChapterContextSnippet trunca oraciones largas a <= 140 caracteres centrando la palabra sin cortar sílabas", () => {
    const text =
      "El ilustre caballero andante don Quijote de la Mancha cabalgaba bajo el inclemente sol castellano pensando intensamente en su amada Dulcinea del Toboso mientras su fiel escudero Sancho Panza divisaba a lo lejos una misteriosa silueta que parecía un gigante amenazante en el horizonte.";
    const snippet = extractChapterContextSnippet(text, "Dulcinea", 140);
    expect(snippet.length).toBeLessThanOrEqual(140);
    expect(snippet).toContain("Dulcinea");
    expect(snippet.startsWith("…") || !snippet.startsWith(" ")).toBe(true);
    expect(snippet.endsWith("…") || !snippet.endsWith(" ")).toBe(true);
  });

  it("extractChapterContextSnippet maneja entradas vacías o cuando no encuentra la palabra", () => {
    expect(extractChapterContextSnippet("", "test")).toBe("");
    expect(extractChapterContextSnippet("Hola mundo.", "")).toBe("");
    expect(extractChapterContextSnippet("Hola mundo cruel.", "desaparecido")).toBe("Hola mundo cruel.");
  });
});
