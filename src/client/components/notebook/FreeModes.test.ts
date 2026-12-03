// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { FreeModes } from "./FreeModes";
import type { PracticeMode } from "../../lib/notebook-model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const counts = new Proxy({}, { get: () => 3 }) as Record<PracticeMode, number>;

const render = (locked: boolean) => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onStartPractice = vi.fn();
  act(() =>
    root.render(
      h(FreeModes, {
        eligibleCount: counts,
        reviewWordCount: 4,
        learnableCount: 0,
        practiceNote: "",
        onStartPractice,
        onToggleWorkshop: vi.fn(),
        locked,
      }),
    ),
  );
  return { host, root, onStartPractice };
};

describe("FreeModes y Lecta+", () => {
  it("muestra 3 gestos literarios claros (libres en free) y la Micro-lectura de 60 s (Lecta+)", () => {
    const { host, root, onStartPractice } = render(true);
    const cards = Array.from(host.querySelectorAll<HTMLButtonElement>(".nb-free-mode-card"));
    expect(cards).toHaveLength(4);
    const byName = (name: string) =>
      cards.find((b) => b.querySelector(".nb-free-mode-name")?.textContent === name)!;

    for (const name of ["Escena real", "Puente de precisión", "Escribir con tu voz"]) {
      expect(byName(name)).toBeTruthy();
      expect(byName(name).disabled).toBe(false);
    }
    expect(byName("Micro-lectura de 60 s").disabled).toBe(true);
    expect(host.querySelector(".plan-note")?.textContent).toContain("Lecta+");

    // Sin modos escolares (Categoría ni anagramas)
    const names = cards.map((c) => c.querySelector(".nb-free-mode-name")?.textContent);
    expect(names).not.toContain("Categoría");
    expect(names).not.toContain("Sílabas de Tinta");

    act(() => byName("Puente de precisión").click());
    expect(onStartPractice).toHaveBeenCalledWith("bridge");
    act(() => root.unmount());
  });

  it("con Lecta+ todos los gestos y la Micro-lectura están disponibles y sin nota", () => {
    const { host, root } = render(false);
    const buttons = host.querySelectorAll<HTMLButtonElement>(".nb-free-mode-card");
    expect(buttons).toHaveLength(4);
    expect(Array.from(buttons).every((b) => !b.disabled)).toBe(true);
    expect(host.querySelector(".plan-note")).toBeNull();
    act(() => root.unmount());
  });
});
