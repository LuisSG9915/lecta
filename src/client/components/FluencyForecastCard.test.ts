// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FluencyForecastCard from "./FluencyForecastCard";
import { buildFluencyForecast } from "../../shared/fluency-forecast";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let reply: { status: number; body: unknown } = { status: 200, body: {} };
vi.mock("../lib/account-fetch", () => ({
  accountFetch: vi.fn(async () => ({
    status: reply.status,
    ok: reply.status >= 200 && reply.status < 300,
    json: async () => reply.body,
  })),
}));

describe("FluencyForecastCard", () => {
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

  it("muestra palabras consolidadas y siguiente peldaño realista sin mensajes desmoralizadores", async () => {
    const now = Date.UTC(2026, 10, 25);
    const week = 7 * 86_400_000;
    const stamps: number[] = [];
    for (let w = 0; w < 4; w++) {
      for (let k = 0; k < 10; k++) stamps.push(now - w * week - 1000 - k);
    }
    reply = {
      status: 200,
      body: {
        lang: "en",
        forecast: buildFluencyForecast({ now, consolidatedAt: stamps, baseVocab: 1500 }),
      },
    };

    await act(async () => {
      root.render(h(FluencyForecastCard, { lang: "en" }));
    });

    const text = host.textContent ?? "";
    expect(text).toContain("40 palabras consolidadas");
    expect(text).toContain("50 palabras");
    expect(text).toContain("10 palabras consolidadas por semana");
    expect(text).not.toContain("Hoy entiendes cerca del");
    expect(text).not.toContain("un libro típico");
    expect(text).not.toContain("más de 5 años");
    expect(text).not.toContain("en unos 2 años");
  });

  it("con no-data pero palabras consolidadas, reconoce las que ya lleva", async () => {
    const now = Date.UTC(2026, 10, 25);
    reply = {
      status: 200,
      body: {
        lang: "es",
        forecast: buildFluencyForecast({ now, consolidatedAt: [now - 1000, now - 2000] }),
      },
    };

    await act(async () => {
      root.render(h(FluencyForecastCard, { lang: "es" }));
    });

    const text = host.textContent ?? "";
    expect(text).toContain("2 palabras consolidadas");
    expect(text).not.toContain("Hoy entiendes cerca del");
  });
});
