// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  anchorAtPage,
  buildFragmentPageMap,
  columnOfOffset,
  fragmentFraction,
  pageAdvance,
  pageForAnchor,
  pageForFragment,
  pageForText,
  pageLayout,
  pageOfElement,
  pageTopAnchor,
  totalPages,
  type PageLayout,
} from "./pagination";

const GAP = 48;

function block(text: string, left: number) {
  const el = document.createElement("p");
  el.textContent = text;
  // jsdom no maqueta: simulamos la columna asignando offsetLeft.
  Object.defineProperty(el, "offsetLeft", { value: left });
  return el;
}

function containerWith(...els: HTMLElement[]) {
  const container = document.createElement("div");
  container.append(...els);
  return container;
}

describe("pageLayout", () => {
  it("reparte el ancho en dos columnas cuando caben", () => {
    const l = pageLayout(1400, 624, GAP);
    expect(l.numCols).toBe(2);
    expect(l.colW).toBeCloseTo((1400 + GAP) / 2 - GAP, 5);
    expect(l.boxW).toBe(1400);
  });

  it("degrada a una columna en caja angosta", () => {
    const l = pageLayout(390, 624, GAP);
    expect(l.numCols).toBe(1);
    expect(l.colW).toBe(390);
  });
});

describe("matemática de páginas", () => {
  const l: PageLayout = { numCols: 2, colW: 676, gap: GAP, boxW: 1400 };

  it("cada página avanza la caja completa más el hueco", () => {
    expect(pageAdvance(1400, GAP)).toBe(1448);
  });

  it("totalPages sube por página parcial", () => {
    // 2 columnas visibles de 676+48 → 4 columnas = 2 páginas
    expect(totalPages(676 * 4 + GAP * 3, l)).toBe(2);
    // 5 columnas → 3 páginas
    expect(totalPages(676 * 5 + GAP * 4, l)).toBe(3);
  });

  it("columnOfOffset localiza la columna de un punto", () => {
    expect(columnOfOffset(0, l)).toBe(0);
    expect(columnOfOffset(800, l)).toBe(1);
    expect(columnOfOffset(1500, l)).toBe(2);
  });

  it("pageOfElement baja la columna a página", () => {
    const el = block("texto", 800);
    expect(pageOfElement(el, l)).toBe(0);
    const far = block("texto", 1500);
    expect(pageOfElement(far, l)).toBe(1);
  });
});

describe("anchorAtPage", () => {
  it("devuelve el texto del primer bloque de la página", () => {
    const container = containerWith(
      block("Primer párrafo del capítulo", 0),
      block("Segundo párrafo en columna uno", 800),
      block("Tercer bloque en la página dos", 1500),
    );
    expect(anchorAtPage(container, { numCols: 2, colW: 676, gap: GAP, boxW: 1400 }, 0))
      .toBe("Primer párrafo del capítulo");
    expect(anchorAtPage(container, { numCols: 2, colW: 676, gap: GAP, boxW: 1400 }, 1))
      .toBe("Tercer bloque en la página dos");
  });

  it("devuelve null en una página vacía", () => {
    const container = containerWith(block("solo uno", 0));
    expect(anchorAtPage(container, { numCols: 2, colW: 676, gap: GAP, boxW: 1400 }, 3))
      .toBeNull();
  });
});

// Bloque partido en columnas: un rectángulo por columna (jsdom no maqueta).
function splitBlock(text: string, parts: Array<{ left: number; height: number }>) {
  const el = block(text, parts[0].left);
  Object.defineProperty(el, "getClientRects", {
    value: () => parts.map((p) => ({ left: p.left, height: p.height, width: 600 })),
  });
  return el;
}

