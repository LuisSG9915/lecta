// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { catLevelLabel, vocabLevelOf } from "./vocab-level";

// Escala única: θ = 4 − umbral zipf.
describe("vocabLevelOf", () => {
  it("corta en θ 1.75 (umbral 2.25) y 0.75 (umbral 3.25)", () => {
    expect(vocabLevelOf(2.5)).toBe("broad");
    expect(vocabLevelOf(1.75)).toBe("broad");
    expect(vocabLevelOf(1.74)).toBe("medium");
    expect(vocabLevelOf(0.75)).toBe("medium");
    expect(vocabLevelOf(0.74)).toBe("developing");
    expect(vocabLevelOf(-2.5)).toBe("developing");
  });

  it("el nivel de partida del nativo es «amplio» y el de segunda lengua «medio»", () => {
    expect(vocabLevelOf(4 - 2.0)).toBe("broad");
    expect(vocabLevelOf(4 - 3.0)).toBe("medium");
  });
});

describe("catLevelLabel", () => {
  it("devuelve etiquetas en español llano", () => {
    expect(catLevelLabel(2)).toBe("amplio");
    expect(catLevelLabel(1)).toBe("medio");
    expect(catLevelLabel(0)).toBe("en desarrollo");
  });
});
