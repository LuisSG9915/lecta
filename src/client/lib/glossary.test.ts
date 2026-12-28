// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  extractGlossaryTerms,
  filterAndSortGlossary,
  formatZipfLabel,
  getAvailableLetters,
  getInitialLetter,
  glossaryBookForm,
  groupGlossaryByLemma,
  normalizePosCategory,
} from "./glossary";
import type { BookVocabManifest } from "./catalog";

describe("glossary", () => {
  const manifest: BookVocabManifest = {
    v: 1,
    wordCount: 1500,
    uniqueForms: 4,
    forms: ["inmarcesible", "casa", "diáfana", "ignoto"],
    entries: [
      { id: "1", lemma: "inmarcesible", pos: "adj.", zipf: 2.1 },
      { id: "2", lemma: "casa", pos: "sust.", zipf: 5.2 },
      { id: "3", lemma: "diáfano", pos: "adj.", zipf: 3.4 },
    ],
    byForm: {
      inmarcesible: [0],
      casa: [1],
      diáfana: [2],
    },
    missing: ["ignoto"],
  };

  it("extractGlossaryTerms extrae términos con cultismos y estados", () => {
    const saved = new Set(["inmarcesible"]);
    const known = new Set(["casa"]);

    const terms = extractGlossaryTerms(manifest, saved, known);
    expect(terms).toHaveLength(4);

    const inmarcesible = terms.find((t) => t.form === "inmarcesible");
    expect(inmarcesible).toBeDefined();
    expect(inmarcesible?.isCultism).toBe(true);
    expect(inmarcesible?.isSaved).toBe(true);
    expect(inmarcesible?.isKnown).toBe(false);

    const casa = terms.find((t) => t.form === "casa");
    expect(casa?.isCultism).toBe(false);
    expect(casa?.isKnown).toBe(true);

    const ignoto = terms.find((t) => t.form === "ignoto");
    expect(ignoto?.zipf).toBeNull();
    // Sin ficha: grupo propio, no cultismo.
    expect(ignoto?.isCultism).toBe(false);
    expect(ignoto?.isUnlisted).toBe(true);

    // zipf 3.4 ya no es cultismo (corte 3.0).
    const diafana = terms.find((t) => t.form === "diáfana");
    expect(diafana?.isCultism).toBe(false);
    expect(casa?.isUnlisted).toBeUndefined();
  });

  it("entre homógrafos usa la lectura más común (mayor zipf)", () => {
    const terms = extractGlossaryTerms({
      v: 1,
      wordCount: 10,
      uniqueForms: 1,
      forms: ["vino"],
      entries: [
        { id: "1", lemma: "venir", pos: "verbo", zipf: 5.6 },
        { id: "2", lemma: "vino", pos: "sust.", zipf: 2.4 },
        { id: "3", lemma: "vino", pos: "adj.", zipf: null },
      ],
      byForm: { vino: [1, 0, 2] },
      missing: [],
    });
    expect(terms[0]).toMatchObject({ lemma: "venir", zipf: 5.6, isCultism: false });
  });

  it("una forma con clítico o en «-mente» usa la ficha de su base", () => {
    const terms = extractGlossaryTerms({
      v: 1,
      wordCount: 10,
      uniqueForms: 2,
      forms: ["librarlos", "gravemente"],
      entries: [
        { id: "1", lemma: "librar", pos: "verbo", zipf: 4.2 },
        { id: "2", lemma: "grave", pos: "adj.", zipf: 4.6 },
      ],
      byForm: { librar: [0], grave: [1] },
      missing: [],
    });
    expect(terms.map((t) => [t.form, t.lemma, t.isCultism])).toEqual([
      ["librarlos", "librar", false],
      ["gravemente", "grave", false],
    ]);
  });

  describe("groupGlossaryByLemma", () => {
    // Manifiesto de prueba: tres formas de «báquico», dos de «casa», una voz
    // sin ficha en dos grafías y otra sin ficha distinta.
    const lemmaManifest: BookVocabManifest = {
      v: 1,
      wordCount: 500,
      uniqueForms: 8,
      forms: ["báquica", "báquicas", "báquico", "casa", "casas", "Ignoto", "ignoto", "churretes"],
      entries: [
        { id: "1", lemma: "báquico", pos: "adj.", zipf: 1.9 },
        { id: "2", lemma: "casa", pos: "sust.", zipf: 5.2 },
      ],
      byForm: { "báquica": [0], "báquicas": [0], "báquico": [0], casa: [1], casas: [1] },
      missing: ["Ignoto", "ignoto", "churretes"],
    };

    it("una entrada por lema; las sin ficha solo se unen por forma", () => {
      const raw = extractGlossaryTerms(lemmaManifest, new Set(["casas"]));
      expect(raw).toHaveLength(8);
      const grouped = groupGlossaryByLemma(raw);
      expect(grouped.map((t) => [t.form, t.forms])).toEqual([
        ["báquico", ["báquica", "báquicas", "báquico"]],
        ["casa", ["casa", "casas"]],
        ["Ignoto", ["ignoto", "Ignoto"]],
        ["churretes", ["churretes"]],
      ]);
      // La voz rara cuenta una vez, no tres.
      expect(filterAndSortGlossary(grouped, "", "cultisms", "alpha")).toHaveLength(1);
      expect(filterAndSortGlossary(grouped, "", "unlisted", "alpha")).toHaveLength(2);
      // Guardar una forma marca el lema entero.
      expect(grouped.find((t) => t.form === "casa")?.isSaved).toBe(true);
      expect(filterAndSortGlossary(grouped, "", "saved", "alpha")).toHaveLength(1);
    });

    it("consulta y guarda una forma que aparece en la obra, no el lema", () => {
      const grouped = groupGlossaryByLemma(
        extractGlossaryTerms({
          ...lemmaManifest,
          forms: ["báquicas", "báquica", "casa", "casas"],
        }),
      );
      const baquico = grouped.find((t) => t.lemma === "báquico")!;
      expect(baquico.form).toBe("báquico");
      // «báquico» no está en la obra: la primera forma del manifiesto.
      expect(glossaryBookForm(baquico)).toBe("báquicas");
      // El lema está en la obra: se usa tal cual.
      expect(glossaryBookForm(grouped.find((t) => t.lemma === "casa")!)).toBe("casa");
    });

    it("la búsqueda encuentra la entrada por lema y por forma", () => {
      const grouped = groupGlossaryByLemma(extractGlossaryTerms(lemmaManifest));
      expect(filterAndSortGlossary(grouped, "báquicas", "all", "alpha").map((t) => t.form))
        .toEqual(["báquico"]);
      expect(filterAndSortGlossary(grouped, "báquico", "all", "alpha").map((t) => t.form))
        .toEqual(["báquico"]);
      expect(filterAndSortGlossary(grouped, "", "all", "alpha", "B").map((t) => t.form))
        .toEqual(["báquico"]);
    });
  });

  it("filterAndSortGlossary filtra por búsqueda y categoría", () => {
    const terms = extractGlossaryTerms(manifest);

    // Búsqueda
    const search = filterAndSortGlossary(terms, "diáf", "all", "alpha");
    expect(search).toHaveLength(1);
    expect(search[0].form).toBe("diáfana");

    // Filtro de cultismos
    const cultisms = filterAndSortGlossary(terms, "", "cultisms", "alpha");
    const forms = cultisms.map((t) => t.form);
    expect(forms).toEqual(["inmarcesible"]);

    // Grupo de formas sin ficha
    const unlisted = filterAndSortGlossary(terms, "", "unlisted", "alpha");
    expect(unlisted.map((t) => t.form)).toEqual(["ignoto"]);

    // Orden por rareza (menor zipf primero)
    const sortedRarity = filterAndSortGlossary(terms, "", "all", "rarity");
    // ignoto tiene zipf 0 en sort fallback
    expect(sortedRarity[0].form).toBe("ignoto");
    expect(sortedRarity[1].form).toBe("inmarcesible");
    expect(sortedRarity[2].form).toBe("diáfana");
    expect(sortedRarity[3].form).toBe("casa");
  });

  it("filterAndSortGlossary soporta letra inicial y categoría gramatical", () => {
    const terms = extractGlossaryTerms(manifest);

    // Filtro por letra 'I'
    const byLetter = filterAndSortGlossary(terms, "", "all", "alpha", "I");
    expect(byLetter.map((t) => t.form)).toEqual(["ignoto", "inmarcesible"]);

    // Filtro por letra 'D' (diáfana)
    const byD = filterAndSortGlossary(terms, "", "all", "alpha", "D");
    expect(byD.map((t) => t.form)).toEqual(["diáfana"]);

    // Filtro por POS 'sustantivo'
    const sust = filterAndSortGlossary(terms, "", "all", "alpha", null, "sustantivo");
    expect(sust.map((t) => t.form)).toEqual(["casa"]);

    // Filtro por POS 'adjetivo'
    const adj = filterAndSortGlossary(terms, "", "all", "alpha", null, "adjetivo");
    expect(adj.map((t) => t.form)).toEqual(["diáfana", "inmarcesible"]);

    // Orden alpha-desc (Z a A)
    const desc = filterAndSortGlossary(terms, "", "all", "alpha-desc");
    expect(desc[0].form).toBe("inmarcesible");
    expect(desc[desc.length - 1].form).toBe("casa");

    // Orden frequency (mayor zipf primero)
    const freq = filterAndSortGlossary(terms, "", "all", "frequency");
    expect(freq[0].form).toBe("casa");
  });

  it("getInitialLetter normaliza tildes y respeta Ñ", () => {
    expect(getInitialLetter("Árbol")).toBe("A");
    expect(getInitialLetter("éxito")).toBe("E");
    expect(getInitialLetter("Índice")).toBe("I");
    expect(getInitialLetter("Ópera")).toBe("O");
    expect(getInitialLetter("último")).toBe("U");
    expect(getInitialLetter("Ñandú")).toBe("Ñ");
    expect(getInitialLetter("ñame")).toBe("Ñ");
    expect(getInitialLetter("casa")).toBe("C");
    expect(getInitialLetter("123")).toBe("#");
    expect(getInitialLetter("")).toBe("");
  });

  it("normalizePosCategory clasifica categorías", () => {
    expect(normalizePosCategory("sust.")).toBe("sustantivo");
    expect(normalizePosCategory("sustantivo")).toBe("sustantivo");
    expect(normalizePosCategory("nombre propio")).toBe("sustantivo");
    expect(normalizePosCategory("adj.")).toBe("adjetivo");
    expect(normalizePosCategory("verbo")).toBe("verbo");
    expect(normalizePosCategory("v.")).toBe("verbo");
    expect(normalizePosCategory("adv.")).toBe("adverbio");
    expect(normalizePosCategory(null)).toBeNull();
  });

  it("getAvailableLetters extrae letras únicas presentes", () => {
    const terms = extractGlossaryTerms(manifest);
    const letters = getAvailableLetters(terms);
    expect(letters.has("I")).toBe(true);
    expect(letters.has("C")).toBe(true);
    expect(letters.has("D")).toBe(true);
    expect(letters.has("Z")).toBe(false);
  });

  it("formatZipfLabel asigna etiquetas humanas precisas", () => {
    expect(formatZipfLabel(null)).toBe("Frecuencia sin medir");
    expect(formatZipfLabel(null, true)).toBe("Sin ficha");
    expect(formatZipfLabel(2.1)).toBe("Muy rara");
    expect(formatZipfLabel(2.7)).toBe("Rara");
    expect(formatZipfLabel(3.2)).toBe("Poco frecuente");
    expect(formatZipfLabel(4.2)).toBe("Poco frecuente");
    expect(formatZipfLabel(5.3)).toBe("Frecuente");
  });
});