describe("pageTopAnchor y pageForAnchor (párrafo que cruza de página)", () => {
  // Una columna por página: la página 1 empieza en x = 648.
  const one: PageLayout = { numCols: 1, colW: 600, gap: GAP, boxW: 600 };
  const longBlock = () =>
    splitBlock("Párrafo largo que empieza en la página uno y sigue", [
      { left: 0, height: 300 },
      { left: 648, height: 100 },
    ]);

  it("la página que empieza a mitad de párrafo ancla ese párrafo con su fracción", () => {
    const container = containerWith(longBlock(), block("Siguiente párrafo de la página dos", 648));
    // Antes devolvía «Siguiente párrafo…»: se saltaba el párrafo que venía
    // de la página anterior.
    expect(pageTopAnchor(container, one, 1)).toEqual({
      text: "Párrafo largo que empieza en la página uno y sigue",
      offset: 0.75,
    });
    expect(anchorAtPage(container, one, 1)).toBe(
      "Párrafo largo que empieza en la página uno y sigue",
    );
    expect(pageTopAnchor(container, one, 0)?.offset).toBe(0);
  });

  it("restaura la página del punto leído dentro del bloque", () => {
    const container = containerWith(longBlock());
    const anchor = "Párrafo largo que empieza";
    expect(pageForAnchor(container, anchor, one)).toBe(0);
    expect(pageForAnchor(container, anchor, one, 0.5)).toBe(0);
    // La fracción justo en el borde de la columna pertenece a la siguiente.
    expect(pageForAnchor(container, anchor, one, 0.75)).toBe(1);
    expect(pageForAnchor(container, anchor, one, 0.9)).toBe(1);
    expect(pageForAnchor(container, "no está", one, 0.5)).toBeNull();
  });
});

describe("fragmentFraction", () => {
  it("mide por texto dónde cae el ancla del fragmento", () => {
    const heading = document.createElement("h2");
    heading.setAttribute("data-frag-id", "x18");
    heading.textContent = "X";
    const container = containerWith(block("a".repeat(90), 0), heading, block("b".repeat(9), 0));
    expect(fragmentFraction(container, "x18")).toBeCloseTo(0.9);
    expect(fragmentFraction(container, "nada")).toBeNull();
  });

  it("no depende de la geometría: la misma fracción con otra paginación", () => {
    const heading = block("XVIII", 648 * 3);
    heading.setAttribute("data-frag-id", "x18");
    const container = containerWith(block("Texto", 0), heading);
    const before = fragmentFraction(container, "x18");
    Object.defineProperty(container, "scrollWidth", { value: 648 * 40 });
    expect(fragmentFraction(container, "x18")).toBe(before);
    expect(before).toBeCloseTo(5 / 10);
  });
});

describe("pageForText", () => {
  const layout: PageLayout = { numCols: 2, colW: 676, gap: GAP, boxW: 1400 };

  it("modo ancla encuentra el bloque que empieza con el texto", () => {
    const container = containerWith(
      block("El invierno llegaba al Norte", 0),
      block("Will lo notaba al instante", 1500),
    );
    expect(pageForText(container, "Will lo notaba al instante, sí.", layout, "anchor")).toBe(1);
    expect(pageForText(container, "El invierno llegaba", layout, "anchor")).toBe(0);
  });

  it("modo fragmento encuentra texto en medio del bloque", () => {
    const container = containerWith(
      block("Llevaba cuatro años en Guardiaoriente cuando lo encontró", 2200),
    );
    expect(pageForText(container, "años en Guardiaoriente", layout, "snippet")).toBe(1);
  });

  it("devuelve null cuando el texto no aparece", () => {
    const container = containerWith(block("texto cualquiera", 0));
    expect(pageForText(container, "no existe", layout, "anchor")).toBeNull();
    expect(pageForText(container, "no existe", layout, "snippet")).toBeNull();
  });
});

