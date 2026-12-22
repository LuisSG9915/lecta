// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReaderZenFade } from "./useReaderZenFade";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Con la barra desvanecida, el dedo solo la despierta sobre la propia barra
// (para que el botón reciba el toque). Más abajo decide el toque completo:
// si `touchstart` la despertara antes, el click la ocultaría.
describe("useReaderZenFade", () => {
  let root: Root;
  const reset = vi.fn();

  beforeEach(() => {
    reset.mockClear();
    root = createRoot(document.createElement("div"));
    const Probe = () => {
      useReaderZenFade({
        isZenFaded: true,
        resetZenFadeTimer: reset,
        lastActivityAtRef: { current: 0 },
        lastPointerCheckRef: { current: -1_000 },
        zenFadeTimerRef: { current: null },
      });
      return null;
    };
    act(() => root.render(h(Probe)));
  });
  afterEach(() => act(() => root.unmount()));

  const touch = (clientY: number) =>
    window.dispatchEvent(Object.assign(new Event("touchstart"), { touches: [{ clientY }] }));
  const move = (pointerType: string) =>
    window.dispatchEvent(Object.assign(new Event("pointermove"), { clientY: 200, pointerType }));

  it("despierta al tocar sobre la barra", () => {
    touch(27);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("no despierta al tocar el texto, aunque sea en el tercio superior", () => {
    touch(150);
    expect(reset).not.toHaveBeenCalled();
  });

  it("el temblor del dedo no despierta", () => {
    move("touch");
    expect(reset).not.toHaveBeenCalled();
  });

  it("mover el ratón despierta", () => {
    move("mouse");
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
