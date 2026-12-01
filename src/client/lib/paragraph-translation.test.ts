// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const translateParagraphResult = vi.fn();
vi.mock("./translate", () => ({
  translateParagraphResult: (...args: unknown[]) => translateParagraphResult(...args),
}));

import {
  addTranslateControls,
  fillPlanNote,
  fillTranslationSlot,
  hideTranslation,
  isInsideTranslationUi,
  paragraphSourceText,
  removeParagraphTranslationUi,
  resetParagraphTranslationCacheForTests,
  showTranslationSlot,
  translateParagraphCached,
} from "./paragraph-translation";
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
  translateParagraphResult.mockReset();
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
