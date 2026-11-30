import { describe, expect, it } from "vitest";
import { samePlaceAfterRepaginate } from "./useReaderPageMetrics";

describe("samePlaceAfterRepaginate", () => {
  it("conserva la fracción leída cuando cambia el total de páginas", () => {
    // Última página de 218 → el visor se achica a 573 páginas → sigue al final.
    expect(samePlaceAfterRepaginate(217, 218, 573)).toBe(572);
    // Y de vuelta.
    expect(samePlaceAfterRepaginate(572, 573, 218)).toBe(217);
    expect(samePlaceAfterRepaginate(106, 213, 573)).toBe(286);
  });

  it("sin recuento previo útil o con el mismo total, deja la página", () => {
    expect(samePlaceAfterRepaginate(0, 1, 300)).toBe(0);
    expect(samePlaceAfterRepaginate(5, 40, 40)).toBe(5);
    expect(samePlaceAfterRepaginate(3, 10, 1)).toBe(3);
  });

  it("una página fuera de rango cuenta como la última", () => {
    expect(samePlaceAfterRepaginate(572, 218, 218)).toBe(572);
    expect(samePlaceAfterRepaginate(572, 218, 400)).toBe(399);
  });
});
