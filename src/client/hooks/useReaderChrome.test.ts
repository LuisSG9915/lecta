// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useReaderChrome, type UseReaderChromeResult } from "./useReaderChrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// La barra se desvanece sola a los 3 s de abrir. Quien la pide (toque o
// desplazamiento hacia arriba) la quiere usar: vuelve entera y no se apaga.
describe("useReaderChrome: barra desvanecida", () => {
  let root: Root;
  let chrome: UseReaderChromeResult;

  beforeEach(() => {
    root = createRoot(document.createElement("div"));
    const Probe = () => {
      chrome = useReaderChrome();
      return null;
    };
    act(() => root.render(h(Probe)));
  });
  afterEach(() => act(() => root.unmount()));

  const toggle = () => act(() => chrome.setBarsVisible((v) => !v));
  const fade = () => act(() => chrome.setIsZenFaded(true));

  it("se desvanece sola al abrir el libro", () => {
    fade();
    expect([chrome.barsVisible, chrome.isZenFaded]).toEqual([true, true]);
  });

  it("un toque con la barra desvanecida la devuelve entera en vez de ocultarla", () => {
    fade();
    toggle();
    expect([chrome.barsVisible, chrome.isZenFaded]).toEqual([true, false]);
    toggle();
    expect(chrome.barsVisible).toBe(false);
  });

  it("pedida por el lector, el temporizador no la vuelve a desvanecer", () => {
    toggle();
    toggle();
    fade();
    expect([chrome.barsVisible, chrome.isZenFaded]).toEqual([true, false]);
  });

  it("desplazarse hacia arriba también la devuelve entera", () => {
    fade();
    act(() => chrome.setBarsVisible(true));
    expect([chrome.barsVisible, chrome.isZenFaded]).toEqual([true, false]);
  });
});
