// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayHandle } from "../lib/history";
import { useSelectionBackLayer } from "./useSelectionBackLayer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Con texto seleccionado, «atrás» quita la selección; antes cerraba el libro.
describe("useSelectionBackLayer", () => {
  let root: Root;
  let take: () => OverlayHandle | null;
  const clear = vi.fn();

  const Probe = ({ open }: { open: boolean }) => {
    take = useSelectionBackLayer(open, clear);
    return null;
  };
  const render = (open: boolean) => act(() => root.render(h(Probe, { open })));
  const back = () =>
    act(async () => {
      history.back();
      await new Promise((r) => setTimeout(r, 30));
    });
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

  beforeEach(() => {
    clear.mockClear();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    act(() => root.unmount());
    await settle();
  });

  it("«atrás» limpia la selección", async () => {
    render(true);
    await back();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("cerrar el menú por otra vía retira su entrada del historial", async () => {
    const before = history.state;
    render(true);
    expect(history.state).not.toEqual(before);
    render(false);
    await settle();
    expect(history.state).toEqual(before);
    expect(clear).not.toHaveBeenCalled();
  });

  it("al pasar a la ficha, la entrada se cede y cerrar el menú no la retira", async () => {
    render(true);
    const state = history.state;
    const handle = take();
    expect(handle).not.toBeNull();
    render(false);
    await settle();
    expect(history.state).toEqual(state);
    expect(take()).toBeNull();
    handle!.release();
    await settle();
  });
});
