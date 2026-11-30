// @vitest-environment jsdom
import { act, createElement as h, StrictMode, useRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Dialog from "../components/Dialog";
import Sheet from "../components/Sheet";
import type { OverlayHandle } from "../lib/history";
import { useReaderQuoteOverlay } from "./useReaderQuoteOverlay";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// Historial simulado: pushState real de jsdom, y back() que aterriza en
// la entrada anterior cuando el test lo decide (en el navegador es
// asíncrono). Así se ve la cuenta de back() debidos de history.ts.
type State = { lecta?: number; s?: string } | null;
let trail: State[] = [];
let pendingBacks = 0;
let backSpy: ReturnType<typeof vi.spyOn>;
let pushSpy: ReturnType<typeof vi.spyOn>;

const landBacks = () =>
  act(() => {
    while (pendingBacks > 0) {
      pendingBacks -= 1;
      trail.pop();
      history.replaceState(trail[trail.length - 1] ?? {}, "");
      window.dispatchEvent(new Event("popstate"));
    }
  });
// «Atrás» del usuario: igual que un back() pero sin haberlo pedido la app.
const userBack = () => {
  pendingBacks += 1;
  landBacks();
};
const liveEntries = () => trail.length;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  history.replaceState({}, "");
  trail = [];
  pendingBacks = 0;
  const realPush = History.prototype.pushState;
  pushSpy = vi.spyOn(history, "pushState").mockImplementation(function (
    this: History,
    data: unknown,
    unused: string,
  ) {
    trail.push(data as State);
    realPush.call(history, data, unused);
  });
  backSpy = vi.spyOn(history, "back").mockImplementation(() => {
    pendingBacks += 1;
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  landBacks();
  host.remove();
  document.body.innerHTML = "";
  backSpy.mockRestore();
  pushSpy.mockRestore();
});

const render = (node: ReactNode) => act(() => root.render(node));
const panel = () => host.querySelector("[role='dialog']") as HTMLElement;
const finishAnimation = () =>
  act(() => {
    panel().dispatchEvent(new Event("animationend", { bubbles: true }));
  });

const kinds = [
  ["Dialog", Dialog],
  ["Sheet", Sheet],
] as const;

describe.each(kinds)("%s cierra con «atrás»", (_name, Component) => {
  const view = (onClose: () => void, closeOnBack?: boolean) =>
    h(Component, {
      label: "Prueba",
      onClose,
      closeOnBack,
      children: h("button", { type: "button", "data-dialog-close": "", "data-sheet-close": "" }, "x"),
    });

  it("«atrás» anima el cierre y llama a onClose una vez", () => {
    const onClose = vi.fn();
    render(view(onClose));
    expect(liveEntries()).toBe(1);
    userBack();
    expect(panel().getAttribute("data-closing")).toBe("true");
    finishAnimation();
    expect(onClose).toHaveBeenCalledTimes(1);
    render(null);
    expect(backSpy).not.toHaveBeenCalled();
    expect(liveEntries()).toBe(0);
  });

  it("Escape libera la capa al empezar a cerrar y no retrocede dos veces", () => {
    const onClose = vi.fn();
    render(view(onClose));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(backSpy).toHaveBeenCalledTimes(1);
    finishAnimation();
    render(null);
    expect(backSpy).toHaveBeenCalledTimes(1);
    landBacks();
    expect(liveEntries()).toBe(0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("con StrictMode deja una sola entrada y un «atrás» la cierra", () => {
    const onClose = vi.fn();
    render(h(StrictMode, null, view(onClose)));
    // El doble montaje empuja, libera (back debido) y vuelve a empujar.
    landBacks();
    expect(liveEntries()).toBe(1);
    const backsBefore = backSpy.mock.calls.length;
    userBack();
    finishAnimation();
    expect(onClose).toHaveBeenCalledTimes(1);
    render(null);
    expect(backSpy.mock.calls.length).toBe(backsBefore);
    expect(liveEntries()).toBe(0);
  });

  it("montar, desmontar y volver a montar no deja entradas huérfanas", () => {
    render(view(() => {}));
    render(null);
    landBacks();
    expect(liveEntries()).toBe(0);
    const onClose = vi.fn();
    render(view(onClose));
    expect(liveEntries()).toBe(1);
    userBack();
    finishAnimation();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closeOnBack={false} no toca el historial", () => {
    const onClose = vi.fn();
    render(view(onClose, false));
    expect(pushSpy).not.toHaveBeenCalled();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    finishAnimation();
    render(null);
    expect(backSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// Caso doble real del lector: el llamador ya empuja su capa
// (useReaderQuoteOverlay) y el Dialog va con closeOnBack={false}. Un solo
// «atrás» lo cierra y no queda ninguna entrada en el historial.
describe("capa del llamador + Dialog", () => {
  function QuoteHost({ closeOnBack }: { closeOnBack: boolean }) {
    const [quote, setQuote] = useState<string | null>("cita");
    const quoteReleaseRef = useRef<OverlayHandle | null>(null);
    useReaderQuoteOverlay({ quoteCard: quote, setQuoteCard: setQuote, quoteReleaseRef });
    return quote
      ? h(Dialog, { label: "Cita", onClose: () => setQuote(null), closeOnBack, children: quote })
      : null;
  }

  it("con closeOnBack={false} una sola entrada y un «atrás» cierra", () => {
    render(h(QuoteHost, { closeOnBack: false }));
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(liveEntries()).toBe(1);
    userBack();
    expect(panel()).toBeNull();
    expect(backSpy).not.toHaveBeenCalled();
    expect(liveEntries()).toBe(0);
  });

  it("sin closeOnBack={false} serían dos capas y un back() de más", () => {
    render(h(QuoteHost, { closeOnBack: true }));
    expect(pushSpy).toHaveBeenCalledTimes(2);
    expect(liveEntries()).toBe(2);
    userBack();
    expect(backSpy).toHaveBeenCalledTimes(1);
  });
});
