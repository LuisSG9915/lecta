// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const translateParagraphResult = vi.fn();
vi.mock("../lib/translate", () => ({
  translateParagraphResult: (...args: unknown[]) => translateParagraphResult(...args),
}));
let useAi = true;
vi.mock("../lib/ai-pref", () => ({ loadUseAi: vi.fn(async () => useAi) }));

import { useReaderParagraphTranslation } from "./useReaderParagraphTranslation";
import {
  getBilingualAutonomySummary,
  resetParagraphTranslationCacheForTests,
} from "../lib/paragraph-translation";
import { clearLexiconMemoryCache, primeLexiconMemoryCache } from "../lib/lexicon";
import { resetBilingualAutonomyStore } from "../lib/phrases";
import { saveNativeLanguage } from "../lib/settings";

const P1 = "It was the best of times, it was the worst of times.";
const P_IDIOM = "He took it for granted that ephemeral peace was at stake.";

type Props = {
  enabled: boolean;
  language: string;
  nativeLanguage?: string;
  signedIn: boolean;
  layout?: string;
};

describe("useReaderParagraphTranslation", () => {
  let host: HTMLDivElement;
  let book: HTMLDivElement;
  let root: Root;
  let toggle: (p: HTMLElement) => Promise<void>;
  const remeasure = vi.fn();
  const onDomMutated = vi.fn();
  const setToastMessage = vi.fn();
  const layoutRef = { current: "scroll" };

  function Harness(props: Props) {
    toggle = useReaderParagraphTranslation({
      state: "ready",
      sectionIndex: 0,
      language: props.language,
      nativeLanguage: props.nativeLanguage,
      enabled: props.enabled,
      signedIn: props.signedIn,
      containerRef: { current: book },
      layoutRef,
      ttsRef: { current: { onDomMutated } },
      remeasure,
      captureDbScope: () => ({}) as never,
      setToastMessage,
    });
    return null;
  }

  async function render(props: Props) {
    layoutRef.current = props.layout ?? "scroll";
    await act(async () => {
      root.render(h(Harness, props));
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    useAi = true;
    localStorage.clear();
    saveNativeLanguage("es");
    resetBilingualAutonomyStore();
    clearLexiconMemoryCache();
    resetParagraphTranslationCacheForTests();
    translateParagraphResult.mockReset();
    remeasure.mockReset();
    onDomMutated.mockReset();
    setToastMessage.mockReset();
    host = document.createElement("div");
    book = document.createElement("div");
    book.innerHTML = `<p>${P1}</p><p>The second paragraph has enough letters.</p>`;
    document.body.append(host, book);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
  });

  it("con el interruptor y un libro L2 cada párrafo lleva su control con el código del idioma nativo", async () => {
    await render({ enabled: true, language: "en", signedIn: true });
    const btns = book.querySelectorAll<HTMLButtonElement>(".paragraph-translate-btn");
    expect(btns).toHaveLength(2);
    expect(btns[0].dataset.targetLang).toBe("ES");
    // Controles sin texto: las rutas de la voz no cambian, no se la interrumpe.
    expect(onDomMutated).not.toHaveBeenCalled();
  });

  it("generaliza a cualquier par L2 (fr→es, es→en) y se desactiva cuando language === nativeLanguage", async () => {
    // Libro en francés con nativo español
    await render({ enabled: true, language: "fr-FR", nativeLanguage: "es", signedIn: true });
    expect(book.querySelector<HTMLButtonElement>(".paragraph-translate-btn")?.dataset.targetLang).toBe("ES");

    // Libro en español con nativo inglés (vía localStorage sin pasar prop explícita)
    saveNativeLanguage("en");
    await render({ enabled: true, language: "es-MX", signedIn: true });
    expect(book.querySelector<HTMLButtonElement>(".paragraph-translate-btn")?.dataset.targetLang).toBe("EN");

    // Mismo idioma (en-US === en): no muestra controles
    await render({ enabled: true, language: "en-US", signedIn: true });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();
  });

  it("sin interruptor o en idioma nativo no hay controles; sin sesión ni IA sí hay Paso 1 offline", async () => {
    await render({ enabled: false, language: "en", signedIn: true });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();
    await render({ enabled: true, language: "es", signedIn: true });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();

    // Paso 1 (glosas locales) no requiere sesión ni cuota IA
    await render({ enabled: true, language: "en", signedIn: false });
    expect(book.querySelectorAll(".paragraph-translate-btn")).toHaveLength(2);
    useAi = false;
    await render({ enabled: true, language: "en", signedIn: true });
    expect(book.querySelectorAll(".paragraph-translate-btn")).toHaveLength(2);
  });

  it("Paso 1 → Paso 2: muestra glosas locales (0 IA), permite cerrar o escalar a traducción completa y registra autonomía", async () => {
    primeLexiconMemoryCache({
      "en:ephemeral": [
        {
          entryId: "1",
          lemma: "ephemeral",
          pos: "adjetivo",
          freqRank: 9000,
          zipf: 3.1,
          senses: [{ definition: "Que dura muy poco.", example: null, senseOrder: 1 }],
        },
      ],
    });
    book.innerHTML = `<p>${P_IDIOM}</p>`;
    translateParagraphResult.mockResolvedValue({
      ok: true,
      translation: "Dio por sentado que la paz efímera estaba en juego.",
    });

    await render({ enabled: true, language: "en", nativeLanguage: "es", signedIn: true });
    const p = book.querySelector("p") as HTMLElement;

    // Paso 1: 0 llamadas a IA, glosas locales visibles
    await act(async () => toggle(p));
    expect(translateParagraphResult).not.toHaveBeenCalled();
    const slot = p.nextElementSibling as HTMLElement;
    expect(slot.dataset.state).toBe("glosses");
    expect(slot.textContent).toContain("took it for granted");
    expect(slot.textContent).toContain("ephemeral");
    expect(slot.textContent).toContain("at stake");
    expect(getBilingualAutonomySummary("en")).toMatchObject({
      resolvedStep1: 1,
      escalatedStep2: 0,
      step1ResolutionRate: 1,
    });

    // Botón cerrar pliega la cápsula y mantiene el párrafo contado como resuelto en Paso 1
    const closeBtn = slot.querySelector<HTMLButtonElement>(".paragraph-translation__close");
    await act(async () => {
      closeBtn?.click();
    });
    expect(book.querySelector(".paragraph-translation")).toBeNull();
    expect(getBilingualAutonomySummary("en")).toMatchObject({ resolvedStep1: 1, escalatedStep2: 0 });

    // Reabrir y escalar a Paso 2 con «Traducir párrafo completo»
    await act(async () => toggle(p));
    const escalateBtn = book.querySelector<HTMLButtonElement>(".paragraph-translation__escalate-btn");
    expect(escalateBtn?.textContent).toBe("Traducir párrafo completo");
    await act(async () => {
      escalateBtn?.click();
      await Promise.resolve();
    });

    expect(translateParagraphResult).toHaveBeenCalledTimes(1);
    expect(translateParagraphResult).toHaveBeenCalledWith(P_IDIOM, "en", "es", expect.anything());
    const afterSlot = p.nextElementSibling as HTMLElement;
    expect(afterSlot.dataset.state).toBe("done");
    expect(afterSlot.textContent).toBe("Dio por sentado que la paz efímera estaba en juego.");
    // 1 resuelto en Paso 1 + 1 escalado a Paso 2 (sin doble conteo del 2.º)
    expect(getBilingualAutonomySummary("en")).toMatchObject({
      resolvedStep1: 1,
      escalatedStep2: 1,
      totalAssisted: 2,
      step1ResolutionRate: 0.5,
    });
  });

  it("en Paso 1 sin sesión o con «Usar IA» apagado, escalar avisa y conserva las glosas locales sin llamar a IA", async () => {
    book.innerHTML = `<p>${P_IDIOM}</p>`;
    await render({ enabled: true, language: "en", nativeLanguage: "es", signedIn: false });
    const p = book.querySelector("p") as HTMLElement;
    await act(async () => toggle(p));
    const escalateBtn = book.querySelector<HTMLButtonElement>(".paragraph-translation__escalate-btn");
    await act(async () => {
      escalateBtn?.click();
      await Promise.resolve();
    });
    expect(translateParagraphResult).not.toHaveBeenCalled();
    expect(setToastMessage).toHaveBeenCalledWith("Inicia sesión para traducir el párrafo completo.");
    expect(book.querySelector(".paragraph-translation")?.getAttribute("data-state")).toBe("glosses");
  });

  it("apagar el interruptor quita controles y traducciones", async () => {
    translateParagraphResult.mockResolvedValue({ ok: true, translation: "Era el mejor de los tiempos." });
    await render({ enabled: true, language: "en", signedIn: true });
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    expect(book.querySelector(".paragraph-translation")).not.toBeNull();
    await render({ enabled: false, language: "en", signedIn: true });
    expect(book.querySelector(".paragraph-translation, .paragraph-translate-btn")).toBeNull();
  });

  it("sin glosas locales pasa directo al Paso 2, pinta debajo y otro toque la pliega sin otra petición", async () => {
    translateParagraphResult.mockResolvedValue({ ok: true, translation: "Era el mejor de los tiempos." });
    await render({ enabled: true, language: "en", signedIn: true });
    const p = book.querySelector("p") as HTMLElement;
    await act(async () => toggle(p));
    const slot = p.nextElementSibling as HTMLElement;
    expect(slot.className).toBe("paragraph-translation");
    expect(slot.textContent).toBe("Era el mejor de los tiempos.");
    expect(p.textContent).toBe(P1);
    expect(onDomMutated).toHaveBeenCalled();
    await act(async () => toggle(p));
    expect(book.querySelector(".paragraph-translation")).toBeNull();
    await act(async () => toggle(p));
    expect(book.querySelector(".paragraph-translation")?.textContent).toBe("Era el mejor de los tiempos.");
    expect(translateParagraphResult).toHaveBeenCalledTimes(1);
  });

  it("envía from/to según el par de idiomas (ej. fr → es y es → en)", async () => {
    translateParagraphResult.mockResolvedValue({ ok: true, translation: "Traducción de prueba." });
    book.innerHTML = "<p>La lumière du matin illuminait doucement la chambre.</p>";
    await render({ enabled: true, language: "fr", nativeLanguage: "es", signedIn: true });
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    expect(translateParagraphResult).toHaveBeenCalledWith(
      "La lumière du matin illuminait doucement la chambre.",
      "fr",
      "es",
      expect.anything(),
    );
  });

  it("en páginas repagina una vez por cambio de alto, sin bucle", async () => {
    translateParagraphResult.mockResolvedValue({ ok: true, translation: "Era el mejor de los tiempos." });
    await render({ enabled: true, language: "en", signedIn: true, layout: "pages" });
    const afterControls = remeasure.mock.calls.length;
    expect(afterControls).toBe(1);
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    // «Traduciendo…» y luego el texto final: dos cambios, dos remedidos.
    expect(remeasure.mock.calls.length - afterControls).toBe(2);
    // Un re-render sin cambios no vuelve a tocar el DOM ni a repaginar.
    await render({ enabled: true, language: "en", signedIn: true, layout: "pages" });
    expect(remeasure.mock.calls.length - afterControls).toBe(2);
  });

  it("sin cortesía de IA deja la nota de Lecta+ en el hueco", async () => {
    translateParagraphResult.mockResolvedValue({ ok: false, reason: "plan" });
    await render({ enabled: true, language: "en", signedIn: true });
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    const slot = book.querySelector(".paragraph-translation") as HTMLElement;
    expect(slot.dataset.state).toBe("plan");
    expect(slot.textContent).toContain("Ver Lecta+");
  });

  it("un fallo directo quita el hueco y avisa; un fallo al escalar desde Paso 1 restaura las glosas locales", async () => {
    translateParagraphResult.mockResolvedValue({ ok: false, reason: "error" });
    await render({ enabled: true, language: "en", signedIn: true });
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    expect(book.querySelector(".paragraph-translation")).toBeNull();
    expect(setToastMessage).toHaveBeenCalledWith("No se pudo traducir ahora.");

    // Con glosas locales: fallo de red restaura Paso 1
    book.innerHTML = `<p>${P_IDIOM}</p>`;
    const p2 = book.querySelector("p") as HTMLElement;
    await act(async () => toggle(p2));
    const escalateBtn = book.querySelector<HTMLButtonElement>(".paragraph-translation__escalate-btn");
    await act(async () => {
      escalateBtn?.click();
      await Promise.resolve();
    });
    expect(book.querySelector(".paragraph-translation")?.getAttribute("data-state")).toBe("glosses");
    expect(book.querySelector(".paragraph-translation")?.textContent).toContain("took it for granted");
  });
});
