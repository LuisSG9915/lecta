// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReaderPrepIntent } from "./useReaderPrepIntent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = Parameters<typeof useReaderPrepIntent>[0];

function Probe(props: Props) {
  useReaderPrepIntent(props);
  return null;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe("useReaderPrepIntent", () => {
  it("abre la preparación una sola vez cuando el lector queda listo", async () => {
    const openPrepManual = vi.fn();
    const render = (over: Partial<Props>) =>
      act(async () => {
        root.render(
          h(Probe, { requestKey: 1, ready: false, prepOpen: false, openPrepManual, ...over }),
        );
      });

    await render({ ready: false });
    expect(openPrepManual).not.toHaveBeenCalled();

    await render({ ready: true });
    expect(openPrepManual).toHaveBeenCalledTimes(1);

    // Re-render (otra identidad de la función, la hoja cerrada) no repite.
    await render({ ready: true, openPrepManual: () => openPrepManual() });
    await render({ ready: true });
    expect(openPrepManual).toHaveBeenCalledTimes(1);

    // Una petición nueva sí vuelve a abrir.
    await render({ ready: true, requestKey: 2 });
    expect(openPrepManual).toHaveBeenCalledTimes(2);
  });

  it("sin petición no abre nada y no duplica una hoja ya abierta", async () => {
    const openPrepManual = vi.fn();
    await act(async () => {
      root.render(h(Probe, { requestKey: null, ready: true, prepOpen: false, openPrepManual }));
    });
    expect(openPrepManual).not.toHaveBeenCalled();
    await act(async () => {
      root.render(h(Probe, { requestKey: 3, ready: true, prepOpen: true, openPrepManual }));
    });
    expect(openPrepManual).not.toHaveBeenCalled();
  });
});
