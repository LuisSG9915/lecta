// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const translateParagraphResult = vi.fn();
vi.mock("./translate", () => ({
  translateParagraphResult: (...args: unknown[]) => translateParagraphResult(...args),
}));

const getCachedLexiconMock = vi.fn<(lang: unknown, form: unknown) => Promise<unknown>>(
  async () => null,
);
vi.mock("./idb", () => ({
  getCachedLexicon: (...args: unknown[]) => getCachedLexiconMock(args[0], args[1]),
}));

import {
  addTranslateControls,
  extractParagraphLocalGlosses,
  fillGlossSlot,
  fillPlanNote,
  fillTranslationSlot,
  formatCompactGloss,
  hideTranslation,
  isInsideTranslationUi,
  isL2LanguagePair,
  languageDisplayName,
  normalizeLangCode,
  paragraphSourceText,
  removeParagraphTranslationUi,
  resetParagraphTranslationCacheForTests,
  showTranslationSlot,
  translateParagraphCached,
} from "./paragraph-translation";
import { clearLexiconMemoryCache, primeLexiconMemoryCache } from "./lexicon";
import { collectTextPieces } from "./ttsSentences";
import { markWords } from "./marks";
import { findPassageRange } from "./passage-marks";

const P1 = "It was the best of times, it was the worst of times.";
const P2 = "It was the age of wisdom, it was the age of foolishness.";

function chapter(): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = `<h2>I</h2><p>${P1}</p><p>${P2}</p><p>Ok.</p>`;
  document.body.appendChild(root);
  return root;
}

function withTranslation(root: HTMLElement): HTMLElement {
  const p = root.querySelectorAll("p")[0] as HTMLElement;
  const slot = showTranslationSlot(p);
  fillTranslationSlot(slot, "Era el mejor de los tiempos, era el peor de los tiempos.");
  return p;
}

