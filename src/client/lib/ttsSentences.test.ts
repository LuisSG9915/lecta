// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { buildSentenceMap, firstVisibleSentence, sentenceIndexAtBlockOffset, sentenceIndexForLanding } from "./ttsSentences";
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

describe("firstVisibleSentence", () => {
  const original = Range.prototype.getClientRects;
  afterEach(() => {
    Range.prototype.getClientRects = original;
  });
  // Un renglón de 20 px por cada 10 caracteres, desplazado `scrolled` px.
  const layout = (root: HTMLElement, place: (at: number) => { top: number; left: number }) => {
    Range.prototype.getClientRects = function (this: Range) {
      const before = document.createRange();
      before.setStart(root, 0);
      before.setEnd(this.startContainer, this.startOffset);
      const { top, left } = place(before.toString().length);
      return [new DOMRect(left, top, 5, 20)] as unknown as DOMRectList;
    };
  };
  const make = () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>Una frase corta. Otra frase igual. Tercera frase aquí. Cuarta y última.</p>";
    return { root, items: buildSentenceMap(root, 0, "es").items };
  };

  it("en desplazamiento salta las frases que ya quedaron por encima", () => {
    const { root, items } = make();
    layout(root, (at) => ({ top: at < 35 ? -40 : 10, left: 0 }));
    const at = firstVisibleSentence(items, root, { top: 0, bottom: 500, left: 0, right: 360 });
    expect(items[at].text).toContain("Tercera");
  });

  it("empieza por la frase cortada por el borde superior, no por la siguiente", () => {
    const { root, items } = make();
    layout(root, (at) => ({ top: at < 25 ? -40 : 10, left: 0 }));
    const at = firstVisibleSentence(items, root, { top: 0, bottom: 500, left: 0, right: 360 });
    expect(items[at].text).toContain("Otra");
  });

  it("en páginas toma la primera de la columna visible", () => {
    const { root, items } = make();
    layout(root, (at) => ({ top: 60, left: at < 35 ? -340 : 16 }));
    const at = firstVisibleSentence(items, root, { top: 60, bottom: 660, left: 16, right: 344 });
    expect(items[at].text).toContain("Tercera");
  });

  it("si una sola frase llena la vista, empieza por ella", () => {
    const { root, items } = make();
    layout(root, (at) => ({ top: at < 10 ? -100 : 900, left: 0 }));
    expect(firstVisibleSentence(items, root, { top: 0, bottom: 500, left: 0, right: 360 })).toBe(0);
  });

  it("sin geometría devuelve -1", () => {
    const { root, items } = make();
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    expect(firstVisibleSentence(items, root, { top: 0, bottom: 500, left: 0, right: 360 })).toBe(-1);
  });
});

describe("buildSentenceMap: renglones y frases largas", () => {
  const map = (html: string) => {
    const root = document.createElement("div");
    root.innerHTML = html;
    const { items, text } = buildSentenceMap(root, 0, "es");
    // Los offsets siguen señalando el texto real del nodo.
    for (const item of items) expect(text.slice(item.start, item.end).trim()).toBe(item.text);
    return items.map((item) => item.text);
  };

  it("un salto de línea dentro del párrafo no corta la frase (Gutenberg)", () => {
    expect(map("<p>Era uno de esos jóvenes\nacomodados que <em>viajan\nen</em> verano.\nOtra frase.</p>")).toEqual([
      "Era uno de esos jóvenes acomodados que viajan en verano.",
      "Otra frase.",
    ]);
  });

  it("\\r\\n conserva la cuenta de caracteres", () => {
    const [first] = map("<p>Primera\r\nparte. Segunda.</p>");
    expect(first.replace(/\s+/g, " ")).toBe("Primera parte.");
  });

  it("los versos separados con <br> siguen siendo unidades", () => {
    expect(map("<p>Verde que te quiero verde<br>\nverde viento<br>\nverdes ramas</p>")).toEqual([
      "Verde que te quiero verde",
      "verde viento",
      "verdes ramas",
    ]);
  });

  it("dos párrafos no se unen", () => {
    expect(map("<p>Sin punto final</p>\n<p>Otro párrafo</p>")).toEqual(["Sin punto final", "Otro párrafo"]);
  });

  it("una frase muy larga se parte en su puntuación, sin perder texto", () => {
    const long = Array.from({ length: 12 }, (_, i) => `una parte número ${i} de la frase larga`).join(", ") + ".";
    const parts = map(`<p>${long}</p>`);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(240);
    for (const part of parts.slice(0, -1)) expect(part).toMatch(/,$/);
    expect(parts.join(" ")).toBe(long);
  });

  it("sin puntuación parte entre palabras; una frase normal queda entera", () => {
    const words = Array.from({ length: 60 }, () => "palabra").join(" ");
    expect(map(`<p>${words}</p>`).join(" ")).toBe(words);
    expect(map(`<p>${words}</p>`).every((p) => p.length <= 240 && !/\S-$/.test(p))).toBe(true);
    const normal = "Una frase, con sus comas, que cabe de sobra en el límite.";
    expect(map(`<p>${normal}</p>`)).toEqual([normal]);
  });
});
