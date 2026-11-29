// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { QuoteSearchResults } from "./QuoteSearchResults";
import type { SavedAnnotation } from "../../lib/idb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const quote = (over: Partial<SavedAnnotation>): SavedAnnotation => ({
  key: `b:${over.id}`,
  id: "p",
  bookHash: "b",
  kind: "passage",
  sectionIndex: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe("QuoteSearchResults", () => {
  it("separa citas y notas que coinciden, sin acentos", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() =>
      root.render(
        h(QuoteSearchResults, {
          query: "melancolia",
          quotes: [
            quote({ id: "1", text: "Una melancolía suave." }),
            quote({ id: "2", text: "Otra cosa.", note: "Pura melancolía" }),
            quote({ id: "3", text: "Nada que ver." }),
          ],
          bookTitle: () => "Niebla",
          onShowAll: () => undefined,
        }),
      ),
    );
    expect(host.textContent).toContain("Citas (1)");
    expect(host.textContent).toContain("Una melancolía suave.");
    expect(host.textContent).toContain("Notas (1)");
    expect(host.textContent).toContain("Pura melancolía");
    expect(host.textContent).not.toContain("Nada que ver.");
    act(() => root.unmount());
  });

  it("sin búsqueda no pinta nada", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() =>
      root.render(
        h(QuoteSearchResults, {
          query: "",
          quotes: [quote({ id: "1", text: "Hola" })],
          bookTitle: () => "",
          onShowAll: () => undefined,
        }),
      ),
    );
    expect(host.innerHTML).toBe("");
    act(() => root.unmount());
  });
});
