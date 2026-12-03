// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StudyPlanCard from "./StudyPlanCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let reply: { status: number; body: unknown } = { status: 200, body: {} };
vi.mock("../lib/account-fetch", () => ({
  accountFetch: vi.fn(async () => ({
    status: reply.status,
    ok: reply.status >= 200 && reply.status < 300,
    json: async () => reply.body,
  })),
}));

describe("StudyPlanCard (dosis diaria amable sin alarmas de backlog)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("acota la dosis del día a 5 palabras (~2 min) y sustituye el aviso de backlog acumulado por nota serena", async () => {
    reply = {
      status: 200,
      body: {
        empty: false,
        days: [
          { offset: 0, reviews: 42 },
          { offset: 1, reviews: 18 },
          { offset: 2, reviews: 0 },
        ],
        backlog: 35,
        readingMinutes: 15,
        minutesToday: 17,
        habit: "default",
        habitSamples: [],
        next: { bookHash: "b1", sectionIndex: 1 },
      },
    };

    await act(async () => {
      root.render(h(StudyPlanCard, { books: [{ hash: "b1", title: "Pedro Páramo" }] }));
    });

    const text = host.textContent ?? "";
    expect(text).toContain("dosis amable de 5 palabras · ~2 min");
    expect(text).not.toContain("42 repasos");
    expect(text).not.toContain("35 repasos más esperan");
    expect(text).toContain("El resto se reparte con calma más adelante");
  });
});
