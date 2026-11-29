// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyPassageMarks, findPassageRange, passageAtNode } from "./passage-marks";
import type { SavedAnnotation } from "./idb";

const container = (html: string) => {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
};

describe("findPassageRange", () => {
  it("encuentra un pasaje dentro de un párrafo", () => {
    const c = container("<p>La casa de los espíritus estaba quieta.</p>");
    const range = findPassageRange(c, { text: "de los espíritus" });
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe("de los espíritus");
  });

  it("cruza elementos en línea (em/strong)", () => {
    const c = container("<p>Will <em>divisó un</em> movimiento claro.</p>");
    const range = findPassageRange(c, { text: "divisó un movimiento" });
    expect(range).not.toBeNull();
    expect(range?.toString().replace(/\s+/g, " ")).toBe("divisó un movimiento");
  });

  it("cruza párrafos como lo hace una selección", () => {
    const c = container("<p>final del primero.</p><p>Inicio del segundo.</p>");
    const range = findPassageRange(c, { text: "final del primero. Inicio" });
    expect(range).not.toBeNull();
    // Range.toString() concatena nodos sin separador entre párrafos.
    expect(range?.toString().replace(/\s+/g, "")).toBe(
      "finaldelprimero.Inicio",
    );
  });

  it("ignora acentos y mayúsculas al ubicar", () => {
    const c = container("<p>Corazón delator.</p>");
    expect(findPassageRange(c, { text: "corazon" })?.toString()).toBe("Corazón");
  });

  it("encuentra la oración con <em> pegado a la puntuación", () => {
    const c = container("<p>Era una <em>quimera</em>, dijo él.</p>");
    expect(findPassageRange(c, { text: "Era una quimera, dijo él." })?.toString()).toBe(
      "Era una quimera, dijo él.",
    );
  });

  it("encuentra la oración con palabras partidas en spans (anclas biónicas)", () => {
    const c = container(
      '<p><span class="b"><span class="a">qui</span>mera</span> <span class="b"><span class="a">ve</span>loz</span>.</p>',
    );
    expect(findPassageRange(c, { text: "quimera veloz." })?.toString()).toBe("quimera veloz.");
  });

  it("devuelve null cuando el texto no está", () => {
    const c = container("<p>otro contenido</p>");
    expect(findPassageRange(c, { text: "no existe" })).toBeNull();
  });
});

const passage = (over: Partial<SavedAnnotation>): SavedAnnotation => ({
  key: `b:${over.id ?? "p1"}`,
  id: "p1",
  bookHash: "b",
  kind: "passage",
  sectionIndex: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe("passageAtNode", () => {
  it("devuelve el subrayado que contiene el punto y null fuera de él", () => {
    const c = container("<p>Antes. La casa de los espíritus estaba quieta. Después.</p>");
    document.body.appendChild(c);
    const list = [passage({ text: "de los espíritus" })];
    const text = c.querySelector("p")!.firstChild!;
    const inside = (text.nodeValue ?? "").indexOf("espíritus");
    expect(passageAtNode(c, list, text, inside)?.passage.id).toBe("p1");
    expect(passageAtNode(c, list, text, 2)).toBeNull();
    expect(passageAtNode(c, [passage({ text: "de los espíritus", deleted: true })], text, inside)).toBeNull();
    c.remove();
  });
});

describe("applyPassageMarks con nota", () => {
  it("marca el margen del bloque de un pasaje con nota y lo limpia al quitarla", () => {
    const c = container("<p>Uno con nota aquí.</p><p>Dos sin nota.</p>");
    applyPassageMarks(c, [passage({ text: "con nota", note: "Releer" })]);
    const [first, second] = c.querySelectorAll("p");
    expect(first.hasAttribute("data-passage-note")).toBe(true);
    expect(second.hasAttribute("data-passage-note")).toBe(false);
    applyPassageMarks(c, [passage({ text: "con nota" })]);
    expect(first.hasAttribute("data-passage-note")).toBe(false);
  });
});
