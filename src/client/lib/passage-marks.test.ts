// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyPassageMarks,
  clearSearchHit,
  findPassageRange,
  markSearchHit,
  passageAtNode,
  passageFoldStats,
} from "./passage-marks";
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

describe("plegado único por operación", () => {
  const big = () => {
    const parts: string[] = [];
    for (let i = 0; i < 2000; i += 1) {
      parts.push(`<p>Párrafo ${i}: el corazón latía con fuerza número ${i} bajo la luna.</p>`);
    }
    return container(parts.join(""));
  };
  const note = (text: string): SavedAnnotation =>
    ({ id: text, kind: "passage", text, note: "n", color: "amber" }) as unknown as SavedAnnotation;
  const passages = [
    note("corazón latía con fuerza número 10 bajo"),
    note("Párrafo 1000: el corazón"),
    note("fuerza número 1999 bajo la luna."),
  ];

  it("applyPassageMarks pliega una vez para 3 pasajes con nota", () => {
    const c = big();
    passageFoldStats.folds = 0;
    const t0 = performance.now();
    applyPassageMarks(c, passages);
    const ms = performance.now() - t0;
    expect(passageFoldStats.folds).toBeLessThanOrEqual(passages.length + 1);
    // En jsdom sin CSS.highlights se envuelve (replega tras cada marca): con
    // highlights real es 1. Informativo del tiempo:
    console.info("applyPassageMarks ms", Math.round(ms));
  });

  it("passageAtNode pliega una vez aunque haya varios pasajes", () => {
    const c = big();
    const node = c.querySelectorAll("p")[1000].firstChild as Text;
    passageFoldStats.folds = 0;
    const hit = passageAtNode(c, passages, node, 12);
    expect(passageFoldStats.folds).toBe(1);
    expect(hit?.passage.text).toBe("Párrafo 1000: el corazón");
  });

  it("el atajo ASCII da el mismo resultado que el camino general", () => {
    const c = container("<p>Hello  WORLD\tagain, Ñandú</p>");
    expect(findPassageRange(c, { text: "hello world again, nandu" })?.toString()).toBe(
      "Hello  WORLD\tagain, Ñandú",
    );
  });
});

describe("markSearchHit", () => {
  class FakeHighlight {
    ranges: Range[];
    constructor(...ranges: Range[]) {
      this.ranges = ranges;
    }
  }
  const registry = new Map<string, FakeHighlight>();
  const marked = () => registry.get("lecta-search-hit")?.ranges[0]?.toString();

  beforeEach(() => {
    vi.useFakeTimers();
    registry.clear();
    vi.stubGlobal("Highlight", FakeHighlight);
    vi.stubGlobal("CSS", { highlights: registry });
  });
  afterEach(() => {
    clearSearchHit();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const HTML = "<p>La casa vieja. Otra casa <em>nueva</em> al final.</p>";

  it("marca solo la coincidencia, aunque sea la segunda del párrafo", () => {
    const c = container(HTML);
    const range = markSearchHit(c, "casa nueva al final.", "casa");
    expect(range?.toString()).toBe("casa");
    expect(range?.startOffset).toBe(20);
    expect(marked()).toBe("casa");
  });

  it("no distingue acentos ni mayúsculas y cruza etiquetas", () => {
    const c = container("<p>El <em>ár</em>bol cayó.</p>");
    expect(markSearchHit(c, "Arbol cayó.", "arbol")?.toString()).toBe("árbol");
  });

  it("sobrevive a repintar las marcas y se apaga sola", () => {
    const c = container(HTML);
    markSearchHit(c, "casa nueva al final.", "casa");
    registry.clear();
    applyPassageMarks(c, []);
    expect(marked()).toBe("casa");
    vi.advanceTimersByTime(10_000);
    expect(marked()).toBeUndefined();
    applyPassageMarks(c, []);
    expect(marked()).toBeUndefined();
  });

  it("sin coincidencia devuelve null y no marca", () => {
    expect(markSearchHit(container(HTML), "nada parecido", "nada")).toBeNull();
    expect(marked()).toBeUndefined();
  });
});
