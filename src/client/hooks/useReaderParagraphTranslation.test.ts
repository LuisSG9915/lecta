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
import { resetParagraphTranslationCacheForTests } from "../lib/paragraph-translation";

const P1 = "It was the best of times, it was the worst of times.";

type Props = { enabled: boolean; language: string; signedIn: boolean; layout?: string };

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

  it("con el interruptor y un libro en inglés cada párrafo lleva su control", async () => {
    await render({ enabled: true, language: "en", signedIn: true });
    expect(book.querySelectorAll(".paragraph-translate-btn")).toHaveLength(2);
    // Controles sin texto: las rutas de la voz no cambian, no se la interrumpe.
    expect(onDomMutated).not.toHaveBeenCalled();
  });

  it("sin interruptor, en español, sin sesión o sin «Usar IA» no hay controles", async () => {
    await render({ enabled: false, language: "en", signedIn: true });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();
    await render({ enabled: true, language: "es", signedIn: true });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();
    await render({ enabled: true, language: "en", signedIn: false });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();
    useAi = false;
    await render({ enabled: true, language: "en", signedIn: true });
    expect(book.querySelector(".paragraph-translate-btn")).toBeNull();
  });

  it("apagar el interruptor quita controles y traducciones", async () => {
    translateParagraphResult.mockResolvedValue({ ok: true, translation: "Era el mejor de los tiempos." });
    await render({ enabled: true, language: "en", signedIn: true });
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    expect(book.querySelector(".paragraph-translation")).not.toBeNull();
    await render({ enabled: false, language: "en", signedIn: true });
    expect(book.querySelector(".paragraph-translation, .paragraph-translate-btn")).toBeNull();
  });

  it("tocar pide la traducción, la pinta debajo y otro toque la pliega sin otra petición", async () => {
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

  it("un fallo quita el hueco y avisa", async () => {
    translateParagraphResult.mockResolvedValue({ ok: false, reason: "error" });
    await render({ enabled: true, language: "en", signedIn: true });
    await act(async () => toggle(book.querySelector("p") as HTMLElement));
    expect(book.querySelector(".paragraph-translation")).toBeNull();
    expect(setToastMessage).toHaveBeenCalledWith("No se pudo traducir ahora.");
  });
});
