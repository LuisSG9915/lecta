import { describe, expect, it } from "vitest";
import { sentenceIndexAtBlockOffset, sentenceIndexForLanding } from "./ttsSentences";
import type { SentenceLayoutItem } from "./ttsTypes";

const items = (...texts: string[]) => texts.map((text) => ({ text })) as SentenceLayoutItem[];

describe("sentenceIndexForLanding", () => {
  const landing = { sentenceIndex: 1, paragraphText: "Segunda frase aquí.", anchor: "Primera frase. Segunda frase aquí." };

  it("usa el índice guardado si el texto coincide", () => {
    expect(sentenceIndexForLanding(items("Primera frase.", "Segunda frase aquí."), landing)).toBe(1);
  });

  it("busca por texto si el mapa se desplazó", () => {
    expect(sentenceIndexForLanding(items("Nueva.", "Primera frase.", "Segunda frase aquí."), landing)).toBe(2);
  });

  it("devuelve -1 si ya no está", () => {
    expect(sentenceIndexForLanding(items("Otra cosa."), landing)).toBe(-1);
  });
});

describe("sentenceIndexAtBlockOffset", () => {
  const list = items("Antes en otro bloque.", "La primera del párrafo.", "Luego la segunda frase.", "Y la tercera, al final.");
  const block = "La primera del párrafo. Luego la segunda frase. Y la tercera, al final.";

  it("elige la oración donde cae el punto", () => {
    expect(sentenceIndexAtBlockOffset(list, block, block.indexOf("segunda"))).toBe(2);
    expect(sentenceIndexAtBlockOffset(list, block, block.indexOf("tercera"))).toBe(3);
    expect(sentenceIndexAtBlockOffset(list, block, 0)).toBe(1);
  });

  it("sin oraciones del bloque devuelve -1", () => {
    expect(sentenceIndexAtBlockOffset(list, "Un párrafo que no se lee.", 3)).toBe(-1);
  });
});
