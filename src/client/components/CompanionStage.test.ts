// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanionStage } from "./CompanionStage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("CompanionStage (saludos serenos sin culpa ni doble escudo)", () => {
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

  const baseProps = {
    name: "Michi",
    stage: 2,
    mood: "awake" as const,
    accessories: [] as string[],
    activeCare: null,
    onCare: vi.fn(),
    reducedMotion: true,
    streakDays: 5,
    greetingText: null,
    careStatusText: null,
    tryOnArticle: null,
    tryOnLevel: null,
    onClearTryOn: vi.fn(),
  };

  it("cuando aún no leyó hoy muestra un mensaje amable sin culpa ni 'Lectura pendiente hoy'", () => {
    act(() => {
      root.render(h(CompanionStage, { ...baseProps, hasReadToday: false }));
    });
    const text = host.textContent ?? "";
    expect(text).not.toContain("Lectura pendiente hoy");
    expect(text).not.toContain("Marcapáginas protector");
    expect(text).toContain("Cuando te apetezca, un par de páginas bastan");
  });

  it("cuando leyó hoy muestra un saludo sereno orientado al ritmo semanal, sin 'Plato lleno hoy'", () => {
    act(() => {
      root.render(
        h(CompanionStage, {
          ...baseProps,
          hasReadToday: true,
          weeklyReadDays: 3,
          weeklyTarget: 4,
        }),
      );
    });
    const text = host.textContent ?? "";
    expect(text).not.toContain("Plato lleno hoy");
    expect(text).not.toContain("Racha de");
    expect(text).toContain("Ya leíste hoy · 3 de 4 días esta semana");
  });

  it("muestra ritmo semanal sereno aunque aún no haya leído hoy", () => {
    act(() => {
      root.render(
        h(CompanionStage, {
          ...baseProps,
          hasReadToday: false,
          weeklyReadDays: 2,
          weeklyTarget: 4,
        }),
      );
    });
    const text = host.textContent ?? "";
    expect(text).toContain("2 de 4 días esta semana · a tu ritmo");
    expect(text).not.toContain("pendiente");
  });
});