beforeEach(() => {
  resetParagraphTranslationCacheForTests();
  clearLexiconMemoryCache();
  translateParagraphResult.mockReset();
  getCachedLexiconMock.mockReset();
  getCachedLexiconMock.mockResolvedValue(null);
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("controles por párrafo", () => {
  it("pone un control en cada párrafo con texto sin cambiar su textContent", () => {
    const root = chapter();
    expect(addTranslateControls(root)).toBe(2); // «Ok.» es demasiado corto
    const [p1, p2, p3] = [...root.querySelectorAll("p")];
    expect(p1.querySelector(".paragraph-translate-btn")).not.toBeNull();
    expect(p2.querySelector(".paragraph-translate-btn")).not.toBeNull();
    expect(p3.querySelector(".paragraph-translate-btn")).toBeNull();
    expect(p1.textContent).toBe(P1);
    // Idempotente: un segundo pase no duplica.
    expect(addTranslateControls(root)).toBe(0);
    expect(p1.querySelectorAll(".paragraph-translate-btn")).toHaveLength(1);
  });

  it("no marca la tarjeta «Antes de leer» ni la propia traducción", () => {
    const root = chapter();
    root.insertAdjacentHTML("afterbegin", `<div class="section-preview-slot"><p>${P2}</p></div>`);
    withTranslation(root);
    addTranslateControls(root);
    expect(root.querySelector(".section-preview-slot .paragraph-translate-btn")).toBeNull();
    expect(root.querySelector(".paragraph-translation .paragraph-translate-btn")).toBeNull();
  });

  it("quitar devuelve el capítulo a su DOM original", () => {
    const root = chapter();
    const before = root.innerHTML;
    addTranslateControls(root);
    withTranslation(root);
    expect(removeParagraphTranslationUi(root)).toBe(true);
    expect(root.innerHTML).toBe(before);
    expect(removeParagraphTranslationUi(root)).toBe(false);
  });
});

describe("la traducción vive fuera del texto del libro", () => {
  it("es un <div> hermano, sin <p> dentro, y el párrafo conserva su texto", () => {
    const root = chapter();
    addTranslateControls(root);
    const p = withTranslation(root);
    const slot = p.nextElementSibling as HTMLElement;
    expect(slot.tagName).toBe("DIV");
    expect(slot.lang).toBe("es");
    expect(slot.querySelector("p, li, blockquote")).toBeNull();
    expect(paragraphSourceText(p)).toBe(P1);
    expect(p.querySelector(".paragraph-translate-btn")?.getAttribute("aria-expanded")).toBe("true");
    expect(hideTranslation(p)).toBe(true);
    expect(p.nextElementSibling?.classList.contains("paragraph-translation")).toBe(false);
    expect(p.querySelector(".paragraph-translate-btn")?.getAttribute("aria-expanded")).toBe("false");
  });

  it("la nota de Lecta+ tampoco es un bloque de lectura", () => {
    const root = chapter();
    const p = root.querySelector("p") as HTMLElement;
    const slot = showTranslationSlot(p);
    fillPlanNote(slot);
    expect(slot.querySelector("p")).toBeNull();
    expect(slot.textContent).toContain("Ver Lecta+");
  });

  it("la voz no la lee", () => {
    const root = chapter();
    addTranslateControls(root);
    withTranslation(root);
    const { text } = collectTextPieces(root);
    expect(text).toContain(P1);
    expect(text).toContain(P2);
    expect(text).not.toContain("mejor de los tiempos");
  });

  it("las marcas de vocabulario no entran en ella", () => {
    const root = chapter();
    withTranslation(root);
    markWords(root, new Set(["tiempos", "times"]), new Set(), "en");
    expect(root.querySelector(".paragraph-translation .saved-word")).toBeNull();
    expect(root.querySelector("p .saved-word")).not.toBeNull();
  });

  it("un pasaje de dos párrafos se encuentra con la traducción en medio", () => {
    const root = chapter();
    withTranslation(root);
    const range = findPassageRange(root, { text: "worst of times. It was the age" });
    expect(range).not.toBeNull();
  });

  it("isInsideTranslationUi reconoce control y traducción", () => {
    const root = chapter();
    addTranslateControls(root);
    const p = withTranslation(root);
    expect(isInsideTranslationUi(p.querySelector(".paragraph-translate-btn"))).toBe(true);
    expect(isInsideTranslationUi(p.nextElementSibling?.firstChild ?? null)).toBe(true);
    expect(isInsideTranslationUi(p.firstChild)).toBe(false);
  });
});

describe("translateParagraphCached", () => {
  it("dos toques seguidos hacen una sola petición y el tercero sale de la caché", async () => {
    let resolve!: (v: unknown) => void;
    translateParagraphResult.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const a = translateParagraphCached(`  ${P1} `, "en", "es");
    const b = translateParagraphCached(P1, "en", "es");
    resolve({ ok: true, translation: "Era el mejor de los tiempos." });
    await expect(a).resolves.toEqual({ ok: true, translation: "Era el mejor de los tiempos." });
    await expect(b).resolves.toEqual({ ok: true, translation: "Era el mejor de los tiempos." });
    await expect(translateParagraphCached(P1, "en", "es")).resolves.toMatchObject({ ok: true });
    expect(translateParagraphResult).toHaveBeenCalledTimes(1);
    expect(translateParagraphResult.mock.calls[0][0]).toBe(P1);
  });

  it("el original devuelto sin IA no es traducción y no se guarda", async () => {
    translateParagraphResult.mockResolvedValue({ ok: true, translation: P1 });
    await expect(translateParagraphCached(P1, "en", "es")).resolves.toEqual({ ok: false, reason: "error" });
    await translateParagraphCached(P1, "en", "es");
    expect(translateParagraphResult).toHaveBeenCalledTimes(2);
  });

  it("un 402 no se guarda: mañana vuelve a intentar", async () => {
    translateParagraphResult.mockResolvedValue({ ok: false, reason: "plan" });
    await expect(translateParagraphCached(P2, "en", "es")).resolves.toEqual({ ok: false, reason: "plan" });
    await translateParagraphCached(P2, "en", "es");
    expect(translateParagraphResult).toHaveBeenCalledTimes(2);
  });
});

describe("generalización L2 (language !== nativeLanguage) y rótulo dinámico", () => {
  it("normaliza códigos de 2 letras y distingue L2 vs nativo", () => {
    expect(normalizeLangCode("en-US")).toBe("en");
    expect(normalizeLangCode("FR")).toBe("fr");
    expect(normalizeLangCode("", "es")).toBe("es");

    expect(isL2LanguagePair("en-US", "es-MX")).toBe(true);
    expect(isL2LanguagePair("fr", "es")).toBe(true);
    expect(isL2LanguagePair("es", "en")).toBe(true);
    expect(isL2LanguagePair("es-AR", "es")).toBe(false);
    expect(isL2LanguagePair("en-GB", "en")).toBe(false);
    expect(isL2LanguagePair("", "es")).toBe(false);

    expect(languageDisplayName("es")).toBe("español");
    expect(languageDisplayName("en")).toBe("inglés");
    expect(languageDisplayName("fr")).toBe("francés");
  });

  it("refleja nativeLanguage.toUpperCase() en data-target-lang sin alterar textContent", () => {
    const root = chapter();
    expect(addTranslateControls(root, "en-US")).toBe(2);
    const btn = root.querySelector<HTMLButtonElement>(".paragraph-translate-btn");
    expect(btn?.dataset.targetLang).toBe("EN");
    expect(btn?.getAttribute("aria-label")).toBe("Traducir este párrafo al inglés");
    expect(root.querySelector("p")?.textContent).toBe(P1);

    // Si cambia el idioma nativo, actualiza la etiqueta sin duplicar botones.
    expect(addTranslateControls(root, "fr")).toBe(0);
    expect(root.querySelectorAll("p .paragraph-translate-btn")).toHaveLength(2);
    expect(btn?.dataset.targetLang).toBe("FR");
  });
});

describe("Paso 1: extracción de glosas locales (0 IA) y cápsula sobria", () => {
  it("extrae locuciones offline + diccionario en memoria/IDB, excluye stopwords y palabras comunes, tope 4", async () => {
    primeLexiconMemoryCache({
      "en:ephemeral": [
        {
          entryId: "1",
          lemma: "ephemeral",
          pos: "adjetivo",
          freqRank: 9000,
          zipf: 3.1,
          senses: [{ definition: "Que dura muy poco tiempo; fugaz.", example: null, senseOrder: 1 }],
        },
      ],
      "en:people": [
        {
          entryId: "2",
          lemma: "people",
          pos: "sustantivo",
          freqRank: 120,
          zipf: 5.9,
          senses: [{ definition: "Personas o gente.", example: null, senseOrder: 1 }],
        },
      ],
      "en:melancholy": [
        {
          entryId: "3",
          lemma: "melancholy",
          pos: "sustantivo",
          freqRank: 7500,
          zipf: 3.5,
          senses: [{ definition: "Tristeza vaga y sosegada.", example: null, senseOrder: 1 }],
        },
      ],
    });

    getCachedLexiconMock.mockImplementation(async (_lang: unknown, form: unknown) => {
      if (form === "tempest") {
        return [
          {
            entryId: "4",
            lemma: "tempest",
            pos: "sustantivo",
            freqRank: 8200,
            zipf: 3.3,
            senses: [{ definition: "Tormenta violenta en el mar.", example: null, senseOrder: 1 }],
          },
        ];
      }
      if (form === "harbor") {
        return [
          {
            entryId: "5",
            lemma: "harbor",
            pos: "sustantivo",
            freqRank: 5200,
            zipf: 4.1,
            senses: [{ definition: "Puerto seguro para barcos.", example: null, senseOrder: 1 }],
          },
        ];
      }
      return null;
    });

    const text =
      "The people took it for granted that ephemeral melancholy and tempest would fade in the harbor.";
    const glosses = await extractParagraphLocalGlosses(text, "en", "es");

    // 4 como máximo, sin "people" (zipf 5.9), sin stopwords, ordenados por aparición
    expect(glosses).toHaveLength(4);
    expect(glosses.map((g) => g.surface)).toEqual([
      "took it for granted",
      "ephemeral",
      "melancholy",
      "tempest",
    ]);
    expect(glosses[0]).toMatchObject({ kind: "idiom", gloss: "dar por sentado" });
    expect(glosses[1]).toMatchObject({ kind: "word", gloss: "Que dura muy poco tiempo" });
    expect(translateParagraphResult).not.toHaveBeenCalled();
  });

  it("funciona en francés y español como L2 y devuelve [] cuando no hay glosas locales", async () => {
    const frGlosses = await extractParagraphLocalGlosses(
      "Il avait beau chercher une issue dans le silence.",
      "fr",
      "es",
    );
    expect(frGlosses).toHaveLength(1);
    expect(frGlosses[0]).toMatchObject({ surface: "avait beau", gloss: "por más que / aunque" });

    const esGlosses = await extractParagraphLocalGlosses(
      "A duras penas lograron cruzar el puente.",
      "es",
      "en",
    );
    expect(esGlosses).toHaveLength(1);
    expect(esGlosses[0]).toMatchObject({ surface: "A duras penas", gloss: "barely / with difficulty" });

    const empty = await extractParagraphLocalGlosses("The cat sat on the mat.", "en", "es");
    expect(empty).toEqual([]);
  });

  it("fillGlossSlot pinta cápsula sin bloques de lectura, dispara callbacks y no entra en TTS ni marcas", () => {
    const root = chapter();
    const p = root.querySelector("p") as HTMLElement;
    const slot = showTranslationSlot(p, "es");
    const onEscalate = vi.fn();
    const onClose = vi.fn();

    fillGlossSlot(
      slot,
      [
        { surface: "wisdom", gloss: "sabiduría", kind: "word", position: 18 },
        { surface: "foolishness", gloss: "necedad", kind: "word", position: 40 },
      ],
      { onEscalate, onClose },
    );

    expect(slot.dataset.state).toBe("glosses");
    expect(slot.querySelector("p, li, blockquote")).toBeNull();
    expect(slot.querySelectorAll(".paragraph-translation__gloss-item")).toHaveLength(2);
    expect(slot.textContent).toContain("wisdom");
    expect(slot.textContent).toContain("sabiduría");

    const escalateBtn = slot.querySelector<HTMLButtonElement>(".paragraph-translation__escalate-btn");
    const closeBtn = slot.querySelector<HTMLButtonElement>(".paragraph-translation__close");
    expect(escalateBtn?.textContent).toBe("Traducir párrafo completo");
    expect(isInsideTranslationUi(escalateBtn)).toBe(true);
    expect(isInsideTranslationUi(closeBtn)).toBe(true);

    // Clics dentro de la cápsula no se propagan al lector
    const bubbleSpy = vi.fn();
    root.addEventListener("click", bubbleSpy);
    escalateBtn?.click();
    closeBtn?.click();
    expect(onEscalate).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(bubbleSpy).not.toHaveBeenCalled();

    // La voz y las marcas de vocabulario la saltan
    const { text } = collectTextPieces(root);
    expect(text).not.toContain("sabiduría");
    expect(text).not.toContain("Traducir párrafo completo");
    markWords(root, new Set(["sabiduría", "times"]), new Set(), "en");
    expect(root.querySelector(".paragraph-translation .saved-word")).toBeNull();
  });

  it("formatCompactGloss recorta definiciones largas de forma limpia", () => {
    expect(formatCompactGloss("Que dura poco; efímero, fugaz.")).toBe("Que dura poco");
    expect(formatCompactGloss("a ".repeat(60), 20).endsWith("…")).toBe(true);
  });
});
