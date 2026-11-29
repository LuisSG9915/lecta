// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_INK_LEGEND, inkLabel, inkTag, loadInkLegend, saveInkLegend } from "./ink-legend";

describe("leyenda de tintas", () => {
  beforeEach(() => localStorage.clear());

  it("sin leyenda guardada usa los nombres por defecto", () => {
    expect(loadInkLegend()).toEqual(DEFAULT_INK_LEGEND);
    expect(inkLabel("salvia")).toBe("Salvia · Idea");
  });

  it("guarda nombres propios y un nombre vacío vuelve al de defecto", () => {
    saveInkLegend({ amber: "Estilo", salvia: "  ", dario: "Filosofía" });
    expect(loadInkLegend()).toEqual({ amber: "Estilo", salvia: "Idea", dario: "Filosofía" });
  });

  it("la etiqueta para Obsidian no lleva acentos ni espacios", () => {
    expect(inkTag("dario", { ...DEFAULT_INK_LEGEND, dario: "Citar después" })).toBe(
      "#dario-citar-despues",
    );
  });
});