describe("pageForFragment", () => {
  const layout: PageLayout = { numCols: 2, colW: 676, gap: GAP, boxW: 1400 };

  it("devuelve la página del elemento con ese id", () => {
    const el = block("Segunda parte del capítulo", 2200);
    el.setAttribute("data-frag-id", "s2");
    const container = containerWith(block("primera parte", 0), el);
    expect(pageForFragment(container, "s2", layout)).toBe(1);
  });

  it("ubica anclas anidadas dentro de un párrafo o elemento con imagen", () => {
    const p = block("", 2200);
    const span = document.createElement("span");
    span.setAttribute("data-frag-id", "p7");
    const img = document.createElement("img");
    img.src = "test.jpg";
    p.append(span, img);

    const container = containerWith(block("primera parte", 0), p);
    expect(pageForFragment(container, "p7", layout)).toBe(1);
  });

  it("devuelve null si el id no existe en la sección", () => {
    const container = containerWith(block("texto", 0));
    expect(pageForFragment(container, "inexistente", layout)).toBeNull();
  });
});

describe("buildFragmentPageMap", () => {
  const layout: PageLayout = { numCols: 2, colW: 676, gap: GAP, boxW: 1400 };

  it("construye un mapa de fragmento a página para un contenedor DOM", () => {
    const b0 = block("Epígrafe", 0);
    b0.setAttribute("data-frag-id", "p3");

    const b1 = block("Capítulo Uno", 1500);
    b1.setAttribute("data-frag-id", "p7");

    const b2 = block("Capítulo Dos", 3000);
    b2.setAttribute("data-frag-id", "p17");

    const container = containerWith(b0, b1, b2);
    const map = buildFragmentPageMap(container, layout, ["p3", "p7", "p17", "inexistente"]);

    expect(map.get("p3")).toBe(0);
    expect(map.get("p7")).toBe(1);
    expect(map.get("p17")).toBe(2);
    expect(map.has("inexistente")).toBe(false);
  });

  it("construye un mapa de fragmento a página desde un arreglo de páginas HTML", () => {
    const pages = [
      '<div data-frag-id="p3">Epígrafe</div>',
      '<div><span data-frag-id="p7"></span>Capítulo 1</div>',
      '<div><span data-frag-id="p17"></span>Capítulo 2</div>',
    ];
    const map = buildFragmentPageMap(pages, ["p3", "p7", "p17", "p99"]);
    expect(map.get("p3")).toBe(0);
    expect(map.get("p7")).toBe(1);
    expect(map.get("p17")).toBe(2);
    expect(map.has("p99")).toBe(false);
  });
});


describe("pageForFragment sin destello", () => {
  it("flash: false mide sin marcar el bloque y buildFragmentPageMap no lo marca", async () => {
    const { pageForFragment, buildFragmentPageMap } = await import("./pagination");
    if (!globalThis.CSS?.escape) (globalThis as { CSS?: unknown }).CSS = { escape: (v: string) => v };
    const c = document.createElement("div");
    const h2 = document.createElement("h2");
    h2.textContent = "XX";
    h2.setAttribute("data-frag-id", "xx");
    c.append(h2);
    const l = { numCols: 1, colW: 100, gap: 0, boxW: 100 };
    expect(pageForFragment(c, "xx", l, { flash: false })).toBe(0);
    expect(h2.classList.contains("search-flash")).toBe(false);
    buildFragmentPageMap(c, l, ["xx"]);
    expect(h2.classList.contains("search-flash")).toBe(false);
    pageForFragment(c, "xx", l);
    expect(h2.classList.contains("search-flash")).toBe(true);
  });
});

describe("pageOfElement con celdas de tabla", () => {
  const l: PageLayout = { numCols: 1, colW: 328, gap: GAP, boxW: 328 };

  it("suma el offsetLeft de la tabla: la celda no se mide desde la celda", () => {
    const table = document.createElement("table");
    const td = document.createElement("td");
    Object.defineProperty(table, "offsetLeft", { value: 32000 });
    Object.defineProperty(td, "offsetLeft", { value: 626 });
    Object.defineProperty(td, "offsetParent", { value: table });
    Object.defineProperty(table, "offsetParent", { value: document.createElement("div") });
    expect(pageOfElement(td, l)).toBe(columnOfOffset(32626, l));
  });
});
